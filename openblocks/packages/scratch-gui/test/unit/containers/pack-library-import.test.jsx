import React from 'react';
import {act, fireEvent, render, waitFor} from '@testing-library/react';
import {IntlProvider} from 'react-intl';

import {PackLibrary} from '../../../src/containers/pack-library.jsx';
import modalsReducer, {
    closeExtensionLibrary, modalsInitialState, openExtensionLibrary
} from '../../../src/reducers/modals';
import {importMakeCodeExtension} from '../../../src/lib/packs/makecode-import';
import {registerPackInVM} from '../../../src/lib/packs/pack-loader';
import {putCachedPack} from '../../../src/lib/packs/pack-store';

jest.mock('../../../src/lib/packs/catalogue', () => ({buildPackCatalogue: () => [], selectedBoard: () => null}));
jest.mock('../../../src/lib/boards/catalogue', () => ({buildDeviceCatalogue: () => []}));
jest.mock('../../../src/lib/packs/makecode-import', () => Object.assign(
    {}, jest.requireActual('../../../src/lib/packs/makecode-import'), {importMakeCodeExtension: jest.fn()}));
jest.mock('../../../src/lib/packs/pack-loader', () => Object.assign(
    {}, jest.requireActual('../../../src/lib/packs/pack-loader'), {registerPackInVM: jest.fn()}));
jest.mock('../../../src/lib/packs/pack-store', () => Object.assign(
    {}, jest.requireActual('../../../src/lib/packs/pack-store'), {putCachedPack: jest.fn(() => Promise.resolve())}));
// The library's own cards and frame are not what is tested here: only the dialog over it.
jest.mock('../../../src/components/pack-library/pack-library.jsx', () => {
    const PropTypes = require('prop-types');
    const Library = ({addPackModal}) => <div data-testid="library">{addPackModal}</div>;
    Library.propTypes = {addPackModal: PropTypes.node};
    return Library;
});

const COMMIT = '4f6c1d2b9a8e7f6051423e3d2c1b0a9f8e7d6c5b';
const REQUEST = {
    url: `https://github.com/siyeenove/pxt_pybit/tree/${COMMIT}`,
    repo: 'siyeenove/pxt_pybit',
    commit: COMMIT,
    licence: 'MIT',
    name: 'Pybit'
};

const record = (id, name) => ({id, pack: {name}, blocks: {}, source: 'makecode'});
const imported = {
    record: record('makecode-pxt-pybit', 'Pybit'),
    report: {blockCount: 26, flagged: [], translated: []},
    fetched: {rateLimit: null},
    native: null,
    requests: 6,
    dependencies: [{record: record('makecode-clock', 'Clock'), report: {blockCount: 1, flagged: []}, native: null}]
};

/**
 * An import that the test moves on by hand.
 * @returns {object} filled in when the import starts: `url`, `options`, `resolve`, `reject`
 */
const pendingImport = () => {
    const pending = {};
    importMakeCodeExtension.mockImplementationOnce((url, options) => new Promise((resolve, reject) => {
        Object.assign(pending, {url, options, resolve, reject});
    }));
    return pending;
};

const newVm = () => Object.assign(Object.create(require('@scratch/scratch-vm').prototype), {
    runtime: {packs: new Map(), getDevice: () => ({})},
    removeBlockPack: jest.fn()
});

const renderLibrary = (importRequest, onRequestClose = jest.fn()) => render(
    <IntlProvider locale="en">
        <PackLibrary
            importRequest={importRequest}
            vm={newVm()}
            onRequestClose={onRequestClose}
            onSetDeviceData={jest.fn()}
        />
    </IntlProvider>
);

const stageStates = container => Array.from(container.querySelectorAll('[data-testid="makecode-import-stages"] li'))
    .map(li => li.getAttribute('data-stage-state'));

beforeEach(() => {
    importMakeCodeExtension.mockReset();
    registerPackInVM.mockClear();
    putCachedPack.mockClear();
});

describe('the pack library opened to import a MakeCode extension', () => {
    test('the extension library action carries the request while the library is open', () => {
        let state = modalsReducer(modalsInitialState, openExtensionLibrary(REQUEST));
        expect(state.extensionLibrary).toBe(true);
        expect(state.extensionLibraryImport).toBe(REQUEST);
        state = modalsReducer(state, closeExtensionLibrary());
        expect(state.extensionLibraryImport).toBeNull();
        // Nothing set is left behind: every other modal state is false or null, so no modal counts as shown.
        expect(Object.values(state).some(Boolean)).toBe(false);
        expect(modalsReducer(modalsInitialState, openExtensionLibrary()).extensionLibraryImport).toBeNull();
    });

    test('the import starts at once, says where from and how far it has got, then adds the drafts', async () => {
        const run = pendingImport();
        const {container, getByTestId} = renderLibrary(REQUEST);
        expect(importMakeCodeExtension).toHaveBeenCalledTimes(1);
        expect(run.url).toBe(REQUEST.url);
        expect(run.options.signal.aborted).toBe(false);
        // no address to fill in, no button to press
        expect(container.querySelector('#addPackUrl')).toBeNull();
        expect(getByTestId('makecode-import-progress').textContent).toBe('Asking GitHub for siyeenove/pxt_pybit…');
        expect(getByTestId('makecode-import-source').textContent).toContain('commit 4f6c1d2');

        act(() => run.options.onProgress({
            stage: 'fetch', repo: REQUEST.repo, ref: COMMIT, done: 2, total: 6, name: 'pxt-pybit', version: '1.0.2'
        }));
        expect(getByTestId('makecode-import-progress').textContent).toBe('Fetching siyeenove/pxt_pybit: 2 of 6 files');
        expect(getByTestId('makecode-import-source').textContent).toContain('pxt-pybit 1.0.2');
        // a dependency's translation stays under Fetch; the extension's own moves to Translate, then C++
        act(() => run.options.onProgress({stage: 'translate', repo: 'me/clock', dependency: true}));
        expect(stageStates(container)).toEqual(['current', 'todo', 'todo', 'todo']);
        act(() => run.options.onProgress({stage: 'translate', repo: REQUEST.repo, ref: COMMIT}));
        expect(stageStates(container)).toEqual(['done', 'current', 'todo', 'todo']);
        act(() => run.options.onProgress({stage: 'build', module: 'pybit_infrared', index: 0, count: 1}));
        expect(stageStates(container)).toEqual(['done', 'done', 'current', 'todo']);

        await act(() => run.resolve(imported));
        await waitFor(() => expect(getByTestId('makecode-import').getAttribute('data-phase')).toBe('done'));
        // the dependency first, then the extension; each remembered in the browser
        expect(registerPackInVM.mock.calls.map(call => call[1].id)).toEqual(['makecode-clock', 'makecode-pxt-pybit']);
        expect(putCachedPack).toHaveBeenCalledTimes(2);
        expect(container.textContent).toContain('Pybit added as a draft');
        expect(getByTestId('makecode-import-progress').textContent).toBe('26 blocks added');
    });

    test('a failure is shown in place, and Try again imports again', async () => {
        const first = pendingImport();
        const {getByTestId} = renderLibrary(REQUEST);
        act(() => first.options.onProgress({stage: 'fetch', repo: REQUEST.repo, done: 0, total: 0}));
        await act(() => first.reject(new Error('No pxt.json in siyeenove/pxt_pybit at 4f6c1d2')));
        await waitFor(() => expect(getByTestId('makecode-import').getAttribute('data-phase')).toBe('failed'));
        expect(getByTestId('makecode-import-error').textContent).toBe('No pxt.json in siyeenove/pxt_pybit at 4f6c1d2');
        expect(registerPackInVM).not.toHaveBeenCalled();

        const second = pendingImport();
        fireEvent.click(getByTestId('makecode-import-retry'));
        expect(importMakeCodeExtension).toHaveBeenCalledTimes(2);
        expect(getByTestId('makecode-import').getAttribute('data-phase')).toBe('running');
        await act(() => second.resolve(imported));
        await waitFor(() => expect(getByTestId('makecode-import').getAttribute('data-phase')).toBe('done'));
    });

    test('Cancel stops the import and closes the library; nothing is added', async () => {
        const run = pendingImport();
        const onRequestClose = jest.fn();
        const {getByTestId} = renderLibrary(REQUEST, onRequestClose);
        fireEvent.click(getByTestId('makecode-import-cancel'));
        expect(run.options.signal.aborted).toBe(true);
        expect(onRequestClose).toHaveBeenCalled();
        const aborted = new Error('The import was cancelled.');
        aborted.name = 'AbortError';
        await act(() => run.reject(aborted));
        expect(registerPackInVM).not.toHaveBeenCalled();
    });

    test('without a request the library opens as before', () => {
        const {container} = renderLibrary(null);
        expect(importMakeCodeExtension).not.toHaveBeenCalled();
        expect(container.querySelector('[data-testid="makecode-import"]')).toBeNull();
        expect(container.querySelector('#addPackUrl')).toBeNull();
    });
});
