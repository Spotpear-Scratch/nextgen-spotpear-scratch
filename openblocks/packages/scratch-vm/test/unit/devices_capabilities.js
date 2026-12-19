/**
 * OpenBlock / SpotPear capability check in the runtime (TODO 40 / 41): the report from the loaded board and its
 * packs, the badge slot and tooltips on the device blocks, recomputation on pack add / remove and on the connect
 * policy result, the live probe through a fake peripheral, the upload gate and the driver list.
 */
const path = require('path');
const {test} = require('tap');
const {badgeStateOf, BADGE_FIELD, getBundledBoard, getBundledPack} = require('@spotpear/boards');

const Runtime = require('../../src/engine/runtime');
const VirtualMachine = require('../../src/virtual-machine');
const {driversForProgram, programImports} = require('../../src/devices/drivers');
const {NATIVE_BUILD_FAILED, NATIVE_NOT_BUILT, markNativeBlocks} = require('../../src/devices/capabilities');
const makeTestStorage = require('../fixtures/make-test-storage');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;

const defaultProject = path.resolve(__dirname, '../fixtures/default.sb3');
const example = getBundledPack('example-led-strip');
const C3_API = getBundledBoard('spotpear-c3-minitv-144').api;
const C3 = 'spotpear-c3-minitv-144';

const sensorPack = () => ({
    pack: {
        packVersion: 1,
        id: 'test-sensors',
        name: 'Test sensors',
        boards: [C3],
        requires: {api: '>=1.0', features: ['i2c', 'onewire']},
        peripherals: [
            {
                id: 'bmp280',
                name: 'BMP280',
                bus: 'i2c',
                addresses: ['0x76', '0x77'],
                idRegister: {reg: '0xD0', len: 1, expect: ['0x58']}
            },
            {id: 'ds18b20', name: 'DS18B20', bus: 'onewire', family: '0x28'}
        ],
        driver: 'sensors.py',
        blocks: 'blocks.json'
    },
    blocks: {
        categories: [{
            id: 'sensors',
            name: 'Test sensors',
            color1: '#123456',
            color2: '#123456',
            color3: '#123456',
            blocks: [
                {
                    opcode: 'temperature',
                    blockType: 'reporter',
                    text: 'temperature',
                    python: {code: 'sensors.temperature()', order: 'ATOMIC'}
                },
                {opcode: 'nope', blockType: 'command', text: 'nope', python: {code: 'no_such_function()\n'}}
            ]
        }]
    },
    driver: 'def temperature():\n    return 1\n'
});

const loadC3 = async () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(readFileToBuffer(defaultProject));
    await vm.extensionManager.loadDeviceURL('spotpear');
    vm.runtime.setRealtimeMode(false);
    return vm;
};

const addSensors = vm => {
    const sensors = sensorPack();
    return vm.addBlockPack(sensors.pack, sensors.blocks, {
        source: 'url',
        url: 'https://packs.test/s/pack.json',
        hash: 'h1',
        driver: sensors.driver
    });
};

/**
 * Pretend a board is connected: a peripheral whose `probe()` answers from a table, and a connect-policy result.
 * @param {VirtualMachine} vm - the VM
 * @param {object} compatibility - the `classifyBoard` result to report
 * @param {object} probeResult - what `probe()` resolves with (or an Error to reject)
 * @returns {Array.<object>} the probe requests received
 */
const connectFake = (vm, compatibility, probeResult) => {
    const requests = [];
    vm.runtime.peripheralExtensions.spotpear = {
        isConnected: () => true,
        probe: request => {
            requests.push(request);
            return probeResult instanceof Error ? Promise.reject(probeResult) : Promise.resolve(probeResult);
        }
    };
    const base = {deviceId: 'spotpear', peripheralId: 1, name: 'fake'};
    vm.runtime.reportBoardCompatibility(Object.assign(base, compatibility));
    return requests;
};

const blockInfoOf = (vm, categoryId, opcode) => {
    const info = vm.runtime._deviceBlockInfo.find(category => category.id === categoryId);
    return info.blocks.find(block => block.info && block.info.opcode === opcode);
};

test('a runtime without a device reports nothing; loading the C3 reports every block ok', async t => {
    const runtime = new Runtime();
    t.ok(runtime.capabilities, 'the checker is part of the runtime');
    const empty = await runtime.capabilities.check();
    t.same(empty.board, null);
    t.same(empty.blocks, {});

    const vm = await loadC3();
    const reports = [];
    vm.on('CAPABILITY_UPDATE', report => reports.push(report));
    const report = await vm.checkCapabilities();
    t.equal(reports.length, 0, 'an unchanged board is served from the cache without a new event');
    t.equal(report.board.id, C3);
    t.equal(report.api.state, 'no-board');
    t.equal(report.api.source, 'manifest');
    t.equal(report.blocks.spotpear_pin_setDigitalOutput.state, 'ok');
    t.equal(report.blocks.event_whenspotpearbegin.state, 'ok');
    t.same(report.blocks.spotpear_pin_setDigitalOutput.calls, [{name: 'set_pin', ok: true}]);
    t.equal(vm.runtime.capabilities.stateOf('spotpear_pin_setDigitalOutput'), 'ok');
    t.equal(vm.runtime.capabilities.stateOf('nothing'), 'unknown');
    t.match(vm.runtime.capabilities.tooltipFor('spotpear_pin_setDigitalOutput'),
        /✓ Works on this board\nFrom board SpotPear C3-1.44/);
    t.equal(vm.runtime.capabilities.tooltipFor('nothing'), 'Not checked yet: select a board.');
    t.end();
});

test('device blocks carry the badge field and a hover tooltip', async t => {
    const vm = await loadC3();
    t.ok(vm.runtime.getBlocksXML().length > 0);
    const setPin = blockInfoOf(vm, 'spotpear_pin', 'setDigitalOutput');
    t.same(setPin.info.capability, {state: 'ok', requirements: []});
    t.equal(typeof setPin.info.tooltip, 'function');
    t.match(setPin.info.tooltip(), /set_pin\(\)/);
    t.equal(setPin.json.message0.startsWith('%1 '), true, 'the badge leads the block');
    t.equal(setPin.json.args0[0].name, BADGE_FIELD);
    t.equal(badgeStateOf(setPin.json.args0[0].src), 'ok');
    t.equal(typeof setPin.json.tooltip, 'function', 'the tooltip passes through to scratch-blocks');
    t.end();
});

test('packs: recomputed on add and remove; glyphs from requires.features; placeholders keep their tooltip', async t => {
    const vm = await loadC3();
    const reports = [];
    vm.on('CAPABILITY_UPDATE', report => reports.push(report));
    addSensors(vm);
    t.equal(reports.length, 1, 'PACK_ADDED recomputes');
    const report = reports[0];
    t.equal(report.packs['test-sensors'].state, 'unknown', 'peripherals are unknown until probed');
    t.same(report.packs['test-sensors'].requirements, ['i2c', 'onewire']);
    t.equal(report.blocks.spotpear_sensors_temperature.state, 'unknown');
    t.match(report.blocks.spotpear_sensors_temperature.origin,
        {kind: 'pack', id: 'test-sensors', url: 'https://packs.test/s/pack.json', hash: 'h1'});
    t.equal(report.blocks.spotpear_sensors_nope.state, 'missing');
    const temperature = blockInfoOf(vm, 'spotpear_sensors', 'temperature');
    t.same(temperature.info.capability, {state: 'unknown', requirements: ['i2c', 'onewire']});
    t.same(temperature.json.args0.slice(0, 3).map(arg => arg.name),
        [BADGE_FIELD, 'SPOTPEAR_REQ_i2c', 'SPOTPEAR_REQ_onewire']);
    t.equal(badgeStateOf(temperature.json.args0[0].src), 'unknown');
    t.match(temperature.json.tooltip(), /From pack Test sensors\n {2}https:\/\/packs.test\/s\/pack.json/);

    const record = {
        id: 'gone',
        name: 'Gone',
        url: 'https://packs.test/gone/pack.json',
        hash: 'h2',
        boards: ['*'],
        categories: [{id: 'gone', name: 'Gone', blocks: [{opcode: 'x', blockType: 'command'}]}]
    };
    vm.addPlaceholderPack(record, 'not in the store');
    const after = reports[reports.length - 1];
    t.equal(after.blocks.spotpear_gone_x.state, 'missing');
    const x = blockInfoOf(vm, 'spotpear_gone', 'x');
    t.equal(typeof x.json.tooltip, 'string', 'the placeholder keeps its recorded-URL tooltip');
    t.match(x.json.tooltip, /not in the store/);
    t.equal(badgeStateOf(x.json.args0[0].src), 'missing');

    vm.removeBlockPack('test-sensors');
    t.notOk(reports[reports.length - 1].packs['test-sensors']);
    t.end();
});

test('the connect policy result feeds the live API, features and the probe; disconnect clears them', async t => {
    const vm = await loadC3();
    addSensors(vm);
    const reports = [];
    vm.on('CAPABILITY_UPDATE', report => reports.push(report));

    const olderApi = JSON.parse(JSON.stringify(C3_API));
    olderApi.apiVersion = '0.9.0';
    delete olderApi.modules.spotpear.functions.set_pwm;
    const compatibility = {
        state: 'older',
        boardApi: '0.9.0',
        manifestApi: '1.1.0',
        api: olderApi,
        features: ['i2c', 'onewire', 'display-128x128'],
        firmwareVersion: 'abc',
        expectedVersion: 'def'
    };
    const probeResult = {
        i2c: [{bus: 0, addrs: [0x76], ids: [{addr: 0x76, reg: 0xd0, value: [0x58]}], error: null}],
        onewire: [{pin: 1, roms: []}, {pin: 6, roms: []}, {pin: 7, roms: []}, {pin: 21, roms: []}, {pin: 20, roms: []}],
        ms: 40
    };
    const requests = connectFake(vm, compatibility, probeResult);
    t.equal(reports.length, 1, 'BOARD_COMPATIBILITY recomputes');
    t.match(reports[0].api, {
        state: 'older',
        boardVersion: '0.9.0',
        manifestVersion: getBundledBoard(C3).manifest.firmware.apiVersion, // whatever is staged today
        source: 'live',
        firmwareVersion: 'abc',
        expectedVersion: 'def'
    });
    t.equal(reports[0].blocks.spotpear_pin_setPwmOutput.state, 'missing', 'a function the older API lacks');
    t.equal(reports[0].blocks.spotpear_pin_setDigitalOutput.state, 'ok');
    t.equal(reports[0].packs['test-sensors'].peripherals.bmp280.state, 'unknown', 'not probed yet');

    const checking = [];
    vm.on('CAPABILITY_CHECKING', info => checking.push(info));
    const live = await vm.checkCapabilities({live: true});
    t.same(checking, [{live: true}]);
    t.same(requests, [{
        i2c: [{
            bus: 0,
            sda: 6,
            scl: 7,
            freq: 100000,
            ids: [{addr: 0x76, reg: 0xd0, len: 1}, {addr: 0x77, reg: 0xd0, len: 1}]
        }],
        onewire: [{pin: 1}, {pin: 6}, {pin: 7}, {pin: 21}, {pin: 20}]
    }], 'the request comes from the pack peripherals and the manifest buses');
    t.equal(live.probe.ms, 40);
    t.equal(live.packs['test-sensors'].peripherals.bmp280.state, 'ok');
    t.equal(live.packs['test-sensors'].peripherals.ds18b20.state, 'missing');
    t.equal(live.packs['test-sensors'].state, 'missing');
    t.equal(live.blocks.spotpear_sensors_temperature.state, 'missing');
    t.match(vm.runtime.capabilities.tooltipFor('spotpear_sensors_temperature'),
        /✗ DS18B20 not found on GPIO 1, 6, 7, 21, 20/);
    t.equal(vm.runtime.capabilities.checking, false);

    // A failing probe is reported as unknown, not thrown.
    vm.runtime.peripheralExtensions.spotpear.probe = () => Promise.reject(new Error('boom'));
    const failed = await vm.checkCapabilities({live: true});
    t.equal(failed.packs['test-sensors'].peripherals.bmp280.state, 'unknown');
    t.match(failed.packs['test-sensors'].peripherals.bmp280.reason, /probe failed: boom/);

    vm.runtime.emit(Runtime.PERIPHERAL_DISCONNECTED);
    const last = reports[reports.length - 1];
    t.equal(last.api.state, 'no-board');
    t.equal(last.api.source, 'manifest');
    t.equal(last.blocks.spotpear_pin_setPwmOutput.state, 'ok');
    t.equal(last.probe, null);
    t.end();
});

test('a board that cannot take programs is not probed; live without a board is the static check', async t => {
    const vm = await loadC3();
    addSensors(vm);
    const compatibility = {
        state: 'unknown-build',
        boardApi: null,
        api: null,
        features: [],
        reason: 'Python found but not a compatible API'
    };
    const requests = connectFake(vm, compatibility, {});
    const report = await vm.checkCapabilities({live: true});
    t.same(requests, []);
    t.equal(report.api.state, 'unknown-build');
    t.equal(report.api.source, 'manifest', 'the manifest API stays in force for the static check');
    t.match(vm.runtime.capabilities.uploadBlock(),
        {blocked: true, reasons: ['Python found but not a compatible API'], opcodes: []});
    t.end();
});

test('the upload gate: only ✗ blocks the project uses block the upload', async t => {
    const vm = await loadC3();
    addSensors(vm);
    t.same(vm.runtime.capabilities.uploadBlock(), {blocked: false, reasons: [], opcodes: []});
    const stage = vm.runtime.getTargetForStage();
    const block = (id, opcode) => stage.blocks.createBlock({
        id,
        opcode,
        inputs: {},
        fields: {},
        next: null,
        parent: null,
        shadow: false,
        topLevel: true,
        x: 0,
        y: 0
    });
    block('b1', 'spotpear_sensors_temperature');
    block('b2', 'spotpear_pin_setDigitalOutput');
    t.equal(vm.runtime.capabilities.uploadBlock().blocked, false, '? blocks do not block');
    block('b3', 'spotpear_sensors_nope');
    block('b4', 'spotpear_sensors_nope');
    t.same(vm.runtime.capabilities.uploadBlock(), {
        blocked: true,
        opcodes: ['spotpear_sensors_nope'],
        reasons: ['The program uses 1 block that cannot run on this board: sensors: nope']
    });
    t.same(vm.runtime.capabilities.usedOpcodes().sort(),
        ['spotpear_pin_setDigitalOutput', 'spotpear_sensors_nope', 'spotpear_sensors_temperature']);
    t.end();
});

test('driversForProgram: the drivers of the packs a program imports, in /lib/', async t => {
    const vm = await loadC3();
    vm.addBlockPack(example.pack, example.blocks, {source: 'bundled', driver: example.driver});
    addSensors(vm);
    const program = 'from spotpear import *\nimport ledstrip\n\nledstrip.strip_show()\n';
    t.same(driversForProgram(vm.runtime, C3, program),
        [{path: '/lib/ledstrip.py', module: 'ledstrip', pack: 'example-led-strip', text: example.driver}]);
    t.same(driversForProgram(vm.runtime, C3, 'import sensors, ledstrip as l\n').map(d => d.path),
        ['/lib/ledstrip.py', '/lib/sensors.py']);
    t.same(driversForProgram(vm.runtime, C3, 'print(1)\n'), []);
    t.same(driversForProgram(vm.runtime, 'spotpear-s3-amoled-143', 'import ledstrip\nimport sensors\n')
        .map(d => d.pack), ['example-led-strip'], 'only packs for that board');
    t.equal(programImports('from sensors.sub import x', 'sensors'), true);
    t.equal(programImports('import sensorsx', 'sensors'), false);
    t.equal(programImports('# import sensors', 'sensors'), false);
    t.equal(programImports('    import sensors', 'sensors'), true);
    t.end();
});

test('driversForProgram: a driver brings the drivers it imports', async t => {
    const vm = await loadC3();
    vm.addBlockPack(example.pack, example.blocks, {source: 'bundled', driver: example.driver});
    const sensors = sensorPack();
    vm.addBlockPack(sensors.pack, sensors.blocks, {driver: 'import ledstrip\n\ndef read():\n    return 1\n'});
    t.same(driversForProgram(vm.runtime, C3, 'import sensors\n').map(d => d.path),
        ['/lib/ledstrip.py', '/lib/sensors.py']);
    t.same(driversForProgram(vm.runtime, C3, 'import ledstrip\n').map(d => d.path), ['/lib/ledstrip.py'],
        'not the drivers that import it');
    t.end();
});

test('driversForProgram: a driver brings the native modules it imports, as bytes with their ABI', async t => {
    const vm = await loadC3();
    const sensors = sensorPack();
    const mpy = new Uint8Array([77, 6, 0, 31]);
    vm.addBlockPack(sensors.pack, sensors.blocks, {
        driver: sensors.driver,
        natives: [{module: 'sensors_ir', abi: 1, mpy}],
        nativeBlocks: ['temperature']
    });
    t.same(driversForProgram(vm.runtime, C3, 'import sensors\n'), [
        {path: '/lib/sensors.py', module: 'sensors', pack: 'test-sensors', text: sensors.driver},
        {path: '/lib/sensors_ir.mpy', module: 'sensors_ir', pack: 'test-sensors', bytes: mpy, abi: 1}
    ]);
    t.same(driversForProgram(vm.runtime, C3, 'print(1)\n'), [], 'not without the driver');
    t.end();
});

test('blocks that reach C++ are ✗ until a board with the SpotPear firmware they were built for is connected',
    async t => {
        const vm = await loadC3();
        const sensors = sensorPack();
        const opcode = 'spotpear_sensors_temperature';
        const add = natives => vm.addBlockPack(sensors.pack, sensors.blocks, {
            driver: sensors.driver, natives, nativeBlocks: ['temperature']
        });
        const firmwareReason = () => (vm.runtime.capabilities.report.blocks[opcode].reasons
            .find(reason => reason.kind === 'firmware') || {}).text;

        add([]);
        await vm.runtime.capabilities.check();
        t.equal(vm.runtime.capabilities.stateOf(opcode), 'missing', 'not built: known without a board');
        t.equal(firmwareReason(), NATIVE_NOT_BUILT);
        t.notMatch(vm.runtime.capabilities.report.blocks.spotpear_sensors_nope.reasons
            .map(reason => reason.kind).join(','), /firmware/, 'the other blocks are left alone');
        vm.removeBlockPack(sensors.pack.id);

        add([{module: 'sensors_ir', abi: 1, mpy: new Uint8Array(4)}]);
        await vm.runtime.capabilities.check();
        t.equal(firmwareReason(), undefined, 'built, no board yet: nothing to say');

        connectFake(vm, {state: 'compatible', machine: 'micro:bit with nRF52833'}, {});
        t.equal(vm.runtime.capabilities.stateOf(opcode), 'missing');
        t.equal(firmwareReason(),
            'Needs the SpotPear micro:bit firmware (V2, SpotPear ABI 1): this block runs the extension\'s C++.');

        connectFake(vm, {state: 'compatible', machine: 'micro:bit with nRF52833 (SpotPear ABI 1)'}, {});
        t.equal(firmwareReason(), undefined, 'the firmware it was built for');
        t.end();
    });

const targetPack = () => {
    const sensors = sensorPack();
    sensors.pack.packVersion = 2;
    sensors.pack.boards = ['bbc-microbit', C3];
    sensors.pack.targets = {[C3]: {driver: 'esp32/sensors.py', unavailable: {temperature: 'needs the compass'}}};
    return sensors;
};

test('driversForProgram: a board with a driver of its own in pack.targets gets that one, without natives', async t => {
    const vm = await loadC3();
    const sensors = targetPack();
    const esp32 = 'import machine\n\ndef temperature():\n    return 2\n';
    vm.addBlockPack(sensors.pack, sensors.blocks, {
        driver: sensors.driver,
        natives: [{module: 'sensors_ir', abi: 1, mpy: new Uint8Array(4)}],
        nativeBlocks: ['temperature'],
        targetDrivers: {'esp32/sensors.py': esp32}
    });
    t.same(driversForProgram(vm.runtime, C3, 'import sensors\n'),
        [{path: '/lib/sensors.py', module: 'sensors', pack: 'test-sensors', text: esp32}]);
    t.same(driversForProgram(vm.runtime, 'bbc-microbit', 'import sensors\n').map(d => d.path),
        ['/lib/sensors.py', '/lib/sensors_ir.mpy'], 'the micro:bit gets the pack\'s own driver and its natives');
    t.end();
});

test('driversForProgram: the natives built for an ESP32 board go with that board\'s driver', async t => {
    const vm = await loadC3();
    const sensors = targetPack();
    const esp32 = 'import machine\n\ndef temperature():\n    return _native("sensors_ir").temperature()\n';
    const mpy = new Uint8Array([77, 6, 11, 31]);
    vm.addBlockPack(sensors.pack, sensors.blocks, {
        driver: sensors.driver,
        natives: [
            {module: 'sensors_ir', abi: 1, mpy: new Uint8Array(4)},
            {module: 'sensors_ir', abi: 1, board: C3, arch: 'rv32imc', entries: 196, mpy}
        ],
        nativeBlocks: ['temperature'],
        targetDrivers: {'esp32/sensors.py': esp32}
    });
    t.same(driversForProgram(vm.runtime, C3, 'import sensors\n'), [
        {path: '/lib/sensors.py', module: 'sensors', pack: 'test-sensors', text: esp32},
        {
            path: '/lib/sensors_ir.mpy',
            module: 'sensors_ir',
            pack: 'test-sensors',
            bytes: mpy,
            abi: 1,
            esp: true,
            entries: 196
        }
    ]);
    t.same(driversForProgram(vm.runtime, 'bbc-microbit', 'import sensors\n').map(d => d.esp),
        [void 0, void 0], 'the micro:bit gets its own natives');
    t.end();
});

test('blocks that reach natives built for an ESP32 board need a firmware with the ESP32 runtime', async t => {
    const vm = await loadC3();
    const sensors = targetPack();
    vm.addBlockPack(sensors.pack, sensors.blocks, {
        driver: sensors.driver,
        natives: [{module: 'sensors_ir', abi: 1, board: C3, arch: 'rv32imc', mpy: new Uint8Array(4)}],
        nativeBlocks: ['nope'],
        targetDrivers: {'esp32/sensors.py': sensors.driver}
    });
    const opcode = 'spotpear_sensors_nope';
    const firmwareReason = () => (vm.runtime.capabilities.report.blocks[opcode].reasons
        .find(reason => reason.kind === 'firmware') || {}).text;
    await vm.runtime.capabilities.check();
    t.notOk(firmwareReason(), 'not known before a board is connected');
    connectFake(vm, {state: 'compatible', machine: 'Spotpear C3-1.44 MiniTV (version 4e19a2042b) with ESP32C3'}, {});
    await vm.runtime.capabilities.check();
    t.equal(firmwareReason(), 'Needs a SpotPear firmware with the ESP32 runtime for MakeCode C++ (SpotPear ESP ' +
        'ABI 1): this block runs the extension\'s C++.');
    connectFake(vm, {
        state: 'compatible',
        machine: 'Spotpear C3-1.44 MiniTV (version c65a092c3f) with ESP32C3 (SpotPear ESP ABI 1)'
    }, {});
    await vm.runtime.capabilities.check();
    t.notOk(firmwareReason(), 'the board has the runtime');
    t.end();
});

test('blocks a pack\'s target lists are ✗ on that board, with why; its natives are not asked for', async t => {
    const vm = await loadC3();
    const sensors = targetPack();
    vm.addBlockPack(sensors.pack, sensors.blocks, {
        driver: sensors.driver,
        natives: [],
        nativeBlocks: ['temperature', 'nope'],
        targetDrivers: {'esp32/sensors.py': sensors.driver}
    });
    await vm.runtime.capabilities.check();
    const reasons = opcode => vm.runtime.capabilities.report.blocks[opcode].reasons;
    t.equal(vm.runtime.capabilities.stateOf('spotpear_sensors_temperature'), 'missing');
    t.same(reasons('spotpear_sensors_temperature')[0], {kind: 'board', text: 'Not on this board: needs the compass'});
    t.notOk(reasons('spotpear_sensors_nope').some(reason => reason.kind === 'firmware'),
        'no firmware reason: the C3 has its own driver');
    t.end();
});

test('markNativeBlocks: only the blocks of a module that did not compile are ✗ when others did', t => {
    const report = {blocks: {
        a_s_ir: {state: 'ok', reasons: []},
        a_s_sonar: {state: 'ok', reasons: []}
    }};
    const pack = {
        blocks: {categories: [{id: 's'}]},
        nativeBlocks: ['ir', 'sonar'],
        unbuiltBlocks: ['sonar'],
        natives: [{module: 'ir', abi: 1}]
    };
    const marked = markNativeBlocks(report, 'a', [pack], {machine: 'micro:bit (SpotPear ABI 1)'});
    t.equal(marked.blocks.a_s_ir.state, 'ok');
    t.equal(marked.blocks.a_s_sonar.state, 'missing');
    t.equal(marked.blocks.a_s_sonar.reasons[0].text, NATIVE_BUILD_FAILED);
    t.end();
});

test('markNativeBlocks: an event hat that reaches C++ is ✗ too, under its own opcode', t => {
    // The importer lists a MakeCode event block (the Pybit's "on IR receiving") by its hat's opcode.
    const report = {blocks: {
        a_s_ir: {state: 'ok', reasons: []},
        event_s_irCallBack: {state: 'ok', reasons: []}
    }};
    const pack = {
        blocks: {categories: [{id: 's'}], hats: [{opcode: 'event_s_irCallBack'}]},
        nativeBlocks: ['event_s_irCallBack'],
        natives: []
    };
    const notBuilt = markNativeBlocks(report, 'a', [pack], null);
    t.equal(notBuilt.blocks.event_s_irCallBack.state, 'missing', 'not built: known without a board');
    t.same(notBuilt.blocks.event_s_irCallBack.reasons[0], {kind: 'firmware', text: NATIVE_NOT_BUILT});
    t.equal(notBuilt.blocks.a_s_ir.state, 'ok', 'the other blocks are left alone');
    const built = Object.assign({}, pack, {natives: [{module: 'ir', abi: 1}]});
    t.equal(markNativeBlocks(report, 'a', [built], {machine: 'micro:bit with nRF52833'})
        .blocks.event_s_irCallBack.state, 'missing', 'built, on a board without the firmware');
    t.equal(markNativeBlocks(report, 'a', [built], {machine: 'micro:bit with nRF52833 (SpotPear ABI 1)'}), report,
        'on the firmware it was built for');
    t.end();
});

test('markNativeBlocks leaves a report alone when no pack reaches C++', t => {
    const report = {blocks: {a_b_c: {state: 'ok', reasons: []}}};
    t.equal(markNativeBlocks(report, 'a', [{nativeBlocks: [], natives: []}], null), report);
    t.end();
});

const fetchedPack = () => {
    const sensors = sensorPack();
    const raw = 'https://raw.githubusercontent.com/o/r/1.0.0/';
    return {
        pack: Object.assign({}, sensors.pack, {
            packVersion: 2,
            id: 'drv-test',
            driver: void 0,
            fetch: {
                module: 'chip',
                sources: [{
                    name: 'r',
                    repo: 'https://github.com/o/r',
                    version: '1.0.0',
                    licence: 'MIT',
                    files: [
                        {url: `${raw}chip/__init__.py`, sha256: 'a'.repeat(64), as: 'chip/__init__.py'},
                        {url: `${raw}chip/basic.py`, sha256: 'b'.repeat(64), as: 'chip/basic.py'}
                    ]
                }],
                compat: ['spotpear_time', 'spotpear_parts', 'busio']
            }
        }),
        blocks: Object.assign({}, sensors.blocks, {
            categories: sensors.blocks.categories.map(c => Object.assign({}, c, {id: 'chip'}))
        }),
        libraries: [{as: 'chip/__init__.py', text: ''}, {as: 'chip/basic.py', text: 'X = 1\n'}]
    };
};

test('driversForProgram: a fetched driver goes with the compat modules it needs, in its folders', async t => {
    const vm = await loadC3();
    const drv = fetchedPack();
    vm.addBlockPack(drv.pack, drv.blocks, {libraries: drv.libraries});
    const compat = require('@spotpear/boards').compatModules();
    t.same(driversForProgram(vm.runtime, C3, 'import spotpear_parts\nimport chip.basic\n'), [
        {path: '/lib/spotpear_time.py', module: 'spotpear_time', pack: 'drv-test', text: compat.spotpear_time},
        {path: '/lib/spotpear_parts.py', module: 'spotpear_parts', pack: 'drv-test', text: compat.spotpear_parts},
        {path: '/lib/busio.py', module: 'busio', pack: 'drv-test', text: compat.busio},
        {path: '/lib/chip/__init__.py', module: 'chip', pack: 'drv-test', text: ''},
        {path: '/lib/chip/basic.py', module: 'chip.basic', pack: 'drv-test', text: 'X = 1\n'}
    ]);
    t.same(driversForProgram(vm.runtime, C3, 'from chip import basic\n').length, 5);
    t.same(driversForProgram(vm.runtime, C3, 'import spotpear_parts\n'), [], 'only with the module');
    t.equal(programImports('import chip.basic', 'chip'), true);
    t.equal(programImports('import chip.basic as b, os', 'chip'), true);
    t.end();
});

test('driversForProgram: two fetched packs share a compat module and a file of the same path once', async t => {
    const vm = await loadC3();
    const one = fetchedPack();
    vm.addBlockPack(one.pack, one.blocks, {libraries: one.libraries});
    const two = fetchedPack();
    two.pack.id = 'drv-test-two';
    two.blocks.categories[0].id = 'chiptwo';
    vm.addBlockPack(two.pack, two.blocks, {libraries: two.libraries});
    t.same(driversForProgram(vm.runtime, C3, 'import chip.basic\n').map(d => d.path),
        ['/lib/spotpear_time.py', '/lib/spotpear_parts.py', '/lib/busio.py', '/lib/chip/__init__.py',
            '/lib/chip/basic.py']);
    t.end();
});

test('driversForProgram on the micro:bit: its own layer and each package joined by the editor\'s flattener',
    async t => {
        const vm = await loadC3();
        const drv = fetchedPack();
        drv.pack.boards = [C3, 'bbc-microbit'];
        vm.addBlockPack(drv.pack, drv.blocks, {libraries: drv.libraries});
        const calls = [];
        vm.setPackageFlattener((fetch, libraries) => {
            calls.push([fetch, libraries]);
            return [{as: 'chip.py', text: 'X = 1  # joined\n'}];
        });
        const compat = require('@spotpear/boards').compatModules('microbit');
        t.same(driversForProgram(vm.runtime, 'bbc-microbit', 'import spotpear_parts\nimport chip.basic\n'), [
            {path: '/lib/spotpear_time.py', module: 'spotpear_time', pack: 'drv-test', text: compat.spotpear_time},
            {path: '/lib/spotpear_parts.py', module: 'spotpear_parts', pack: 'drv-test', text: compat.spotpear_parts},
            {path: '/lib/busio.py', module: 'busio', pack: 'drv-test', text: compat.busio},
            {path: '/lib/chip.py', module: 'chip', pack: 'drv-test', text: 'X = 1  # joined\n', mustCompile: true}
        ]);
        t.same(calls, [[drv.pack.fetch, drv.libraries]]);
        t.match(compat.busio, /^import microbit$/m, 'the micro:bit\'s busio');
        t.same(driversForProgram(vm.runtime, C3, 'import chip.basic\n').map(d => d.path),
            ['/lib/spotpear_time.py', '/lib/spotpear_parts.py', '/lib/busio.py', '/lib/chip/__init__.py',
                '/lib/chip/basic.py'], 'a board with folders gets the files as they are');
        t.equal(calls.length, 1, 'and is not flattened for');
        t.end();
    });

test('driversForProgram on the micro:bit: a package that cannot be joined, or no flattener, says why', async t => {
    const vm = await loadC3();
    const drv = fetchedPack();
    drv.pack.boards = [C3, 'bbc-microbit'];
    vm.addBlockPack(drv.pack, drv.blocks, {libraries: drv.libraries});
    let drivers = driversForProgram(vm.runtime, 'bbc-microbit', 'import chip.basic\n');
    t.same(drivers.filter(d => d.error), [{
        path: '/lib/chip.py',
        module: 'chip',
        pack: 'drv-test',
        error: 'The Test sensors pack cannot go to this board: its files are in folders, which this board does not ' +
            'have, and this editor cannot join them into one module.'
    }]);
    vm.setPackageFlattener(() => {
        throw new Error('chip cannot be joined into one module: X is defined by chip/a.py and chip/b.py');
    });
    drivers = driversForProgram(vm.runtime, 'bbc-microbit', 'import chip.basic\n');
    t.same(drivers.filter(d => d.error).map(d => d.error), ['The Test sensors pack cannot go to this board: chip ' +
        'cannot be joined into one module: X is defined by chip/a.py and chip/b.py']);
    t.end();
});

test('a fetched pack is refused without the text of every file it lists', async t => {
    const vm = await loadC3();
    const drv = fetchedPack();
    t.throws(() => vm.addBlockPack(drv.pack, drv.blocks, {libraries: drv.libraries.slice(1)}),
        /chip\/__init__\.py was not fetched/);
    t.end();
});
