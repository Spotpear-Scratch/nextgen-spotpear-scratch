/**
 * OpenBlock / SpotPear: the capability check of the runtime (docs/design-packs-and-capabilities.md section 5,
 * TODO 40 and 41). The pure merge lives in `@spotpear/boards` (`checkCapabilities`); this class gathers its
 * inputs from the runtime (the loaded board, the registered packs, the connect-policy result of the serial link,
 * the last live probe), caches the report per board build, recomputes it on pack add / remove, connect,
 * disconnect and refresh, and emits `CAPABILITY_UPDATE` with the report. Block drop and project load are
 * lookups (`report`, `stateOf`, `tooltipFor`); the upload gate (`uploadBlock`) is a lookup too.
 */
const {
    blockTooltip, boardOfOpcode, boardVariant, checkCapabilities, markOtherBoards, missingOpcodes, withCapabilityFields
} = require('@spotpear/boards');
const log = require('../util/log');

/**
 * The probe request builder lives in device-link (next to `probePeripherals`); loaded on first use so this module
 * loads without the serial stack.
 * @param {Array.<object>} peripherals - the packs' peripheral entries
 * @param {?object} buses - the manifest's `buses`
 * @returns {?object} the probe request, or null when nothing can be probed
 */
const buildProbeRequest = (peripherals, buses) =>
    require('@spotpear/device-link').buildProbeRequest(peripherals, buses);

/** Compatibility states in which nothing can be uploaded (docs section 3). */
const BLOCKING_STATES = ['no-firmware', 'unknown-build', 'incompatible'];

/** A pack block that reaches C++ whose native modules were not built (README.MakeCode.md). */
const NATIVE_NOT_BUILT = 'Needs the SpotPear micro:bit firmware (V2): this block runs the extension\'s C++, which ' +
    'was not built. Install the firmware, connect the board, then import the extension again.';

/** A pack block that reaches a native module whose C++ did not compile when the extension was imported. */
const NATIVE_BUILD_FAILED = 'This block runs the extension\'s C++, which did not compile when the extension was ' +
    'imported (the import report has the compiler\'s messages): it cannot run.';

/**
 * @param {object} entry - a pack registry entry
 * @param {?string} boardId - a board id
 * @returns {object} the pack's `targets` entry for the board, `{}` when it has none
 */
const targetOf = (entry, boardId) => (entry.pack && entry.pack.targets && entry.pack.targets[boardId]) || {};

/**
 * The native modules of a pack link against one firmware's function table: a board whose banner says another
 * `SpotPear ABI` (or none; `SpotPear ESP ABI` for the modules built for an ESP32 board) cannot run the blocks that
 * reach them. Known without a board when nothing was built,
 * and once a board is connected otherwise.
 * @param {object} report - the capability report
 * @param {string} deviceId - the loaded board's device id (pack opcodes are `<deviceId>_<category>_<opcode>`)
 * @param {Array.<object>} packs - the board's pack registry entries
 * @param {?object} compatibility - the connected board's connect-policy result (`machine`)
 * @param {?string} boardId - the loaded board's id: a board the pack has a driver of its own for is left alone
 * @returns {object} the report, those blocks `missing` with a reason of kind `firmware`
 */
const markNativeBlocks = (report, deviceId, packs, compatibility, boardId) => {
    let blocks = null;
    const match = compatibility ? /SpotPear ABI (\d+)/.exec(compatibility.machine || '') : null;
    const boardAbi = match ? parseInt(match[1], 10) : null;
    const espMatch = compatibility ? /SpotPear ESP ABI (\d+)/.exec(compatibility.machine || '') : null;
    const boardEspAbi = espMatch ? parseInt(espMatch[1], 10) : null;
    for (const entry of packs) {
        if (!entry.nativeBlocks || !entry.nativeBlocks.length) continue;
        let abi;
        let text = null;
        let unbuilt = [];
        if (targetOf(entry, boardId).driver) {
            // A board with a driver of its own (an ESP32 board) runs the modules built for it, if any (without,
            // its target lists the blocks as not on the board), on a firmware with the ESP32 runtime.
            const natives = (entry.natives || []).filter(native => native.board === boardId);
            if (!natives.length) continue;
            abi = natives[0].abi;
            if (compatibility && boardEspAbi !== abi) {
                text = 'Needs a SpotPear firmware with the ESP32 runtime for MakeCode C++ (SpotPear ESP ABI ' +
                    `${abi}): this block runs the extension's C++.`;
            }
        } else {
            const natives = (entry.natives || []).filter(native => !native.board);
            abi = natives.length ? natives[0].abi : null;
            if (abi === null) text = NATIVE_NOT_BUILT;
            else if (compatibility && boardAbi !== abi) {
                text = `Needs the SpotPear micro:bit firmware (V2, SpotPear ABI ${abi}): this block runs the ` +
                    'extension\'s C++.';
            }
            // The blocks of the modules that did not compile, when others did.
            unbuilt = abi === null ? [] : (entry.unbuiltBlocks || []);
        }
        if (!text && !unbuilt.length) continue;
        blocks = blocks || Object.assign({}, report.blocks);
        // A category's blocks are `<deviceId>_<category>_<opcode>`; a pack's event hats keep their own opcode
        // (`event_mcpybit_irCallBack`), as `markTargetBlocks` reads them.
        const keys = [];
        for (const category of entry.blocks.categories) {
            for (const opcode of entry.nativeBlocks) keys.push([`${deviceId}_${category.id}_${opcode}`, opcode]);
        }
        for (const hat of entry.blocks.hats || []) {
            if (entry.nativeBlocks.includes(hat.opcode)) keys.push([hat.opcode, hat.opcode]);
        }
        for (const [full, opcode] of keys) {
            const reason = unbuilt.includes(opcode) ? NATIVE_BUILD_FAILED : text;
            if (!reason) continue;
            if (!blocks[full]) continue;
            blocks[full] = Object.assign({}, blocks[full], {
                state: 'missing',
                reasons: [{kind: 'firmware', text: reason}].concat(blocks[full].reasons || [])
            });
        }
    }
    return blocks ? Object.assign({}, report, {blocks}) : report;
};

/**
 * The blocks a pack's `targets` says do not work on the board (an imported MakeCode extension on an ESP32 board:
 * the blocks that need the micro:bit's own pins, LEDs or sensors, or the extension's C++).
 * @param {object} report - the capability report
 * @param {string} deviceId - the loaded board's device id
 * @param {string} boardId - the loaded board's id
 * @param {Array.<object>} packs - the board's pack registry entries
 * @returns {object} the report, those blocks `missing` with a reason of kind `board`
 */
const markTargetBlocks = (report, deviceId, boardId, packs) => {
    let blocks = null;
    for (const entry of packs) {
        const unavailable = targetOf(entry, boardId).unavailable;
        if (!unavailable) continue;
        const keys = [];
        for (const category of entry.blocks.categories) {
            for (const opcode of Object.keys(unavailable)) keys.push([`${deviceId}_${category.id}_${opcode}`, opcode]);
        }
        for (const hat of entry.blocks.hats || []) {
            if (unavailable[hat.opcode]) keys.push([hat.opcode, hat.opcode]);
        }
        for (const [full, opcode] of keys) {
            if (!report.blocks[full]) continue;
            blocks = blocks || Object.assign({}, report.blocks);
            blocks[full] = Object.assign({}, blocks[full], {
                state: 'missing',
                reasons: [{kind: 'board', text: `Not on this board: ${unavailable[opcode]}`}]
                    .concat(blocks[full].reasons || [])
            });
        }
    }
    return blocks ? Object.assign({}, report, {blocks}) : report;
};

class CapabilityChecker {
    /**
     * @param {Runtime} runtime - the runtime whose board, packs and peripheral are checked
     */
    constructor (runtime) {
        this.runtime = runtime;
        /** @type {?object} the last report (`@spotpear/boards` `CapabilityReport`) */
        this.report = null;
        /** @type {?object} the connect-policy result of the connected board (`classifyBoard`), null when none */
        this.compatibility = null;
        /** @type {?{request: object, result: object, at: number}} the last live probe */
        this.probe = null;
        /** @type {boolean} whether a live check is running (the GUI shows a spinner) */
        this.checking = false;
        this._cacheKey = null;
        this._listen();
    }

    _listen () {
        const Runtime = this.runtime.constructor;
        const recompute = () => this.check().catch(err => log.warn('capability check failed', err));
        this.runtime.on(Runtime.PACK_ADDED, recompute);
        this.runtime.on(Runtime.PACK_REMOVED, recompute);
        this.runtime.on(Runtime.DEVICE_EXTENSION_ADDED, recompute);
        this.runtime.on(Runtime.DEVICE_EXTENSION_REMOVED, () => {
            this.compatibility = null;
            this.probe = null;
            recompute();
        });
        this.runtime.on(Runtime.BOARD_COMPATIBILITY, info => {
            this.compatibility = info;
            this.probe = null;
            recompute();
        });
        this.runtime.on(Runtime.PERIPHERAL_DISCONNECTED, () => {
            if (!this.compatibility && !this.probe) return;
            this.compatibility = null;
            this.probe = null;
            recompute();
        });
    }

    /**
     * The loaded board's registry entry, if any.
     * @returns {?object} `{id, deviceId, manifest, blocks, api, ...}`
     */
    board () {
        const {deviceId} = this.runtime.getDevice();
        if (!deviceId || !this.runtime.boards) return null;
        return this.runtime.boards.get(this.runtime.analysisRealDeviceId(deviceId)) || null;
    }

    /**
     * The packs registered for the loaded board, as the check takes them.
     * @param {object} board - the board registry entry
     * @returns {Array.<object>} `CapabilityPack` entries
     */
    _packsFor (board) {
        if (!this.runtime.packs) return [];
        return this.runtime.packs.forBoard(board.id).map(entry => ({
            id: entry.id,
            pack: entry.pack,
            blocks: entry.blocks,
            driver: entry.driver,
            url: entry.url,
            hash: entry.hash,
            natives: entry.natives || [],
            placeholder: entry.placeholder ? {reason: entry.placeholder.reason} : null
        }));
    }

    /**
     * The connected board's peripheral, when the link is up and the board answered a compatible REPL.
     * @returns {?object} the peripheral (`probe(request)`), or null
     */
    _connectedPeripheral () {
        const {deviceId} = this.runtime.getDevice();
        if (!deviceId) return null;
        const realId = this.runtime.analysisRealDeviceId(deviceId);
        const peripheral = this.runtime.peripheralExtensions[realId];
        if (!peripheral || !peripheral.isConnected || !peripheral.isConnected()) return null;
        if (!this.compatibility || BLOCKING_STATES.includes(this.compatibility.state)) return null;
        return peripheral;
    }

    /**
     * Run the check. `{live: true}` also sends `spotpear_board.probe(request)` to the connected board (the
     * request is built from the registered packs' peripherals and the manifest's `buses`); without a connected
     * board the live part is skipped and the static merge alone is reported.
     * @param {object} [options] - `live`
     * @returns {Promise<object>} the report
     */
    async check (options = {}) {
        const board = this.board();
        if (options.live && board) {
            const peripheral = this._connectedPeripheral();
            const peripherals = this._packsFor(board)
                .filter(entry => !entry.placeholder)
                .flatMap(entry => entry.pack.peripherals || []);
            const request = buildProbeRequest(peripherals, board.manifest.buses || null);
            if (peripheral && request) {
                this.checking = true;
                this.runtime.emit(this.runtime.constructor.CAPABILITY_CHECKING, {live: true});
                try {
                    const result = await peripheral.probe(request);
                    this.probe = {request, result, at: Date.now()};
                } catch (err) {
                    log.warn('peripheral probe failed', err);
                    this.probe = {request, result: {error: err.message || String(err)}, at: Date.now()};
                } finally {
                    this.checking = false;
                }
            }
            this._cacheKey = null;
        }
        return this._compute(board);
    }

    _compute (board) {
        const packs = board ? this._packsFor(board) : [];
        const key = JSON.stringify([
            board ? [board.id, board.variant] : null,
            this.compatibility ? [this.compatibility.state, this.compatibility.boardApi,
                this.compatibility.firmwareVersion, this.compatibility.machine] : null,
            packs.map(entry => [entry.id, entry.hash, entry.placeholder ? entry.placeholder.reason : null,
                entry.natives.map(native => [native.abi, native.board || null])]),
            this.probe ? this.probe.at : null,
            this.runtime.boards ? this.runtime.boards.list().map(entry => entry.deviceId) : []
        ]);
        if (this.report && key === this._cacheKey) return this.report;
        const live = this.compatibility ? {
            apiState: this.compatibility.state,
            api: this.compatibility.api || null,
            features: this.compatibility.features || null,
            firmwareVersion: this.compatibility.firmwareVersion || null,
            expectedVersion: this.compatibility.expectedVersion || null,
            probe: this.probe ? {result: this.probe.result, at: this.probe.at} : null
        } : null;
        this.report = checkCapabilities({
            board: board ? {
                id: board.id,
                deviceId: board.deviceId,
                name: board.manifest.name,
                manifest: board.manifest,
                blocks: board.blocks,
                api: board.api || null,
                variant: board.variant ? {
                    name: boardVariant(board.written, board.variant).name,
                    fullApi: board.writtenApi || null
                } : void 0
            } : null,
            packs,
            live
        });
        // A project that changed board keeps the blocks that do not exist on the new one: they cannot run here
        // (docs/design-board-switch.md decision 3).
        if (board && this.runtime.boards) {
            const others = this.runtime.boards.list()
                .filter(entry => entry.deviceId !== board.deviceId)
                .map(entry => ({
                    id: entry.id,
                    deviceId: entry.deviceId,
                    name: entry.manifest.name,
                    blocks: entry.blocks
                }));
            this.report = markOtherBoards(this.report, board.manifest.name, others);
        }
        if (board && this.runtime.packs) {
            const boardPacks = this.runtime.packs.forBoard(board.id);
            this.report = markNativeBlocks(this.report, board.deviceId, boardPacks, this.compatibility, board.id);
            this.report = markTargetBlocks(this.report, board.deviceId, board.id, boardPacks);
        }
        this._cacheKey = key;
        this.runtime.emit(this.runtime.constructor.CAPABILITY_UPDATE, this.report);
        return this.report;
    }

    /**
     * The state of a block (a lookup).
     * @param {string} opcode - the full opcode (`spotpear_pin_setDigitalOutput`) or hat opcode
     * @returns {string} `ok`, `unknown` or `missing`
     */
    stateOf (opcode) {
        const block = this.report && this.report.blocks[opcode];
        return block ? block.state : 'unknown';
    }

    /**
     * The tooltip of a block, computed from the last report (a lookup, run on hover), in the app's language.
     * @param {string} opcode - the full opcode
     * @returns {string} the text, or a short note when the block is not in the report
     */
    tooltipFor (opcode) {
        const say = this.runtime.sayText || (text => text);
        return blockTooltip(this.report, opcode, say) || say('Not checked yet: select a board.');
    }

    /**
     * Annotate device category metadata with the capability slot the badge reads (`capability: {state,
     * requirements}`) and the hover tooltip; a string tooltip already present (pack placeholders) is kept.
     * @param {Array.<object>} categories - `getInfo()` entries (modified in place)
     * @param {string} deviceId - the device id prefixing the opcodes
     * @returns {Array.<object>} the same entries
     */
    annotate (categories, deviceId) {
        // The device's getInfo() runs before any event: compute the static report so the first definition of
        // the blocks already carries the right badge (the cache makes this free afterwards).
        const board = this.board();
        if (board && board.deviceId === deviceId && (!this.report || !this.report.board ||
            this.report.board.deviceId !== deviceId)) {
            this._compute(board);
        }
        categories.forEach(category => {
            category.blocks.forEach(block => {
                if (block === '---') return;
                const opcode = `${deviceId}_${category.id}_${block.opcode}`;
                const known = this.report && this.report.blocks[opcode];
                const state = known ? known.state : (block.capability && block.capability.state) || 'unknown';
                const requirements = known ? known.requirements : (block.capability &&
                    block.capability.requirements) || [];
                block.capability = Object.assign({}, block.capability, {state, requirements});
                if (typeof block.tooltip !== 'string') block.tooltip = () => this.tooltipFor(opcode);
            });
        });
        return categories;
    }

    /**
     * The opcodes the project's targets use (every block of every target).
     * @returns {Array.<string>} opcodes, without duplicates
     */
    usedOpcodes () {
        const out = new Set();
        this.runtime.targets.forEach(target => {
            const blocks = target.blocks && target.blocks._blocks;
            if (!blocks) return;
            Object.values(blocks).forEach(block => {
                if (block && !block.shadow && typeof block.opcode === 'string') out.add(block.opcode);
            });
        });
        return Array.from(out);
    }

    /**
     * The upload gate (docs section 5): upload is blocked by a board that cannot take a program (no MicroPython,
     * no compatible API, API major behind) and by ✗ blocks the project uses.
     * @returns {{blocked: boolean, reasons: Array.<string>, opcodes: Array.<string>}} why, and which blocks
     */
    uploadBlock () {
        const reasons = [];
        if (this.compatibility && BLOCKING_STATES.includes(this.compatibility.state)) {
            reasons.push(this.compatibility.reason);
        }
        const opcodes = missingOpcodes(this.report, this.usedOpcodes());
        if (opcodes.length) {
            const names = opcodes.map(opcode => this._blockName(opcode)).join(', ');
            const plural = opcodes.length === 1 ? '' : 's';
            reasons.push(`The program uses ${opcodes.length} block${plural} that cannot run on this board: ${names}`);
        }
        return {blocked: reasons.length > 0, reasons, opcodes};
    }

    _blockName (opcode) {
        // The board in use's blocks, and those of another board a project kept after a change of board.
        const ids = this.runtime.boards ? this.runtime.boards.list().map(entry => entry.deviceId) : [];
        const deviceId = boardOfOpcode(opcode, ids);
        if (deviceId && opcode.startsWith(`${deviceId}_`)) {
            return opcode.slice(deviceId.length + 1).replace('_', ': ');
        }
        return opcode;
    }
}

/**
 * The runtime's hook for `_convertBlockForScratchBlocks`: prepend the badge (and requirement glyphs) to a block
 * definition that carries a capability slot.
 * @param {object} blockJSON - the scratch-blocks JSON under construction
 * @param {object} blockInfo - the block metadata (`capability: {state, requirements}`)
 * @returns {object} blockJSON
 */
const withBlockBadge = (blockJSON, blockInfo) => {
    const capability = blockInfo.capability;
    if (!capability) return blockJSON;
    return withCapabilityFields(blockJSON, capability.state || 'unknown', capability.requirements || []);
};

module.exports = CapabilityChecker;
module.exports.withBlockBadge = withBlockBadge;
module.exports.BLOCKING_STATES = BLOCKING_STATES;
module.exports.markNativeBlocks = markNativeBlocks;
module.exports.markTargetBlocks = markTargetBlocks;
module.exports.NATIVE_NOT_BUILT = NATIVE_NOT_BUILT;
module.exports.NATIVE_BUILD_FAILED = NATIVE_BUILD_FAILED;
