/**
 * OpenBlock / SpotPear: scratch-blocks definitions that come from a board's data rather than from the VM.
 *
 * The VM's category metadata already defines a board's command/reporter/boolean blocks and menus (through
 * `EXTENSION_ADDED`, see containers/blocks.jsx). What is left is toolbox-only: the hat blocks of the Events
 * category, the bounded number shadows (`math_uint8_number`, ...) and the `matrix16x16` shadow, all produced by
 * `toScratchBlockDefinitions` of `@spotpear/boards`.
 */
import {toScratchBlockDefinitions} from '@spotpear/boards';
import {registerFieldMatrixNxN} from '../fields/field-matrix-nxn';

const definedTypes = new Set();
let fieldRegistered = false;

/**
 * Define block definitions (`{type, json}`) on a ScratchBlocks instance. Idempotent per block type: a type is
 * defined once, so a board registered twice (startup and library open) does not redefine its blocks under a
 * live workspace.
 * @param {object} ScratchBlocks - scratch-blocks module (Blockly core re-exported)
 * @param {Array<{type: string, json: object}>} definitions - what to define
 * @param {function(string, object): object} [jsonOf] - gives the definition a block is made from, by its type and
 *     its English definition, each time one is made
 * @returns {Array<string>} the block types defined by this call
 */
const defineScratchBlockDefinitions = (ScratchBlocks, definitions, jsonOf = (type, json) => json) => {
    if (!fieldRegistered) {
        // scratch-blocks' own `field_matrix` is fixed at 5x5; the parameterised field drives matrix16x16.
        registerFieldMatrixNxN(ScratchBlocks);
        fieldRegistered = true;
    }
    const defined = [];
    definitions.forEach(({type, json}) => {
        if (definedTypes.has(type)) return;
        definedTypes.add(type);
        ScratchBlocks.Blocks[type] = {
            init () {
                this.jsonInit(jsonOf(type, json));
            }
        };
        defined.push(type);
    });
    return defined;
};

/**
 * Define a board's or a pack's hats and shadows on a ScratchBlocks instance. A hat is worded when it is made, in
 * the language the VM has then (`vm.setTextPack`; a pack's own translations first), so the palette and the
 * workspace follow a change of language.
 * @param {object} ScratchBlocks - scratch-blocks module
 * @param {object} blocks - the board's or the pack's block catalogue
 * @param {object} [vm] - the VM, for the language
 * @param {object} [pack] - the pack's registry entry, for its own translations
 * @returns {Array<string>} the block types defined by this call
 */
const defineBoardScratchBlocks = (ScratchBlocks, blocks, vm, pack) => {
    const worded = new WeakMap(); // a language's translator -> the definitions in that language, by type
    const jsonOf = (type, json) => {
        const say = vm && (pack ? vm.runtime.packs.sayFor(pack, vm.getLocale(), vm.runtime.sayText) :
            vm.runtime.sayText);
        if (!say) return json;
        if (!worded.has(say)) {
            worded.set(say, new Map(toScratchBlockDefinitions(blocks, {say}).map(made => [made.type, made.json])));
        }
        return worded.get(say).get(type) || json;
    };
    return defineScratchBlockDefinitions(ScratchBlocks, toScratchBlockDefinitions(blocks), jsonOf);
};

/**
 * Define the blocks of every board the VM knows (bundled boards at startup, cached and URL-added boards as they
 * are registered).
 * @param {object} ScratchBlocks - scratch-blocks module
 * @param {object} vm - the VM
 * @returns {Array<string>} the block types defined by this call
 */
const defineRegisteredBoardsScratchBlocks = (ScratchBlocks, vm) => {
    const defined = [];
    vm.runtime.boards.list().forEach(board => {
        defined.push(...defineBoardScratchBlocks(ScratchBlocks, board.blocks, vm));
    });
    return defined;
};

/**
 * Define the blocks of one registered board, by device id (used when the VM reports a device was loaded).
 * @param {object} ScratchBlocks - scratch-blocks module
 * @param {object} vm - the VM
 * @param {string} deviceId - the loaded device
 * @returns {Array<string>} the block types defined by this call
 */
const defineDeviceScratchBlocks = (ScratchBlocks, vm, deviceId) => {
    const board = vm.runtime.boards.get(vm.runtime.analysisRealDeviceId(deviceId));
    if (!board) return [];
    const defined = defineBoardScratchBlocks(ScratchBlocks, board.blocks, vm);
    // The block packs registered for the board (hats and shadows of theirs), see lib/packs.
    if (vm.runtime.packs) {
        vm.runtime.packs.forBoard(board.id).forEach(entry => {
            defined.push(...defineBoardScratchBlocks(ScratchBlocks, entry.blocks, vm, entry));
        });
    }
    return defined;
};

export {
    defineBoardScratchBlocks,
    defineDeviceScratchBlocks,
    defineRegisteredBoardsScratchBlocks,
    defineScratchBlockDefinitions
};
