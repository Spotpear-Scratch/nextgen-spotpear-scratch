/**
 * OpenBlock / SpotPear: browser-side memory of the block packs the user added (TODO 39).
 *
 * IndexedDB database `spotpear-packs` with two stores: `packs` (keyed by pack id) holds one record per added
 * pack: `{id, source, pack, blocks, baseUrl, url, hash, icon, driver, addedAt}` (a bundled pack is remembered by
 * id only: `{id, source: 'bundled'}`); `origins` (keyed by origin) lists the origins the user confirmed packs
 * from. A localStorage fallback covers contexts without IndexedDB. Clearing the database forgets both.
 */
import log from '../log';

const DB_NAME = 'spotpear-packs';
const DB_VERSION = 1;
const PACKS = 'packs';
const ORIGINS = 'origins';
const LOCAL_STORAGE_KEY = 'spotpear.packs';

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
        if (!db.objectStoreNames.contains(PACKS)) db.createObjectStore(PACKS, {keyPath: 'id'});
        if (!db.objectStoreNames.contains(ORIGINS)) db.createObjectStore(ORIGINS, {keyPath: 'origin'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('IndexedDB open blocked'));
});

/**
 * Run one IndexedDB request inside a transaction on a store.
 * @param {string} storeName - `packs` or `origins`
 * @param {string} mode - 'readonly' or 'readwrite'
 * @param {function(IDBObjectStore): IDBRequest} fn - issues the request
 * @returns {Promise<*>} the request's result
 */
const withStore = (storeName, mode, fn) => openDatabase().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = fn(tx.objectStore(storeName));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
    tx.onabort = () => {
        db.close();
        reject(tx.error);
    };
}));

// localStorage fallback: `{packs: {id: record}, origins: {origin: true}}`.
const readLocal = () => {
    try {
        const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return {packs: parsed.packs || {}, origins: parsed.origins || {}};
    } catch (e) {
        return {packs: {}, origins: {}};
    }
};
const writeLocal = data => {
    try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
        log.warn('Could not save the pack store', e);
    }
};

const byAddedAt = (a, b) => (a.addedAt || 0) - (b.addedAt || 0);

/**
 * @returns {Promise<Array<object>>} every remembered pack, oldest first
 */
const listCachedPacks = () => {
    if (hasIndexedDB()) {
        return withStore(PACKS, 'readonly', store => store.getAll())
            .then(records => records.sort(byAddedAt))
            .catch(err => {
                log.warn('Pack store unavailable, falling back to localStorage', err);
                return Object.values(readLocal().packs).sort(byAddedAt);
            });
    }
    return Promise.resolve(Object.values(readLocal().packs).sort(byAddedAt));
};

/**
 * @param {string} id - a pack id
 * @returns {Promise<?object>} the remembered record, or null
 */
const getCachedPack = id => listCachedPacks().then(records => records.find(record => record.id === id) || null);

/**
 * Remember a pack.
 * @param {object} record - `{id, source, pack, blocks, baseUrl, url, hash, icon, driver}`, or `{id, source: 'bundled'}`
 * for a bundled pack
 * @returns {Promise<object>} the stored record (with `addedAt`)
 */
const putCachedPack = record => {
    const stored = Object.assign({addedAt: Date.now()}, record);
    if (hasIndexedDB()) {
        return withStore(PACKS, 'readwrite', store => store.put(stored))
            .then(() => stored)
            .catch(err => {
                log.warn('Pack store unavailable, falling back to localStorage', err);
                const data = readLocal();
                data.packs[stored.id] = stored;
                writeLocal(data);
                return stored;
            });
    }
    const data = readLocal();
    data.packs[stored.id] = stored;
    writeLocal(data);
    return Promise.resolve(stored);
};

/**
 * Forget a pack.
 * @param {string} id - the pack id
 * @returns {Promise<void>} resolves once removed
 */
const deleteCachedPack = id => {
    const data = readLocal();
    if (data.packs[id]) {
        delete data.packs[id];
        writeLocal(data);
    }
    if (hasIndexedDB()) {
        return withStore(PACKS, 'readwrite', store => store.delete(id)).catch(err => {
            log.warn('Pack store unavailable', err);
        });
    }
    return Promise.resolve();
};

/**
 * @returns {Promise<Array<string>>} the origins the user confirmed packs from
 */
const listConfirmedOrigins = () => {
    if (hasIndexedDB()) {
        return withStore(ORIGINS, 'readonly', store => store.getAll())
            .then(records => records.map(record => record.origin))
            .catch(() => Object.keys(readLocal().origins));
    }
    return Promise.resolve(Object.keys(readLocal().origins));
};

/**
 * Remember that the user confirmed an origin.
 * @param {string} origin - e.g. `https://packs.example.org`
 * @returns {Promise<void>} resolves once stored
 */
const putConfirmedOrigin = origin => {
    if (hasIndexedDB()) {
        return withStore(ORIGINS, 'readwrite', store => store.put({origin, confirmedAt: Date.now()}))
            .then(() => null)
            .catch(() => {
                const data = readLocal();
                data.origins[origin] = true;
                writeLocal(data);
            });
    }
    const data = readLocal();
    data.origins[origin] = true;
    writeLocal(data);
    return Promise.resolve();
};

export {
    DB_NAME,
    listCachedPacks,
    getCachedPack,
    putCachedPack,
    deleteCachedPack,
    listConfirmedOrigins,
    putConfirmedOrigin
};
