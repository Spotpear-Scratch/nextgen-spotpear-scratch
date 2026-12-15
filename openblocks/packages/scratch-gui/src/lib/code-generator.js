/**
 * OpenBlock / SpotPear: code generation from the Blockly workspace.
 *
 * scratch-blocks 2.x re-exports Blockly core, so a `CodeGenerator` subclass can run on the editor's workspace.
 * The generator lives in `@spotpear/python-generator`; the blocks of a board are installed on it from the
 * board's blocks.json (`defineBoardBlocks`) the first time code is generated for that board.
 */
import {defineBoardBlocks, requireApiVersion} from '@spotpear/python-generator';
import {wiringForGenerator} from './spotpear-pin-plan';
import {DeviceType} from './device';

let pythonGenerator = null;
let factory = null;
/** Block catalogues already installed on `pythonGenerator`. */
let installedBoards = new WeakSet();
/** Pack catalogues installed, by `<packId>@<deviceId>`. */
let installedPacks = new Set();

/**
 * Register the generator factory (called once at startup, see lib/blocks.js / playground).
 * @param {function(object): object} fn - receives ScratchBlocks, returns a Blockly CodeGenerator
 */
const registerPythonGeneratorFactory = fn => {
    factory = fn;
    pythonGenerator = null;
    installedBoards = new WeakSet();
    installedPacks = new Set();
};

/**
 * @param {string} deviceType - a DeviceType value
 * @returns {string} generator language name
 */
const getGeneratorNameFromDeviceType = deviceType => {
    if (deviceType === DeviceType.arduino) {
        return 'Arduino';
    }
    return 'Python';
};

/**
 * Get (and lazily create) the Python generator bound to the given ScratchBlocks instance.
 * @param {object} ScratchBlocks - the scratch-blocks module (Blockly core re-exported)
 * @returns {object|null} a CodeGenerator with `workspaceToCode(workspace)`, or null if unavailable
 */
const getPythonGenerator = ScratchBlocks => {
    if (pythonGenerator) return pythonGenerator;
    if (factory) {
        pythonGenerator = factory(ScratchBlocks);
        if (process.env.NODE_ENV !== 'production' && typeof window !== 'undefined') {
            // Test hook (see test/playwright/spotpear-device.spec.js)
            window.__spotpearTestHooks = Object.assign(window.__spotpearTestHooks || {}, {pythonGenerator});
        }
        return pythonGenerator;
    }
    return null;
};

/**
 * Install the selected board's block handlers on the generator, once per board.
 * @param {object} generator - the Python generator
 * @param {?object} vm - the VM, whose board registry holds the board's blocks.json
 * @param {?string} deviceId - the selected device
 */
const ensureBoardBlocks = (generator, vm, deviceId) => {
    if (!vm || !deviceId || !vm.runtime || !vm.runtime.boards) return;
    const board = vm.runtime.boards.get(vm.runtime.analysisRealDeviceId(deviceId));
    if (!board) return;
    if (!installedBoards.has(board.blocks)) {
        // `require_api("<major.minor>")` opens the program only when the board's api.json has the function.
        const firmware = board.manifest.firmware || {};
        const requireApi = requireApiVersion(board.api || null, firmware.apiVersion, board.manifest.python.module);
        const options = {deviceId: board.deviceId, python: board.manifest.python, requireApi};
        defineBoardBlocks(generator, board.blocks, options);
        installedBoards.add(board.blocks);
    }
    ensurePackBlocks(generator, vm, board);
};

/**
 * Install the handlers of the block packs registered for a board (placeholders included: their blocks generate
 * a comment), once per pack and board.
 * @param {object} generator - the Python generator
 * @param {object} vm - the VM
 * @param {object} board - the board's registry entry
 */
const ensurePackBlocks = (generator, vm, board) => {
    if (!vm.runtime.packs) return;
    vm.runtime.packs.forBoard(board.id).forEach(entry => {
        const key = `${entry.id}@${board.deviceId}#${entry.hash || entry.source}`;
        if (installedPacks.has(key)) return;
        defineBoardBlocks(generator, entry.blocks, {deviceId: board.deviceId, python: board.manifest.python});
        installedPacks.add(key);
    });
};

/**
 * What tells the generator a block of another board (one a change of board left behind): it writes a `# ✗`
 * comment naming the block and its board instead of Python.
 * @param {object} vm - the VM
 * @param {?string} deviceId - the selected device
 * @returns {function(object): ?string} block -> the comment's text, or null for a block of this board
 */
const otherBoardComment = (vm, deviceId) => {
    const current = deviceId && vm.runtime.boards.get(vm.runtime.analysisRealDeviceId(deviceId));
    const here = current ? current.manifest.name : 'this board';
    return block => {
        const other = vm.otherBoardOf(block.type);
        return other ? `${block.type}: not on the ${here}, it is a block of the ${other.manifest.name}` : null;
    };
};

/**
 * Generate code for the workspace of the current device.
 * @param {object} ScratchBlocks - scratch-blocks module
 * @param {object} workspace - Blockly workspace
 * @param {string} deviceType - DeviceType value
 * @param {?object} [vm] - the VM (to look up the board's blocks.json)
 * @param {?string} [deviceId] - the selected device id
 * @returns {string} generated source, or an explanatory comment if no generator is available
 */
const workspaceToCode = (ScratchBlocks, workspace, deviceType, vm = null, deviceId = null) => {
    const name = getGeneratorNameFromDeviceType(deviceType);
    if (name === 'Python') {
        const gen = getPythonGenerator(ScratchBlocks);
        if (gen) {
            ensureBoardBlocks(gen, vm, deviceId);
            // The wiring diagram: the pin behind every part a block names, the buses the wires imply.
            gen.wiring = vm ? wiringForGenerator(workspace, vm) : null;
            gen.otherBoard = vm ? otherBoardComment(vm, deviceId) : null;
            return gen.workspaceToCode(workspace);
        }
        return '# Python generator not available in this build\n';
    }
    return `# no generator for ${name}\n`;
};

export {
    ensureBoardBlocks,
    ensurePackBlocks,
    getGeneratorNameFromDeviceType,
    getPythonGenerator,
    registerPythonGeneratorFactory,
    workspaceToCode
};
