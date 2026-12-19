/**
 * OpenBlock / SpotPear: the driver fetch status says where a pack's driver comes from while it is fetched.
 */
import React from 'react';
import {act} from '@testing-library/react';

import {renderWithIntl} from '../../helpers/intl-helpers.jsx';
import DriverFetchStatus from '../../../src/components/driver-fetch-status/driver-fetch-status.jsx';

let listener = null;
jest.mock('../../../src/lib/packs/driver-files', () => ({
    onDriverFetch: fn => {
        listener = fn;
        return () => {
            listener = null;
        };
    }
}));

const pack = {id: 'drv-ssd1306', name: 'OLED SSD1306'};
const source = {
    name: 'micropython-lib',
    repo: 'https://github.com/micropython/micropython-lib',
    version: '0fe96b4d29c5efcc6044a6b0d6aa1fc530b7ce9a',
    licence: 'MIT'
};
const file = {as: 'ssd1306.py'};
const emit = event => act(() => listener(Object.assign({pack}, event)));

describe('DriverFetchStatus', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('shows the file, the repository, the version and the licence, then that the driver is ready', () => {
        const {container} = renderWithIntl(<DriverFetchStatus />);
        expect(container.textContent).toBe('');
        emit({phase: 'start', index: 1, total: 1, file, source});
        expect(container.textContent).toBe(
            'Fetching ssd1306.py for OLED SSD1306 from micropython/micropython-lib at 0fe96b4 (MIT): 1 of 1');
        expect(container.querySelector('[role="status"]')).not.toBeNull();
        emit({phase: 'done', index: 1, total: 1, file, source, cached: false, bytes: 5000});
        emit({phase: 'finished', total: 1});
        expect(container.textContent).toBe('OLED SSD1306: driver ready (1 file from micropython/micropython-lib)');
        act(() => jest.advanceTimersByTime(5000));
        expect(container.textContent).toBe('');
    });

    test('files from this browser leave nothing on screen', () => {
        const {container} = renderWithIntl(<DriverFetchStatus />);
        emit({phase: 'start', index: 1, total: 1, file, source});
        emit({phase: 'done', index: 1, total: 1, file, source, cached: true, bytes: 5000});
        emit({phase: 'finished', total: 1});
        act(() => jest.advanceTimersByTime(1));
        expect(container.textContent).toBe('');
    });

    test('a failed fetch says which pack cannot be used', () => {
        const {container} = renderWithIntl(<DriverFetchStatus />);
        emit({phase: 'start', index: 1, total: 1, file, source});
        emit({phase: 'failed', error: new Error('HTTP 404')});
        expect(container.textContent).toBe(
            'OLED SSD1306 cannot be used until its driver can be fetched from micropython/micropython-lib.');
        act(() => jest.advanceTimersByTime(11000));
        expect(container.textContent).toBe('');
    });
});
