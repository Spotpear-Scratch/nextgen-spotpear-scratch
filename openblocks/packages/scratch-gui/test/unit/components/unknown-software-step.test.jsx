/**
 * OpenBlock / SpotPear: the "other software" step of the connection dialog for a board SpotPear Blocks has no
 * image for, such as the BBC micro:bit on its maker's own MicroPython (docs/design-microbit.md).
 */
import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {IntlProvider} from 'react-intl';
import {
    FlashingStep, HexInstallFailedStep, ReconnectingStep, UnknownSoftwareStep
} from '../../../src/components/connection-modal/board-steps.jsx';

const quiet = () => {}; // a language pack's missing message is not this test's subject
const step = (compatibility, canFlash, locale = 'en', more = {}) => render(
    <IntlProvider
        locale={locale}
        onError={quiet}
    >
        <UnknownSoftwareStep
            canFlash={canFlash}
            compatibility={compatibility}
            detail={compatibility.reason}
            editor={{api: null}}
            onCancel={jest.fn()}
            onFlash={jest.fn()}
            {...more}
        />
    </IntlProvider>
);
const NO_ANSWER = {
    state: 'no-firmware',
    reason: 'This board does not answer like a board with MicroPython installed. ' +
        'Reflash it to use it with this editor?'
};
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
        step(NO_ANSWER, false);
        expect(screen.getByTestId('version-verdict').textContent)
            .toMatch(/cannot install MicroPython on this board: put it on the board another way/);
        expect(screen.queryByText(/Reflash it/)).toBeNull();
        expect(screen.queryByTestId('connect-flash')).toBeNull();
    });

    test('a board on its maker\'s MicroPython that does not answer: install MicroPython, not our firmware', () => {
        const onFlash = jest.fn();
        step(NO_ANSWER, true, 'en', {stock: true, onFlash});
        expect(screen.getByTestId('connect-outcome').textContent).toBe('This board does not run MicroPython');
        expect(screen.getByTestId('connect-flash').textContent).toBe('Install MicroPython');
        expect(screen.getByTestId('connect-usb-hint').textContent).toMatch(/list of USB devices: choose your board/);
        expect(screen.getByTestId('connect-erase-warning').textContent)
            .toMatch(/^Installing erases every file on the micro:bit/);
        expect(screen.queryByText(/needs its own firmware/)).toBeNull();
        expect(screen.queryByText(/Reflash it/)).toBeNull();
        fireEvent.click(screen.getByTestId('connect-flash'));
        expect(onFlash).toHaveBeenCalled();
    });

    test('the SpotPear micro:bit firmware is offered next to MicroPython when the manifest has it', () => {
        const onFlashSpotpear = jest.fn();
        step(NO_ANSWER, true, 'en', {stock: true, spotpearFirmware: {version: 'abi1'}, onFlashSpotpear});
        expect(screen.getByTestId('connect-flash').textContent).toBe('Install MicroPython');
        expect(screen.getByTestId('connect-flash-spotpear').textContent).toBe('Install SpotPear micro:bit firmware');
        expect(screen.getByTestId('connect-spotpear-firmware-hint').textContent).toBe('Or install the SpotPear ' +
            'micro:bit firmware abi1: the same MicroPython, and it also loads MakeCode extensions with C++. For ' +
            'the micro:bit V2 only.');
        fireEvent.click(screen.getByTestId('connect-flash-spotpear'));
        expect(onFlashSpotpear).toHaveBeenCalled();
    });

    test('without it, only MicroPython', () => {
        step(NO_ANSWER, true, 'en', {stock: true});
        expect(screen.queryByTestId('connect-flash-spotpear')).toBeNull();
        expect(screen.queryByTestId('connect-spotpear-firmware-hint')).toBeNull();
    });

    test('another board answers where that one is selected: nothing is installed over it', () => {
        step(NOT_A_MICROBIT, true, 'en', {stock: true});
        expect(screen.getByTestId('version-verdict').textContent).toMatch(/which is not a BBC micro:bit\. Choose/);
        expect(screen.queryByTestId('connect-flash')).toBeNull();
    });
});

describe('installing MicroPython on a board that runs its maker\'s own', () => {
    const wrap = element => render(<IntlProvider locale="en">{element}</IntlProvider>);
    const FILE = {name: 'micropython-microbit-universal.hex', href: 'static/boards/bbc-microbit/firmware/x/u.hex'};
    const failed = (kind, more = {}) => wrap(
        <HexInstallFailedStep
            file={FILE}
            imageName="micropython-microbit-v2.1.2.hex"
            kind={kind}
            message={more.message || 'HTTP 404'}
            releaseHref="https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/releases/tag/fw-bbc-microbit-x"
            releaseTag="fw-bbc-microbit-x"
            touched={more.touched}
            onCancel={jest.fn()}
            onRetry={more.onRetry || jest.fn()}
        />
    );

    test('the steps name MicroPython, not SpotPear firmware', () => {
        const {unmount} = wrap(
            <FlashingStep
                stock
                lines={[]}
                percent={40}
                stage={2}
            />
        );
        expect(screen.getByTestId('connect-outcome').textContent).toBe('Installing MicroPython');
        unmount();
        wrap(
            <ReconnectingStep
                stock
                onCancel={jest.fn()}
            />
        );
        expect(screen.getByTestId('connect-outcome').textContent).toBe('MicroPython installed');
    });

    test('the USB interface refused before writing: the board was not touched, the file can be copied by hand', () => {
        const onRetry = jest.fn();
        failed('usb', {message: 'No board was chosen in the browser\'s list (No device selected.)', onRetry});
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('flashUsb');
        expect(screen.getByTestId('connect-outcome').textContent).toBe('MicroPython could not be installed over USB');
        expect(screen.getByTestId('flash-failed-text').textContent).toBe(
            'No board was chosen in the browser\'s list (No device selected.). ' +
            'Your board was not touched: it still runs its current software.'
        );
        const file = screen.getByTestId('flash-universal-link');
        expect(file.getAttribute('href')).toBe(FILE.href);
        expect(file.getAttribute('download')).toBe(FILE.name);
        expect(file.textContent).toBe(FILE.name);
        expect(screen.getByTestId('flash-release-link').textContent).toBe('fw-bbc-microbit-x');
        expect(screen.getByText(/a micro:bit is called MICROBIT/)).toBeTruthy();
        // no file chooser: the file goes onto the drive, not through the editor
        expect(screen.queryByTestId('flash-choose-files')).toBeNull();
        fireEvent.click(screen.getByTestId('connect-retry'));
        expect(onRetry).toHaveBeenCalled();
    });

    test('a write that stopped part-way says the board may hold part of the file', () => {
        failed('usb', {message: 'Writing v2 failed part-way (Flash error)', touched: true});
        expect(screen.getByTestId('flash-failed-text').textContent).toBe(
            'Writing v2 failed part-way (Flash error). ' +
            'The board may now hold part of the file: it runs nothing until an install succeeds.'
        );
    });

    test('a file that cannot be downloaded or is not the expected one keeps its own words', () => {
        const {unmount} = failed('download');
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('flashDownload');
        expect(screen.getByTestId('flash-failed-text').textContent)
            .toMatch(/micropython-microbit-v2\.1\.2\.hex could not be downloaded \(HTTP 404\)/);
        unmount();
        failed('integrity');
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('flashIntegrity');
        expect(screen.getByTestId('flash-failed-text').textContent).toMatch(/Nothing was written to the board/);
    });
});
