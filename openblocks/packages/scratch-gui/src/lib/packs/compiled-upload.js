/**
 * OpenBlock / SpotPear: pack drivers uploaded as compiled modules (`.mpy`) where the board's firmware loads them
 * (the VM decides per board and upload: scratch-vm devices/compiled-modules.js). This module is the compiler the VM
 * calls, MicroPython's mpy-cross as WebAssembly (`@spotpear/mpy-cross`), loaded on the first upload that needs it,
 * and the setting that turns it off (Settings > Pack drivers). The setting is kept in the browser; compiled is the
 * default.
 */

const STORAGE_KEY = 'spotpear.upload.compiled';

/** How many compiled modules are kept, by source text, so an unchanged driver is not compiled again. */
const CACHE_LIMIT = 32;

const storage = () => {
    try {
        return typeof window === 'undefined' ? null : window.localStorage;
    } catch (error) {
        return null; // a sandboxed frame may refuse local storage
    }
};

/**
 * @returns {boolean} whether pack drivers go compiled where the board loads `.mpy` files (the default)
 */
const compiledUploadEnabled = () => {
    try {
        const store = storage();
        return !store || store.getItem(STORAGE_KEY) !== 'false';
    } catch (error) {
        return true;
    }
};

/**
 * @param {boolean} enabled - whether pack drivers go compiled
 */
const setCompiledUploadEnabled = enabled => {
    try {
        const store = storage();
        if (!store) return;
        if (enabled) store.removeItem(STORAGE_KEY);
        else store.setItem(STORAGE_KEY, 'false');
    } catch (error) {
        // Not kept: the default applies next time.
    }
};

const loadMpyCross = () => import(/* webpackChunkName: "mpy-cross" */ '@spotpear/mpy-cross');

const cache = new Map();

/**
 * Make the compiler the VM calls for a pack driver (`vm.setModuleCompiler`).
 * @param {object} [deps] - tests: `load` (resolves to the `@spotpear/mpy-cross` module), `enabled` (the setting)
 * @returns {function(string, {micropython: string, march: ?string, file: string}): Promise<?{mpy: Uint8Array}>}
 * the compiler: null when compiled uploads are turned off; rejects with mpy-cross's `MpyCrossError` (`kind`,
 * `line`) when the driver does not compile
 */
const makeModuleCompiler = (deps = {}) => {
    const load = deps.load || loadMpyCross;
    const enabled = deps.enabled || compiledUploadEnabled;
    return async (source, options) => {
        if (!enabled()) return null;
        const {micropython, march, file} = options;
        const key = JSON.stringify([micropython, march || null, file, source]);
        if (cache.has(key)) return cache.get(key);
        const {compile} = await load();
        const result = await compile(source, {micropython, march, file});
        if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
        cache.set(key, {mpy: result.mpy});
        return cache.get(key);
    };
};

/** Tests: forget the compiled modules. */
const clearCompiledModules = () => cache.clear();

export {
    clearCompiledModules,
    compiledUploadEnabled,
    makeModuleCompiler,
    setCompiledUploadEnabled
};
