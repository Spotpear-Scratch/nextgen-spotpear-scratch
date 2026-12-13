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
});
