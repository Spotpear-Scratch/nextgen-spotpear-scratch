const test = require('tap').test;
const WebSerialLinkSocket = require('../../src/util/web-serial-link-socket');

test('selectTransport picks by capability and honours a preference', t => {
    const pick = WebSerialLinkSocket.selectTransport;
    t.equal(pick({hasSerial: true, hasUsb: false, hasBluetooth: false}), 'serial');
    t.equal(pick({hasSerial: false, hasUsb: true, hasBluetooth: false}), 'usb');
    t.equal(pick({hasSerial: false, hasUsb: false, hasBluetooth: true}), 'ble', 'Bluefy / WebBLE: only Web Bluetooth');
    t.equal(pick({hasSerial: false, hasUsb: false, hasBluetooth: false}), null);
    // Desktop Chrome has all three: native serial wins.
    t.equal(pick({hasSerial: true, hasUsb: true, hasBluetooth: true, hasHid: true, platform: 'Linux'}), 'serial');
    // Android Chrome: WebUSB polyfill.
    t.equal(pick({hasSerial: true, hasUsb: true, hasBluetooth: true, isAndroid: true}), 'usb');
    t.equal(pick({hasSerial: true, hasUsb: true, hasBluetooth: true, platform: 'Linux', hasHid: false}), 'usb',
        'Android desktop mode');
    // Explicit preference.
    t.equal(pick({hasSerial: true, hasUsb: true, hasBluetooth: true, hasHid: true, preference: 'ble'}), 'ble');
    t.equal(pick({hasSerial: true, hasUsb: true, hasBluetooth: false, hasHid: true, preference: 'ble'}), 'serial',
        'unavailable preference falls through');
    t.equal(pick({hasSerial: true, hasUsb: true, hasBluetooth: true, hasHid: true, preference: 'usb'}), 'usb');
    t.end();
});

test('getTransportPreference is null outside a browser', t => {
    t.equal(WebSerialLinkSocket.getTransportPreference(), null);
    t.end();
});

test('chooseFlashStrategy follows the bridge INFO features', t => {
    const choose = WebSerialLinkSocket.chooseFlashStrategy;
    const classic = {connectMode: 'default_reset', after: 'hard_reset', bootloaderCmd: false};
    const noEn = {connectMode: 'no_reset', after: 'stub_reboot', bootloaderCmd: true};
    t.same(choose(null), classic, 'USB port');
    t.same(choose({mode: 'v1', info: {features: 0b11, featureFlags: {hasEn: true, hasBoot: true}}}), classic,
        'bridge with EN and BOOT wired (polyfill BridgeInfo shape)');
    t.same(choose({mode: 'v1', features: 0b11}), classic, 'bare INFO bitmask');
    t.same(choose({mode: 'v1', info: {features: 0b110000, featureFlags: {hasEn: false, hasBoot: false}}}), noEn,
        'MiniTV over RX/TX/GND');
    t.same(choose({mode: 'v1', info: {features: 0b01, featureFlags: {hasEn: true, hasBoot: false}}}), noEn,
        'EN without BOOT cannot enter the ROM by pins');
    t.same(choose({mode: 'nus', info: null}), noEn, 'NUS fallback');
    t.end();
});
