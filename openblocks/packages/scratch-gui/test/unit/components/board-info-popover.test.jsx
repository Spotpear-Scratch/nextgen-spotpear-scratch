import React from 'react';
import {fireEvent} from '@testing-library/react';
import EventEmitter from 'events';

import {renderWithIntl} from '../../helpers/intl-helpers.jsx';
import {BoardInfoPopoverBase} from '../../../src/components/hardware-header/board-info-popover.jsx';

const compatibility = {
    state: 'compatible',
    reason: 'Your board is compatible.',
    boardName: 'Spotpear C3-1.44 MiniTV',
    firmwareVersion: 'abc123',
    built: '2026-09-10',
    boardApi: '1.7.0',
    manifestApi: '1.7.0',
    features: ['display-128x128', 'led']
};
const fakeVm = (verdict = compatibility) => {
    const vm = new EventEmitter();
    vm.runtime = {
        capabilities: {report: null, compatibility: verdict, checking: false, uploadBlock: () => ({blocked: false, reasons: [], opcodes: []})},
        boards: {get: () => ({manifest: {name: 'SpotPear C3-1.44', firmware: {version: 'def456', apiVersion: '1.7.0', built: '2026-09-11'}}})}
    };
    return vm;
};
const intl = {formatMessage: m => m.defaultMessage};

describe('the board information popover', () => {
    test('renders nothing while no board is connected', () => {
        const {queryByTestId} = renderWithIntl(<BoardInfoPopoverBase
            deviceId="spotpear"
            intl={intl}
            vm={fakeVm()}
        />);
        expect(queryByTestId('board-info-button')).toBeNull();
        const noVerdict = renderWithIntl(<BoardInfoPopoverBase
            deviceId="spotpear"
            intl={intl}
            peripheralName="Spotpear C3-1.44 MiniTV"
            vm={fakeVm(null)}
        />);
        expect(noVerdict.queryByTestId('board-info-button')).toBeNull();
    });
    test('the button toggles the versions and features of the connected board', () => {
        const {getByTestId, queryByTestId} = renderWithIntl(<BoardInfoPopoverBase
            deviceId="spotpear"
            intl={intl}
            peripheralName="Spotpear C3-1.44 MiniTV"
            vm={fakeVm()}
        />);
        expect(queryByTestId('board-info-popover')).toBeNull();
        fireEvent.click(getByTestId('board-info-button'));
        expect(getByTestId('version-board-image').textContent).toBe('abc123');
        expect(getByTestId('version-editor-image').textContent).toBe('def456');
        expect(getByTestId('version-board-api').textContent).toBe('1.7.0');
        expect(getByTestId('board-info-features').textContent).toContain('display-128x128, led');
        expect(getByTestId('board-info-popover').textContent).toContain('Your board is compatible.');
        fireEvent.click(getByTestId('board-info-button'));
        expect(queryByTestId('board-info-popover')).toBeNull();
    });

    test('a micro:bit V2 on the official firmware is offered the SpotPear micro:bit firmware', () => {
        const alternative = {
            id: 'spotpear',
            name: 'SpotPear micro:bit firmware',
            version: 'abi1',
            abi: 1,
            release: 'fw-bbc-microbit-abi1',
            requires: ['v2'],
            images: [{name: 'v2', url: 'firmware/abi1/spotpear.hex', usbBoardIds: ['9903']}]
        };
        const board = {
            id: 'bbc-microbit',
            baseUrl: 'static/boards/bbc-microbit/',
            manifest: {
                id: 'bbc-microbit',
                name: 'BBC micro:bit',
                connection: {transport: 'serial'},
                firmware: {
                    version: '1.1.1_2.1.2',
                    flasher: 'daplink',
                    release: 'fw-bbc-microbit-1.1.1_2.1.2',
                    images: [{name: 'v2', url: 'firmware/1.1.1_2.1.2/v2.hex', usbBoardIds: ['9903']}],
                    alternatives: [alternative]
                }
            }
        };
        const microbit = machine => {
            const vm = fakeVm({
                state: 'compatible',
                reason: `${machine}, MicroPython 2.1.2.`,
                machine,
                boardId: 'bbc-microbit',
                features: []
            });
            vm.runtime.boards = {get: () => board};
            vm.uploadFirmwareToPeripheral = jest.fn();
            return vm;
        };
        const vm = microbit('micro:bit with nRF52833');
        const onOpenUploadProgress = jest.fn();
        const onSetRealtimeConnection = jest.fn();
        const {getByTestId, container, unmount} = renderWithIntl(<BoardInfoPopoverBase
            deviceId="bbc-microbit"
            intl={intl}
            peripheralName="micro:bit with nRF52833"
            vm={vm}
            onOpenUploadProgress={onOpenUploadProgress}
            onSetRealtimeConnection={onSetRealtimeConnection}
        />);
        fireEvent.click(getByTestId('board-info-button'));
        const section = container.querySelector('[data-spotpear-firmware]');
        expect(section.getAttribute('data-spotpear-firmware')).toBe('offer');
        expect(section.textContent).toContain('also loads MakeCode extensions with C++. For the micro:bit V2 only.');
        expect(getByTestId('install-spotpear-firmware-erases').textContent)
            .toBe('Installing erases every file on the micro:bit: the program and any files saved on it.');
        fireEvent.click(getByTestId('install-spotpear-firmware'));
        const [deviceId, files, descriptor] = vm.uploadFirmwareToPeripheral.mock.calls[0];
        expect([deviceId, files]).toEqual(['bbc-microbit', null]);
        expect(descriptor.images.map(image => image.url)).toEqual(['static/boards/bbc-microbit/firmware/abi1/spotpear.hex']);
        expect(onSetRealtimeConnection).toHaveBeenCalledWith(false);
        // the upload window opens in its firmware mode, for this firmware, and says the board's files go
        expect(onOpenUploadProgress).toHaveBeenCalledWith({
            kind: 'spotpearMicrobit',
            version: 'abi1',
            erases: true,
            descriptor
        });
        unmount();

        const installed = renderWithIntl(<BoardInfoPopoverBase
            deviceId="bbc-microbit"
            intl={intl}
            peripheralName="micro:bit"
            vm={microbit('micro:bit with nRF52833 (SpotPear ABI 1)')}
        />);
        fireEvent.click(installed.getByTestId('board-info-button'));
        expect(installed.container.querySelector('[data-spotpear-firmware]').textContent)
            .toContain('runs the SpotPear micro:bit firmware (SpotPear ABI 1)');
        expect(installed.queryByTestId('install-spotpear-firmware')).toBeNull();
        expect(installed.queryByTestId('install-spotpear-firmware-erases')).toBeNull();
        installed.unmount();

        const v1 = renderWithIntl(<BoardInfoPopoverBase
            deviceId="bbc-microbit"
            intl={intl}
            peripheralName="micro:bit"
            vm={microbit('micro:bit with nRF51822')}
        />);
        fireEvent.click(v1.getByTestId('board-info-button'));
        expect(v1.container.querySelector('[data-spotpear-firmware]')).toBeNull();
    });
});
