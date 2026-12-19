/**
 * OpenBlock / SpotPear: the program upload dialog with named stages and one bar (docs/design-connect-flow.md
 * decisions 27-34, mock-up approved at the bench on 2026-12-14).
 */
import React from 'react';
import {render, screen, fireEvent} from '@testing-library/react';
import {IntlProvider} from 'react-intl';
import UploadStep, {firmwareCause, uploadCause} from '../../../src/components/upload-progress/upload-steps.jsx';

const step = (props = {}) => render(
    <IntlProvider locale="en">
        <UploadStep
            abortEnabled={false}
            autoCloseCount={3000}
            log={'Uploading main.py (5321 bytes)...\nWritten 1024 of 5321 bytes\n'}
            phase="uploading"
            stage="stop"
            onAbort={jest.fn()}
            onCancel={jest.fn()}
            onRetry={jest.fn()}
            {...props}
        />
    </IntlProvider>
);

const stageStates = () => Array.from(screen.getByTestId('upload-stages').querySelectorAll('li'))
    .map(li => `${li.textContent}:${li.getAttribute('data-stage-state')}`);

describe('upload step', () => {
    test('uploading: Stop is under way, the others to come, no buttons until Send', () => {
        step();
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('uploading');
        expect(screen.getByText('Uploading your program')).toBeTruthy();
        expect(stageStates()).toEqual(['Stop:current', 'Send:todo', 'Check:todo', 'Restart:todo']);
        expect(screen.queryByTestId('upload-stop')).toBeNull();
    });

    test('sending: Stop done, the bar follows the file in KB, Stop upload calls onAbort', () => {
        const onAbort = jest.fn();
        step({
            abortEnabled: true,
            onAbort,
            sending: {path: 'main.py', written: 3174, total: 5321},
            stage: 'send'
        });
        expect(stageStates()).toEqual(['Stop:done', 'Send:current', 'Check:todo', 'Restart:todo']);
        expect(screen.getByTestId('upload-percent').getAttribute('data-percent')).toBe('60');
        expect(screen.getByText('Send: main.py, 3.1 of 5.2 KB')).toBeTruthy();
        fireEvent.click(screen.getByTestId('upload-stop'));
        expect(onAbort).toHaveBeenCalled();
    });

    test('a small file counts in bytes; an asset path loses its leading slash', () => {
        step({sending: {path: '/assets/sounds/Meow.wav', written: 300, total: 700}, stage: 'send'});
        expect(screen.getByText('Send: assets/sounds/Meow.wav, 300 of 700 bytes')).toBeTruthy();
    });

    test('warnings show in the dialog itself, not only in the folded log', () => {
        const warning = 'pybit.py could not be compiled (SyntaxError on line 3: invalid syntax); ' +
            'it is uploaded as Python source instead.';
        step({phase: 'success', stage: 'restart', warnings: [warning]});
        expect(screen.getByTestId('upload-warnings').textContent).toBe(`⚠ ${warning}`);
    });

    test('no warnings, no warning box', () => {
        step();
        expect(screen.queryByTestId('upload-warnings')).toBeNull();
    });

    test('the log stays folded under Show the log while things go well', () => {
        step();
        expect(screen.queryByTestId('upload-log')).toBeNull();
        fireEvent.click(screen.getByTestId('upload-log-toggle'));
        expect(screen.getByTestId('upload-log').textContent).toMatch(/Written 1024 of 5321 bytes/);
    });

    test('uploaded: every stage done, size and time, Close with its countdown as the one button', () => {
        const onCancel = jest.fn();
        step({phase: 'success', result: {bytes: 701, seconds: 0.4}, stage: 'restart', onCancel});
        expect(screen.getByTestId('connect-outcome').getAttribute('data-tone')).toBe('ok');
        expect(screen.getByText('Program uploaded')).toBeTruthy();
        expect(screen.getByText('It is running on the board now.')).toBeTruthy();
        expect(stageStates()).toEqual(['Stop:done', 'Send:done', 'Check:done', 'Restart:done']);
        expect(screen.getByText('701 bytes in 0.4 s')).toBeTruthy();
        const close = screen.getByTestId('upload-close');
        expect(close.textContent).toBe('Close (3s)');
        expect(close.getAttribute('data-primary')).toBe('true');
        fireEvent.click(close);
        expect(onCancel).toHaveBeenCalled();
    });

    test('failed: a red cross on the stage under way, the cause, Close and Upload again', () => {
        const onRetry = jest.fn();
        step({
            cause: 'noAnswer',
            phase: 'error',
            sending: {path: 'main.py', written: 3072, total: 5321},
            stage: 'send',
            onRetry
        });
        expect(screen.getByTestId('connect-outcome').getAttribute('data-tone')).toBe('blocked');
        expect(screen.getByText('The upload stopped')).toBeTruthy();
        expect(stageStates()).toEqual(['Stop:done', 'Send:failed', 'Check:todo', 'Restart:todo']);
        expect(screen.getByText(/stopped answering while the program was sent/)).toBeTruthy();
        expect(screen.queryByTestId('upload-log')).toBeNull();
        fireEvent.click(screen.getByTestId('upload-retry'));
        expect(onRetry).toHaveBeenCalled();
        expect(screen.getByTestId('upload-retry').getAttribute('data-primary')).toBe('true');
        expect(screen.getByTestId('upload-close')).toBeTruthy();
    });

    test('a check failure says the old program stays', () => {
        step({cause: 'check', phase: 'error', stage: 'check'});
        expect(stageStates()).toEqual(['Stop:done', 'Send:done', 'Check:failed', 'Restart:todo']);
        expect(screen.getByText(/not the size that was sent/)).toBeTruthy();
    });

    test('a module that needs a newer firmware says so; nothing was sent', () => {
        step({cause: 'firmware', phase: 'error', stage: 'send'});
        expect(screen.getByText(/needs a newer firmware than the board has, so nothing was sent/)).toBeTruthy();
    });

    test('a pack driver that cannot go to the board says nothing was sent and opens the log, which says why', () => {
        step({cause: 'driver', phase: 'error', stage: 'send'});
        expect(screen.getByText(/A pack's driver cannot go to this board as it is, so nothing was sent/)).toBeTruthy();
        expect(screen.getByTestId('upload-log')).toBeTruthy();
    });

    test('an unknown failure says something went wrong and opens the log by itself', () => {
        step({cause: 'other', phase: 'error', stage: 'send'});
        expect(screen.getByText(/Something went wrong/)).toBeTruthy();
        expect(screen.getByTestId('upload-log')).toBeTruthy();
    });

    test('stopped: amber, the previous program runs again, Close counts down', () => {
        step({phase: 'aborted', stage: 'send'});
        expect(screen.getByTestId('connect-outcome').getAttribute('data-tone')).toBe('update');
        expect(screen.getByText('Upload stopped; the board restarted with its previous program.')).toBeTruthy();
        expect(screen.getByTestId('upload-close').textContent).toBe('Close (3s)');
    });

    test('uploadCause reads the link\'s error into a known cause', () => {
        expect(uploadCause({kind: 'check', message: 'main.py on the board has 1 bytes'})).toBe('check');
        expect(uploadCause({kind: 'firmware', message: 'x.mpy needs a newer firmware'})).toBe('firmware');
        expect(uploadCause({kind: 'driver', message: 'x.py has to go to this board compiled'})).toBe('driver');
        expect(uploadCause({message: 'timeout waiting for the raw REPL prompt'})).toBe('noAnswer');
        expect(uploadCause({message: 'the board did not answer (no reply in 5 s)'})).toBe('noAnswer');
        expect(uploadCause({message: 'The device has been lost.'})).toBe('portLost');
        expect(uploadCause({message: 'OSError: [Errno 28] ENOSPC'})).toBe('full');
        expect(uploadCause({message: 'NameError: name x is not defined'})).toBe('other');
    });
});

describe('upload step, firmware mode (an install from Board information, the banner or the alert)', () => {
    const SPOTPEAR_MICROBIT = {kind: 'spotpearMicrobit', version: '2.1.2_spotpear2', erases: true};
    const SPOTPEAR_ESP32 = {kind: 'spotpear', version: '4e19a2042b', erases: false};
    const install = (props = {}) => step(Object.assign({
        firmware: SPOTPEAR_MICROBIT,
        flashStage: 0,
        flashPercent: 0,
        log: 'Downloading firmware image v2...\n'
    }, props));

    test('installing: what is installed, that the files go, the install\'s stages, no program words', () => {
        install({flashStage: 2, flashPercent: 40});
        const verdict = screen.getByTestId('connect-outcome');
        expect(verdict.getAttribute('data-outcome')).toBe('installing');
        expect(verdict.textContent).toBe('Installing the SpotPear micro:bit firmware 2.1.2_spotpear2');
        expect(screen.getByTestId('version-verdict').textContent).toBe('Keep the board plugged in. Installing erases ' +
            'every file on the board, your program included; the board restarts by itself when this is done.');
        expect(stageStates()).toEqual(['Download:done', 'Connect:done', 'Write:current', 'Restart:todo']);
        expect(screen.getByTestId('upload-percent').getAttribute('data-percent')).toBe('40');
        expect(screen.getByRole('progressbar').getAttribute('aria-label')).toBe('Installing the firmware');
        expect(screen.queryByText('Uploading your program')).toBeNull();
        expect(screen.queryByTestId('upload-stop')).toBeNull();
        expect(screen.queryByTestId('upload-close')).toBeNull();
    });

    test('an ESP32 install says the files stay', () => {
        install({firmware: SPOTPEAR_ESP32});
        expect(screen.getByTestId('connect-outcome').textContent).toBe('Installing SpotPear Blocks firmware 4e19a2042b');
        expect(screen.getByTestId('version-verdict').textContent).toMatch(/Only the firmware is replaced: the files saved on the board stay/);
    });

    test('installed: every stage done, the next step, Close without a countdown', () => {
        const onCancel = jest.fn();
        install({phase: 'success', flashStage: 4, flashPercent: 100, autoCloseCount: 0, onCancel});
        const verdict = screen.getByTestId('connect-outcome');
        expect(verdict.getAttribute('data-outcome')).toBe('installed');
        expect(verdict.getAttribute('data-tone')).toBe('ok');
        expect(verdict.textContent).toBe('SpotPear micro:bit firmware 2.1.2_spotpear2 installed');
        expect(screen.getByTestId('version-verdict').textContent)
            .toBe('The board restarted with the new firmware. Its files were erased: upload your program again.');
        expect(stageStates()).toEqual(['Download:done', 'Connect:done', 'Write:done', 'Restart:done']);
        expect(screen.queryByText('Program uploaded')).toBeNull();
        expect(screen.queryByText('It is running on the board now.')).toBeNull();
        expect(screen.getByTestId('upload-close').textContent).toBe('Close');
        fireEvent.click(screen.getByTestId('upload-close'));
        expect(onCancel).toHaveBeenCalled();
    });

    test('installed, by what was installed', () => {
        const {unmount} = install({phase: 'success', firmware: SPOTPEAR_ESP32});
        expect(screen.getByTestId('connect-outcome').textContent).toBe('Firmware 4e19a2042b installed');
        expect(screen.getByTestId('version-verdict').textContent)
            .toBe('The board restarted with the new firmware. The files saved on it are still there.');
        unmount();
        install({phase: 'success', firmware: {kind: 'micropython', version: '1.1.1_2.1.2', erases: true}});
        expect(screen.getByTestId('connect-outcome').textContent).toBe('MicroPython installed');
    });

    test('failed before writing: nothing written, the log open, Install again', () => {
        const onRetry = jest.fn();
        install({phase: 'error', cause: 'notWritten', flashStage: 1, onRetry});
        const verdict = screen.getByTestId('connect-outcome');
        expect(verdict.getAttribute('data-outcome')).toBe('installFailed');
        expect(verdict.textContent).toBe('The install stopped');
        expect(screen.getByTestId('version-verdict').textContent).toMatch(/^Nothing was written, so the board still runs its previous firmware/);
        expect(stageStates()).toEqual(['Download:done', 'Connect:failed', 'Write:todo', 'Restart:todo']);
        expect(screen.getByTestId('upload-log').textContent).toMatch(/Downloading firmware/);
        expect(screen.getByTestId('upload-retry').textContent).toBe('Install again');
        fireEvent.click(screen.getByTestId('upload-retry'));
        expect(onRetry).toHaveBeenCalled();
    });

    test('a write that stopped part way, a lost port and a silent board each say what to do', () => {
        let view = install({phase: 'error', cause: 'partial', flashStage: 2});
        expect(screen.getByTestId('version-verdict').textContent).toMatch(/may not start/);
        view.unmount();
        view = install({phase: 'error', cause: 'portLost', flashStage: 2});
        expect(screen.getByTestId('version-verdict').textContent).toMatch(/lost during the install/);
        view.unmount();
        install({phase: 'timeout', flashStage: 2});
        expect(screen.getByTestId('version-verdict').textContent).toMatch(/stopped answering during the install/);
    });

    test('a refused install says what the board has and what the firmware needs', () => {
        let view = install({phase: 'error', cause: 'flashTooSmall', causeValues: {board: '4 MB', firmware: '16 MB'}});
        expect(screen.getByTestId('version-verdict').textContent).toBe('This board has 4 MB of flash memory, but ' +
            'this firmware needs 16 MB. Nothing was written, so the board still runs its previous firmware. Check ' +
            'that the board you chose is the one on the cable.');
        view.unmount();
        view = install({phase: 'error', cause: 'wrongChip', causeValues: {board: 'ESP32-C3', firmware: 'ESP32-S3'}});
        expect(screen.getByTestId('version-verdict').textContent)
            .toMatch(/has an ESP32-C3 chip, but this firmware is for an ESP32-S3\./);
        view.unmount();
        // without its values (an older link) it reads as the generic failure
        install({phase: 'error', cause: 'flashTooSmall'});
        expect(screen.getByTestId('version-verdict').textContent).toMatch(/did not finish/);
    });

    test('firmwareCause reads the flash failure', () => {
        expect(firmwareCause({kind: 'download', message: 'HTTP 404'})).toBe('notWritten');
        expect(firmwareCause({kind: 'integrity'})).toBe('notWritten');
        expect(firmwareCause({kind: 'usb', touched: false})).toBe('notWritten');
        expect(firmwareCause({kind: 'usb', touched: true})).toBe('partial');
        expect(firmwareCause({kind: 'other', message: 'Failed to connect'})).toBe('other');
        expect(firmwareCause({kind: 'chip', board: 'ESP32-C3', firmware: 'ESP32-S3'})).toBe('wrongChip');
        expect(firmwareCause({kind: 'flashSize', board: '4 MB', firmware: '16 MB'})).toBe('flashTooSmall');
        expect(firmwareCause(null)).toBe('other');
    });
});
