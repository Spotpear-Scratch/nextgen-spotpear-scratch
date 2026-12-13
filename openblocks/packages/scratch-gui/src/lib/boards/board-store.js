/**
 * OpenBlock / SpotPear: browser-side cache of boards the user added from a manifest URL.
 *
 * IndexedDB (database `spotpear-boards`, store `boards`, keyed by device id) with a localStorage fallback for
 * contexts without IndexedDB. Every record is `{deviceId, id, manifest, blocks, baseUrl, icon, addedAt}`: the
 * validated manifest and blocks as fetched, the manifest's URL (`baseUrl`) and the icon as a data URL.
 */
import log from '../log';

const DB_NAME = 'spotpear-boards';
const DB_VERSION = 1;
const STORE = 'boards';
const LOCAL_STORAGE_KEY = 'spotpear.boards';

const hasIndexedDB = () => {
    try {
        return typeof indexedDB !== 'undefined' && indexedDB !== null;
    } catch (e) {
        return false;
    }
};

const openDatabase = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
            db.createObjectStore(STORE, {keyPath: 'deviceId'});
        }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('IndexedDB open blocked'));
});

/**
 * Run one IndexedDB request inside a transaction on the boards store.
 * @param {string} mode - 'readonly' or 'readwrite'
 * @param {function(IDBObjectStore): IDBRequest} fn - issues the request
 * @returns {Promise<*>} the request's result
 */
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

// localStorage fallback: one JSON map keyed by device id.
const readLocal = () => {
    try {
        const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        return {};
    }
};
const writeLocal = map => {
    try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(map));
    } catch (e) {
        log.warn('Could not save the board cache', e);
    }
};

/**
 * @returns {Promise<Array<object>>} every cached board, oldest first
 */
const listCachedBoards = () => {
    if (hasIndexedDB()) {
        return withStore('readonly', store => store.getAll())
            .then(records => records.sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0)))
            .catch(err => {
                log.warn('Board cache unavailable, falling back to localStorage', err);
                return Object.values(readLocal());
            });
    }
    return Promise.resolve(Object.values(readLocal()).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0)));
};

/**
 * Add or replace a cached board.
 * @param {object} record - `{deviceId, id, manifest, blocks, baseUrl, icon}`
 * @returns {Promise<object>} the stored record (with `addedAt`)
 */
const putCachedBoard = record => {
    const stored = Object.assign({addedAt: Date.now()}, record);
    if (hasIndexedDB()) {
        return withStore('readwrite', store => store.put(stored))
            .then(() => stored)
            .catch(err => {
                log.warn('Board cache unavailable, falling back to localStorage', err);
                const map = readLocal();
                map[stored.deviceId] = stored;
                writeLocal(map);
                return stored;
            });
    }
    const map = readLocal();
    map[stored.deviceId] = stored;
    writeLocal(map);
    return Promise.resolve(stored);
};

/**
 * Remove a cached board.
 * @param {string} deviceId - the board's device id
 * @returns {Promise<void>} resolves once removed
 */
const deleteCachedBoard = deviceId => {
    const map = readLocal();
    if (map[deviceId]) {
        delete map[deviceId];
        writeLocal(map);
    }
    if (hasIndexedDB()) {
        return withStore('readwrite', store => store.delete(deviceId)).catch(err => {
            log.warn('Board cache unavailable', err);
        });
    }
    return Promise.resolve();
};

export {
    listCachedBoards,
    putCachedBoard,
    deleteCachedBoard
};
