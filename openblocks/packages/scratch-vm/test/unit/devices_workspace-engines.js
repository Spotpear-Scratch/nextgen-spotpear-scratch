const test = require('tap').test;
const {getBundledBoard} = require('@spotpear/boards');
const Runtime = require('../../src/engine/runtime');
const Sprite = require('../../src/sprites/sprite');
const RenderedTarget = require('../../src/sprites/rendered-target');
const {
    argumentText, planBlocksOfTarget, existingEngines, enabledEngineItems
} = require('../../src/devices/workspace-engines');

const c3 = getBundledBoard('spotpear-c3-minitv-144');
const op = opcode => `${c3.manifest.deviceId}_engines_${opcode}`;

/**
 * A runtime with one sprite holding the given blocks.
 * @param {Array.<object>} blocks - VM block records
 * @returns {{runtime: Runtime, target: RenderedTarget}} the pair
 */
const workspace = blocks => {
    const runtime = new Runtime();
    const target = new RenderedTarget(new Sprite(null, runtime), runtime);
    runtime.addTarget(target);
    runtime.setEditingTarget(target);
    blocks.forEach(block => target.blocks.createBlock(Object.assign(
        {parent: null, next: null, inputs: {}, fields: {}, shadow: false, topLevel: true}, block)));
    return {runtime, target};
};

const field = (name, value) => ({[name]: {name, value}});

test('without any block the manifest instances exist: the C3 has I2C #1 implicit and no sound output', t => {
    const {runtime, target} = workspace([]);
    t.same(existingEngines(runtime, c3.manifest, c3.blocks, target), [{protocol: 'i2c', n: 1}]);
    t.same(enabledEngineItems(runtime, c3.manifest, c3.blocks, 'i2c', target), [{text: '#1', value: '1'}]);
    t.same(enabledEngineItems(runtime, c3.manifest, c3.blocks, 'uart', target),
        [{text: 'enable UART #n first', value: ''}]);
    t.same(enabledEngineItems(runtime, c3.manifest, c3.blocks, 'audio', target),
        [{text: 'no sound output enabled', value: ''}]);
    t.same(enabledEngineItems(runtime, c3.manifest, c3.blocks, 'i2c', null), [{text: '#1', value: '1'}],
        'no target at all: the manifest only');
    t.end();
});

test('enable blocks in the editing target add their instances; consumers and shadows do not', t => {
    const {runtime, target} = workspace([
        {
            id: 'u2',
            opcode: op('enableUart'),
            fields: Object.assign(field('N', '2'), field('TX', '2'), field('RX', '5'))
        },
        {id: 'b1', opcode: op('enableBuzzer'), fields: Object.assign(field('N', '1'), field('PIN', '1'))},
        {
            id: 'i2',
            opcode: op('enableI2c'),
            inputs: {N: {name: 'N', block: 's1', shadow: 's1'}},
            fields: Object.assign(field('SDA', '2'), field('SCL', '5'))
        },
        {id: 's1', opcode: `${op('menu_i2cEngines')}`, shadow: true, topLevel: false, fields: field('i2cEngines', '2')},
        {id: 'w', opcode: op('uartWrite'), fields: field('N', '1')}
    ]);
    const engines = existingEngines(runtime, c3.manifest, c3.blocks, target);
    t.same(engines.sort((a, b) => a.protocol.localeCompare(b.protocol) || a.n - b.n), [
        {protocol: 'buzzer', n: 1}, {protocol: 'i2c', n: 1}, {protocol: 'i2c', n: 2}, {protocol: 'uart', n: 2}
    ]);
    t.same(enabledEngineItems(runtime, c3.manifest, c3.blocks, 'uart', target), [{text: '#2', value: '2'}],
        'the consumer\'s #1 does not count');
    t.same(enabledEngineItems(runtime, c3.manifest, c3.blocks, 'i2c', target),
        [{text: '#1', value: '1'}, {text: '#2', value: '2'}], 'a number chosen in a menu shadow counts');
    t.same(enabledEngineItems(runtime, c3.manifest, c3.blocks, 'audio', target),
        [{text: 'buzzer #1', value: 'buzzer:1'}]);
    t.same(enabledEngineItems(runtime, c3.manifest, c3.blocks, 'spi', target),
        [{text: 'enable SPI #n first', value: ''}]);
    t.end();
});

test('a reporter feeding the number, or a block the plan does not know, adds nothing', t => {
    const {runtime, target} = workspace([
        {id: 'u', opcode: op('enableUart'), inputs: {N: {name: 'N', block: 'r', shadow: 's'}}},
        {id: 's', opcode: op('menu_uartEngines'), shadow: true, topLevel: false, fields: field('uartEngines', '1')},
        {id: 'r', opcode: 'data_variable', topLevel: false, fields: field('VARIABLE', 'n')},
        {id: 'x', opcode: 'control_forever'}
    ]);
    const plan = planBlocksOfTarget(target, {[op('enableUart')]: {
        pins: {}, engines: {N: 'uart'}, provides: {protocol: 'uart', number: 'N'}, needs: null
    }});
    t.same(plan, [{id: 'u', type: op('enableUart'), fields: {N: null}}]);
    t.equal(argumentText(target.blocks, target.blocks.getBlock('u'), 'MISSING'), null);
    t.same(existingEngines(runtime, c3.manifest, c3.blocks, target), [{protocol: 'i2c', n: 1}]);
    t.end();
});
