const path = require('path');
const test = require('tap').test;
const makeTestStorage = require('../fixtures/make-test-storage');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;
const VirtualMachine = require('../../src/virtual-machine');
const Runtime = require('../../src/engine/runtime');

/**
 * Changing the board of a project (docs/design-board-switch.md): a C3 program and diagram, switched to the
 * micro:bit and back.
 */

const defaultProject = path.resolve(__dirname, '../fixtures/default.sb3');

const DIAGRAM = {
    version: 1,
    parts: [
        {id: 'board', part: 'spotpear-c3-minitv-144', name: 'SpotPear C3-1.44', x: 4, y: 3},
        {id: 'servo1', part: 'servo', name: 'Servo 1', x: 30, y: 3}
    ],
    wires: [
        {id: 'w1', from: 'board:IO6', to: 'servo1:SIG'},
        {id: 'w2', from: 'board:5V', to: 'servo1:V+'},
        {id: 'w3', from: 'board:GND', to: 'servo1:GND'}
    ]
};

/**
 * The C3 program: when the board starts, set IO6 high, send a wireless message, print.
 * @param {object} target - the stage
 */
const addProgram = target => {
    const blocks = target.blocks;
    const add = block => blocks.createBlock(Object.assign({
        next: null, parent: null, inputs: {}, fields: {}, shadow: false, topLevel: false
    }, block));
    add({id: 'hat', opcode: 'event_whenspotpearbegin', next: 'pin', topLevel: true, x: 0, y: 0});
    add({
        id: 'pin',
        opcode: 'spotpear_pin_setDigitalOutput',
        parent: 'hat',
        next: 'radio',
        inputs: {
            PIN: {name: 'PIN', block: 'pinMenu', shadow: 'pinMenu'},
            LEVEL: {name: 'LEVEL', block: 'levelMenu', shadow: 'levelMenu'}
        }
    });
    add({
        id: 'pinMenu',
        opcode: 'spotpear_pin_menu_pins',
        parent: 'pin',
        shadow: true,
        fields: {pins: {name: 'pins', value: '2'}} // IO6
    });
    add({
        id: 'levelMenu',
        opcode: 'spotpear_pin_menu_level',
        parent: 'pin',
        shadow: true,
        fields: {level: {name: 'level', value: '1'}}
    });
    add({
        id: 'radio',
        opcode: 'spotpear_wireless_sendWirelessMessage',
        parent: 'pin',
        next: 'print',
        inputs: {TEXT: {name: 'TEXT', block: 'radioText', shadow: 'radioText'}}
    });
    add({id: 'radioText', opcode: 'text', parent: 'radio', shadow: true, fields: {TEXT: {name: 'TEXT', value: 'hi'}}});
    add({
        id: 'print',
        opcode: 'spotpear_console_consolePrint',
        parent: 'radio',
        inputs: {TEXT: {name: 'TEXT', block: 'printText', shadow: 'printText'}}
    });
    add({id: 'printText', opcode: 'text', parent: 'print', shadow: true, fields: {TEXT: {name: 'TEXT', value: 'ok'}}});
};

const c3Project = async () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(readFileToBuffer(defaultProject));
    const loaded = new Promise(resolve => vm.runtime.once(Runtime.DEVICE_EXTENSION_ADDED, resolve));
    await vm.extensionManager.loadDeviceURL('spotpear');
    await loaded;
    addProgram(vm.runtime.getTargetForStage());
    vm.setWiring(DIAGRAM);
    return vm;
};

const blocksOf = vm => vm.runtime.getTargetForStage().blocks._blocks;

test('switchBoard to the 1.28 BOX: shared blocks move, pins follow wires, the rest blocks upload', async t => {
    const vm = await c3Project();
    const wiringEvents = [];
    vm.on(Runtime.WIRING_LOADED, diagram => wiringEvents.push(diagram));
    const switched = [];
    vm.on('BOARD_SWITCHED', event => switched.push(event));
    const summary = await vm.switchBoard({deviceId: 'spotpears3box'});
    t.same(switched, [summary], 'the GUI is told what happened');

    t.equal(vm.runtime.getDevice().deviceId, 'spotpears3box');
    const blocks = blocksOf(vm);
    t.equal(blocks.hat.opcode, 'event_whenspotpears3boxbegin', 'the start hat moves');
    t.equal(blocks.pin.opcode, 'spotpears3box_pin_setDigitalOutput', 'common:pin is the same on both');
    t.equal(blocks.pinMenu.opcode, 'spotpears3box_pin_menu_pins');
    t.equal(blocks.levelMenu.opcode, 'spotpears3box_pin_menu_level');
    t.equal(blocks.pinMenu.fields.pins.value, '1', 'IO6 went to P14 with its wire');
    t.equal(blocks.print.opcode, 'spotpears3box_console_consolePrint');
    t.equal(blocks.radio.opcode, 'spotpear_wireless_sendWirelessMessage', 'the BOX has no radio: it stays');
    t.equal(blocks.radioText.opcode, 'text');

    t.same(summary.from, {id: 'spotpear-c3-minitv-144', name: 'SpotPear C3-1.44'});
    t.same(summary.to, {id: 'spotpear-s3-lcd-128-box', name: 'SpotPear S3-1.28 LCD BOX'});
    t.equal(summary.blocks.moved, 3);
    t.same(summary.blocks.notMoved, [{text: 'send wireless message [TEXT]', count: 1}]);
    t.same(summary.pins, []);
    t.same(summary.wires.moved.map(w => [w.part, w.pin, w.from, w.to]).sort(), [
        ['Servo 1', 'GND', 'GND', 'GND'],
        ['Servo 1', 'SIG', 'IO6', 'P14'],
        ['Servo 1', 'V+', '5V', 'VIN']
    ]);
    t.same(summary.wires.unattached, []);
    t.equal(vm.runtime.wiring.parts[0].part, 'spotpear-s3-lcd-128-box');
    t.equal(wiringEvents.length, 1, 'the GUI is handed the new diagram');

    const gate = vm.runtime.capabilities.uploadBlock();
    t.ok(gate.blocked);
    t.same(gate.opcodes, ['spotpear_wireless_sendWirelessMessage']);
    t.match(vm.runtime.capabilities.tooltipFor('spotpear_wireless_sendWirelessMessage'),
        /Not on the SpotPear S3-1.28 LCD BOX: this block is from the SpotPear C3-1.44/);
    t.end();
});

test('switchBoard to the micro:bit: only exact blocks move, a pad without a match leaves a pin unattached', async t => {
    const vm = await c3Project();
    const summary = await vm.switchBoard({deviceId: 'bbcmicrobit'});
    const blocks = blocksOf(vm);
    t.equal(blocks.hat.opcode, 'event_whenbbcmicrobitbegin');
    t.equal(blocks.print.opcode, 'bbcmicrobit_console_consolePrint');
    t.equal(blocks.pin.opcode, 'spotpear_pin_setDigitalOutput', 'the micro:bit writes other Python for it');
    t.equal(blocks.pinMenu.opcode, 'spotpear_pin_menu_pins', 'its shadow stays with it');
    t.equal(blocks.pinMenu.fields.pins.value, '2');
    t.equal(summary.blocks.moved, 2);
    t.same(summary.blocks.notMoved, [
        {text: 'set digital pin [PIN] out [LEVEL]', count: 1},
        {text: 'send wireless message [TEXT]', count: 1}
    ]);
    t.same(summary.wires.moved.map(w => [w.pin, w.from, w.to]).sort(), [['GND', 'GND', 'GND'], ['SIG', 'IO6', 'P0']]);
    t.same(summary.wires.unattached, [{part: 'Servo 1', pin: 'V+', was: '5V'}]);
    t.same(vm.runtime.wiring.unattached, [{pin: 'servo1:V+', was: '5V', board: 'SpotPear C3-1.44'}]);
    t.same(vm.runtime.capabilities.uploadBlock().opcodes.sort(),
        ['spotpear_pin_setDigitalOutput', 'spotpear_wireless_sendWirelessMessage']);
    t.end();
});

test('undoBoardSwitch puts the board, the blocks and the diagram back as they were', async t => {
    const vm = await c3Project();
    const before = JSON.parse(JSON.stringify(blocksOf(vm)));
    const diagram = vm.runtime.wiring;
    await vm.switchBoard({deviceId: 'bbcmicrobit'});
    t.equal(await vm.undoBoardSwitch(), true);
    t.equal(vm.runtime.getDevice().deviceId, 'spotpear');
    t.same(JSON.parse(JSON.stringify(blocksOf(vm))), before);
    t.equal(vm.runtime.wiring, diagram);
    t.equal(await vm.undoBoardSwitch(), false, 'once only');
    t.notOk(vm.runtime.capabilities.uploadBlock().blocked);
    t.end();
});

test('forgetBoardSwitch keeps the switch; nothing to undo', async t => {
    const vm = await c3Project();
    await vm.switchBoard({deviceId: 'bbcmicrobit'});
    vm.forgetBoardSwitch();
    t.equal(await vm.undoBoardSwitch(), false);
    t.equal(vm.runtime.getDevice().deviceId, 'bbcmicrobit');
    t.end();
});

test('a project without the old board\'s blocks or wires is simply switched', async t => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(readFileToBuffer(defaultProject));
    await vm.extensionManager.loadDeviceURL('spotpear');
    t.equal(await vm.switchBoard({deviceId: 'bbcmicrobit'}), null);
    t.equal(vm.runtime.getDevice().deviceId, 'bbcmicrobit');
    t.end();
});

test('saved after the switch: the kept blocks are no extension, the project opens, they can be drawn', async t => {
    const vm = await c3Project();
    await vm.switchBoard({deviceId: 'bbcmicrobit'});
    const json = JSON.parse(vm.toJSON());
    t.notOk((json.extensions || []).includes('spotpear'));
    t.same(json.spotpear.wiring.unattached, [{pin: 'servo1:V+', was: '5V', board: 'SpotPear C3-1.44'}]);

    const other = new VirtualMachine();
    other.attachStorage(makeTestStorage());
    await other.loadProject(JSON.stringify(json));
    t.equal(other.runtime.getDevice().deviceId, 'bbcmicrobit');
    t.equal(blocksOf(other).radio.opcode, 'spotpear_wireless_sendWirelessMessage');
    t.same(other.runtime.wiring.unattached, json.spotpear.wiring.unattached);

    const boards = other.otherBoardsInProject();
    t.same(boards.map(b => b.deviceId), ['spotpear']);
    const types = boards[0].categories.flatMap(c => c.blocks.map(b => b.json && b.json.type));
    t.ok(types.includes('spotpear_wireless_sendWirelessMessage'), 'the C3 block is defined for drawing');
    t.notOk(other.runtime._primitives.spotpear_wireless_sendWirelessMessage, 'and registered nowhere');
    t.equal(other.runtime.getDevice().deviceId, 'bbcmicrobit', 'the loaded board is untouched');
    t.equal(other.otherBoardOf('spotpear_wireless_sendWirelessMessage').deviceId, 'spotpear');
    t.equal(other.otherBoardOf('bbcmicrobit_console_consolePrint'), null, 'a block of the loaded board');
    t.equal(other.otherBoardOf('event_whenflagclicked'), null, 'a block of no board');
    t.end();
});
