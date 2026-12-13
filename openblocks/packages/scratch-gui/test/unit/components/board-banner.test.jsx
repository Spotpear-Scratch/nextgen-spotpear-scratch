import React from 'react';
import {act, fireEvent} from '@testing-library/react';
import EventEmitter from 'events';

import {renderWithIntl} from '../../helpers/intl-helpers.jsx';
import BoardBanner from '../../../src/components/board-banner/board-banner.jsx';
import {UploadButtonBase, RefreshButtonBase} from '../../../src/components/hardware-header/spotpear-buttons.jsx';
import {bannerFor, capabilityState, uploadBlockedReason} from '../../../src/lib/spotpear-capabilities';

/**
 * A VM stub with the capability checker's surface.
 * @param {object} overrides - `compatibility`, `report`, `checking`, `uploadBlock`
 * @returns {object} the stub
 */
const fakeVm = (overrides = {}) => {
    const vm = new EventEmitter();
    vm.runtime = {
        capabilities: Object.assign({
            report: null,
            compatibility: null,
            checking: false,
            uploadBlock: () => ({blocked: false, reasons: [], opcodes: []})
        }, overrides)
    };
    vm.checkCapabilities = jest.fn(() => Promise.resolve(vm.runtime.capabilities.report));
    return vm;
};

describe('bannerFor (connect policy, docs section 3)', () => {
    test('nothing for no result or a compatible, up-to-date board', () => {
        expect(bannerFor(null)).toBeNull();
        expect(bannerFor({state: 'compatible', updateAvailable: false, reason: 'ok'})).toBeNull();
    });
    test('a port the browser cannot read gets a Retry button, not Reflash (TODO 48)', () => {
        expect(bannerFor({state: 'port-unreadable',
            reason: 'This browser cannot read the port: replug the board, or run serial_ready.py.',
            action: 'retry',
            actionLabel: 'Retry',
            uploadBlocked: true})).toMatchObject({level: 'error', action: 'retry', actionLabel: 'Retry', uploadBlocked: true});
    });

    test('every other state has a message, a level and a button', () => {
        const noFirmware = bannerFor({state: 'no-firmware',
            reason: 'No MicroPython found.',
            action: 'reflash',
            actionLabel: 'Reflash',
            uploadBlocked: true});
        expect(noFirmware).toMatchObject({level: 'error',
            message: 'No MicroPython found.',
            actionLabel: 'Reflash',
            uploadBlocked: true,
            detail: null});
        const older = bannerFor({state: 'older',
            reason: 'possible incompatibilities',
            action: 'reflash',
            actionLabel: 'Reflash suggested',
            boardApi: '1.0.0',
            manifestApi: '1.2.0',
            firmwareVersion: 'a',
            expectedVersion: 'b'});
        expect(older).toMatchObject({level: 'warn',
            actionLabel: 'Reflash suggested',
            uploadBlocked: false,
            detail: 'Board API 1.0.0, editor API 1.2.0; your image a, new image b'});
        const update = bannerFor({state: 'compatible',
            updateAvailable: true,
            reason: 'newer image',
            action: 'update',
            actionLabel: 'Update available',
            boardApi: '1.2.0',
            manifestApi: '1.2.0'});
        expect(update).toMatchObject({level: 'info', actionLabel: 'Update available', detail: 'Board API 1.2.0, editor API 1.2.0'});
        expect(bannerFor({state: 'incompatible', reason: 'major', action: 'reflash', actionLabel: 'Reflash required'}))
            .toMatchObject({level: 'error', actionLabel: 'Reflash required'});
    });
});

describe('BoardBanner component', () => {
    test('renders nothing without a banner', () => {
        const {container} = renderWithIntl(<BoardBanner banner={null} />);
        expect(container.querySelector('[data-testid="board-banner"]')).toBeNull();
    });
    test('shows the message, the detail and the action button', () => {
        const onAction = jest.fn();
        const banner = {state: 'unknown-build',
            level: 'error',
            message: 'Python found but not a compatible API',
            detail: 'Board API ?, editor API 1.0.0',
            action: 'reflash',
            actionLabel: 'Reflash',
            uploadBlocked: true};
        const {getByTestId} = renderWithIntl(<BoardBanner
            banner={banner}
            onAction={onAction}
        />);
        expect(getByTestId('board-banner').getAttribute('data-board-state')).toBe('unknown-build');
        expect(getByTestId('board-banner').textContent).toContain('Python found but not a compatible API');
        expect(getByTestId('board-banner').textContent).toContain('Board API ?, editor API 1.0.0');
        fireEvent.click(getByTestId('board-banner-action'));
        expect(onAction).toHaveBeenCalledTimes(1);
        expect(getByTestId('board-banner-action').textContent).toBe('Reflash');
    });
    test('no button for a state without an action, disabled while busy', () => {
        const banner = {state: 'compatible', level: 'info', message: 'note', action: null, actionLabel: null};
        const {container} = renderWithIntl(<BoardBanner banner={banner} />);
        expect(container.querySelector('[data-testid="board-banner-action"]')).toBeNull();
        const withAction = Object.assign({}, banner, {action: 'update', actionLabel: 'Update available'});
        const {getByTestId} = renderWithIntl(<BoardBanner
            banner={withAction}
            busy
        />);
        expect(getByTestId('board-banner-action').disabled).toBe(true);
    });
});

describe('the upload gate and the buttons', () => {
    test('capabilityState and uploadBlockedReason read the VM', () => {
        expect(capabilityState({})).toEqual({report: null,
            compatibility: null,
            checking: false,
            uploadBlock: {blocked: false, reasons: [], opcodes: []}});
        const vm = fakeVm({uploadBlock: () => ({blocked: true, reasons: ['a', 'b'], opcodes: ['x']})});
        expect(uploadBlockedReason(vm)).toBe('a\nb');
        expect(uploadBlockedReason(fakeVm())).toBeNull();
    });
    test('the Upload button is disabled only by the board, titled by the ✗ blocks, and follows the events', () => {
        const vm = fakeVm();
        const onClick = jest.fn();
        const {getByTestId} = renderWithIntl(<UploadButtonBase
            intl={{formatMessage: m => m.defaultMessage}}
            peripheralName="Spotpear C3-1.44 MiniTV"
            vm={vm}
            onClick={onClick}
        />);
        const button = getByTestId('upload-button');
        expect(button.disabled).toBe(false);
        expect(button.getAttribute('data-offline')).toBe('false');
        expect(button.getAttribute('data-upload-blocked')).toBe('false');
        fireEvent.click(button);
        expect(onClick).toHaveBeenCalledTimes(1);

        vm.runtime.capabilities.uploadBlock = () => ({blocked: true, reasons: ['The program uses 1 block that cannot run on this board: sensors: nope'], opcodes: ['spotpear_sensors_nope']});
        act(() => vm.emit('CAPABILITY_UPDATE', {}));
        expect(button.getAttribute('data-upload-blocked')).toBe('true');
        expect(button.title).toContain('sensors: nope');
        expect(button.disabled).toBe(false);

        vm.runtime.capabilities.compatibility = {state: 'incompatible', uploadBlocked: true, reason: 'major'};
        vm.runtime.capabilities.uploadBlock = () => ({blocked: true, reasons: ['major'], opcodes: []});
        act(() => vm.emit('BOARD_COMPATIBILITY', vm.runtime.capabilities.compatibility));
        expect(button.disabled).toBe(true);
        expect(button.title).toBe('major');
    });
    test('the Upload button is disabled with its own tooltip while no board is connected (offline mode)', () => {
        const vm = fakeVm();
        const {getByTestId} = renderWithIntl(<UploadButtonBase
            intl={{formatMessage: m => m.defaultMessage}}
            vm={vm}
            onClick={jest.fn()}
        />);
        const button = getByTestId('upload-button');
        expect(button.disabled).toBe(true);
        expect(button.getAttribute('data-offline')).toBe('true');
        expect(button.title).toBe('Connect a board to upload');
    });
    test('the Refresh button runs the live check and spins meanwhile', async () => {
        const vm = fakeVm();
        let resolveCheck;
        vm.checkCapabilities = jest.fn(() => new Promise(resolve => {
            resolveCheck = resolve;
        }));
        const {getByTestId} = renderWithIntl(<RefreshButtonBase
            intl={{formatMessage: m => m.defaultMessage}}
            vm={vm}
        />);
        const button = getByTestId('refresh-capabilities');
        expect(button.getAttribute('data-checking')).toBe('false');
        fireEvent.click(button);
        expect(vm.checkCapabilities).toHaveBeenCalledWith({live: true});
        expect(button.getAttribute('data-checking')).toBe('true');
        expect(button.disabled).toBe(true);
        await act(async () => {
            resolveCheck({});
            await new Promise(resolve => setTimeout(resolve, 0));
        });
        expect(button.getAttribute('data-checking')).toBe('false');
    });
});
