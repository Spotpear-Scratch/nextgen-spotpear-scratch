/**
 * OpenBlock / SpotPear: the cards of the pack library for the selected board: the bundled packs that apply to
 * it, then the packs added this session (from a URL or a project) and the placeholders of packs a project
 * recorded but that could not be loaded.
 */
import {apiSatisfies, loadBundledPacks, packAppliesToBoard, svgDataUrl} from '@spotpear/boards';

/**
 * The board the VM has loaded, if any.
 * @param {object} vm - the VM
 * @returns {?object} the board registry entry
 */
const selectedBoard = vm => {
    if (!vm || !vm.runtime || !vm.runtime.boards) return null;
    const {deviceId} = vm.runtime.getDevice();
    return deviceId ? vm.runtime.boards.get(vm.runtime.analysisRealDeviceId(deviceId)) : null;
};

const iconOf = (icon, fallback) => {
    if (!icon) return fallback;
    return icon.startsWith('<') ? svgDataUrl(icon) : icon;
};

/**
 * The capability summary of a pack on a board: what the static check knows today (API version and features);
 * the capability check of TODO 40 replaces this with its report.
 * @param {object} pack - the pack.json
 * @param {?object} board - the board registry entry
 * @returns {{state: string, reasons: Array<string>}} `ok`, `unknown` or `missing` with the reasons
 */
const staticCapability = (pack, board) => {
    const reasons = [];
    let state = 'ok';
    const requires = pack.requires || {};
    if (requires.api) {
        const apiVersion = board && board.manifest.firmware ? board.manifest.firmware.apiVersion : null;
        const satisfied = apiSatisfies(requires.api, apiVersion);
        if (satisfied === false) {
            state = 'missing';
            reasons.push(`needs API ${requires.api}, the board manifest says ${apiVersion}`);
        } else if (satisfied === null) {
            state = 'unknown';
            reasons.push(`needs API ${requires.api}; the board's API version is not known`);
        }
    }
    (requires.features || []).forEach(feature => {
        const features = board ? (board.manifest.features || []) : [];
        if (!features.includes(feature)) {
            if (state !== 'missing') state = 'unknown';
            reasons.push(`needs ${feature}, which the board does not have`);
        }
    });
    return {state, reasons};
};

/**
 * The capability of a pack from the VM's last report (docs section 5), when the check has run.
 * @param {object} vm - the VM
 * @param {string} id - the pack id
 * @returns {?{state: string, reasons: Array<string>}} null when the report does not cover the pack
 */
const reportCapability = (vm, id) => {
    const checker = vm && vm.runtime && vm.runtime.capabilities;
    const pack = checker && checker.report && checker.report.packs[id];
    return pack ? {state: pack.state, reasons: pack.reasons.map(reason => reason.text)} : null;
};

/**
 * @param {?object} board - the selected board's registry entry
 * @returns {string} the manifest's packs mode: "replace" or "complement"
 */
const boardPacksMode = board => {
    const packs = board && board.manifest && board.manifest.packs;
    return packs && typeof packs === 'object' && packs.mode === 'replace' ? 'replace' : 'complement';
};

/**
 * @param {object} vm - the VM
 * @param {string} defaultIcon - icon URL for packs without one
 * @returns {Array<object>} the cards, bundled packs first
 */
const buildPackCatalogue = (vm, defaultIcon = '') => {
    const board = selectedBoard(vm);
    const boardId = board ? board.id : null;
    const registered = vm && vm.runtime && vm.runtime.packs ? vm.runtime.packs.list() : [];
    const cards = [];
    // A board whose manifest says packs.mode "replace" offers only its own packs (design-packs-and-
    // capabilities.md "Boards from a URL" decision 1); the bundled ones stay out of its library.
    const packsMode = boardPacksMode(board);
    loadBundledPacks().forEach(bundled => {
        if (packsMode === 'replace') return;
        if (boardId && !packAppliesToBoard(bundled.pack, boardId)) return;
        const entry = registered.find(candidate => candidate.id === bundled.id) || null;
        cards.push({
            id: bundled.id,
            name: bundled.pack.name,
            description: bundled.pack.description || '',
            iconURL: iconOf(bundled.icon, defaultIcon),
            source: 'bundled',
            url: `static/packs/${bundled.id}/pack.json`,
            boards: bundled.pack.boards,
            requires: bundled.pack.requires || {},
            peripherals: bundled.pack.peripherals || [],
            added: entry !== null,
            removable: entry !== null,
            placeholder: null,
            capability: reportCapability(vm, bundled.id) || staticCapability(bundled.pack, board)
        });
    });
    registered.forEach(entry => {
        if (entry.source === 'bundled' || cards.some(card => card.id === entry.id)) return;
        if (boardId && !packAppliesToBoard(entry.pack, boardId)) return;
        cards.push({
            id: entry.id,
            name: entry.pack.name,
            description: entry.pack.description || (entry.placeholder ? entry.placeholder.reason : ''),
            iconURL: iconOf(entry.icon, defaultIcon),
            source: entry.source,
            url: entry.url,
            hash: entry.hash,
            boards: entry.pack.boards,
            requires: entry.pack.requires || {},
            peripherals: entry.pack.peripherals || [],
            added: true,
            // a pack that came with a board leaves with the board, not from this library
            removable: entry.source !== 'board',
            // imported from MakeCode by machine: nobody has checked it
            draft: entry.source === 'makecode',
            // blocks that run the extension's C++: built for a SpotPear micro:bit firmware ABI (or, `esp`, only for
            // ESP32 boards with the ESP32 runtime), or not built
            native: entry.nativeBlocks && entry.nativeBlocks.length ? {
                built: Boolean(entry.natives && entry.natives.length),
                abi: entry.natives && entry.natives.length ? entry.natives[0].abi : null,
                esp: Boolean(entry.natives && entry.natives.length && entry.natives.every(native => native.board))
            } : null,
            placeholder: entry.placeholder,
            capability: entry.placeholder ?
                {state: 'missing', reasons: [entry.placeholder.reason]} :
                (reportCapability(vm, entry.id) || staticCapability(entry.pack, board))
        });
    });
    return cards;
};

export {boardPacksMode, buildPackCatalogue, reportCapability, selectedBoard, staticCapability};
