/**
 * OpenBlock / SpotPear: the connection dialog's step when the flasher refused the board before writing anything,
 * because its chip or its flash memory is not what the firmware is built for (device-link `ChipMismatchError`,
 * `FlashSizeError`), such as a C3 MiniTV image offered to an ESP32-C3 Super Mini with 4 MB of flash.
 */
import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {IntlProvider} from 'react-intl';
import {FlashRefusedStep} from '../../../src/components/connection-modal/board-steps.jsx';

const refused = (props, onCancel = jest.fn()) => render(
    <IntlProvider locale="en">
        <FlashRefusedStep
            boardName="SpotPear C3 MiniTV"
            onCancel={onCancel}
            {...props}
        />
    </IntlProvider>
);

describe('FlashRefusedStep', () => {
    test('too little flash: both sizes and the board, nothing written, only the way out', () => {
        const onCancel = jest.fn();
        refused({kind: 'flashSize', board: '4 MB', firmware: '16 MB'}, onCancel);
        const outcome = screen.getByTestId('connect-outcome');
        expect(outcome.getAttribute('data-outcome')).toBe('flashTooSmall');
        expect(outcome.textContent).toBe('This firmware is not for the board on the cable');
        expect(screen.getByTestId('version-verdict').textContent).toBe('The board on the cable has 4 MB of flash ' +
            'memory, but the firmware for SpotPear C3 MiniTV needs 16 MB. Nothing was written, so the board still ' +
            'runs what it ran before.');
        expect(screen.queryByTestId('connect-retry')).toBeNull();
        fireEvent.click(screen.getByText('Stay offline'));
        expect(onCancel).toHaveBeenCalled();
    });

    test('another chip: both chip names', () => {
        refused({kind: 'chip', board: 'ESP32-C3', firmware: 'ESP32-S3'});
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('flashWrongChip');
        expect(screen.getByTestId('version-verdict').textContent).toMatch(
            /has an ESP32-C3 chip, but the firmware for SpotPear C3 MiniTV is built for an ESP32-S3\./);
    });
});
