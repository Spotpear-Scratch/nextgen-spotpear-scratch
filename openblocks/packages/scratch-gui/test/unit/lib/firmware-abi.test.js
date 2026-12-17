/**
 * OpenBlock / SpotPear: what a micro:bit's banner says about its firmware, and whether the C++ of a MakeCode
 * extension can be built for it; the SpotPear micro:bit firmware offered next to the official one.
 */
import {
    firmwareOf,
    lastFirmware,
    microbitVersionOf,
    nativeTarget,
    parseSpotPearAbi,
    parseSpotPearEspAbi,
    rememberBoardFirmware,
    rememberFirmware,
    resetFirmwareMemory
} from '../../../src/lib/boards/firmware-abi';
import {
    alternativeDescriptor,
    spotpearFirmwareOf,
    spotpearFirmwareState
} from '../../../src/lib/boards/alternative-firmware';

const OFFICIAL = 'micro:bit with nRF52833';
const SPOTPEAR = 'micro:bit with nRF52833 (SpotPear ABI 1)';
const C3_ESP = 'Spotpear C3-1.44 MiniTV (version c65a092c3f) with ESP32C3 (SpotPear ESP ABI 1)';
const C3_OLD = 'Spotpear C3-1.44 MiniTV (version 4e19a2042b) with ESP32C3';

beforeEach(() => {
    window.localStorage.clear();
    resetFirmwareMemory();
});

describe('the banner', () => {
    test('the SpotPear ABI, from os.uname().machine or .version', () => {
        expect(parseSpotPearAbi(SPOTPEAR)).toBe(1);
        expect(parseSpotPearAbi('v2.1.2 SpotPear ABI 12 on 2026-12-17')).toBe(12);
        expect(parseSpotPearAbi(OFFICIAL)).toBeNull();
        expect(parseSpotPearAbi(null)).toBeNull();
    });

    test('the SpotPear ESP ABI of an ESP32 firmware with the runtime for MakeCode C++', () => {
        expect(parseSpotPearEspAbi(C3_ESP)).toBe(1);
        expect(parseSpotPearEspAbi(C3_OLD)).toBeNull();
        expect(parseSpotPearEspAbi(SPOTPEAR)).toBeNull();
        expect(parseSpotPearAbi(C3_ESP)).toBeNull();
    });

    test('the micro:bit version, from its processor', () => {
        expect(microbitVersionOf(SPOTPEAR)).toBe('v2');
        expect(microbitVersionOf('micro:bit with nRF51822')).toBe('v1');
        expect(microbitVersionOf('Spotpear C3-1.44 MiniTV')).toBeNull();
    });
});

describe('remembering the firmware', () => {
    test('every board that connects is remembered in the browser', () => {
        const listeners = {};
        const vm = {on: (event, fn) => {
            listeners[event] = fn;
        }};
        rememberBoardFirmware(vm);
        listeners.BOARD_COMPATIBILITY({boardId: 'bbc-microbit', machine: SPOTPEAR});
        expect(lastFirmware('bbc-microbit')).toMatchObject({machine: SPOTPEAR, abi: 1, version: 'v2'});
        resetFirmwareMemory();
        expect(lastFirmware('bbc-microbit')).toMatchObject({abi: 1}); // from local storage
        expect(rememberFirmware({boardId: null, machine: 'x'})).toBeNull();
    });

    test('the connected board counts first, else the last one seen', () => {
        rememberFirmware({boardId: 'bbc-microbit', machine: OFFICIAL});
        const vm = {runtime: {capabilities: {compatibility: {boardId: 'bbc-microbit', machine: SPOTPEAR}}}};
        expect(firmwareOf(vm, 'bbc-microbit')).toEqual({machine: SPOTPEAR, abi: 1, version: 'v2'});
        expect(firmwareOf({runtime: {capabilities: {compatibility: null}}}, 'bbc-microbit'))
            .toMatchObject({machine: OFFICIAL, abi: null});
        expect(firmwareOf(null, 'other')).toBeNull();
    });

    test('an ESP32 board is remembered with its SpotPear ESP ABI', () => {
        expect(rememberFirmware({boardId: 'spotpear-c3-minitv-144', machine: C3_ESP})).toMatchObject({abi: 1});
        expect(lastFirmware('spotpear-c3-minitv-144')).toMatchObject({machine: C3_ESP, abi: 1, version: null});
        const vm = {runtime: {capabilities: {compatibility: {boardId: 'spotpear-c3-minitv-144', machine: C3_OLD}}}};
        expect(firmwareOf(vm, 'spotpear-c3-minitv-144')).toMatchObject({abi: null});
    });
});

describe('nativeTarget', () => {
    const microbit = variant => ({id: 'bbc-microbit', variant});
    test.each([
        [microbit('v2'), {abi: 1, version: 'v2'}, {state: 'ready', abi: 1}],
        [microbit('v2'), {abi: null, version: 'v2'}, {state: 'official', abi: null}],
        [microbit('v2'), null, {state: 'unknown', abi: null}],
        [microbit('v1'), {abi: 1, version: 'v2'}, {state: 'v1', abi: null}],
        [microbit('v2'), {abi: null, version: 'v1'}, {state: 'v1', abi: null}],
        [{id: 'spotpear-c3-minitv-144'}, {abi: 1}, {
            state: 'ready',
            abi: 1,
            kind: 'esp',
            boardId: 'spotpear-c3-minitv-144',
            arch: 'rv32imc',
            chip: 'esp32c3',
            backend: 'riscv'
        }],
        [{id: 'spotpear-s3-lcd-128-box'}, {abi: 1}, {
            state: 'ready',
            abi: 1,
            kind: 'esp',
            boardId: 'spotpear-s3-lcd-128-box',
            arch: 'xtensawin',
            chip: 'esp32s3',
            backend: 'xtensa'
        }],
        [{id: 'spotpear-c3-minitv-144'}, {abi: null}, {state: 'esp-runtime', abi: null}],
        [{id: 'spotpear-s3-amoled-143'}, null, {state: 'esp-unknown', abi: null}],
        [{id: 'some-other-board'}, {abi: 1}, {state: 'not-microbit', abi: null}],
        [null, null, {state: 'not-microbit', abi: null}]
    ])('%j seen %j: %j', (board, seen, expected) => {
        expect(nativeTarget(board, seen)).toEqual(expected);
    });
});

describe('the SpotPear micro:bit firmware next to the official one', () => {
    const alternative = {
        id: 'spotpear',
        name: 'SpotPear micro:bit firmware',
        version: 'abi1',
        release: 'fw-bbc-microbit-abi1',
        abi: 1,
        requires: ['v2'],
        images: [{
            name: 'v2',
            url: 'firmware/abi1/spotpear.hex',
            size: 3,
            sha256: 'a'.repeat(64),
            usbBoardIds: ['9903']
        }]
    };
    const board = {
        id: 'bbc-microbit',
        baseUrl: 'static/boards/bbc-microbit/',
        manifest: {
            id: 'bbc-microbit',
            connection: {transport: 'serial'},
            firmware: {
                version: '1.1.1_2.1.2',
                flasher: 'daplink',
                release: 'fw-bbc-microbit-1.1.1_2.1.2',
                images: [{name: 'v2', url: 'firmware/1.1.1_2.1.2/v2.hex', usbBoardIds: ['9903']}],
                universal: {url: 'firmware/1.1.1_2.1.2/universal.hex'},
                alternatives: [alternative]
            }
        }
    };

    test('found in the manifest, read tolerantly', () => {
        expect(spotpearFirmwareOf(board)).toBe(alternative);
        expect(spotpearFirmwareOf({manifest: {firmware: {alternatives: [{id: 'x'}]}}})).toBeNull();
        expect(spotpearFirmwareOf({manifest: {firmware: {}}})).toBeNull();
        expect(spotpearFirmwareOf(null)).toBeNull();
    });

    test('flashed like the board\'s own firmware, with its images only', () => {
        const descriptor = alternativeDescriptor(board, alternative);
        expect(descriptor).toMatchObject({
            version: 'abi1',
            release: 'fw-bbc-microbit-abi1',
            flasher: 'daplink',
            images: [{name: 'v2', url: 'static/boards/bbc-microbit/firmware/abi1/spotpear.hex', usbBoardIds: ['9903']}]
        });
        expect(descriptor.universal).toBeUndefined();
    });

    test('offered on a V2 that does not run it', () => {
        expect(spotpearFirmwareState(alternative, OFFICIAL)).toBe('offer');
        expect(spotpearFirmwareState(alternative, SPOTPEAR)).toBe('installed');
        expect(spotpearFirmwareState(alternative, 'micro:bit with nRF52833 (SpotPear ABI 2)')).toBe('other-abi');
        expect(spotpearFirmwareState(alternative, 'micro:bit with nRF51822')).toBe('not-v2');
        expect(spotpearFirmwareState(null, OFFICIAL)).toBe('none');
    });
});
