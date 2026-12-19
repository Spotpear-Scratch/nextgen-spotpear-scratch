/**
 * OpenBlock / SpotPear: load block packs from a URL (a `pack.json` or an index listing packs), from the bundled
 * ones and from the browser store, and register them in the VM.
 */
import {
    getBundledPack,
    loadBundledPacks,
    manifestFolder,
    resolveUrl,
    svgDataUrl,
    validateBlocks,
    validatePack,
    validatePackIndex,
    validatePackTranslation
} from '@spotpear/boards';
import log from '../log';
import {fetchPackLibraries} from './driver-files';
import {packHash} from './pack-hash';
import {listCachedPacks} from './pack-store';

/** Thrown with a message meant for the user. */
class PackLoadError extends Error {
    constructor (message, errors = []) {
        super(message);
        this.name = 'PackLoadError';
        this.errors = errors;
    }
}

const fetchText = (url, what) => fetch(url, {mode: 'cors'})
    .catch(err => {
        throw new PackLoadError(`Could not fetch the ${what} (${url}): ${err.message}`);
    })
    .then(response => {
        if (!response.ok) {
            throw new PackLoadError(`Could not fetch the ${what} (${url}): HTTP ${response.status}`);
        }
        return response.text();
    });

const fetchJson = (url, what) => fetchText(url, what).then(text => {
    try {
        return JSON.parse(text);
    } catch (e) {
        throw new PackLoadError(`The ${what} (${url}) is not valid JSON: ${e.message}`);
    }
});

const validationMessage = (what, result) => `The ${what} is not valid:\n${
    result.errors.map(err => `${err.path}: ${err.message}`).join('\n')}`;

const absoluteUrl = url => {
    try {
        return (typeof document === 'undefined' ? new URL(url) : new URL(url, document.baseURI)).href;
    } catch (e) {
        throw new PackLoadError(`"${url}" is not a valid URL`);
    }
};

const fetchImage = (imageUrl, what) => (/\.svg(\?|#|$)/i.test(imageUrl) ?
    fetchText(imageUrl, what).then(svgDataUrl) :
    Promise.resolve(imageUrl));

/**
 * Turn a fetched (or bundled) pack into the record the store and the VM take.
 * @param {object} pack - validated pack.json
 * @param {object} blocks - validated (resolved) blocks
 * @param {object} extras - `{baseUrl, url, icon, driver, targetDrivers, libraries, source}` (`libraries`: the
 * files `pack.fetch` names, fetched from their own repository; the hash leaves them out, as `pack.fetch` pins them
 * by sha256)
 * @returns {Promise<object>} the record with its hash
 */
const toRecord = (pack, blocks, extras) => packHash({
    pack, blocks, driver: extras.driver || null, targetDrivers: extras.targetDrivers
})
    .then(hash => Object.assign({id: pack.id, pack, blocks, hash}, extras));

/**
 * Fetch the translation files a pack names (`pack.translations`). A file that cannot be fetched or is not valid
 * is left out with a warning: the pack's texts stay in English for that language.
 * @param {object} pack - validated pack.json
 * @param {string} url - the pack.json's URL
 * @returns {Promise<object>} language -> `{texts}`
 */
const fetchPackTranslations = (pack, url) => Promise.all(Object.entries(pack.translations || {})
    .map(([language, file]) => fetchJson(resolveUrl(file, url), 'translation file')
        .then(json => {
            const result = validatePackTranslation(json);
            if (!result.ok) throw new PackLoadError(validationMessage('translation file', result), result.errors);
            return [language, result.value];
        })
        .catch(err => {
            log.warn(`Pack ${pack.id}: the ${language} translation is left out`, err);
            return null;
        })))
    .then(entries => Object.fromEntries(entries.filter(Boolean)));

/**
 * Fetch the drivers a pack's `targets` names for some of its boards (each file once).
 * @param {object} pack - validated pack.json
 * @param {string} url - the pack.json's URL
 * @returns {Promise<object>} file -> the driver's text
 */
const fetchTargetDrivers = (pack, url) => {
    const files = [...new Set(Object.values(pack.targets || {}).map(target => target.driver)
        .filter(Boolean))];
    return Promise.all(files.map(file => fetchText(resolveUrl(file, url), 'driver').then(text => [file, text])))
        .then(Object.fromEntries);
};

/**
 * Fetch and validate one pack: its pack.json, then the blocks, icon, drivers and translations it points at.
 * @param {string} packUrl - URL of a `pack.json`
 * @returns {Promise<object>} `{id, pack, blocks, baseUrl, url, hash, icon, driver, targetDrivers, translations,
 * libraries, source: 'url'}`
 */
const fetchPackFromUrl = packUrl => {
    const url = absoluteUrl(packUrl);
    return fetchJson(url, 'pack file').then(packJson => {
        const packResult = validatePack(packJson);
        if (!packResult.ok) throw new PackLoadError(validationMessage('pack file', packResult), packResult.errors);
        const pack = packResult.value;
        const blocksUrl = resolveUrl(pack.blocks, url);
        return Promise.all([
            fetchJson(blocksUrl, 'blocks file').then(blocksJson => {
                const blocksResult = validateBlocks(blocksJson);
                if (!blocksResult.ok) {
                    throw new PackLoadError(validationMessage('blocks file', blocksResult), blocksResult.errors);
                }
                return blocksResult.value;
            }),
            pack.icon ? fetchImage(resolveUrl(pack.icon, url), 'icon') : Promise.resolve(null),
            pack.driver ? fetchText(resolveUrl(pack.driver, url), 'driver') : Promise.resolve(null),
            fetchPackTranslations(pack, url),
            fetchTargetDrivers(pack, url),
            fetchPackLibraries(pack)
        ]).then(([blocks, icon, driver, translations, targetDrivers, libraries]) => toRecord(pack, blocks, {
            baseUrl: manifestFolder(url),
            url,
            icon,
            driver,
            targetDrivers,
            translations,
            libraries,
            source: 'url'
        }));
    });
};

/**
 * Fetch an index and every pack it lists (URLs relative to the index).
 * @param {string} indexUrl - URL of an index file
 * @returns {Promise<{name: string, packs: Array<object>}>} the index name and the pack records
 */
const fetchPackIndex = indexUrl => {
    const url = absoluteUrl(indexUrl);
    return fetchJson(url, 'pack index').then(indexJson => {
        const result = validatePackIndex(indexJson);
        if (!result.ok) throw new PackLoadError(validationMessage('pack index', result), result.errors);
        return Promise.all(result.value.packs.map(entry => fetchPackFromUrl(resolveUrl(entry.url, url))
            .then(record => {
                if (record.id !== entry.id) {
                    throw new PackLoadError(
                        `The index lists "${entry.id}" but ${entry.url} is the pack "${record.id}"`);
                }
                return record;
            })))
            .then(packs => ({name: result.value.name, packs}));
    });
};

/**
 * Fetch whatever a URL points at: a pack (`packVersion`) or an index (`packsVersion`).
 * @param {string} anyUrl - the URL
 * @returns {Promise<{name: string, packs: Array<object>}>} the name (the pack's or the index's) and the records
 */
const fetchPacksFromUrl = anyUrl => {
    const url = absoluteUrl(anyUrl);
    return fetchJson(url, 'file').then(json => {
        if (json && typeof json === 'object' && Object.prototype.hasOwnProperty.call(json, 'packsVersion')) {
            return fetchPackIndex(url);
        }
        return fetchPackFromUrl(url).then(record => ({name: record.pack.name, packs: [record]}));
    });
};

/**
 * The record of a bundled pack (served from `static/packs/<id>/`). A pack that fetches its driver gets the files
 * from their repository (or from this browser, once fetched).
 * @param {string} id - the pack id
 * @returns {Promise<object>} the record
 */
const bundledPackRecord = id => {
    const bundled = getBundledPack(id);
    return fetchPackLibraries(bundled.pack).then(libraries => toRecord(bundled.pack, bundled.blocks, {
        baseUrl: `static/packs/${id}/`,
        url: `static/packs/${id}/pack.json`,
        icon: bundled.icon ? svgDataUrl(bundled.icon) : null,
        driver: bundled.driver,
        libraries,
        source: 'bundled'
    }));
};

/**
 * Register one record in the VM (a no-op when a pack with that id is already registered).
 * @param {object} vm - the VM
 * @param {object} record - a pack record
 * @returns {boolean} true when the pack was registered by this call
 */
const registerPackInVM = (vm, record) => {
    if (vm.runtime.packs.has(record.id)) return false;
    vm.addBlockPack(record.pack, record.blocks, {
        baseUrl: record.baseUrl,
        url: record.url,
        hash: record.hash,
        source: record.source,
        icon: record.icon,
        driver: record.driver,
        natives: record.natives || [],
        nativeBlocks: record.nativeBlocks || [],
        unbuiltBlocks: record.unbuiltBlocks || [],
        translations: record.translations || {},
        targetDrivers: record.targetDrivers || {},
        libraries: record.libraries || []
    });
    return true;
};

/**
 * Register every remembered pack in the VM (bundled ones by id, the others as stored). Packs that no longer
 * validate are skipped with a warning.
 * @param {object} vm - the VM
 * @returns {Promise<Array<object>>} the records that are registered
 */
const registerCachedPacks = vm => listCachedPacks().then(records => Promise.all(records.map(record => {
    const resolve = record.source === 'bundled' ? bundledPackRecord(record.id) : Promise.resolve(record);
    return resolve
        .then(full => {
            registerPackInVM(vm, full);
            return full;
        })
        .catch(err => {
            log.warn(`Skipping remembered pack ${record.id}:`, err);
            return null;
        });
})))
    .then(records => records.filter(record => record !== null));

/**
 * The resolver the VM asks for a project's recorded packs: a bundled pack by id, else the remembered record.
 * @param {object} record - the project's record `{id, url, hash, ...}`
 * @returns {Promise<?object>} the record, or null when the pack is not available in this browser
 */
const resolveRecordedPack = record => {
    if (loadBundledPacks().some(pack => pack.id === record.id)) return bundledPackRecord(record.id);
    return listCachedPacks().then(records => {
        const cached = records.find(entry => entry.id === record.id && entry.source !== 'bundled');
        if (!cached) return null;
        if (record.hash && cached.hash && record.hash !== cached.hash) {
            log.warn(`Pack ${record.id}: the project recorded hash ${record.hash}, the store has ${cached.hash}`);
        }
        return cached;
    });
};

export {
    PackLoadError,
    bundledPackRecord,
    fetchPackFromUrl,
    fetchPackIndex,
    fetchPacksFromUrl,
    registerCachedPacks,
    registerPackInVM,
    resolveRecordedPack
};
