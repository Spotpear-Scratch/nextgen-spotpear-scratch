const path = require('path');
const test = require('tap').test;
const makeTestStorage = require('../fixtures/make-test-storage');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;
const VirtualMachine = require('../../src/virtual-machine');
const Runtime = require('../../src/engine/runtime');
const {serializeWiring, recordedWiring} = require('../../src/devices/wiring');

const defaultProject = path.resolve(__dirname, '../fixtures/default.sb3');

const DIAGRAM = {
    version: 1,
    parts: [
        {id: 'board', part: 'spotpear-c3-minitv-144', name: 'Board', x: 0, y: 0},
        {id: 'servo1', part: 'servo', name: 'Servo 1', x: 12, y: 2, rotation: 90}
    ],
    wires: [{id: 'w1', from: 'board:IO6', to: 'servo1:SIG', color: '#f5b700'}]
};

test('recordedWiring: the diagram of a project, null when it has none or it is malformed', t => {
    t.same(recordedWiring({spotpear: {wiring: DIAGRAM}}), DIAGRAM);
    t.equal(recordedWiring({spotpear: {packs: []}}), null);
    t.equal(recordedWiring({}), null);
    t.equal(recordedWiring({spotpear: {wiring: {version: 99, parts: [], wires: []}}}), null);
    t.equal(recordedWiring({spotpear: {wiring: {version: 1, parts: 'none', wires: []}}}), null);
    t.end();
});

test('serializeWiring: a copy of the runtime\'s diagram', t => {
    t.equal(serializeWiring({wiring: null}), null);
    const copy = serializeWiring({wiring: DIAGRAM});
    t.same(copy, DIAGRAM);
    t.not(copy, DIAGRAM);
    t.end();
});

test('setWiring keeps the diagram and marks the project changed', t => {
    const vm = new VirtualMachine();
    let changed = 0;
    vm.runtime.on(Runtime.PROJECT_CHANGED, () => changed++);
    vm.setWiring(DIAGRAM);
    t.equal(vm.runtime.wiring, DIAGRAM);
    t.equal(changed, 1);
    t.end();
});

test('replaceWiring hands the diagram to the GUI as a loaded one and marks the project changed', t => {
    const vm = new VirtualMachine();
    let changed = 0;
    const loaded = [];
    vm.runtime.on(Runtime.PROJECT_CHANGED, () => changed++);
    vm.on(Runtime.WIRING_LOADED, diagram => loaded.push(diagram));
    vm.replaceWiring(DIAGRAM);
    t.equal(vm.runtime.wiring, DIAGRAM);
    t.same(loaded, [DIAGRAM]);
    t.equal(changed, 1);
    t.end();
});

test('a project is saved with its diagram and brings it back', async t => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(readFileToBuffer(defaultProject));
    await vm.extensionManager.loadDeviceURL('spotpear');
    vm.setWiring(DIAGRAM);
    const json = JSON.parse(vm.toJSON());
    t.same(json.spotpear.wiring, DIAGRAM);

    const loaded = [];
    const other = new VirtualMachine();
    other.attachStorage(makeTestStorage());
    // The editor listens on the VM, which forwards the runtime's event.
    other.on(Runtime.WIRING_LOADED, diagram => loaded.push(diagram));
    await other.loadProject(JSON.stringify(json));
    t.same(other.runtime.wiring, DIAGRAM);
    t.same(loaded, [DIAGRAM]);

    delete json.spotpear.wiring;
    await other.loadProject(JSON.stringify(json));
    t.equal(other.runtime.wiring, null, 'a project without a diagram clears the previous one');
    t.equal(loaded[1], null);
    t.end();
});

// ---- The Code tab reads the diagram (docs/design-wiring.md decision 36) ----

const {getBundledPack} = require('@spotpear/boards');
const {enabledEngineItems} = require('../../src/devices/workspace-engines');

const servoPack = getBundledPack('c3-header-servo');

/**
 * A VM with the C3 loaded and the servo pack registered.
 * @returns {Promise<VirtualMachine>} the VM
 */
const wiredVM = async () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(readFileToBuffer(defaultProject));
    await vm.extensionManager.loadDeviceURL('spotpear');
    vm.addBlockPack(servoPack.pack, servoPack.blocks, {source: 'bundled'});
    return vm;
};

/**
 * Put a "servo to 90 degrees" block whose pin menu holds a value on the editing target.
 * @param {VirtualMachine} vm - the VM
 * @param {string} value - the pin menu's value
 * @returns {object} the menu block's record
 */
const addServoBlock = (vm, value) => {
    const blocks = vm.editingTarget.blocks;
    blocks.createBlock({
        id: 'angle',
        opcode: 'spotpear_servo_angle',
        parent: null,
        next: null,
        shadow: false,
        topLevel: true,
        inputs: {PIN: {name: 'PIN', block: 'menu', shadow: 'menu'}},
        fields: {}
    });
    blocks.createBlock({
        id: 'menu',
        opcode: 'spotpear_servo_menu_pins',
        parent: 'angle',
        next: null,
        shadow: true,
        topLevel: false,
        inputs: {},
        fields: {pins: {name: 'pins', value}}
    });
    return blocks.getBlock('menu');
};

const POWERED = {
    version: 1,
    parts: DIAGRAM.parts,
    wires: DIAGRAM.wires.concat([
        {id: 'w2', from: 'board:GND', to: 'servo1:GND'},
        {id: 'w3', from: 'board:5V', to: 'servo1:V+'}
    ])
};

test('a pin menu of the servo pack names the placed servo; the board\'s own menus do not', async t => {
    const vm = await wiredVM();
    const device = vm.extensionManager.loadedDeviceObject();
    const menuOf = (categoryId, name) => {
        const category = device.getInfo().find(c => c.id === categoryId);
        return device[category.menus[name].items]();
    };
    t.same(menuOf('servo', 'pins').map(item => item.text), ['IO1', 'IO6', 'IO7', 'IO20', 'IO21']);
    const changes = [];
    vm.on(Runtime.WIRING_CHANGED, diagram => changes.push(diagram));
    vm.setWiring(POWERED);
    t.same(changes, [POWERED]);
    t.same(menuOf('servo', 'pins')[0], {text: 'Servo 1', value: '@servo1:SIG'});
    t.same(menuOf('pin', 'pins').map(item => item.text), ['IO1', 'IO6', 'IO7', 'IO20', 'IO21']);
    t.same(vm.wiringCode().packs, ['c3-header-servo']);
    t.same(vm.wiringBlockers(), []);
    t.end();
});

test('a wiring finding of level error stops the upload with its sentence', async t => {
    const vm = await wiredVM();
    vm.setWiring(DIAGRAM); // the servo has its signal wire, but no power
    const blockers = vm.wiringBlockers();
    t.ok(blockers.length > 0);
    t.match(blockers[0], /Servo 1/);
    vm.setWiring(null);
    t.same(vm.wiringBlockers(), []);
    t.end();
});

test('a diagram drawn for another board is not read for this one', async t => {
    const vm = await wiredVM();
    const other = Object.assign({}, POWERED, {
        parts: POWERED.parts.map(p => (p.id === 'board' ? Object.assign({}, p, {part: 'spotpear-s3-lcd-128-box'}) : p))
    });
    vm.setWiring(other);
    t.same(vm.wiringCode().pins, []);
    t.same(vm.wiringBlockers(), []);
    t.end();
});

test('removing a part: the blocks that name it are counted, then name the pin it was wired to', async t => {
    const vm = await wiredVM();
    vm.setWiring(POWERED);
    const menu = addServoBlock(vm, '@servo1:SIG');
    t.equal(vm.wiringPartUses('servo1'), 1);
    t.equal(vm.wiringPartUses('servo2'), 0);
    t.equal(vm.packInUse('c3-header-servo'), true);
    t.equal(vm.releaseWiringPart('servo1'), 1);
    t.equal(menu.fields.pins.value, '2', 'IO6 has the firmware pin id 2');
    t.equal(vm.wiringPartUses('servo1'), 0);
    t.equal(vm.releaseWiringPart('servo1'), 0);
    t.end();
});

test('a part that was never wired leaves the board\'s first pin behind', async t => {
    const vm = await wiredVM();
    vm.setWiring(Object.assign({}, POWERED, {wires: []}));
    const menu = addServoBlock(vm, '@servo1:SIG');
    vm.releaseWiringPart('servo1');
    t.equal(menu.fields.pins.value, '1');
    t.equal(vm.packInUse('c3-header-servo'), true);
    vm.editingTarget.blocks.deleteBlock('angle');
    t.equal(vm.packInUse('c3-header-servo'), false);
    t.end();
});

test('an I2C sensor wired to other pins than the default is engine #1, listed with its name', async t => {
    const vm = await wiredVM();
    const board = vm.runtime.capabilities.board();
    vm.setWiring({
        version: 1,
        parts: [DIAGRAM.parts[0], {id: 'env1', part: 'bmp280-aht20', name: 'BMP280 1', x: 30, y: 0}],
        wires: [
            {id: 'w1', from: 'board:IO1', to: 'env1:SDA'},
            {id: 'w2', from: 'board:IO20', to: 'env1:SCL'}
        ]
    });
    t.same(enabledEngineItems(vm.runtime, board.manifest, board.blocks, 'i2c', vm.editingTarget),
        [{text: '#1 (BMP280 1)', value: '1'}]);
    t.end();
});

test('a palette block starts on the placed part, and the palette is built again when that changes', async t => {
    const vm = await wiredVM();
    const device = vm.extensionManager.loadedDeviceObject();
    const startOf = (categoryId, opcode, argument) => device.getInfo()
        .find(c => c.id === categoryId).blocks
        .find(block => block && block.opcode === opcode).arguments[argument].defaultValue;
    t.equal(startOf('servo', 'angle', 'PIN'), '1', 'without a diagram: the pin the block declares');
    const rebuilt = [];
    vm.runtime.on(Runtime.BLOCKSINFO_UPDATE, info => rebuilt.push(info.id));

    vm.setWiring(POWERED);
    await new Promise(resolve => setTimeout(resolve, 20));
    t.ok(rebuilt.includes('spotpear_servo'), 'the servo category is rebuilt once a servo is on the diagram');
    t.equal(startOf('servo', 'angle', 'PIN'), '@servo1:SIG');
    t.equal(startOf('pin', 'setDigitalOutput', 'PIN'), '1', 'a block of the board itself is not given the servo');
    t.equal(device.pinDefaultsChanged(), false);

    rebuilt.length = 0;
    vm.setWiring(Object.assign({}, POWERED, {
        wires: POWERED.wires.concat([{id: 'w9', from: 'board:IO7', to: 'board:IO20'}])
    }));
    await new Promise(resolve => setTimeout(resolve, 20));
    t.same(rebuilt, [], 'a change that leaves every start as it was builds nothing');

    vm.setWiring(Object.assign({}, POWERED, {
        parts: [Object.assign({}, POWERED.parts[0], {functions: {IO1: 'uart'}}), POWERED.parts[1]]
    }));
    await new Promise(resolve => setTimeout(resolve, 20));
    t.equal(startOf('pin', 'setDigitalOutput', 'PIN'), '2', 'IO1 is kept for a UART: the next free pin');
    t.end();
});

test('a block goes on naming a part that left the diagram, by the name the part had', async t => {
    const vm = await wiredVM();
    const device = vm.extensionManager.loadedDeviceObject();
    const servoMenu = () => {
        const category = device.getInfo().find(c => c.id === 'servo');
        return device[category.menus.pins.items]();
    };
    vm.setWiring(POWERED);
    const menu = addServoBlock(vm, '@servo1:SIG');
    // An undo on the Wiring tab takes the servo away without asking about the blocks.
    vm.setWiring(Object.assign({}, POWERED, {parts: [POWERED.parts[0]], wires: []}));
    t.equal(menu.fields.pins.value, '@servo1:SIG', 'the block is not rewritten');
    t.same(servoMenu().find(item => item.value === '@servo1:SIG'),
        {text: 'Servo 1 (not on the diagram)', value: '@servo1:SIG'});
    // Redo: the servo is back, and so is its plain name.
    vm.setWiring(POWERED);
    t.same(servoMenu().filter(item => item.value === '@servo1:SIG'), [{text: 'Servo 1', value: '@servo1:SIG'}]);
    // A part no diagram of this session ever had is shown by its id.
    menu.fields.pins.value = '@ghost:SIG';
    t.same(servoMenu().find(item => item.value === '@ghost:SIG'),
        {text: 'ghost (not on the diagram)', value: '@ghost:SIG'});
    t.end();
});

test('a text pack says the board\'s blocks, categories and menus in another language', async t => {
    const vm = await wiredVM();
    const device = vm.extensionManager.loadedDeviceObject();
    const pins = () => device.getInfo().find(c => c.id === 'pin');
    const english = pins();
    vm.setTextPack({
        texts: {
            'Pins': 'Pines',
            'set digital pin [PIN] out [LEVEL]': 'poner el pin digital [PIN] en [LEVEL]',
            'high': 'alto'
        },
        sentences: {'{name} (not on the diagram)': '{name} (no está en el diagrama)'}
    });
    const spanish = pins();
    t.equal(spanish.name, 'Pines');
    t.equal(spanish.blocks[0].text, 'poner el pin digital [PIN] en [LEVEL]');
    t.equal(spanish.blocks[0].opcode, english.blocks[0].opcode);
    t.equal(spanish.blocks[1].text, english.blocks[1].text, 'a text the pack does not have stays English');
    t.same(spanish.menus.level.items.map(item => [item.text, item.value]), [['alto', '1'], ['low', '0']]);

    // A menu filled when it opens is said in the language where the blocks ask for it.
    vm.setWiring(POWERED);
    addServoBlock(vm, '@servo1:SIG');
    vm.setWiring(Object.assign({}, POWERED, {parts: [POWERED.parts[0]], wires: []}));
    const servo = device.getInfo().find(c => c.id === 'servo');
    const items = vm.extensionManager._getExtensionMenuItems(device, servo.menus.pins.items);
    t.same(items.find(item => item[1] === '@servo1:SIG'), ['Servo 1 (no está en el diagrama)', '@servo1:SIG']);
    t.same(items[0], ['IO1', '1'], 'a pin keeps its name');

    vm.setTextPack(null);
    t.equal(pins().name, 'Pins');
    t.end();
});

test('the findings that stop an upload are given whole, for another language', async t => {
    const vm = await wiredVM();
    vm.setWiring(Object.assign({}, POWERED, {wires: POWERED.wires.slice(0, 1)}));
    const findings = vm.wiringBlockingFindings();
    t.ok(findings.length > 0);
    t.same(findings.map(finding => finding.message), vm.wiringBlockers());
    t.ok(findings.every(finding => typeof finding.template === 'string' && finding.values));
    t.end();
});
