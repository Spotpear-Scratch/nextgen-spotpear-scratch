/**
 * OpenBlock / SpotPear: the flash dialog's fallback steps (docs/design-repo-migration.md decision 7, mock-up
 * approved on 2026-12-13).
 */
import React from 'react';
import {render, screen, fireEvent} from '@testing-library/react';
import {IntlProvider} from 'react-intl';
import {FilesReadyStep, FlashFailedStep} from '../../../src/components/connection-modal/board-steps.jsx';

const failed = (kind, handlers = {}) => render(
    <IntlProvider locale="en">
        <FlashFailedStep
            imageName="micropython.bin"
            imageNames={['bootloader.bin', 'partition-table.bin', 'micropython.bin']}
            kind={kind}
            message="HTTP 404"
            releaseHref="https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/releases/tag/fw-x"
            releaseTag="fw-x"
            onCancel={handlers.onCancel || jest.fn()}
            onChooseFiles={handlers.onChooseFiles || jest.fn()}
            onRetry={handlers.onRetry || jest.fn()}
        />
    </IntlProvider>
);

describe('flash fallback steps', () => {
    test('a download failure names the image and the reason, links the release, offers the files', () => {
        const onRetry = jest.fn();
        const onChooseFiles = jest.fn();
        failed('download', {onRetry, onChooseFiles});
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('flashDownload');
        expect(screen.getByText(/micropython\.bin could not be downloaded \(HTTP 404\)/)).toBeTruthy();
        const link = screen.getByTestId('flash-release-link');
        expect(link.getAttribute('href')).toBe('https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/releases/tag/fw-x');
        expect(link.textContent).toBe('fw-x');
        expect(screen.getByText(/Pick bootloader\.bin, partition-table\.bin, micropython\.bin together/)).toBeTruthy();
        fireEvent.click(screen.getByTestId('connect-retry'));
        expect(onRetry).toHaveBeenCalled();
        const input = screen.getByTestId('flash-choose-files');
        expect(input.getAttribute('accept')).toBe('.bin');
        fireEvent.change(input, {target: {files: [new File(['x'], 'micropython.bin')]}});
        expect(onChooseFiles).toHaveBeenCalled();
    });

    test('an integrity failure says nothing was written and suggests reloading', () => {
        failed('integrity');
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('flashIntegrity');
        expect(screen.getByText(/does not match this editor's board manifest/)).toBeTruthy();
        expect(screen.getByText(/reloading the editor also fixes it/)).toBeTruthy();
    });

    test('ready files: one row each and an enabled Flash button; a wrong file disables it', () => {
        const onFlash = jest.fn();
        const {rerender} = render(
            <IntlProvider locale="en">
                <FilesReadyStep
                    ready
                    boardName="C3 MiniTV"
                    rows={[{name: 'bootloader.bin', status: 'ok'}, {name: 'micropython.bin', status: 'ok'}]}
                    version="0510ba1bcb"
                    onBack={jest.fn()}
                    onFlash={onFlash}
                />
            </IntlProvider>
        );
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('filesReady');
        expect(screen.getByText(/C3 MiniTV image, version 0510ba1bcb/)).toBeTruthy();
        fireEvent.click(screen.getByTestId('flash-files'));
        expect(onFlash).toHaveBeenCalled();
        rerender(
            <IntlProvider locale="en">
                <FilesReadyStep
                    boardName="C3 MiniTV"
                    ready={false}
                    rows={[{name: 'bootloader.bin', status: 'missing'}, {name: 'micropython.bin', status: 'mismatch'}]}
                    onBack={jest.fn()}
                    onFlash={onFlash}
                />
            </IntlProvider>
        );
        expect(screen.getByTestId('connect-outcome').getAttribute('data-outcome')).toBe('filesWrong');
        expect(screen.getByTestId('flash-files').disabled).toBe(true);
        expect(screen.getByText(/does not match the manifest/)).toBeTruthy();
        expect(screen.getByText(/not chosen/)).toBeTruthy();
    });
});
