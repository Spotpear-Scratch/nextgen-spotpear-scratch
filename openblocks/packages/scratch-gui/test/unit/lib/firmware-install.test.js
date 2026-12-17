/**
 * OpenBlock / SpotPear: what a firmware install started from the editor writes, for the upload window's firmware
 * mode (lib/boards/firmware-install.js).
 */
import {firmwareInstallOf, startFirmwareInstall} from '../../../src/lib/boards/firmware-install';
import reducer, {openUploadProgress, closeUploadProgress, openFileManager} from '../../../src/reducers/modals';

const MICROBIT = {
    id: 'bbc-microbit',
    baseUrl: 'static/boards/bbc-microbit/',
    manifest: {
        id: 'bbc-microbit',
        name: 'BBC micro:bit',
        connection: {transport: 'serial', probe: {identity: 'uname'}},
        firmware: {
            version: '1.1.1_2.1.2',
            flasher: 'daplink',
            release: 'fw-bbc-microbit-1.1.1_2.1.2',
            images: [{name: 'v2', url: 'firmware/1.1.1_2.1.2/v2.hex', usbBoardIds: ['9903']}]
        }
    }
};
const ALTERNATIVE = {
    id: 'spotpear',
    version: '2.1.2_spotpear2',
    abi: 1,
    release: 'fw-bbc-microbit-abi1',
    requires: ['v2'],
    images: [{name: 'v2', url: 'firmware/2.1.2_spotpear2/spotpear.hex', usbBoardIds: ['9903']}]
};
const C3 = {
    id: 'spotpear-c3-minitv-144',
    manifest: {
        id: 'spotpear-c3-minitv-144',
        name: 'SpotPear C3-1.44',
        connection: {transport: 'serial'},
        firmware: {version: '4e19a2042b', chip: 'esp32c3', images: []}
    }
};

describe('firmwareInstallOf', () => {
    test('the SpotPear micro:bit firmware: its version, the files go, its own descriptor', () => {
        const install = firmwareInstallOf(MICROBIT, ALTERNATIVE);
        expect(install).toMatchObject({kind: 'spotpearMicrobit', version: '2.1.2_spotpear2', erases: true});
        expect(install.descriptor.images.map(image => image.url))
            .toEqual(['static/boards/bbc-microbit/firmware/2.1.2_spotpear2/spotpear.hex']);
    });
    test('the micro:bit\'s own firmware is MicroPython, written through the USB interface: the files go', () => {
        expect(firmwareInstallOf(MICROBIT)).toEqual({
            kind: 'micropython', version: '1.1.1_2.1.2', erases: true, descriptor: null
        });
    });
    test('an ESP32 board\'s own firmware is SpotPear Blocks firmware, written by esptool: the files stay', () => {
        expect(firmwareInstallOf(C3)).toEqual({kind: 'spotpear', version: '4e19a2042b', erases: false, descriptor: null});
    });
    test('no board known: still a firmware install, nothing claimed about the files', () => {
        expect(firmwareInstallOf(null)).toEqual({kind: 'spotpear', version: null, erases: false, descriptor: null});
    });
    test('startFirmwareInstall hands the VM the descriptor, null for the board\'s own', () => {
        const vm = {uploadFirmwareToPeripheral: jest.fn()};
        startFirmwareInstall(vm, 'spotpear', firmwareInstallOf(C3));
        const alternative = firmwareInstallOf(MICROBIT, ALTERNATIVE);
        startFirmwareInstall(vm, 'bbcmicrobit', alternative);
        expect(vm.uploadFirmwareToPeripheral.mock.calls).toEqual([
            ['spotpear', null, null],
            ['bbcmicrobit', null, alternative.descriptor]
        ]);
    });
});

describe('the upload window\'s mode in the modals state', () => {
    test('opened for an install it keeps the install; opened for a program, none', () => {
        const install = firmwareInstallOf(C3);
        let state = reducer(undefined, openUploadProgress(install)); // eslint-disable-line no-undefined
        expect(state.uploadProgress).toBe(true);
        expect(state.uploadProgressFirmware).toEqual(install);
        state = reducer(state, closeUploadProgress());
        expect(state.uploadProgress).toBe(false);
        state = reducer(state, openUploadProgress());
        expect(state.uploadProgressFirmware).toBeNull();
    });
    test('another window opening leaves it alone', () => {
        const install = firmwareInstallOf(C3);
        const state = reducer(reducer(undefined, openUploadProgress(install)), openFileManager()); // eslint-disable-line no-undefined
        expect(state.uploadProgressFirmware).toEqual(install);
    });
});
