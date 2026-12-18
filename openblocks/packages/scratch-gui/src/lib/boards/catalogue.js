/**
 * OpenBlock / SpotPear: the device library's catalogue, built from the boards registered in the VM.
 *
 * Each entry has the fields the GUI reads (`containers/blocks.jsx`, the connection modal, the menu bar): the
 * VM's device descriptor (`deviceId`, `type`, `pnpidList`, `programMode`) plus what the manifest says about the
 * board (name, vendor, description, icon, help links). `type` equals the device id: the VM prefixes category
 * ids with it, so it must match what the board's blocks were generated for.
 */
import {capabilityFeaturesOf, svgDataUrl, toHatToolboxXml} from '@spotpear/boards';
import {DeviceType} from '../device';
import {deviceExtras, unselectDevice} from '../libraries/devices/index.jsx';
import {registerCachedBoards} from './board-loader';
import {applyStoredVariants, rememberVariants} from './variants';
import {rememberBoardFirmware} from './firmware-abi';

/**
 * @param {object} board - a registry entry from `vm.runtime.boards`
 * @returns {string} an `<img src>` for the board's icon
 */
const iconUrlOf = board => {
    if (board.icon) {
        return board.icon.startsWith('<') ? svgDataUrl(board.icon) : board.icon;
    }
    return `${board.baseUrl || ''}${board.manifest.icon}`;
};

/**
 * @param {object} board - a registry entry from `vm.runtime.boards`
 * @returns {?string} an `<img src>` for the connection-modal illustration, or null to fall back to the icon
 */
const connectionIconUrlOf = board => {
    if (board.connectionIcon) {
        return board.connectionIcon.startsWith('<') ? svgDataUrl(board.connectionIcon) : board.connectionIcon;
    }
    return board.manifest.connectionIcon ? `${board.baseUrl || ''}${board.manifest.connectionIcon}` : null;
};

/** Connect-policy states as card badges (docs sections 3 and 5). */
const COMPATIBILITY_BADGES = {compatible: 'ok', older: 'unknown'};

/**
 * The badge of a board card: the connect-policy result when this board is the one connected, else nothing.
 * @param {object} board - a registry entry
 * @param {?object} vm - the VM
 * @returns {?{state: string, reasons: Array<string>}} the badge, or null
 */
const boardCapability = (board, vm) => {
    const checker = vm && vm.runtime && vm.runtime.capabilities;
    const compatibility = checker && checker.compatibility;
    if (!compatibility || !checker.report || !checker.report.board || checker.report.board.id !== board.id) return null;
    return {state: COMPATIBILITY_BADGES[compatibility.state] || 'missing', reasons: [compatibility.reason]};
};

/**
 * @param {object} board - a registry entry from `vm.runtime.boards`
 * @param {?object} packs - the pack registry (for the Events hats)
 * @param {?object} vm - the VM (for the connect-policy badge)
 * @returns {object} a device library entry
 */
const catalogueEntry = (board, packs = null, vm = null) => {
    const {manifest, blocks, deviceId} = board;
    const iconURL = iconUrlOf(board);
    const extras = deviceExtras[deviceId] || {};
    const entry = Object.assign({
        name: manifest.name,
        deviceId,
        boardId: manifest.id,
        type: deviceId === DeviceType.spotpear ? DeviceType.spotpear : deviceId,
        manufactor: manifest.vendor,
        learnMore: manifest.learnMoreUrl,
        helpLink: manifest.helpUrl,
        iconURL,
        description: manifest.description || '',
        featured: true,
        disabled: false,
        bluetoothRequired: false,
        serialportRequired: manifest.connection.transport === 'serial',
        internetConnectionRequired: false,
        defaultBaudRate: String(manifest.connection.baudRate),
        // OpenBlock / SpotPear: picking a board goes straight to the editor in offline mode; the menu bar's
        // Connect button starts the connection flow when there is hardware (docs/design-connect-flow.md)
        launchPeripheralConnectionFlow: false,
        useAutoScan: false,
        connectionIconURL: connectionIconUrlOf(board) || iconURL,
        // The modal's header slot expects a small glyph; a board folder only carries the large icon, so the
        // slot stays empty unless `deviceExtras` supplies one (otherwise the icon shows twice).
        connectionSmallIconURL: null,
        programMode: manifest.programMode.slice(),
        programLanguage: ['block', 'microPython'],
        tags: (manifest.tags || []).slice(),
        pnpidList: (manifest.connection.pnpIds || []).slice(),
        bundled: board.bundled,
        removable: !board.bundled,
        // a draft board (`manifest.status: "wip"`): selectable, but the card says it has not been tried on the board
        wip: manifest.status === 'wip',
        // Capability glyphs (the vocabulary subset of the manifest's features) and the connect-policy badge.
        features: capabilityFeaturesOf(manifest.features),
        capability: boardCapability(board, vm)
    }, extras);
    // The Events category lists the board's hats and those of the block packs registered for it; packs come and
    // go during a session, so the XML is computed when the toolbox is built rather than when the entry is.
    Object.defineProperty(entry, 'hatsXML', {
        enumerable: true,
        get: () => {
            const packHats = packs ? packs.forBoard(board.id).map(pack => toHatToolboxXml(pack.blocks)) : [];
            return [toHatToolboxXml(blocks)].concat(packHats)
                .filter(xml => xml)
                .join('\n');
        }
    });
    return entry;
};

/**
 * @param {object} vm - the VM (test stores may carry a stub without a runtime)
 * @returns {Array<object>} the registered boards, or none
 */
const registeredBoards = vm => (vm && vm.runtime && vm.runtime.boards ? vm.runtime.boards.list() : []);

/**
 * Build the catalogue from the boards the VM knows: "Unselect device" first, then bundled boards, then the ones
 * added at runtime.
 * @param {object} vm - the VM
 * @returns {Array<object>} device library entries
 */
const buildDeviceCatalogue = vm => [unselectDevice].concat(registeredBoards(vm).map(board =>
    catalogueEntry(board, vm && vm.runtime ? vm.runtime.packs : null, vm)));

/**
 * The catalogue entry of a registered board, for callers that may run before the catalogue was rebuilt.
 * @param {object} vm - the VM
 * @param {string} deviceId - a device id (vendor prefixes are stripped)
 * @returns {?object} the entry, or null when no such board is registered
 */
const findDeviceEntry = (vm, deviceId) => {
    if (!deviceId || !vm || !vm.runtime || !vm.runtime.boards) return null;
    const board = vm.runtime.boards.get(vm.runtime.analysisRealDeviceId(deviceId));
    return board ? catalogueEntry(board, vm.runtime.packs, vm) : null;
};

/**
 * Register the cached boards, then build the catalogue. Used at startup and whenever the library opens.
 * @param {object} vm - the VM
 * @returns {Promise<Array<object>>} device library entries
 */
const loadDeviceCatalogue = vm => (registeredBoards(vm).length ? registerCachedBoards(vm) : Promise.resolve([]))
    .catch(() => [])
    // The version chosen for a board with several (the micro:bit V1 or V2) is in force before anything reads it.
    .then(() => {
        rememberVariants(vm);
        // what each board's firmware says, for building the C++ of MakeCode extensions for it
        rememberBoardFirmware(vm);
        return applyStoredVariants(vm);
    })
    .catch(() => [])
    .then(() => buildDeviceCatalogue(vm));

export {
    buildDeviceCatalogue,
    catalogueEntry,
    findDeviceEntry,
    loadDeviceCatalogue
};
