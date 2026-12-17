/**
 * OpenBlock / SpotPear block packs (TODO 39): registration (bundled and hand-made packs), the device categories
 * they add while a board is loaded, removal, the project record and its round trip through save/load with a
 * resolver, placeholders (grey ✗ blocks with a tooltip) when a recorded pack cannot be resolved, and the
 * migration of blocks saved with the C3's older field shape.
 */
const path = require('path');
const {test} = require('tap');

const {getBundledPack} = require('@spotpear/boards');

const Runtime = require('../../src/engine/runtime');
const VirtualMachine = require('../../src/virtual-machine');
const PackRegistry = require('../../src/devices/pack-registry');
const {placeholderBlocks, recordOf, recordedPacks} = require('../../src/devices/pack-serialization');
const makeTestStorage = require('../fixtures/make-test-storage');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;

const defaultProject = path.resolve(__dirname, '../fixtures/default.sb3');
const example = getBundledPack('example-led-strip');

/**
 * A small pack for the tests.
 * @param {object} [overrides] - pack.json fields to override
 * @returns {{pack: object, blocks: object}} pack and blocks
 */
const fakePack = (overrides = {}) => ({
    pack: Object.assign({
        packVersion: 1,
        id: 'test-sensors',
        name: 'Test sensors',
        description: 'served from a URL in the tests',
        boards: ['spotpear-c3-minitv-144'],
        requires: {api: '>=1.0', features: ['i2c']},
        peripherals: [{id: 'bmp280', name: 'BMP280', bus: 'i2c', addresses: ['0x76']}],
        blocks: 'blocks.json'
    }, overrides),
    blocks: {
        categories: [{
            id: 'testsensors', // not `sensors`: the S3 boards own that category id
            name: 'Test sensors',
            color1: '#123456',
            color2: '#123456',
            color3: '#123456',
            blocks: [
                {opcode: 'temperature',
                    blockType: 'reporter',
                    text: 'temperature',
                    python: {code: 'bmp280_temperature()', order: 'ATOMIC'}},
                {opcode: 'beep',
                    blockType: 'command',
                    text: 'beep [MS]',
                    arguments: {MS: {type: 'number',
                        default: '100'}},
                    python: {code: 'beep(${MS=0})\n'}}
            ]
        }],
        hats: [{opcode: 'event_whentestsensorsready',
            blockType: 'hat',
            text: 'when sensors ready',
            python: {hat: {kind: 'poll', name: 'on_ready', condition: 'sensors_ready()'}}}]
    }
});

const loadDefault = vm => {
    vm.attachStorage(makeTestStorage());
    return vm.loadProject(readFileToBuffer(defaultProject));
};

test('the registry validates, lists per board and rejects duplicates', t => {
    const registry = new PackRegistry();
    const entry = registry.add(example.pack, example.blocks, {source: 'bundled', hash: 'abc'});
    t.equal(entry.id, 'example-led-strip');
    t.equal(entry.driverModule, 'ledstrip');
    t.same(entry.categoryIds, ['ledstrip']);
    t.same(entry.capability, {}, 'the capability slot starts empty (TODO 40 fills it)');
    t.throws(() => registry.add(example.pack, example.blocks), /already added/);
    t.throws(() => registry.add({packVersion: 1}, example.blocks), /pack\.id: required/);
    t.throws(() => registry.add(fakePack({id: 'bad'}).pack, {categories: []}), /blocks\.categories: must not be empty/);
    const sensors = registry.add(fakePack().pack, fakePack().blocks, {url: 'https://packs.test/x/pack.json'});
    t.same(registry.forBoard('spotpear-c3-minitv-144').map(e => e.id), ['example-led-strip', 'test-sensors']);
    t.same(registry.forBoard('spotpear-s3-amoled-143').map(e => e.id), ['example-led-strip'],
        '"*" matches every board');
    t.same(registry.list().map(e => e.source), ['bundled', 'session']);
    t.equal(registry.remove('test-sensors'), sensors);
    t.equal(registry.remove('test-sensors'), null);
    t.equal(registry.has('test-sensors'), false);
    t.end();
});

test('the manifest device reports pack categories after the board categories', t => {
    const runtime = new Runtime();
    runtime.packs.add(example.pack, example.blocks, {source: 'bundled'});
    const Device = runtime.boards.get('spotpear').DeviceClass;
    const device = new Device(runtime, 'spotpear');
    const info = device.getInfo();
    t.same(info.map(category => category.id),
        ['pin', 'engines', 'timer', 'display', 'sprites', 'sound', 'sensor', 'wireless', 'console', 'ledstrip']);
    const strip = info[info.length - 1];
    t.equal(strip.pack, 'example-led-strip');
    // A pin menu is filled when it opens, so that it can name the parts of the wiring diagram.
    t.equal(strip.menus.pins.items, 'wiringPinsMenu_example_led_strip_ledstrip_pins');
    t.same(device[strip.menus.pins.items]().map(item => item.text), ['IO1', 'IO6', 'IO7', 'IO20', 'IO21'],
        'pack pin menus list the board pins');
    t.same(strip.blocks[0].capability, {state: 'unknown', requirements: ['gpio']},
        'unknown until a report exists; the glyphs come from requires.features');
    t.type(strip.blocks[0].tooltip, 'function', 'the hover tooltip (TODO 40)');
    t.end();
});

test('a pack\'s own translations say its texts in the app\'s language, before the app\'s', t => {
    const formatMessage = require('format-message');
    const before = formatMessage.setup().locale;
    const runtime = new Runtime();
    const {pack, blocks} = fakePack();
    runtime.packs.add(pack, blocks, {
        translations: {'zh-cn': {texts: {'temperature': '温度', 'Test sensors': '测试传感器'}}}
    });
    runtime.sayText = text => (text === 'temperature' || text === 'beep [MS]' ? `app: ${text}` : text);
    const Device = runtime.boards.get('spotpear').DeviceClass;
    const device = new Device(runtime, 'spotpear');
    const packCategory = () => device.getInfo().find(category => category.pack === 'test-sensors');
    try {
        formatMessage.setup({locale: 'zh-cn'});
        t.equal(packCategory().name, '测试传感器');
        t.same(packCategory().blocks.map(block => block.text), ['温度', 'app: beep [MS]'],
            'the pack first, then the app');
        const entry = runtime.packs.get('test-sensors');
        t.equal(runtime.packs.sayFor(entry, 'zh-CN', runtime.sayText), runtime.packs.sayFor(entry, 'zh-cn',
            runtime.sayText), 'the same translator while the language stays');
        formatMessage.setup({locale: 'ja'});
        t.same(packCategory().blocks.map(block => block.text), ['app: temperature', 'app: beep [MS]'],
            'no translation of the pack: the app\'s');
    } finally {
        formatMessage.setup({locale: before});
    }
    t.end();
});

test('adding and removing a pack while the device is loaded updates its categories', async t => {
    const vm = new VirtualMachine();
    await loadDefault(vm);
    await vm.extensionManager.loadDeviceURL('spotpear');
    const events = {added: [], packs: [], removed: [], refreshed: [], menus: []};
    vm.on(Runtime.EXTENSION_ADDED, info => {
        events.added.push(info.id);
        events.menus.push(...info.menus.map(menu => menu.json.type));
    });
    vm.on(Runtime.PACK_ADDED, entry => events.packs.push(entry.id));
    vm.on(Runtime.PACK_REMOVED, entry => events.removed.push(entry.id));
    vm.on(Runtime.BLOCKSINFO_UPDATE, info => events.refreshed.push(info.id));

    const entry = vm.addBlockPack(example.pack, example.blocks, {source: 'bundled', hash: 'h1'});
    t.same(events.packs, ['example-led-strip']);
    t.same(events.added, ['spotpear_ledstrip'], 'EXTENSION_ADDED per pack category');
    const xml = vm.runtime.getBlocksXML();
    t.same(xml.map(category => category.id).slice(-2), ['spotpear_console', 'spotpear_ledstrip'],
        'pack categories come last');
    t.ok(xml[xml.length - 1].xml.includes('<block type="spotpear_ledstrip_setPixel">'));
    t.equal(typeof vm.runtime.getOpcodeFunction('spotpear_ledstrip_show'), 'function');
    t.ok(events.menus.includes('spotpear_ledstrip_menu_pins'),
        'the pack menu shadow is defined under the device prefix');

    // A pack for another board does not touch the C3's categories.
    vm.addBlockPack(fakePack({id: 'other-board-pack', boards: ['spotpear-s3-amoled-143']}).pack, fakePack().blocks);
    t.same(events.added, ['spotpear_ledstrip']);

    // Category ids must not clash with the board's or another pack's.
    const clash = fakePack({id: 'clash'});
    clash.blocks.categories[0].id = 'display';
    t.throws(() => vm.addBlockPack(clash.pack, clash.blocks), /reuses category ids of spotpear-c3-minitv-144:display/);
    clash.blocks.categories[0].id = 'ledstrip';
    t.throws(() => vm.addBlockPack(clash.pack, clash.blocks),
        /spotpear-c3-minitv-144:ledstrip \(pack example-led-strip\)/);
    t.equal(vm.runtime.packs.has('clash'), false);
    t.throws(() => vm.addBlockPack(example.pack, example.blocks), /already added/);

    t.equal(vm.removeBlockPack('example-led-strip'), true);
    t.same(events.removed, ['example-led-strip']);
    t.same(events.refreshed, ['spotpear_pin'], 'the GUI rebuilds the toolbox on BLOCKSINFO_UPDATE');
    t.notOk(vm.runtime.getBlocksXML().some(category => category.id === 'spotpear_ledstrip'));
    t.equal(vm.removeBlockPack('example-led-strip'), false);
    t.equal(entry.placeholder, null);
    t.end();
});

test('a project records its packs and loads them again through the resolver', async t => {
    const vm = new VirtualMachine();
    await loadDefault(vm);
    await vm.extensionManager.loadDeviceURL('spotpear');
    vm.runtime.setRealtimeMode(false);
    vm.addBlockPack(example.pack, example.blocks, {source: 'bundled', hash: 'h-example'});
    const sensors = fakePack();
    vm.addBlockPack(sensors.pack, sensors.blocks, {source: 'url',
        url: 'https://packs.test/x/pack.json',
        hash: 'h-sensors'});
    // A pack for another board is not part of this project.
    vm.addBlockPack(fakePack({id: 'elsewhere', boards: ['spotpear-s3-amoled-143']}).pack, fakePack().blocks);
    const stage = vm.runtime.getTargetForStage();
    stage.blocks.createBlock({id: 'b1',
        opcode: 'spotpear_testsensors_beep',
        inputs: {},
        fields: {},
        next: null,
        parent: null,
        shadow: false,
        topLevel: true,
        x: 0,
        y: 0});

    const json = JSON.parse(vm.toJSON());
    t.same(json.device.deviceId, 'spotpear');
    t.same(json.spotpear.packs.map(record => record.id), ['example-led-strip', 'test-sensors']);
    const record = json.spotpear.packs[1];
    t.same(record, {
        id: 'test-sensors',
        name: 'Test sensors',
        url: 'https://packs.test/x/pack.json',
        hash: 'h-sensors',
        boards: ['spotpear-c3-minitv-144'],
        categories: [{id: 'testsensors',
            name: 'Test sensors',
            blocks: [{opcode: 'temperature', blockType: 'reporter'},
                {opcode: 'beep', blockType: 'command'}]}],
        hats: [{opcode: 'event_whentestsensorsready'}]
    });
    t.same(recordedPacks(json).map(r => r.id), ['example-led-strip', 'test-sensors']);
    t.same(recordedPacks({}), []);
    t.same(recordedPacks({spotpear: {packs: [{id: 'Bad Id'}, null, {id: 'ok'}]}}).map(r => r.id), ['ok']);
    t.equal(record.version, undefined);
    t.equal(recordOf(vm.runtime.packs.get('example-led-strip')).version, '1.0.0');

    // Save, forget the packs, load: the resolver hands them back from "the store".
    const blob = await vm.saveProjectSb3();
    const buffer = await blob.arrayBuffer();
    ['example-led-strip', 'test-sensors', 'elsewhere'].forEach(id => vm.removeBlockPack(id));
    const asked = [];
    vm.runtime.packResolver = rec => {
        asked.push(rec.id);
        if (rec.id === 'test-sensors') {
            return Promise.resolve({pack: sensors.pack,
                blocks: sensors.blocks,
                url: rec.url,
                hash: rec.hash});
        }
        if (rec.id === 'example-led-strip') return {pack: example.pack, blocks: example.blocks, source: 'bundled'};
        return null;
    };
    const events = {packs: [], device: []};
    vm.on(Runtime.PACK_ADDED, entry => events.packs.push(entry.id));
    vm.on(Runtime.DEVICE_EXTENSION_ADDED, info => events.device.push(info.categoryInfoArray.map(c => c.id)));
    await vm.loadProject(buffer);
    t.same(asked, ['example-led-strip', 'test-sensors']);
    t.same(events.packs, ['example-led-strip', 'test-sensors'], 'packs are registered before the device');
    t.same(events.device[0].slice(-2), ['spotpear_ledstrip', 'spotpear_testsensors'],
        'the device loads with the pack categories');
    t.equal(vm.runtime.isRealtimeMode(), false);
    t.equal(vm.runtime.packs.get('test-sensors').source, 'project');
    t.equal(vm.runtime.packs.get('test-sensors').hash, 'h-sensors');
    t.equal(vm.runtime.packs.get('example-led-strip').source, 'bundled');
    t.same(JSON.parse(vm.toJSON()).spotpear.packs.map(r => r.id), ['example-led-strip', 'test-sensors'],
        'and records them again');
    t.ok(vm.runtime.getTargetForStage().blocks.getBlock('b1'), 'the pack block is still there');

    // A resolver that throws still leaves the project openable.
    ['example-led-strip', 'test-sensors'].forEach(id => vm.removeBlockPack(id));
    vm.runtime.packResolver = () => Promise.reject(new Error('store is broken'));
    await vm.loadProject(buffer);
    t.equal(vm.runtime.packs.get('test-sensors').placeholder.reason, 'The pack could not be loaded: store is broken');
    t.end();
});

test('an unresolvable recorded pack becomes placeholders with the ✗ state and a tooltip', async t => {
    const vm = new VirtualMachine();
    await loadDefault(vm);
    await vm.extensionManager.loadDeviceURL('spotpear');
    const sensors = fakePack();
    vm.addBlockPack(sensors.pack, sensors.blocks, {source: 'url',
        url: 'https://packs.test/x/pack.json',
        hash: 'h-sensors'});
    const stage = vm.runtime.getTargetForStage();
    // A block the record lists, one it does not (a newer version of the pack), used as a reporter.
    stage.blocks.createBlock({id: 'b1',
        opcode: 'spotpear_testsensors_beep',
        inputs: {MS: {name: 'MS',
            block: 'b2',
            shadow: null}},
        fields: {},
        next: null,
        parent: null,
        shadow: false,
        topLevel: true,
        x: 0,
        y: 0});
    stage.blocks.createBlock({id: 'b2',
        opcode: 'spotpear_testsensors_pressure',
        inputs: {},
        fields: {},
        next: null,
        parent: 'b1',
        shadow: false,
        topLevel: false});
    const blob = await vm.saveProjectSb3();
    const buffer = await blob.arrayBuffer();
    vm.removeBlockPack('test-sensors');

    // Without a resolver.
    const events = {packs: [], added: []};
    vm.on(Runtime.PACK_ADDED, entry => events.packs.push(entry));
    vm.on(Runtime.EXTENSION_ADDED, info => events.added.push(info));
    await vm.loadProject(buffer);
    const entry = vm.runtime.packs.get('test-sensors');
    t.equal(entry.source, 'placeholder');
    t.equal(entry.placeholder.reason, 'No pack store is available to load it from.');
    t.same(entry.pack.boards, ['spotpear-c3-minitv-144']);
    t.same(entry.recorded.id, 'test-sensors');
    const category = events.added.find(info => info.id === 'spotpear_testsensors');
    t.ok(category, 'the placeholder category was added to the device');
    t.same([category.color1, category.color2], ['#8C8C8C', '#747474'], 'grey');
    const types = category.blocks.map(block => block.json && block.json.type);
    t.same(types, ['spotpear_testsensors_temperature', 'spotpear_testsensors_beep', 'spotpear_testsensors_pressure']);
    const beep = category.blocks[1];
    t.equal(beep.json.message0, '%1 ✗ Test sensors: beep', 'the badge field leads the block');
    t.equal(beep.json.previousStatement, null, 'a command');
    t.equal(category.blocks[2].json.output, 'String', 'an unrecorded opcode used in an input is a reporter');
    t.same(beep.info.capability.state, 'missing');
    t.match(beep.json.tooltip, /Test sensors: this pack is not available/);
    t.match(beep.json.tooltip, /URL: https:\/\/packs\.test\/x\/pack\.json/);
    t.match(beep.json.tooltip, /hash: h-sensors/);
    t.match(beep.json.tooltip, /No pack store is available/);
    t.equal(entry.capability.event_whentestsensorsready.state, 'missing');
    t.equal(entry.blocks.hats[0].opcode, 'event_whentestsensorsready');
    t.ok(vm.runtime.getTargetForStage().blocks.getBlock('b1'), 'the project opened with its blocks');
    t.equal(typeof vm.runtime.getOpcodeFunction('spotpear_testsensors_beep'), 'function');
    // Saving again keeps the record as it was.
    const again = JSON.parse(vm.toJSON()).spotpear.packs[0];
    t.same(again.categories[0].blocks.map(b => b.opcode), ['temperature', 'beep']);
    t.equal(again.hash, 'h-sensors');

    // With a resolver that answers null.
    vm.removeBlockPack('test-sensors');
    vm.runtime.packResolver = () => null;
    await vm.loadProject(buffer);
    t.match(vm.runtime.packs.get('test-sensors').placeholder.reason, /not in this browser's pack store/);
    t.end();
});

test('placeholderBlocks covers records without categories and odd names', t => {
    const blocks = placeholderBlocks({id: 'my-pack', name: 'My [odd] pack'});
    t.same(blocks.categories.map(c => c.id), ['mypack']);
    t.equal(blocks.categories[0].name, 'My  odd  pack');
    t.equal(blocks.categories[0].blocks[0].opcode, 'missing');
    const withHats = placeholderBlocks({id: 'p',
        categories: [{id: 'c', blocks: []}],
        hats: [{opcode: 'event_whenp'},
            {opcode: 'bad opcode'}]});
    t.same(withHats.hats.map(h => h.opcode), ['event_whenp']);
    t.equal(withHats.categories[0].blocks[0].opcode, 'missing', 'an empty recorded category still gets one block');
    t.end();
});

test('blocks saved with the C3\'s old pin fields are migrated to inputs on load (C3 upgrade step 1 -> 2)', async t => {
    const vm = new VirtualMachine();
    await loadDefault(vm);
    await vm.extensionManager.loadDeviceURL('spotpear');
    const json = JSON.parse(vm.toJSON());
    // An unstamped SpotPear Blocks file from before TODO 37, when the pin was a dropdown field.
    delete json.spotpear;
    delete json.device.blocksVersion;
    Object.assign(json.targets[0].blocks, {
        p1: {opcode: 'spotpear_pin_setDigitalOutput',
            next: null,
            parent: null,
            shadow: false,
            topLevel: true,
            x: 0,
            y: 0,
            inputs: {LEVEL: [1, 's1']},
            fields: {PIN: ['3', null]}},
        s1: {opcode: 'spotpear_pin_menu_level',
            next: null,
            parent: 'p1',
            shadow: true,
            topLevel: false,
            inputs: {},
            fields: {level: ['1', null]}},
        p2: {opcode: 'spotpear_pin_pinTouched',
            next: null,
            parent: null,
            shadow: false,
            topLevel: true,
            x: 0,
            y: 100,
            inputs: {},
            fields: {PIN: ['2', null]}}
    });
    await vm.loadProject(json);
    const stage = vm.runtime.getTargetForStage();
    const p1 = stage.blocks.getBlock('p1');
    t.notOk(p1.fields.PIN, 'the field is gone');
    const shadow = stage.blocks.getBlock(p1.inputs.PIN.block);
    t.equal(p1.inputs.PIN.shadow, shadow.id);
    t.equal(shadow.opcode, 'spotpear_pin_menu_pins');
    t.equal(shadow.fields.pins.value, '3');
    t.equal(shadow.shadow, true);
    const touched = stage.blocks.getBlock(stage.blocks.getBlock('p2').inputs.PIN.block);
    t.equal(touched.opcode, 'spotpear_pin_menu_touchPins');
    t.equal(touched.fields.touchPins.value, '2');
    t.same(vm.lastProjectUpgrade.applied.filter(a => a.scope === 'board').map(a => `${a.from}->${a.to} ${a.changes}`),
        ['1->2 2']);
    t.end();
});
