import React from 'react';
import {act, fireEvent} from '@testing-library/react';
import EventEmitter from 'events';
import {getBundledBoard, withVariant} from '@spotpear/boards';

import {renderWithIntl} from '../../helpers/intl-helpers.jsx';
import KitVariantQuestion from '../../../src/containers/kit-variant-question.jsx';
import {withKitEntries} from '../../../src/lib/boards/kits';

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
 * A VM with the micro:bit selected, V1 in force.
 * @returns {object} the VM; `calls` lists what `setBoardVariant` was asked
 */
const fakeVm = () => {
    const vm = new EventEmitter();
    const microbit = getBundledBoard('bbc-microbit');
    const entry = {
        id: 'bbc-microbit',
        deviceId: 'bbcmicrobit',
        written: microbit.manifest,
        manifest: withVariant(microbit.manifest, 'v1'),
        variant: 'v1'
    };
    vm.calls = [];
    vm.runtime = {
        analysisRealDeviceId: id => id,
        boards: {get: id => (id === 'bbcmicrobit' ? entry : null), list: () => [entry]},
        getDevice: () => ({deviceId: 'bbcmicrobit'})
    };
    vm.setBoardVariant = (deviceId, variant) => {
        vm.calls.push([deviceId, variant]);
        if (entry.variant === variant) return Promise.resolve(false);
        entry.variant = variant;
        vm.emit('BOARD_VARIANT_CHANGED', {deviceId, variant});
        return Promise.resolve(true);
    };
    return vm;
};

beforeEach(() => window.localStorage.clear());

describe('kits in the device library', () => {
    test('a kit follows its board, with its own name and icon, in the app\'s language', () => {
        const board = {deviceId: 'bbcmicrobit', boardId: 'bbc-microbit', name: 'BBC micro:bit', tags: [], iconURL: 'b'};
        const other = {deviceId: 'spotpear', boardId: 'spotpear-c3-minitv-144', name: 'C3', tags: []};
        const entries = withKitEntries([{deviceId: 'unselect'}, board, other], 'de');
        expect(entries.map(entry => entry.kitId || entry.deviceId))
            .toEqual(['unselect', 'bbcmicrobit', 'microbit-pybit', 'spotpear']);
        const kit = entries[2];
        expect(kit.deviceId).toBe('bbcmicrobit');
        expect(kit.name).toBe('micro:bit Pybit Roboterauto');
        expect(kit.iconURL).toMatch(/^data:image\/svg\+xml/);
        expect(kit.tags).toContain('kit');
        expect(kit.removable).toBe(false);
    });
});

describe('the version question after a kit is chosen', () => {
    test('opens on KIT_CHOSEN with the kit\'s recommendation in force, and a card chooses', async () => {
        const vm = fakeVm();
        const {getByTestId, queryByTestId} = renderWithIntl(<KitVariantQuestion vm={vm} />);
        expect(queryByTestId('spotpear-variant-compare')).toBeNull();
        await act(() => {
            vm.emit('KIT_CHOSEN', {id: 'microbit-pybit'});
            return Promise.resolve();
        });
        const dialog = getByTestId('spotpear-variant-compare');
        expect(getByTestId('modal').textContent).toContain('Which BBC micro:bit do you have?');
        expect(dialog.textContent).toContain('Speaker, microphone and touch logo');
        expect(dialog.textContent.match(/Sensor socket/g)).toHaveLength(1);
        expect(vm.calls).toEqual([['bbcmicrobit', 'v2']]);
        expect(getByTestId('spotpear-variant-v2').getAttribute('aria-pressed')).toBe('true');
        expect(dialog.textContent).toContain('IR receiver');
        await act(() => {
            fireEvent.click(getByTestId('spotpear-variant-v1'));
            return Promise.resolve();
        });
        expect(vm.calls).toEqual([['bbcmicrobit', 'v2'], ['bbcmicrobit', 'v1']]);
        expect(getByTestId('spotpear-variant-v1').getAttribute('aria-pressed')).toBe('true');
        fireEvent.click(getByTestId('spotpear-variant-close'));
        expect(queryByTestId('spotpear-variant-compare')).toBeNull();
    });

    test('"Find out when I connect" closes it and leaves the version in force', async () => {
        const vm = fakeVm();
        const {getByTestId, queryByTestId} = renderWithIntl(<KitVariantQuestion vm={vm} />);
        await act(() => {
            vm.emit('KIT_CHOSEN', {id: 'microbit-pybit'});
            return Promise.resolve();
        });
        fireEvent.click(getByTestId('spotpear-variant-later'));
        expect(queryByTestId('spotpear-variant-compare')).toBeNull();
        expect(vm.calls).toEqual([['bbcmicrobit', 'v2']]);
    });
});
