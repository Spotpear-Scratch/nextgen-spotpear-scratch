/**
 * OpenBlock / SpotPear block definitions that scratch-blocks 2.x does not ship.
 *
 * A board's own blocks come from the VM's getInfo() and are defined by containers/blocks.jsx at runtime; its
 * hat blocks and the shadows its arguments need come from the board's blocks.json through
 * lib/boards/scratch-blocks.js. This module defines what is board-independent: OpenBlock's bounded number
 * shadows (so projects saved with any of them still load) and the `matrix16x16` shadow, then defines the
 * blocks of every board the VM already knows and registers the Python generator factory used by
 * lib/code-generator.js.
 */
import {MATRIX16X16_DEFINITION} from '@spotpear/boards';
import {createPythonGenerator} from '@spotpear/python-generator';
import {registerPythonGeneratorFactory} from './code-generator';
import {defineRegisteredBoardsScratchBlocks, defineScratchBlockDefinitions} from './boards/scratch-blocks';
import {installPackSupport} from './packs/pack-support';

let defined = false;

/**
 * Define the SpotPear-specific blocks on a ScratchBlocks instance (idempotent).
 * @param {object} ScratchBlocks - scratch-blocks module (Blockly core re-exported)
 * @param {object} [vm] - the VM whose registered boards get their hats and shadows defined
 */
const defineSpotPearBlocks = (ScratchBlocks, vm = null) => {
    if (defined) return;
    defined = true;

    // OpenBlock's bounded number shadows (blocks_vertical/stdint.js used a slider field; scratch-blocks 2's
    // number field enforces the same min/max/precision). The VM maps ArgumentType.UINT8_NUMBER etc. to these.
    const boundedNumbers = [
        ['math_int8_number', -127, 127, 1],
        ['math_uint8_number', 0, 255, 1],
        ['math_int9_number', -255, 255, 1],
        ['math_uint10_number', 0, 1023, 1],
        ['math_int11_number', -1023, 1023, 1],
        ['math_uint16_number', 0, 65535, 1],
        ['math_int0to100_number', 0, 100, 1],
        ['math_0to100_number', 0, 100, 1],
        ['math_intn100to100_number', -100, 100, 1],
        ['math_n100to100_number', -100, 100, 1]
    ];
    boundedNumbers.forEach(([type, min, max, precision]) => {
        ScratchBlocks.Blocks[type] = {
            init () {
                this.jsonInit({
                    message0: '%1',
                    args0: [{
                        type: 'field_number',
                        name: 'NUM',
                        value: '0',
                        min,
                        max,
                        precision
                    }],
                    output: 'Number',
                    outputShape: ScratchBlocks.OUTPUT_SHAPE_ROUND,
                    extensions: ['colours_textfield']
                });
            }
        };
    });

    // The 16x16 matrix shadow is defined regardless of the board so older projects that use it keep loading.
    defineScratchBlockDefinitions(ScratchBlocks, [MATRIX16X16_DEFINITION]);
    if (vm) {
        defineRegisteredBoardsScratchBlocks(ScratchBlocks, vm);
        // Block packs: the VM's resolver, hats/shadows of packs as they are added, the remembered packs.
        installPackSupport(ScratchBlocks, vm);
    }

    // Python generation runs on scratch-blocks' bundled Blockly core; boards are added as they are selected.
    registerPythonGeneratorFactory(SB => createPythonGenerator({Blockly: SB, boards: []}));
};

export {defineSpotPearBlocks};
