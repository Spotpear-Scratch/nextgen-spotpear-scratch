/**
 * OpenBlock / SpotPear: the driver files a pack fetches from their own repository (`pack.fetch`,
 * docs/design-driver-import.md). The editor does not carry them: when a pack is added, or a project or the
 * remembered packs load, each file is fetched at the version the pack pins, its sha256 checked
 * (`@spotpear/driver-import`), and kept in this browser by its sha256, so it is fetched once.
 *
 * Every step is announced to the listeners of `onDriverFetch` (the driver fetch status shows them): which file,
 * from which repository at which version and under which licence, and how far along it is.
 *
 * IndexedDB database `spotpear-driver-files`, store `files` keyed by sha256: `{sha256, text}`. Without IndexedDB
 * the files are kept in memory for the session.
 */
import {fetchDriverFiles} from '@spotpear/driver-import';
import log from '../log';

const DB_NAME = 'spotpear-driver-files';
const STORE = 'files';

const hasIndexedDB = () => {
    try {
        return typeof indexedDB !== 'undefined' && indexedDB !== null;
    } catch (e) {
        return false;
    }
};

const openDatabase = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
            request.result.createObjectStore(STORE, {keyPath: 'sha256'});
        }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('IndexedDB open blocked'));
});

const withStore = (mode, fn) => openDatabase().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = fn(tx.objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
    tx.onabort = () => {
        db.close();
        reject(tx.error);
    };
}));

const memory = new Map();

/**
 * The cache `fetchDriverFiles` reads and fills: IndexedDB when there is one, else memory. A cache that fails is
 * skipped: the file is fetched again.
 */
const cache = {
    get: sha256 => {
        if (memory.has(sha256)) return Promise.resolve(memory.get(sha256));
        if (!hasIndexedDB()) return Promise.resolve(null);
        return withStore('readonly', store => store.get(sha256))
            .then(entry => (entry ? entry.text : null))
            .catch(err => {
                log.warn('Driver file cache: read failed', err);
                return null;
            });
    },
    put: (sha256, text) => {
        memory.set(sha256, text);
        if (!hasIndexedDB()) return Promise.resolve();
        return withStore('readwrite', store => store.put({sha256, text}))
            .catch(err => log.warn('Driver file cache: write failed', err));
    }
};

const listeners = new Set();

/**
 * Listen to driver fetches.
 * @param {function(object): void} listener - called with `{pack: {id, name}, phase, index, total, file, source,
 * cached, bytes}` for each file (`phase` 'start' or 'done'), then `{pack, phase: 'finished', total}` or
 * `{pack, phase: 'failed', error}`
 * @returns {function(): void} stops listening
 */
const onDriverFetch = listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

const announce = event => {
    for (const listener of listeners) {
        try {
            listener(event);
        } catch (err) {
            log.warn('Driver fetch listener failed', err);
        }
    }
};

/**
 * Fetch the files a pack's `fetch` list names (from this browser's cache when they are there).
 * @param {object} pack - a validated pack.json
 * @param {{fetch: (function|undefined)}} [options] - the fetch to use (tests)
 * @returns {Promise<Array<{as: string, text: string}>>} the files, as the VM takes them; [] for a pack that
 * fetches nothing. Rejects with the importer's error (which file, from where, and why).
 */
const fetchPackLibraries = (pack, options = {}) => {
    if (!pack.fetch) return Promise.resolve([]);
    const who = {id: pack.id, name: pack.name};
    return fetchDriverFiles(pack.fetch, {
        cache,
        fetch: options.fetch,
        onProgress: progress => announce(Object.assign({pack: who}, progress))
    })
        .then(files => {
            announce({pack: who, phase: 'finished', total: files.length});
            return files.map(file => ({as: file.as, text: file.text}));
        }, error => {
            announce({pack: who, phase: 'failed', error});
            throw error;
        });
};

export {
    fetchPackLibraries,
    onDriverFetch
};
