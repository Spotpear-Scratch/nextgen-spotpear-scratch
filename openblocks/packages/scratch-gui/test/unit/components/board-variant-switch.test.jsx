import React from 'react';
import {act, fireEvent} from '@testing-library/react';
import EventEmitter from 'events';
import {getBundledBoard, withVariant} from '@spotpear/boards';

import {renderWithIntl} from '../../helpers/intl-helpers.jsx';
import {BoardVariantSwitchBase} from '../../../src/components/board-variant-switch/board-variant-switch.jsx';
import {applyStoredVariants, chooseVariant, variantState} from '../../../src/lib/boards/variants';

// The modal chrome (it needs the GUI's store) is not under test.
jest.mock('../../../src/containers/modal.jsx', () => {
    const MockModal = ({children, contentLabel}) => (
        <div data-testid="modal">
            <h1>{contentLabel}</h1>
            {children}
        </div>
    );
    return MockModal;
});

/**
 * A VM with the board registry's part in choosing a version: the bundled micro:bit and a board with one version.
 * @returns {object} the VM; `calls` lists what `setBoardVariant` was asked
 */
const fakeVm = () => {
    const vm = new EventEmitter();
    const microbit = getBundledBoard('bbc-microbit');
    const entries = {
        bbcmicrobit: {
            id: 'bbc-microbit',
            deviceId: 'bbcmicrobit',
            written: microbit.manifest,
            manifest: withVariant(microbit.manifest, 'v2'),
            variant: 'v2'
        },
        spotpear: {
            id: 'spotpear-c3-minitv-144',
            deviceId: 'spotpear',
            written: getBundledBoard('spotpear-c3-minitv-144').manifest,
            manifest: getBundledBoard('spotpear-c3-minitv-144').manifest,
            variant: null
        }
    };
    vm.calls = [];
    vm.runtime = {
        analysisRealDeviceId: id => id,
        boards: {get: id => entries[id] || null, list: () => Object.values(entries)}
    };
    vm.setBoardVariant = (deviceId, variant) => {
        vm.calls.push([deviceId, variant]);
        const entry = entries[deviceId];
        if (entry.variant === variant) return Promise.resolve(false);
        entry.variant = variant;
        entry.manifest = withVariant(entry.written, variant);
        vm.emit('BOARD_VARIANT_CHANGED', {deviceId, variant});
        return Promise.resolve(true);
    };
    return vm;
};

const pressed = container => Array.from(container.querySelectorAll('button[data-variant]'))
    .map(button => `${button.textContent}:${button.getAttribute('aria-pressed')}`);

beforeEach(() => window.localStorage.clear());

describe('the switch between the versions of a board', () => {
    test('is not there for a board with one version, nor without a board', () => {
        const vm = fakeVm();
        expect(renderWithIntl(<BoardVariantSwitchBase
            deviceId="spotpear"
            vm={vm}
        />).queryByTestId('board-variant-switch')).toBeNull();
        expect(renderWithIntl(<BoardVariantSwitchBase
            deviceId={null}
            vm={vm}
        />).queryByTestId('board-variant-switch')).toBeNull();
    });

    test('lists the micro:bit\'s versions with the one in force pressed, and a press chooses the other', async () => {
        const vm = fakeVm();
        const {container, getByTestId} = renderWithIntl(<BoardVariantSwitchBase
            deviceId="bbcmicrobit"
            vm={vm}
        />);
        expect(getByTestId('board-variant-switch').getAttribute('aria-label')).toBe('Board version');
        expect(pressed(container)).toEqual(['V2:true', 'V1:false']);
        expect(container.querySelector('[data-variant=v1]').title)
            .toBe('nRF51822; P9 is a column of the LED display too.');

        await act(() => {
            fireEvent.click(container.querySelector('[data-variant=v1]'));
        });
        expect(vm.calls).toEqual([['bbcmicrobit', 'v1']]);
        expect(pressed(container)).toEqual(['V2:false', 'V1:true']);
        expect(vm.runtime.boards.get('bbcmicrobit').manifest.pins.find(pin => pin.name === 'P9').function)
            .toBe('LED Col 7');
    });

    test('follows a version chosen elsewhere', async () => {
        const vm = fakeVm();
        const {container} = renderWithIntl(<BoardVariantSwitchBase
            deviceId="bbcmicrobit"
            vm={vm}
        />);
        await act(async () => {
            await vm.setBoardVariant('bbcmicrobit', 'v1');
        });
        expect(pressed(container)).toEqual(['V2:false', 'V1:true']);
    });
});

describe('the version chosen for a board', () => {
    test('is remembered by board and put in force again at the next start', async () => {
        const first = fakeVm();
        expect(variantState(first, 'bbcmicrobit').variant).toBe('v2');
        expect(await chooseVariant(first, 'bbcmicrobit', 'v1')).toBe(true);
        expect(JSON.parse(window.localStorage.getItem('spotpear.boardVariants'))).toEqual({'bbc-microbit': 'v1'});

        const next = fakeVm();
        await applyStoredVariants(next);
        expect(next.calls).toEqual([['bbcmicrobit', 'v1']]);
        expect(variantState(next, 'bbcmicrobit')).toMatchObject({deviceId: 'bbcmicrobit', variant: 'v1'});
        // nothing to do the second time, and a board with one version is never asked
        await applyStoredVariants(next);
        expect(next.calls).toHaveLength(1);
    });

    test('a remembered version the board does not have is left alone', async () => {
        const vm = fakeVm();
        await chooseVariant(vm, 'bbcmicrobit', 'v1');
        window.localStorage.setItem('spotpear.boardVariants', JSON.stringify({'bbc-microbit': 'v9'}));
        jest.resetModules();
        const fresh = require('../../../src/lib/boards/variants');
        const next = fakeVm();
        await fresh.applyStoredVariants(next);
        expect(next.calls).toEqual([]);
        expect(fresh.variantState(next, 'bbcmicrobit').variant).toBe('v2');
    });

    test('no board, no versions', () => {
        expect(variantState(fakeVm(), 'nosuchboard')).toEqual({deviceId: null, variants: [], variant: null});
        expect(variantState(null, 'bbcmicrobit')).toEqual({deviceId: null, variants: [], variant: null});
    });
});

describe('the ⓘ next to the switch', () => {
    test('shows the micro:bit\'s versions side by side, for the project\'s kit when it has one', () => {
        const vm = fakeVm();
        vm.runtime.kit = {id: 'microbit-pybit'};
        const {container, getByTestId, queryByTestId} = renderWithIntl(<BoardVariantSwitchBase
            deviceId="bbcmicrobit"
            vm={vm}
        />);
        expect(queryByTestId('spotpear-variant-compare')).toBeNull();
        fireEvent.click(getByTestId('board-variant-compare'));
        const dialog = getByTestId('spotpear-variant-compare');
        expect(dialog.textContent).toContain('micro:bit Pybit robot car');
        const rows = Array.from(document.querySelectorAll('[data-testid="spotpear-variant-table"] tbody tr'))
            .map(row => row.getAttribute('data-kind'));
        expect(rows[0]).toBe('pin');
        expect(rows).toContain('feature');
        expect(rows).toContain('fact');
        const p9 = document.querySelector('[data-testid="spotpear-variant-table"] tbody tr');
        expect(p9.textContent).toContain('IR receiver');
        expect(p9.textContent).toContain('LED Col 7');
        expect(p9.textContent).toContain('display.off()');
        // The ⓘ only shows: the versions are not buttons there
        expect(document.querySelector('[data-testid="spotpear-variant-v1"]')).toBeNull();
        fireEvent.click(getByTestId('spotpear-variant-close'));
        expect(queryByTestId('spotpear-variant-compare')).toBeNull();
        expect(container).toBeTruthy();
    });

    test('compares the board alone without a kit: no pin rows', () => {
        const vm = fakeVm();
        const {getByTestId} = renderWithIntl(<BoardVariantSwitchBase
            deviceId="bbcmicrobit"
            vm={vm}
        />);
        fireEvent.click(getByTestId('board-variant-compare'));
        const rows = Array.from(document.querySelectorAll('[data-testid="spotpear-variant-table"] tbody tr'))
            .map(row => row.getAttribute('data-kind'));
        expect(rows).not.toContain('pin');
        expect(rows).toContain('fact');
    });
});
