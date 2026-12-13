/**
 * Smoke test for the SpotPear hardware device layer. Not part of the tap suite; run it with:
 *
 *     node test/smoke/spotpear-device.smoke.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const VirtualMachine = require('../../src/index');
const Runtime = require('../../src/engine/runtime');
const makeTestStorage = require('../fixtures/make-test-storage');

const EXPECTED_CATEGORY_IDS = [
    'spotpear_pin',
    'spotpear_engines',
    'spotpear_timer',
    'spotpear_display',
    'spotpear_sprites',
    'spotpear_sound',
    'spotpear_sensor',
    'spotpear_wireless',
    'spotpear_console'
];

const EXPECTED_OPCODES = [
    'spotpear_pin_setDigitalOutput',
    'spotpear_pin_setPwmOutput',
    'spotpear_pin_readDigitalPin',
    'spotpear_pin_readAnalogPin',
    'spotpear_pin_pinTouched',
    'spotpear_engines_enableI2c',
    'spotpear_engines_i2cScan',
    'spotpear_engines_i2cWrite',
    'spotpear_engines_i2cRead',
    'spotpear_engines_enableUart',
    'spotpear_engines_uartWrite',
    'spotpear_engines_uartReadLine',
    'spotpear_engines_uartRead',
    'spotpear_engines_uartAny',
    'spotpear_engines_enableSpi',
    'spotpear_engines_spiWrite',
    'spotpear_engines_spiRead',
    'spotpear_engines_enablePwm',
    'spotpear_engines_pwmDuty',
    'spotpear_engines_pwmFreq',
    'spotpear_engines_enableBuzzer',
    'spotpear_engines_disableEngine',
    'spotpear_timer_setTimer',
    'spotpear_display_setLED',
    'spotpear_display_drawPixel',
    'spotpear_display_drawLine',
    'spotpear_display_drawCircle',
    'spotpear_display_drawRectangle',
    'spotpear_display_drawRectangleOutline',
    'spotpear_display_drawCircleOutline',
    'spotpear_display_drawRoundedRectangle',
    'spotpear_display_drawArc',
    'spotpear_display_showImage',
    'spotpear_display_showImage16x16',
    'spotpear_display_show',
    'spotpear_display_clearDisplay',
    'spotpear_display_setBackgroundColor',
    'spotpear_display_rgb',
    'spotpear_sprites_createSprite',
    'spotpear_sprites_spriteGoTo',
    'spotpear_sprites_spriteMove',
    'spotpear_sprites_spriteGlide',
    'spotpear_sprites_spriteCostume',
    'spotpear_sprites_spriteNextCostume',
    'spotpear_sprites_spriteShow',
    'spotpear_sprites_spriteRemove',
    'spotpear_sprites_spriteX',
    'spotpear_sprites_spriteY',
    'spotpear_sprites_spriteCostumeNumber',
    'spotpear_sprites_spriteTouching',
    'spotpear_sound_playTone',
    'spotpear_sound_playNote',
    'spotpear_sound_toneStart',
    'spotpear_sound_toneStop',
    'spotpear_sound_setVolume',
    'spotpear_sound_stopAllSounds',
    'spotpear_sound_soundOutput',
    'spotpear_sensor_buttonIsPressed',
    'spotpear_wireless_openWirelessCommunication',
    'spotpear_wireless_closeWirelessCommunication',
    'spotpear_wireless_resetWirelessCommunication',
    'spotpear_wireless_sendWirelessMessage',
    'spotpear_wireless_receiveWirelessMessage',
    'spotpear_wireless_setWirelessCommunicationChannel',
    'spotpear_console_consolePrint'
];

const EXPECTED_DEVICE = {deviceId: 'spotpear', type: 'spotpear', pnpIdList: ['USB\\VID_303A&PID_1001']};

const VM_DEVICE_API = [
    'scanForPeripheral',
    'connectPeripheral',
    'disconnectPeripheral',
    'setPeripheralBaudrate',
    'writeToPeripheral',
    'uploadToPeripheral',
    'abortUploadToPeripheral',
    'uploadFirmwareToPeripheral',
    'getPeripheralIsConnected',
    'installDevice',
    'installDeviceExtensions'
];

const fixture = path.resolve(__dirname, '../fixtures/default.sb3');

const run = async () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());

    const events = {added: [], deviceAdded: [], deviceRemoved: [], modes: [], codeUpdates: 0};
    vm.on(Runtime.EXTENSION_ADDED, categoryInfo => events.added.push(categoryInfo.id));
    vm.on(Runtime.DEVICE_EXTENSION_ADDED, info => events.deviceAdded.push(info));
    vm.on(Runtime.DEVICE_EXTENSION_REMOVED, info => events.deviceRemoved.push(info));
    vm.on(Runtime.PROGRAM_MODE_UPDATE, data => events.modes.push(data));
    vm.on(Runtime.CODE_NEED_UPDATE, () => {
        events.codeUpdates++;
    });

    // A plain Scratch project loads without any device.
    const buffer = fs.readFileSync(fixture);
    await vm.loadProject(buffer);
    assert.strictEqual(vm.runtime.getDevice().deviceId, null);
    assert.strictEqual(vm.runtime.isRealtimeMode(), true);
    assert(!vm.runtime.getBlocksXML().some(category => category.id.startsWith('spotpear_')));

    // Device library.
    const devices = await vm.extensionManager.getDeviceList();
    const spotpear = devices.find(device => device.deviceId === 'spotpear');
    assert(spotpear, 'spotpear is in the device list');
    assert.strictEqual(spotpear.isLoaded, false);
    assert.strictEqual(spotpear.name, 'SpotPear C3-1.44');
    assert.strictEqual(spotpear.bundled, true);
    assert(devices.some(device => device.deviceId === 'exampleblink'), 'the second bundled board is listed');

    // Loading the device registers its categories and blocks.
    await vm.extensionManager.loadDeviceURL('spotpear');
    assert.strictEqual(vm.extensionManager.isDeviceLoaded('spotpear'), true);
    assert.deepStrictEqual(vm.runtime.getDevice(), EXPECTED_DEVICE);

    assert.strictEqual(events.deviceAdded.length, 1);
    const {deviceId, categoryInfoArray} = events.deviceAdded[0];
    assert.strictEqual(deviceId, 'spotpear');
    const categoryIds = categoryInfoArray.map(category => category.id);
    assert.deepStrictEqual(categoryIds, EXPECTED_CATEGORY_IDS);
    assert.deepStrictEqual(
        events.added.filter(id => id.startsWith('spotpear_')), EXPECTED_CATEGORY_IDS,
        'EXTENSION_ADDED fires once per device category');

    const opcodes = categoryInfoArray.flatMap(category =>
        category.blocks.filter(block => block.info !== '---').map(block => block.json.type));
    assert.deepStrictEqual(opcodes, EXPECTED_OPCODES);
    // Separators have no JSON, so skip them.
    const deviceBlockTypes = vm.runtime.getBlocksJSON()
        .filter(json => json && json.type.startsWith('spotpear_'))
        .map(json => json.type);
    assert.deepStrictEqual(deviceBlockTypes, EXPECTED_OPCODES);

    // Category colours, menus and the 16x16 matrix shadow.
    const display = categoryInfoArray.find(category => category.id === 'spotpear_display');
    assert.deepStrictEqual([display.color1, display.color2, display.color3], ['#9966FF', '#774DCB', '#774DCB']);
    assert.deepStrictEqual(Object.keys(display.menuInfo), ['ledStatus', 'font']);
    const findBlock = type => display.blocks.find(block => block.json && block.json.type === type);
    const showImage16x16 = findBlock('spotpear_display_showImage16x16');
    assert(showImage16x16.xml.includes('<shadow type="matrix16x16"><field name="MATRIX">'), showImage16x16.xml);
    const drawPixel = findBlock('spotpear_display_drawPixel');
    assert.deepStrictEqual(drawPixel.json.args0.map(arg => arg.name), ['SPOTPEAR_BADGE', 'X', 'Y', 'COLOR']);

    // Toolbox XML in realtime mode contains the device categories.
    let xml = vm.runtime.getBlocksXML();
    assert(xml.some(category =>
        category.id === 'spotpear_display' && category.xml.includes('<block type="spotpear_display_drawPixel">')));

    // Device blocks are registered as safe no-ops (they are turned into code, not executed).
    const drawPixelFunc = vm.runtime.getOpcodeFunction('spotpear_display_drawPixel');
    assert.strictEqual(typeof drawPixelFunc, 'function');
    assert.strictEqual(typeof drawPixelFunc({X: 1, Y: 1, COLOR: '#000000'}, {}), 'undefined');
    assert.strictEqual(vm.runtime.getLabelForOpcode('spotpear_display_rgb').category, 'extension');

    // Program mode.
    vm.runtime.setRealtimeMode(false);
    vm.runtime.setRealtimeMode(false); // no change, no event
    assert.deepStrictEqual(events.modes, [{isRealtimeMode: false}]);
    assert.strictEqual(vm.runtime.isRealtimeMode(), false);
    xml = vm.runtime.getBlocksXML();
    assert(xml.length > 0 && xml.every(category => category.id.startsWith('spotpear_')),
        'upload mode shows only the device categories');

    // Workspace edits request a code update.
    vm.blockListener({type: 'change', blockId: 'no-such-block', element: 'field', name: 'X', newValue: '1'});
    assert.strictEqual(events.codeUpdates, 1);

    // Saving remembers the device and program mode without listing the device as an extension.
    const json = JSON.parse(vm.toJSON());
    assert.deepStrictEqual(json.device, EXPECTED_DEVICE);
    assert.strictEqual(json.programMode, 'upload');
    assert(!json.extensions.includes('spotpear'));

    // Loading that project restores both.
    events.deviceAdded.length = 0;
    vm.runtime.setRealtimeMode(true);
    const zip = await JSZip.loadAsync(buffer);
    json.projectVersion = 3; // normally added by the project validator in loadProject
    await vm.deserializeProject(json, zip);
    assert.strictEqual(events.deviceRemoved.length, 1, 'the previous device is cleared before loading');
    assert.deepStrictEqual(events.deviceRemoved[0], {deviceId: 'spotpear'});
    assert.strictEqual(events.deviceAdded.length, 1);
    assert.deepStrictEqual(vm.runtime.getDevice(), EXPECTED_DEVICE);
    assert.strictEqual(vm.runtime.isRealtimeMode(), false);
    assert.strictEqual(vm.runtime.getBlocksXML().some(category => category.id === 'spotpear_display'), true);

    // A plain Scratch project clears the device again.
    await vm.loadProject(buffer);
    assert.strictEqual(vm.runtime.getDevice().deviceId, null);
    assert.strictEqual(events.deviceRemoved.length, 2);
    assert(!vm.runtime.getBlocksXML().some(category => category.id.startsWith('spotpear_')));

    // VM device API surface.
    VM_DEVICE_API.forEach(method => assert.strictEqual(typeof vm[method], 'function', method));
    assert.strictEqual(vm.getPeripheralIsConnected('spotpear'), false);
    assert.strictEqual(vm.runtime.analysisRealDeviceId('vendor_spotpear'), 'spotpear');

    process.stdout.write('spotpear device smoke test passed\n');
};

run().then(
    () => process.exit(0),
    error => {
        process.stderr.write(`${error.stack || error}\n`);
        process.exit(1);
    }
);
