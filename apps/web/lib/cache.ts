import type { BallMessage } from '@krikbuzz/cricket';
import type { MatchInfo } from './match-client';

/** The phone's own copy of the match, so the scorecard still works with no network. */
export interface Saved { info: MatchInfo; balls: BallMessage[]; lastSeq: number }

let opening: Promise<IDBDatabase | null> | null = null;
function open() {
  opening ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open('krikbuzz', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('balls', { keyPath: ['matchId', 'seq'] }); r.result.createObjectStore('meta'); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
    } catch { resolve(null); } // blocked storage: carry on in memory
  });
  return opening;
}
const range = (id: string, before = Infinity) => IDBKeyRange.bound([id, 0], [id, before], false, before !== Infinity);
const done = (tx: IDBTransaction) => new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error); });
const get = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

export async function load(id: string): Promise<Saved | null> {
  const db = await open();
  if (!db) return null;
  try {
    const tx = db.transaction(['balls', 'meta']);
    const [meta, balls] = await Promise.all([get(tx.objectStore('meta').get(id)), get(tx.objectStore('balls').getAll(range(id)))]);
    return meta ? { ...meta, balls } : null;
  } catch { return null; }
}
/** The balls and the new last seq are written together, so one can never be ahead of the other. */
export async function saveBalls(id: string, balls: BallMessage[], info: MatchInfo, clearBefore: boolean) {
  if (!balls.length) return;
  const db = await open();
  if (!db) return;
  const tx = db.transaction(['balls', 'meta'], 'readwrite');
  if (clearBefore) tx.objectStore('balls').delete(range(id, balls[0].seq));
  for (const ball of balls) tx.objectStore('balls').put(ball);
  tx.objectStore('meta').put({ info, lastSeq: balls[balls.length - 1].seq }, id);
  await done(tx);
}
export async function clear(id: string) {
  const db = await open();
  if (!db) return;
  const tx = db.transaction(['balls', 'meta'], 'readwrite');
  tx.objectStore('balls').delete(range(id));
  tx.objectStore('meta').delete(id);
  await done(tx);
}
