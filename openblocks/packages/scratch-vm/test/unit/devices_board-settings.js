/**
 * OpenBlock / SpotPear: board settings (`manifest.settings`, the micro:bit's Bluetooth security): what a project
 * saves (`spotpear.settings`), what it brings back, what the extensions of the project ask for, and what an upload
 * runs on the board.
 */
const path = require('path');
const {test} = require('tap');

const VirtualMachine = require('../../src/virtual-machine');
const Runtime = require('../../src/engine/runtime');
const {recordedBoardSettings, settingsForUpload} = require('../../src/devices/board-settings');
const makeTestStorage = require('../fixtures/make-test-storage');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;

const defaultProject = path.resolve(__dirname, '../fixtures/default.sb3');

/**
 * A MakeCode-style pack for the micro:bit that asks for a Bluetooth security.
 * @param {string} id - the pack id
 * @param {?string} value - the option it asks for, or null for none
 * @returns {{pack: object, blocks: object}} pack and blocks
 */
const blePack = (id, value) => ({
    pack: Object.assign({
        packVersion: 2,
        id,
        name: `${id} (imported from MakeCode)`,
        boards: ['bbc-microbit'],
        blocks: 'blocks.json'
    }, value ? {targets: {'bbc-microbit': {settings: {'ble-security': value}}}} : {}),
    blocks: {
        categories: [{
            id: id.replace(/[^a-z0-9]/g, ''),
            name: id,
            color1: '#0fBD8C',
            color2: '#0DA57A',
            color3: '#0B8E69',
            blocks: [{opcode: 'ping', blockType: 'command', text: 'ping', python: {code: 'pass\n'}}]
        }]
    }
});

const microbitVm = async () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(readFileToBuffer(defaultProject));
    await vm.extensionManager.loadDeviceURL('bbcmicrobit');
    return vm;
};

const security = vm => vm.boardSettings().settings.find(setting => setting.id === 'ble-security');

test('recordedBoardSettings: the saved values, nothing for an old project or a malformed record', t => {
    t.same(recordedBoardSettings({}), {});
    t.same(recordedBoardSettings({spotpear: {wiring: null}}), {});
    t.same(recordedBoardSettings({spotpear: {settings: {'ble-security': {value: 'open', source: 'user'}}}}),
        {'ble-security': {value: 'open', source: 'user'}});
    t.same(recordedBoardSettings({spotpear: {settings: {
        'ble-security': {value: 3, source: 'user'},
        'other': {value: 'x'},
        'third': {value: 'passkey', source: 'extension:makecode-a', extra: true}
    }}}), {third: {value: 'passkey', source: 'extension:makecode-a'}});
    t.same(recordedBoardSettings({spotpear: {settings: ['ble-security']}}), {});
    t.end();
});

test('settings start at their defaults and a project saves none; the micro:bit has its Bluetooth security', async t => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(readFileToBuffer(defaultProject));
    t.same(vm.boardSettings(), {board: null, settings: [], notices: []});
    await vm.extensionManager.loadDeviceURL('spotpear');
    t.same(vm.boardSettings().settings.map(setting => [setting.id, setting.value]),
        [['matrix-size', 'full'], ['matrix-color', 'red'], ['primary-display', 'board']],
        'the C3 has its LED matrix and primary display settings at the defaults');
    t.equal(JSON.parse(vm.toJSON()).spotpear.settings, void 0, 'a project at the defaults saves no settings');

    const microbit = await microbitVm();
    t.equal(microbit.boardSettings().board.id, 'bbc-microbit');
    t.match(security(microbit), {value: 'just-works', source: 'default', isDefault: true});
    t.end();
});

test('a choice of the person is saved, brought back, and reset to the default', async t => {
    const vm = await microbitVm();
    let changed = 0;
    const told = [];
    vm.runtime.on(Runtime.PROJECT_CHANGED, () => changed++);
    vm.on('BOARD_SETTINGS_CHANGED', () => told.push(security(vm).value));
    vm.setBoardSetting('ble-security', 'passkey');
    t.match(security(vm), {value: 'passkey', source: 'user'});
    const json = JSON.parse(vm.toJSON());
    t.same(json.spotpear.settings, {'ble-security': {value: 'passkey', source: 'user'}});

    const other = new VirtualMachine();
    other.attachStorage(makeTestStorage());
    await other.loadProject(JSON.stringify(json));
    t.match(security(other), {value: 'passkey', source: 'user'});

    vm.resetBoardSetting('ble-security');
    t.match(security(vm), {value: 'just-works', source: 'default'});
    t.equal(JSON.parse(vm.toJSON()).spotpear.settings, void 0, 'the default is not saved');
    t.same(told, ['passkey', 'just-works']);
    t.equal(changed, 2);
    t.end();
});

test('an old project without settings loads as before, and leaves no settings behind', async t => {
    const vm = await microbitVm();
    vm.setBoardSetting('ble-security', 'open');
    const before = JSON.parse(vm.toJSON());
    delete before.spotpear;
    const old = JSON.stringify(before);
    await vm.loadProject(old);
    t.match(security(vm), {value: 'just-works', source: 'default'});
    t.equal(JSON.parse(vm.toJSON()).spotpear.settings, void 0);
    t.end();
});

test('an extension asks for a value; the person\'s choice wins, and a reset keeps the default over it', async t => {
    const vm = await microbitVm();
    const pack = blePack('makecode-ble-a', 'passkey');
    vm.addBlockPack(pack.pack, pack.blocks, {source: 'makecode'});
    t.match(security(vm), {value: 'passkey', source: 'extension:makecode-ble-a'});
    t.same(JSON.parse(vm.toJSON()).spotpear.settings,
        {'ble-security': {value: 'passkey', source: 'extension:makecode-ble-a'}});

    vm.setBoardSetting('ble-security', 'open');
    t.match(security(vm), {value: 'open', source: 'user'});
    t.same(vm.boardSettings().notices.map(notice => notice.kind), ['overridden']);

    vm.resetBoardSetting('ble-security');
    t.match(security(vm), {value: 'just-works', source: 'user'}, 'the default, chosen over the extension\'s');
    t.same(JSON.parse(vm.toJSON()).spotpear.settings, {'ble-security': {value: 'just-works', source: 'user'}});
    t.end();
});

test('two extensions that disagree: the stricter option, with a notice naming both', async t => {
    const vm = await microbitVm();
    const a = blePack('makecode-ble-a', 'open');
    const b = blePack('makecode-ble-b', 'passkey');
    vm.addBlockPack(a.pack, a.blocks, {source: 'makecode'});
    vm.addBlockPack(b.pack, b.blocks, {source: 'makecode'});
    t.match(security(vm), {value: 'passkey', source: 'extension:makecode-ble-b'});
    t.same(vm.boardSettings().notices, [{
        kind: 'conflict',
        setting: 'ble-security',
        sources: ['extension:makecode-ble-a', 'extension:makecode-ble-b'],
        values: ['open', 'passkey'],
        value: 'passkey'
    }]);
    t.end();
});

test('a saved extension value stands in for its pack until the pack is removed', async t => {
    const vm = await microbitVm();
    const pack = blePack('makecode-ble-a', 'passkey');
    vm.addBlockPack(pack.pack, pack.blocks, {source: 'makecode'});
    const json = JSON.parse(vm.toJSON());

    // another editor without the pack in its store: a placeholder, and the saved value
    const other = new VirtualMachine();
    other.attachStorage(makeTestStorage());
    await other.loadProject(JSON.stringify(json));
    t.ok(other.runtime.packs.get('makecode-ble-a').placeholder);
    t.match(security(other), {value: 'passkey', source: 'extension:makecode-ble-a'});

    // the person removes the extension: its value goes with it
    const told = [];
    other.on('BOARD_SETTINGS_CHANGED', () => told.push(security(other).value));
    other.removeBlockPack('makecode-ble-a');
    t.match(security(other), {value: 'just-works', source: 'default'});
    t.same(told, ['just-works']);
    t.end();
});

test('settingsForUpload: every setting with the statements of the option in force', async t => {
    const vm = await microbitVm();
    t.same(settingsForUpload(vm.runtime, 'bbc-microbit'), [{
        id: 'ble-security',
        label: 'Bluetooth security',
        value: 'just-works',
        python: 'import spotpear_ble\nspotpear_ble.set_security(None)',
        module: 'spotpear_ble',
        isDefault: true
    }]);
    vm.setBoardSetting('ble-security', 'passkey');
    t.match(settingsForUpload(vm.runtime, 'bbc-microbit'), [{
        python: 'import spotpear_ble\nspotpear_ble.set_security(3)',
        isDefault: false
    }]);
    t.same(settingsForUpload(vm.runtime, 'spotpear-c3-minitv-144').map(setting => [setting.id, setting.isDefault]),
        [['matrix-size', true], ['matrix-color', true], ['primary-display', true]]);
    const [size] = settingsForUpload(vm.runtime, 'spotpear-c3-minitv-144');
    t.match(size.python, /spotpear_settings\.reset\("matrix-size"\)/);
    t.end();
});

test('the micro:bit\'s upload carries the settings to the link', async t => {
    const vm = await microbitVm();
    vm.setBoardSetting('ble-security', 'open');
    const peripheral = vm.runtime.peripheralExtensions.bbcmicrobit;
    const sent = [];
    peripheral._serialport = {upload: (message, config) => sent.push(config)};
    peripheral.upload('print(1)\n');
    t.match(sent[0].settings, [{
        id: 'ble-security',
        value: 'open',
        python: 'import spotpear_ble\nspotpear_ble.set_security(1)'
    }]);
    t.end();
});
