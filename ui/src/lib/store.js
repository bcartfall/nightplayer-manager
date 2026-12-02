import { computed, reactive } from 'vue';
import { api, url } from './api.js';

/**
 * Single source of truth for the UI.
 *  - GET /api/videos is polled to discover downloads and to reconcile state.
 *  - While anything is downloading, one Server-Sent Events stream (/api/events) carries live
 *    progress for all running downloads. The server closes it (after an `idle` event) when
 *    nothing is downloading any more; the poll reopens it when a new download shows up.
 */

export const videos = reactive({}); // uuid -> view JSON from the API
export const live = reactive({}); // uuid -> true while the event stream is open and covers it
export const status = reactive({ loaded: false, offline: false });

let stream = null; // EventSource for /api/events
let timer = null;
let started = false;

const isActive = (v) => v.status === 'queued' || v.status === 'downloading';
const byNewest = (a, b) => (a.createdAt < b.createdAt ? 1 : -1);

export const active = computed(() => Object.values(videos).filter(isActive)
  .sort((a, b) => (a.status === b.status ? byNewest(a, b) : a.status === 'downloading' ? -1 : 1)));
export const failed = computed(() => Object.values(videos).filter((v) => v.status === 'error' || v.status === 'cancelled').sort(byNewest));
export const finished = computed(() => Object.values(videos).filter((v) => v.status === 'finished').sort(byNewest));

function merge(v) {
  const old = videos[v.uuid];
  if (old && old.updatedAt > v.updatedAt) return; // a newer SSE event beat a slower poll
  videos[v.uuid] = v;
}

function drop(uuid) {
  delete videos[uuid];
  delete live[uuid];
}

function clearLive() {
  for (const uuid of Object.keys(live)) delete live[uuid];
}

function closeStream() {
  stream?.close();
  stream = null;
  clearLive();
}

function openStream() {
  const es = new EventSource(url('/api/events'));
  stream = es;
  es.onopen = () => { for (const v of active.value) live[v.uuid] = true; };
  es.onerror = () => clearLive(); // the browser reconnects by itself
  es.addEventListener('progress', (e) => {
    const v = JSON.parse(e.data);
    merge(v);
    live[v.uuid] = true;
  });
  es.addEventListener('done', (e) => {
    const v = JSON.parse(e.data);
    merge(v);
    delete live[v.uuid];
    refresh(); // pick up the thumbnail/duration/storyboard added after completion
  });
  es.addEventListener('deleted', (e) => drop(JSON.parse(e.data).uuid));
  es.addEventListener('idle', () => { if (stream === es) closeStream(); }); // server is done; don't auto-reconnect
}

function syncStreams() {
  if (active.value.length > 0) { if (!stream) openStream(); }
  else if (stream) closeStream();
}

export async function refresh() {
  try {
    const { items } = await api.list();
    const seen = new Set(items.map((v) => v.uuid));
    for (const v of items) merge(v);
    for (const uuid of Object.keys(videos)) if (!seen.has(uuid)) drop(uuid);
    status.offline = false;
  } catch {
    status.offline = true;
  } finally {
    status.loaded = true;
    syncStreams();
  }
}

function loop() {
  timer = setTimeout(async () => {
    await refresh();
    loop();
  }, active.value.length > 0 ? 2000 : 8000);
}

export function start() {
  if (started) return;
  started = true;
  refresh().then(loop);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}

export async function addDownload(videoUrl) {
  const res = await api.add(videoUrl);
  merge(res);
  await refresh();
  return res;
}

export async function removeVideo(uuid) {
  await api.remove(uuid);
  drop(uuid);
}
