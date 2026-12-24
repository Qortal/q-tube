// Catalogue lists kept on this device between visits, so that Movies and TV Series show at once
// while the node is asked again. The grouped series are megabytes, more than session storage
// takes, so they live in IndexedDB: one record per list, replaced by each load.
const DB = 'qtube.lists';
const STORE = 'lists';
/** Raise when what is kept changes shape: older records are then not read. */
const FORMAT = 28;
const KEEP_FOR = 14 * 24 * 3600_000;

interface Kept {
  format: number;
  kept: number;
  value: unknown;
}

function run<T>(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => void open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE, mode);
      const req = ask(tx.objectStore(STORE));
      tx.oncomplete = () => {
        db.close();
        resolve(req.result);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

/** Keeps a list. Storage that is blocked or full changes nothing: the next visit loads it again. */
export async function keepList(key: string, value: unknown): Promise<void> {
  try {
    await run('readwrite', (s) => s.put({ format: FORMAT, kept: Date.now(), value } satisfies Kept, key));
  } catch {
    // Not kept.
  }
}

export async function dropList(key: string): Promise<void> {
  try {
    await run('readwrite', (s) => s.delete(key));
  } catch {
    // Nothing was kept either.
  }
}

/** The list kept on an earlier visit, or null. Never waits long: a slow disk must not hold up the page. */
export async function keptList<T>(key: string): Promise<T | null> {
  try {
    const row = (await Promise.race([run('readonly', (s) => s.get(key)), new Promise((r) => setTimeout(r, 3000))])) as Kept | undefined;
    if (!row || row.format !== FORMAT || Date.now() - row.kept > KEEP_FOR) return null;
    return row.value as T;
  } catch {
    return null;
  }
}
