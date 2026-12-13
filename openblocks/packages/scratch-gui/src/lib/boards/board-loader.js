/**
 * OpenBlock / SpotPear: load a board from a manifest URL and re-register cached boards on startup.
 */
import {manifestFolder, resolveUrl, svgDataUrl, validateBlocks, validateManifest} from '@spotpear/boards';
import log from '../log';
import {listCachedBoards} from './board-store';
import {fetchPacksFromUrl, registerPackInVM} from '../packs/pack-loader';

/** Thrown with a message meant for the user. */
class BoardLoadError extends Error {
    constructor (message, errors = []) {
        super(message);
        this.name = 'BoardLoadError';
        this.errors = errors;
    }
}

const fetchText = (url, what) => fetch(url, {mode: 'cors'})
    .catch(err => {
        throw new BoardLoadError(`Could not fetch the ${what} (${url}): ${err.message}`);
    })
    .then(response => {
        if (!response.ok) {
            throw new BoardLoadError(`Could not fetch the ${what} (${url}): HTTP ${response.status}`);
        }
        return response.text();
    });

const fetchJson = (url, what) => fetchText(url, what).then(text => {
    try {
        return JSON.parse(text);
    } catch (e) {
        throw new BoardLoadError(`The ${what} (${url}) is not valid JSON: ${e.message}`);
    }
});

const validationMessage = (what, result) => `The ${what} is not valid:\n${
    result.errors.map(err => `${err.path}: ${err.message}`).join('\n')}`;

/**
 * Fetch and validate a board: its manifest, then the blocks and the icon the manifest points at.
 * @param {string} manifestUrl - absolute URL of a `manifest.json`
 * @returns {Promise<object>} `{deviceId, id, manifest, blocks, baseUrl, icon}`; `baseUrl` is the manifest URL,
 * `icon` a data URL (SVG inlined, other formats by URL)
 */
const fetchBoardFromUrl = manifestUrl => {
    let url;
    try {
        url = (typeof document === 'undefined' ?
            new URL(manifestUrl) : new URL(manifestUrl, document.baseURI)).href;
    } catch (e) {
        return Promise.reject(new BoardLoadError(`"${manifestUrl}" is not a valid URL`));
    }
    return fetchJson(url, 'manifest').then(manifestJson => {
        const manifestResult = validateManifest(manifestJson);
        if (!manifestResult.ok) {
            throw new BoardLoadError(validationMessage('manifest', manifestResult), manifestResult.errors);
        }
        const manifest = manifestResult.value;
        const blocksUrl = resolveUrl(manifest.blocks, url);
        const iconUrl = resolveUrl(manifest.icon, url);
        const connectionIconUrl = manifest.connectionIcon ? resolveUrl(manifest.connectionIcon, url) : null;
        const fetchImage = (imageUrl, what) => (/\.svg(\?|#|$)/i.test(imageUrl) ?
            fetchText(imageUrl, what).then(svgDataUrl) :
            Promise.resolve(imageUrl));
        return Promise.all([
            fetchJson(blocksUrl, 'blocks file').then(blocksJson => {
                const blocksResult = validateBlocks(blocksJson);
                if (!blocksResult.ok) {
                    throw new BoardLoadError(validationMessage('blocks file', blocksResult), blocksResult.errors);
                }
                return blocksResult.value;
            }),
            fetchImage(iconUrl, 'icon'),
            connectionIconUrl ? fetchImage(connectionIconUrl, 'connection icon') : Promise.resolve(null),
            // the steps upgrading projects saved with older versions of the board's blocks (design-project-upgrades)
            manifest.upgrades ? fetchJson(resolveUrl(manifest.upgrades, url), 'upgrades file') : Promise.resolve(null)
        ]).then(([blocks, icon, connectionIcon, upgrades]) => ({
            deviceId: manifest.deviceId,
            id: manifest.id,
            manifest,
            blocks,
            baseUrl: manifestFolder(url),
            icon,
            connectionIcon,
            upgrades
        }))
            .then(record => fetchBoardPacks(record, url)
                .then(({packs, skipped}) => ({...record, packs, skipped})));
    });
};

/**
 * The board's own packs (manifest `packs`, design-packs-and-capabilities.md "Boards from a URL" decisions 1-2):
 * the index is fetched relative to the manifest and every pack becomes a record with `source: 'board'` and
 * `boardId`; a pack that cannot be fetched is skipped and reported, not fatal.
 * @param {object} record - the board record so far
 * @param {string} manifestUrl - absolute URL of the manifest
 * @returns {Promise<{packs: Array<object>, skipped: Array<string>}>} pack records and the skipped packs' reasons
 */
const fetchBoardPacks = (record, manifestUrl) => {
    const spec = boardPacksSpec(record.manifest);
    if (!spec) return Promise.resolve({packs: [], skipped: []});
    const indexUrl = resolveUrl(spec.index, manifestUrl);
    return fetchPacksFromUrl(indexUrl)
        .then(({packs}) => ({
            packs: packs.map(pack => ({...pack, source: 'board', boardId: record.deviceId})),
            skipped: []
        }))
        .catch(err => ({packs: [], skipped: [`${indexUrl}: ${err.message || err}`]}));
};

/**
 * @param {object} manifest - a board manifest
 * @returns {?{index: string, mode: string}} the manifest's `packs` normalised, null when it has none
 */
const boardPacksSpec = manifest => {
    const packs = manifest && manifest.packs;
    if (!packs) return null;
    if (typeof packs === 'string') return {index: packs, mode: 'complement'};
    return {index: packs.index, mode: packs.mode || 'complement'};
};

/**
 * Register one board record in the VM (a no-op when its device id is already registered).
 * @param {object} vm - the VM
 * @param {object} record - a board record as stored by board-store
 * @returns {boolean} true when the board was registered by this call
 */
const registerBoardInVM = (vm, record) => {
    if (vm.runtime.boards.has(record.deviceId)) return false;
    const entry = vm.addBoardFromManifest(record.manifest, record.blocks, record.baseUrl, record.upgrades || null);
    entry.icon = record.icon;
    entry.connectionIcon = record.connectionIcon || null;
    // the board's own packs come with it (and leave with it: unregisterBoardPacks)
    entry.packIds = (record.packs || []).map(pack => pack.id);
    (record.packs || []).forEach(pack => {
        try {
            registerPackInVM(vm, pack);
        } catch (err) {
            log.warn(`Skipping pack ${pack.id} of board ${record.deviceId}:`, err);
        }
    });
    return true;
};

/**
 * Remove the packs a board brought with it (call before `vm.removeBoard`).
 * @param {object} vm - the VM
 * @param {string} deviceId - the board's device id
 * @returns {number} how many packs were removed
 */
const unregisterBoardPacks = (vm, deviceId) => {
    const entry = vm.runtime.boards.get(deviceId);
    const ids = (entry && entry.packIds) || [];
    let removed = 0;
    ids.forEach(id => {
        try {
            if (vm.removeBlockPack(id)) removed++;
        } catch (err) {
            log.warn(`Could not remove pack ${id} of board ${deviceId}:`, err);
        }
    });
    return removed;
};

/**
 * Register every cached board in the VM. Boards that no longer validate or clash with a bundled device id are
 * skipped with a warning. Safe to call more than once.
 * @param {object} vm - the VM
 * @returns {Promise<Array<object>>} the cached records that are registered
 */
const registerCachedBoards = vm => listCachedBoards().then(records => records.filter(record => {
    try {
        registerBoardInVM(vm, record);
        return true;
    } catch (err) {
        log.warn(`Skipping cached board ${record.deviceId}:`, err);
        return false;
    }
}));

export {
    BoardLoadError,
    boardPacksSpec,
    fetchBoardFromUrl,
    fetchBoardPacks,
    registerBoardInVM,
    registerCachedBoards,
    unregisterBoardPacks
};
