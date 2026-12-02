import { EventEmitter } from 'node:events';

/** In-process pub/sub for video events; feeds the /api/events SSE endpoint. */
export function createHub() {
  const em = new EventEmitter();
  em.setMaxListeners(0);
  return {
    /** Broadcast `event` (progress | done | deleted) about the video `uuid`. */
    emit: (uuid, event, data) => em.emit('event', uuid, event, data),
    /** `fn(uuid, event, data)` is called for every event of every video. */
    subscribe(fn) {
      em.on('event', fn);
      return () => em.off('event', fn);
    },
  };
}
