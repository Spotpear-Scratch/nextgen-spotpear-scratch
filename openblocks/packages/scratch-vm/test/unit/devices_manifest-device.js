const fs = require('fs');
const path = require('path');
const {test} = require('tap');

const {getBundledBoard, loadBundledBoards} = require('@spotpear/boards');

const Runtime = require('../../src/engine/runtime');
const VirtualMachine = require('../../src/virtual-machine');
const createManifestDeviceClass = require('../../src/devices/manifest-device');
const BoardRegistry = require('../../src/devices/board-registry');

/** The C3's getInfo() snapshot (same file as @spotpear/boards test/fixtures/spotpear-c3-getinfo.json). */
const oldC3Info = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/spotpear-c3-getinfo.json'), 'utf8'));

const c3 = getBundledBoard('spotpear-c3-minitv-144');

/**
 * A small board for registration tests.
 * @param {object} [overrides] - manifest fields to override
 * @returns {{manifest: object, blocks: object}} manifest and blocks
 */
const fakeBoard = (overrides = {}) => ({
    manifest: Object.assign({
        manifestVersion: 1,
        id: 'test-board-x',
        deviceId: 'testboardx',
        name: 'Test Board X',
        icon: 'icon.svg',
        programMode: ['upload'],
        connection: {transport: 'serial', baudRate: 9600, pnpIds: ['USB\\VID_1234&PID_0001']},
        firmware: {
            version: 'v1',
            images: [{name: 'app', addr: '0x10000', url: 'app.bin'}]
        },
        blocks: 'blocks.json',
        python: {module: 'testboard', imports: ['from testboard import *'], setup: 'setup()\n'}
    }, overrides),
    blocks: {
        categories: [{
            id: 'led',
            name: 'LED',
            color1: '#111111',
            color2: '#222222',
            color3: '#333333',
            blocks: [
                {opcode: 'on', blockType: 'command', text: 'LED on', python: {code: 'led.on()\n'}},
                {opcode: 'level',
                    blockType: 'reporter',
                    text: 'level of [PIN]',
                    arguments: {PIN: {type: 'menu', menu: 'pins', default: '1'}},
                    python: {code: 'pin${PIN:field}.value()', order: 'ATOMIC'}}
            ],
            menus: {pins: {items: [{text: '1', value: '1'}, {text: '2', value: '2'}]}}
        }],
        hats: [{
            opcode: 'event_whentestboardxbegin',
            blockType: 'hat',
            text: 'when x begins',
            python: {hat: {kind: 'begin'}}
        }]
    }
});

test('the manifest device for the C3 reports its getInfo() snapshot (pins as inputs since TODO 37)', t => {
    const Device = createManifestDeviceClass(c3.manifest, c3.blocks, 'static/boards/spotpear-c3-minitv-144/');
    const runtime = new Runtime();
    const device = new Device(runtime, 'spotpear');
    t.equal(device.DEVICE_ID, 'spotpear');
    // The capability slot and hover tooltip (TODO 40) sit on every block; the rest is the historic snapshot.
    const withoutCapability = info => info.map(category => Object.assign({}, category, {
        blocks: category.blocks.map(block => {
            if (block === '---') return block;
            const {capability, tooltip, ...rest} = block;
            t.same(capability, {state: 'unknown', requirements: []}, 'unknown until a report exists');
            t.type(tooltip, 'function');
            return rest;
        })
    }));
    // The menus filled at run time (the project's names, the enabled engines: TODO 27, 66; the pins, which name
    // the parts of the wiring diagram: TODO 129) name a device method instead of the snapshot's static items; the
    // snapshot keeps what `toDeviceInfo` resolves, which is what a pin menu lists without a diagram.
    const dynamicMenus = [];
    const withStaticMenus = info => info.map((category, i) => Object.assign({}, category, {
        menus: Object.fromEntries(Object.entries(category.menus).map(([name, menu]) => {
            if (typeof menu.items !== 'string') return [name, menu];
            dynamicMenus.push(`${category.id}.${name}=${menu.items}`);
            return [name, Object.assign({}, menu, {items: oldC3Info[i].menus[name].items})];
        }))
    }));
    t.same(withStaticMenus(withoutCapability(device.getInfo())), oldC3Info);
    device.getInfo().forEach((category, i) => Object.entries(category.menus).forEach(([name, menu]) => {
        if (!String(menu.items).startsWith('wiringPinsMenu_')) return;
        t.same(device[menu.items](), oldC3Info[i].menus[name].items, `${category.id}.${name} without a diagram`);
    }));
    t.same(dynamicMenus, [
        'pin.pins=wiringPinsMenu_board_pin_pins',
        'pin.touchPins=wiringPinsMenu_board_pin_touchPins',
        'engines.i2cEnabled=enabledEnginesMenu_i2c',
        'engines.uartEnabled=enabledEnginesMenu_uart',
        'engines.spiEnabled=enabledEnginesMenu_spi',
        'engines.pwmEnabled=enabledEnginesMenu_pwm',
        'engines.anyPins=wiringPinsMenu_board_engines_anyPins',
        'engines.anyPinsOrNone=wiringPinsMenu_board_engines_anyPinsOrNone',
        'engines.i2cPins=wiringPinsMenu_board_engines_i2cPins',
        'engines.uartPins=wiringPinsMenu_board_engines_uartPins',
        'engines.spiPins=wiringPinsMenu_board_engines_spiPins',
        'engines.spiPinsOrNone=wiringPinsMenu_board_engines_spiPinsOrNone',
        'engines.pwmPins=wiringPinsMenu_board_engines_pwmPins',
        'sprites.projectSprites=projectSpritesMenu',
        'sprites.projectCostumes=projectCostumesMenu',
        'sprites.projectBackdrops=projectBackdropsMenu',
        'sound.outputs=enabledEnginesMenu_audio',
        'sound.projectSounds=projectSoundsMenu'
    ], 'exactly these menus are dynamic');
    t.not(device.getInfo(), device.getInfo(), 'every call returns fresh objects');
    t.same(Device.LIBRARY_INFO, {
        deviceId: 'spotpear',
        boardId: 'spotpear-c3-minitv-144',
        type: 'spotpear',
        name: 'SpotPear C3-1.44',
        pnpidList: ['USB\\VID_303A&PID_1001'],
        serialConfig: {baudRate: 115200, dataBits: 8, stopBits: 1},
        programMode: ['upload']
    });
    // The version and flash parameters are whatever board-firmware staged last; the shape is what is checked.
    const {firmware} = c3.manifest;
    const flash = {};
    ['built', 'chip', 'flashSize', 'flashMode', 'flashFreq'].forEach(key => {
        if (firmware[key] !== undefined) flash[key] = firmware[key];
    });
    // each image: its versioned path, size and sha256 (the flasher refuses a download that does not match)
    const image = name => {
        const entry = firmware.images.find(i => i.name === name);
        return {url: `static/boards/spotpear-c3-minitv-144/${entry.url}`, size: entry.size, sha256: entry.sha256};
    };
    t.same(Device.FIRMWARE, Object.assign({
        version: firmware.version,
        board: 'spotpear-c3-minitv-144',
        apiVersion: firmware.apiVersion,
        release: firmware.release,
        recovery: ['reset-pulse', 'reacquire']
    }, flash, {
        bootloader: Object.assign({addr: 0x0}, image('bootloader')),
        partitionTable: Object.assign({addr: 0x8000}, image('partitionTable')),
        app: Object.assign({addr: 0x10000}, image('app'))
    }));
    t.equal(Device.MANIFEST, c3.manifest);
    t.equal(Device.BLOCKS, c3.blocks);
    // The peripheral registered itself with the runtime and set the realtime baud rate.
    t.equal(runtime.peripheralExtensions.spotpear, device._peripheral);
    t.equal(device._peripheral.pnpidList[0], 'USB\\VID_303A&PID_1001');
    t.equal(device._peripheral.firmware.version, firmware.version);
    t.equal(device._peripheral.deviceOpt.type, 'spotpear');
    t.end();
});

test('a runtime starts with the bundled boards', t => {
    const runtime = new Runtime();
    t.ok(runtime.boards instanceof BoardRegistry);
    const ids = runtime.boards.list().map(board => board.id);
    t.ok(ids.includes('spotpear-c3-minitv-144'));
    t.ok(ids.includes('example-blink'));
    t.equal(runtime.boards.get('spotpear').bundled, true);
    t.equal(runtime.boards.get('spotpear').baseUrl, 'static/boards/spotpear-c3-minitv-144/');
    t.ok(runtime.boards.get('spotpear').icon.startsWith('<svg'));
    t.equal(runtime.boards.get('nope'), null);
    t.end();
});

test('registering a board at runtime makes it loadable as a device', async t => {
    const vm = new VirtualMachine();
    const {manifest, blocks} = fakeBoard();
    const entry = vm.addBoardFromManifest(manifest, blocks, 'https://boards.test/x/manifest.json');
    t.equal(entry.deviceId, 'testboardx');
    t.equal(entry.bundled, false);
    t.equal(entry.DeviceClass.FIRMWARE.app.url, 'https://boards.test/x/app.bin');

    const devices = await vm.extensionManager.getDeviceList();
    const listed = devices.find(device => device.deviceId === 'testboardx');
    t.same(listed, {
        deviceId: 'testboardx',
        boardId: 'test-board-x',
        type: 'testboardx',
        name: 'Test Board X',
        hide: false,
        pnpidList: ['USB\\VID_1234&PID_0001'],
        serialConfig: {baudRate: 9600, dataBits: 8, stopBits: 1},
        programMode: ['upload'],
        isLoaded: false,
        bundled: false
    });

    const added = [];
    vm.on(Runtime.DEVICE_EXTENSION_ADDED, info => added.push(info));
    await vm.extensionManager.loadDeviceURL('testboardx');
    t.equal(vm.extensionManager.isDeviceLoaded('testboardx'), true);
    const descriptor = {deviceId: 'testboardx', type: 'testboardx', pnpIdList: ['USB\\VID_1234&PID_0001']};
    t.same(vm.runtime.getDevice(), descriptor);
    t.equal(added.length, 1);
    t.same(added[0].categoryInfoArray.map(category => category.id), ['testboardx_led']);
    const opcodes = added[0].categoryInfoArray[0].blocks.map(block => block.json.type);
    t.same(opcodes, ['testboardx_led_on', 'testboardx_led_level']);
    t.equal(typeof vm.runtime.getOpcodeFunction('testboardx_led_on'), 'function');

    // The project remembers the device id, stamped with the board's blocks version (1: it declares none).
    t.same(JSON.parse(vm.toJSON()).device, Object.assign({}, descriptor, {blocksVersion: 1}));

    // Removing the board unloads it and drops it from the list.
    t.equal(vm.removeBoard('testboardx'), true);
    t.equal(vm.runtime.getDevice().deviceId, null);
    t.equal(vm.runtime.boards.has('testboardx'), false);
    t.equal(vm.removeBoard('testboardx'), false);
    await t.rejects(vm.extensionManager.loadDeviceURL('testboardx'), /can not find device testboardx/);
});

test('duplicate and invalid boards are rejected', t => {
    const runtime = new Runtime();
    const {manifest, blocks} = fakeBoard();
    runtime.registerBoard(manifest, blocks, null);
    t.throws(() => runtime.registerBoard(manifest, blocks, null), /device id "testboardx" is already registered/);
    t.throws(() => runtime.registerBoard(fakeBoard({deviceId: 'other'}).manifest, blocks, null),
        /id "test-board-x" is already registered/);
    t.throws(() => runtime.registerBoard(fakeBoard({id: 'spotpear-clone', deviceId: 'spotpear'}).manifest, blocks),
        /device id "spotpear" is already registered \(spotpear-c3-minitv-144\)/);
    const noBaud = fakeBoard({id: 'bad', deviceId: 'bad', connection: {transport: 'serial'}}).manifest;
    t.throws(() => runtime.registerBoard(noBaud, blocks), /manifest\.connection\.baudRate: required/);
    t.throws(() => runtime.registerBoard(fakeBoard({id: 'bad', deviceId: 'bad'}).manifest, {categories: []}),
        /blocks\.categories: must not be empty/);
    t.throws(() => runtime.boards.unregister('spotpear'), /bundled with the editor/);
    t.equal(runtime.boards.list().length, loadBundledBoards().length + 1, 'the bundled boards plus the one registered');
    t.end();
});

test('asset store menus and the display box (WS9)', t => {
    const {manifest, blocks} = fakeBoard({features: ['display-466x466', 'touch']});
    blocks.categories[0].menus.assetImages = {items: []};
    blocks.categories[0].menus.assetSounds = {items: []};
    blocks.categories[0].menus.everything = {items: [], dynamic: 'assets'};
    blocks.categories[0].blocks.push({
        opcode: 'showAsset',
        blockType: 'command',
        text: 'show [NAME]',
        arguments: {NAME: {type: 'menu', menu: 'assetImages'}},
        python: {code: 'show_asset(${NAME:field})\n'}
    });
    const Device = createManifestDeviceClass(manifest, blocks, null);
    t.same(Device.DISPLAY, {width: 466, height: 466}, 'the display box comes from the display-WxH feature');
    t.same(createManifestDeviceClass(fakeBoard().manifest, fakeBoard().blocks, null).DISPLAY,
        {width: 128, height: 128}, 'without a display feature the box is 128 x 128');
    t.same(createManifestDeviceClass(fakeBoard({display: {width: 240, height: 135}}).manifest,
        fakeBoard().blocks, null).DISPLAY, {width: 240, height: 135}, 'an explicit display field wins');
    t.same(createManifestDeviceClass(fakeBoard({display: {width: 128, height: 64, monochrome: true}}).manifest,
        fakeBoard().blocks, null).SPRITES, {box: {width: 64, height: 32}, swapGB: false, monochrome: true},
    'a monochrome display asks for dithered costumes');
    t.equal(Device.SPRITES.monochrome, false, 'a colour display does not');

    const runtime = new Runtime();
    const device = new Device(runtime, 'testboardx');
    const menus = device.getInfo()[0].menus;
    t.same(menus.pins.items, [{text: '1', value: '1'}, {text: '2', value: '2'}], 'static menus are untouched');
    t.equal(menus.assetImages.items, 'assetMenuImages', 'a reserved empty menu becomes dynamic');
    t.equal(menus.assetSounds.items, 'assetMenuSounds');
    t.equal(menus.everything.items, 'assetMenuAll', 'the dynamic key selects the menu function');

    t.same(device.assetMenuImages(), [{text: '(no assets)', value: ''}], 'an empty store yields a placeholder');
    device.peripheral.assetIndex = [
        {name: 'cat', kind: 'image', file: 'cat.bin', format: 'rgb565', bytes: 1, md5: 'a'},
        {name: 'pop', kind: 'sound', file: 'pop.wav', format: 'wav', bytes: 1, md5: 'b'}
    ];
    t.same(device.assetMenuImages(), [{text: 'cat', value: 'cat'}]);
    t.same(device.assetMenuSounds(), [{text: 'pop', value: 'pop'}]);
    t.same(device.assetMenuAll(), [{text: 'cat', value: 'cat'}, {text: 'pop', value: 'pop'}]);
    t.end();
});

test('project name menus and enabled-engine menus are filled by device methods (TODO 27, 66)', t => {
    const Device = createManifestDeviceClass(c3.manifest, c3.blocks, null);
    const runtime = new Runtime();
    const device = new Device(runtime, 'spotpear');
    const info = device.getInfo();
    const category = id => info.find(c => c.id === id);
    t.equal(category('sprites').menus.projectSprites.items, 'projectSpritesMenu');
    t.equal(category('sprites').menus.projectSprites.acceptReporters, true, 'a variable can be dropped on it');
    t.equal(category('sprites').menus.projectCostumes.items, 'projectCostumesMenu');
    t.equal(category('sound').menus.projectSounds.items, 'projectSoundsMenu');
    t.equal(category('engines').menus.uartEnabled.items, 'enabledEnginesMenu_uart');
    t.equal(category('engines').menus.i2cEnabled.items, 'enabledEnginesMenu_i2c');
    t.equal(category('sound').menus.outputs.items, 'enabledEnginesMenu_audio');
    t.same(category('engines').menus.uartEngines.items.map(i => i.value), ['1', '2'],
        'the enable block keeps the manifest list');
    t.same(device.projectSpritesMenu(), [{text: '(no sprites)', value: ''}]);
    t.same(device.projectCostumesMenu(null), [{text: '(no costumes)', value: ''}]);
    t.same(device.projectBackdropsMenu(), [{text: '(no backdrops)', value: ''}]);
    t.same(device.projectSoundsMenu(null), [{text: '(no sounds)', value: ''}]);
    t.same(device.enabledEnginesMenu_uart(null), [{text: 'enable UART #n first', value: ''}]);
    t.same(device.enabledEnginesMenu_i2c(null), [{text: '#1', value: '1'}], 'I2C #1 is implicit on the C3');
    t.same(device.enabledEnginesMenu_audio(null), [{text: 'no sound output enabled', value: ''}]);
    t.end();
});

test('a board with variants: the micro:bit starts as V2 and can be made a V1', async t => {
    const vm = new VirtualMachine();
    const entry = vm.runtime.boards.get('bbcmicrobit');
    const functionOf = name => (entry.manifest.pins.find(pin => pin.name === name) || {}).function;
    t.equal(entry.variant, 'v2');
    t.equal(functionOf('P3'), 'LED Col 3');
    t.equal(typeof functionOf('P9'), 'undefined');
    t.ok(entry.api.modules.microphone, 'V2 has the microphone');
    t.equal(typeof entry.written.pins.find(pin => pin.name === 'P3').function, 'undefined',
        'the manifest as written says nothing about the pins that differ');

    await vm.extensionManager.loadDeviceURL('bbcmicrobit');
    const device = vm.extensionManager.loadedDeviceObject();
    const pinTexts = () => device.wiringPinsMenu_board_pin_pins().map(item => item.text);
    t.ok(pinTexts().includes('P3 (LED Col 3)'));
    t.ok(pinTexts().includes('P9'));
    const report = await vm.checkCapabilities();
    t.equal(report.blocks.bbcmicrobit_sensor_logoTouched.state, 'ok');

    const events = [];
    const refreshed = [];
    vm.on(Runtime.BOARD_VARIANT_CHANGED, payload => events.push(payload));
    vm.on(Runtime.BLOCKSINFO_UPDATE, info => refreshed.push(info.id));
    t.equal(await vm.setBoardVariant('bbcmicrobit', 'v1'), true);
    t.same(events, [{deviceId: 'bbcmicrobit', variant: 'v1'}]);
    t.equal(vm.runtime.boards.get('bbcmicrobit'), entry, 'the entry is the same object');
    t.equal(entry.variant, 'v1');
    t.equal(functionOf('P3'), 'LED Col 1');
    t.equal(functionOf('P9'), 'LED Col 7');
    t.notOk(entry.api.modules.microphone, 'V1 has no microphone');
    t.ok(pinTexts().includes('P3 (LED Col 1)'), 'the pin menu of the loaded device follows');
    t.ok(pinTexts().includes('P9 (LED Col 7)'));
    t.ok(refreshed.includes('bbcmicrobit_pin'), 'the blocks are built again');
    t.equal(vm.runtime.capabilities.report.blocks.bbcmicrobit_sensor_logoTouched.state, 'missing');
    t.same(vm.runtime.capabilities.report.blocks.bbcmicrobit_sensor_logoTouched.reasons[0], {
        kind: 'variant',
        text: 'BBC micro:bit V1 does not have this'
    }, 'the report says it is the chosen version that lacks it');
    t.equal(vm.runtime.capabilities.report.blocks.bbcmicrobit_pin_setDigitalOutput.state, 'ok');

    // the same variant again changes nothing
    t.equal(await vm.setBoardVariant('bbcmicrobit', 'v1'), false);
    t.equal(events.length, 1);

    t.throws(() => vm.setBoardVariant('bbcmicrobit', 'v3'), /has no variant "v3"/);
    t.throws(() => vm.setBoardVariant('spotpear', 'v1'), /has no variant "v1"/);
    t.throws(() => vm.setBoardVariant('nosuchboard', 'v1'), /No board with device id/);
    t.equal(vm.runtime.boards.get('spotpear').variant, null);
});

test('a variant chosen before the board is loaded is the one it loads as', async t => {
    const vm = new VirtualMachine();
    t.equal(await vm.setBoardVariant('bbcmicrobit', 'v1'), true);
    await vm.extensionManager.loadDeviceURL('bbcmicrobit');
    const device = vm.extensionManager.loadedDeviceObject();
    t.ok(device.wiringPinsMenu_board_pin_pins().some(item => item.text === 'P9 (LED Col 7)'));
});

test('the connected micro:bit says which version it is, and that version comes into force', async t => {
    const vm = new VirtualMachine();
    await vm.extensionManager.loadDeviceURL('bbcmicrobit');
    const entry = vm.runtime.boards.get('bbcmicrobit');
    t.equal(entry.variant, 'v2');
    const events = [];
    vm.on(Runtime.BOARD_VARIANT_CHANGED, payload => events.push(payload));
    const verdict = machine => ({deviceId: 'bbcmicrobit', state: 'compatible', machine});

    vm.runtime.reportBoardCompatibility(verdict('micro:bit with nRF51822'));
    t.equal(entry.variant, 'v1');
    t.same(events, [{deviceId: 'bbcmicrobit', variant: 'v1'}]);

    // the same version again, a banner no version claims, a board that is not compatible: nothing changes
    vm.runtime.reportBoardCompatibility(verdict('micro:bit with nRF51822'));
    vm.runtime.reportBoardCompatibility(verdict('micro:bit with nRF99999'));
    vm.runtime.reportBoardCompatibility({deviceId: 'bbcmicrobit', state: 'no-firmware', machine: null});
    t.equal(entry.variant, 'v1');
    t.equal(events.length, 1);

    vm.runtime.reportBoardCompatibility(verdict('micro:bit with nRF52833'));
    t.equal(entry.variant, 'v2');

    // the link is told how this board is identified and written to, and which modules its settings need
    t.same(vm.runtime.peripheralExtensions.bbcmicrobit.link, {
        board: 'bbc-microbit',
        name: 'BBC micro:bit',
        identity: 'uname',
        bannerPrefix: 'micro:bit',
        filesystem: 'flat',
        modules: ['spotpear_ble']
    });
    t.end();
});
