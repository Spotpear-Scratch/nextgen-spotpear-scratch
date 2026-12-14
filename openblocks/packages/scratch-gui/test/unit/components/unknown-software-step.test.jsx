/**
 * OpenBlock / SpotPear: the "other software" step of the connection dialog for a board SpotPear Blocks has no
 * image for, such as the BBC micro:bit on its maker's own MicroPython (docs/design-microbit.md).
 */
import React from 'react';
import {render, screen} from '@testing-library/react';
import {IntlProvider} from 'react-intl';
import {UnknownSoftwareStep} from '../../../src/components/connection-modal/board-steps.jsx';

const step = (compatibility, canFlash, locale = 'en') => render(
    <IntlProvider locale={locale}>
        <UnknownSoftwareStep
            canFlash={canFlash}
            compatibility={compatibility}
            detail={compatibility.reason}
            editor={{api: null}}
            onCancel={jest.fn()}
            onFlash={jest.fn()}
        />
    </IntlProvider>
);
const NOT_A_MICROBIT = {
    state: 'unknown-build',
    machine: 'ESP32C3 module with ESP32C3',
    reason: 'This board says it is "ESP32C3 module with ESP32C3", which is not a BBC micro:bit.'
};

describe('the other-software step', () => {
    test('with an image to install it offers the install', () => {
        step(NOT_A_MICROBIT, true);
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('unknownSoftware');
        expect(screen.getByTestId('connect-flash')).toBeTruthy();
        expect(screen.getByText(/needs its own firmware on this board/)).toBeTruthy();
    });

    test('without one it says what the board is and offers no install', () => {
        step(NOT_A_MICROBIT, false);
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('unknownSoftware');
        expect(screen.getByTestId('version-verdict').textContent).toBe(
            'This board says it is "ESP32C3 module with ESP32C3", which is not a BBC micro:bit. ' +
            'Choose the board you have, or plug in the right one.'
        );
        expect(screen.queryByTestId('connect-flash')).toBeNull();
        expect(screen.queryByText(/needs its own firmware/)).toBeNull();
    });

    test('the sentence about the board follows the language', () => {
        step(NOT_A_MICROBIT, false, 'de');
        expect(screen.getByTestId('version-verdict').textContent)
            .toContain('Dieses Board meldet sich als „ESP32C3 module with ESP32C3“; das ist kein BBC micro:bit.');
    });

    test('a board that does not answer at all: MicroPython has to be put on it another way', () => {
        step({
            state: 'no-firmware',
            reason: 'This board does not answer like a board with MicroPython installed. ' +
                'Reflash it to use it with this editor?'
        }, false);
        expect(screen.getByTestId('version-verdict').textContent)
            .toMatch(/cannot install MicroPython on this board: put it on the board another way/);
        expect(screen.queryByText(/Reflash it/)).toBeNull();
        expect(screen.queryByTestId('connect-flash')).toBeNull();
    });
});
