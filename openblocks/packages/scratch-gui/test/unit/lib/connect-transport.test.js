/**
 * OpenBlock / SpotPear: by USB cable or Bluetooth (docs/design-connect-flow.md decisions 35-39).
 */
import {
    CONNECT_BY, forgetChoice, needsCable, offersTransportChoice, rememberChoice, rememberedChoice,
    setUsesBluetoothBridge, transportFor, usesBluetoothBridge
} from '../../../src/lib/connect-transport';

const BOX = {id: 'spotpear-s3-lcd-128-box', features: ['wifi', 'ble', 'ble-direct']};
const C3 = {id: 'spotpear-c3-lcd-142', features: ['wifi', 'ble']};
const DESKTOP = {serial: {}, bluetooth: {}};

beforeEach(() => window.localStorage.clear());

describe('offersTransportChoice', () => {
    test('a board with Bluetooth of its own, in a browser with both routes', () => {
        expect(offersTransportChoice(BOX, {nav: DESKTOP, bridge: false})).toBe(true);
        expect(offersTransportChoice(BOX, {nav: {usb: {}, bluetooth: {}}, bridge: false})).toBe(true);
    });
    test('a board without it only when the person uses a bridge', () => {
        expect(offersTransportChoice(C3, {nav: DESKTOP, bridge: false})).toBe(false);
        expect(offersTransportChoice(C3, {nav: DESKTOP, bridge: true})).toBe(true);
    });
    test('nothing to ask when the browser has one route', () => {
        expect(offersTransportChoice(BOX, {nav: {serial: {}}, bridge: true})).toBe(false);
        expect(offersTransportChoice(BOX, {nav: {bluetooth: {}}, bridge: true})).toBe(false);
        expect(offersTransportChoice(null, {nav: DESKTOP, bridge: true})).toBe(false);
    });
    test('the bridge setting is read from the browser when not given', () => {
        expect(offersTransportChoice(C3, {nav: DESKTOP})).toBe(false);
        setUsesBluetoothBridge(true);
        expect(usesBluetoothBridge()).toBe(true);
        expect(offersTransportChoice(C3, {nav: DESKTOP})).toBe(true);
        setUsesBluetoothBridge(false);
        expect(window.localStorage.getItem('spotpear.connect.bleBridge')).toBeNull();
    });
});

describe('transportFor', () => {
    test('Bluetooth is the BLE polyfill; the cable is Web Serial, or WebUSB where there is none', () => {
        expect(transportFor(CONNECT_BY.bluetooth, DESKTOP)).toBe('ble');
        expect(transportFor(CONNECT_BY.cable, DESKTOP)).toBe('serial');
        expect(transportFor(CONNECT_BY.cable, {usb: {}, bluetooth: {}})).toBe('usb');
    });
    test('no answer leaves the choice to device-link', () => {
        expect(transportFor(null, DESKTOP)).toBeNull();
    });
});

describe('the remembered answer', () => {
    test('is kept per board', () => {
        expect(rememberedChoice(BOX.id)).toEqual({last: null, remember: false});
        rememberChoice(BOX.id, CONNECT_BY.bluetooth, true);
        expect(rememberedChoice(BOX.id)).toEqual({last: 'bluetooth', remember: true});
        expect(rememberedChoice(C3.id)).toEqual({last: null, remember: false});
    });
    test('"Connect another way" asks again but keeps the last answer marked', () => {
        rememberChoice(BOX.id, CONNECT_BY.cable, true);
        forgetChoice(BOX.id);
        expect(rememberedChoice(BOX.id)).toEqual({last: 'cable', remember: false});
    });
    test('a stored value the dialog does not know is ignored', () => {
        window.localStorage.setItem(`spotpear.connect.${BOX.id}.last`, 'carrier-pigeon');
        expect(rememberedChoice(BOX.id).last).toBeNull();
    });
});

describe('needsCable', () => {
    test('only a board reached straight over Bluetooth', () => {
        expect(needsCable({transport: 'ble', bluetooth: {via: 'direct', name: 'SpotPear-BOX-3F2A'}})).toBe(true);
        expect(needsCable({transport: 'ble', bluetooth: {via: 'bridge', name: 'SpotPear-Bridge-1C07'}})).toBe(false);
        expect(needsCable({transport: 'serial', bluetooth: null})).toBe(false);
        expect(needsCable(null)).toBe(false);
    });
});
