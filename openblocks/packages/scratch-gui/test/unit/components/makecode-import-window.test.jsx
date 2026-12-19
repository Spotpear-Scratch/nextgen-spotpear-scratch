import React from 'react';
import {fireEvent} from '@testing-library/react';

import {renderWithIntl} from '../../helpers/intl-helpers.jsx';
import MakeCodeImportWindow, {
    IMPORT_STAGES, importStageOf
} from '../../../src/components/pack-library/makecode-import-window.jsx';

const COMMIT = '4f6c1d2b9a8e7f6051423e3d2c1b0a9f8e7d6c5b';
const request = {
    url: `https://github.com/siyeenove/pxt_pybit/tree/${COMMIT}`,
    repo: 'siyeenove/pxt_pybit',
    commit: COMMIT,
    licence: 'MIT',
    name: 'Pybit'
};
const noop = () => {};

const show = props => renderWithIntl(<MakeCodeImportWindow
    phase="running"
    request={request}
    onCancel={noop}
    onClose={noop}
    onRetry={noop}
    {...props}
/>);

const stageStates = container => Array.from(container.querySelectorAll('[data-testid="makecode-import-stages"] li'))
    .map(li => `${li.textContent}:${li.getAttribute('data-stage-state')}`);

describe('the stages of an import', () => {
    test('the importer\'s and the C++ build\'s progress fall into Fetch, Translate, C++ and Add', () => {
        expect(IMPORT_STAGES).toEqual(['fetch', 'translate', 'build', 'add']);
        expect(importStageOf({stage: 'fetch', done: 1, total: 4})).toBe(0);
        // the extensions it depends on are fetched and translated as part of Fetch
        expect(importStageOf({stage: 'translate', dependency: true})).toBe(0);
        expect(importStageOf({stage: 'translate'})).toBe(1);
        expect(importStageOf({stage: 'download', received: 1, total: 2})).toBe(2);
        expect(importStageOf({stage: 'build', index: 0, count: 1})).toBe(2);
        expect(importStageOf({stage: 'add'})).toBe(3);
    });
});

describe('MakeCodeImportWindow', () => {
    test('while fetching: where from (links, commit, licence), the stage and the files so far', () => {
        const onCancel = jest.fn();
        const {container, getByTestId, getByText} = show({
            stage: 0,
            progress: {stage: 'fetch', repo: 'siyeenove/pxt_pybit', ref: COMMIT, done: 3, total: 6},
            extension: {name: 'pxt-pybit', version: '1.0.2'},
            onCancel
        });
        expect(getByTestId('makecode-import').getAttribute('data-phase')).toBe('running');
        expect(getByText('Import a MakeCode extension')).toBeTruthy();
        expect(getByText('Importing Pybit')).toBeTruthy();
        const source = getByTestId('makecode-import-source');
        const repo = source.querySelector('[data-source-field="repo"] a');
        expect(repo.textContent).toBe('siyeenove/pxt_pybit');
        expect(repo.getAttribute('href')).toBe('https://github.com/siyeenove/pxt_pybit');
        expect(repo.getAttribute('target')).toBe('_blank');
        expect(repo.getAttribute('rel')).toBe('noopener noreferrer');
        const version = source.querySelector('[data-source-field="version"]');
        expect(version.textContent).toBe('commit 4f6c1d2, the one the parts list checked · pxt-pybit 1.0.2');
        expect(version.querySelector('a').getAttribute('href')).toBe(request.url);
        expect(source.querySelector('[data-source-field="licence"]').textContent).toBe('MIT');
        expect(stageStates(container)).toEqual(['Fetch:current', 'Translate:todo', 'C++:todo', 'Add:todo']);
        expect(getByTestId('makecode-import-progress').textContent).toBe('Fetching siyeenove/pxt_pybit: 3 of 6 files');
        expect(container.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBe('50');
        fireEvent.click(getByTestId('makecode-import-cancel'));
        expect(onCancel).toHaveBeenCalled();
        expect(container.querySelector('[data-testid="makecode-import-retry"]')).toBeNull();
    });

    test('the translation and adding have no measure; the C++ download and build do', () => {
        const at = props => {
            const {container, getByTestId, unmount} = show(props);
            const seen = {
                text: getByTestId('makecode-import-progress').textContent,
                percent: container.querySelector('[role="progressbar"]').getAttribute('aria-valuenow'),
                stages: stageStates(container)
            };
            unmount();
            return seen;
        };
        expect(at({stage: 1, progress: {stage: 'translate', repo: 'a/b'}})).toEqual({
            text: 'Translating a/b into MicroPython',
            percent: null,
            stages: ['Fetch:done', 'Translate:current', 'C++:todo', 'Add:todo']
        });
        expect(at({stage: 2, progress: {stage: 'download', received: 4e6, total: 16e6}})).toMatchObject({
            text: 'Downloading the C++ compiler (once): 4.0 of 16.0 MB',
            percent: '25'
        });
        expect(at({stage: 2, progress: {stage: 'build', module: 'pybit_infrared', index: 1, count: 2}}))
            .toMatchObject({text: 'Building the C++ (2 of 2): pybit_infrared', percent: '50'});
        expect(at({stage: 3, progress: {stage: 'add'}})).toEqual({
            text: 'Adding the blocks to the palette',
            percent: null,
            stages: ['Fetch:done', 'Translate:done', 'C++:done', 'Add:current']
        });
    });

    test('a failure: the reason in place, the stage it stopped at, Close and Try again', () => {
        const onRetry = jest.fn();
        const onClose = jest.fn();
        const {container, getByTestId, getByText} = show({
            phase: 'failed',
            stage: 0,
            error: 'No pxt.json in a/b: it is not a MakeCode extension.',
            onRetry,
            onClose
        });
        expect(getByText('The import stopped')).toBeTruthy();
        expect(getByTestId('makecode-import-error').getAttribute('role')).toBe('alert');
        expect(getByTestId('makecode-import-error').textContent).toContain('No pxt.json in a/b');
        expect(stageStates(container)[0]).toBe('Fetch:failed');
        expect(container.querySelector('[role="progressbar"]')).toBeNull();
        fireEvent.click(getByTestId('makecode-import-retry'));
        fireEvent.click(getByTestId('makecode-import-close'));
        expect(onRetry).toHaveBeenCalled();
        expect(onClose).toHaveBeenCalled();
    });

    test('done: added as a draft, every stage done, the report folded away', () => {
        const {container, getByTestId, getByText} = show({
            phase: 'done',
            stage: 3,
            result: {
                report: {
                    extension: {name: 'pxt-pybit', version: '1.0.2', description: '', license: 'MIT'},
                    source: {url: request.url},
                    translated: [],
                    flagged: [],
                    native: [],
                    nativeModules: [],
                    nativeBlocks: [],
                    cppFiles: [],
                    events: [],
                    dependencies: [],
                    droppedBlocks: [],
                    warnings: [],
                    blockCount: 26,
                    menuCount: 0,
                    languages: [],
                    checks: {pack: {ok: true, errors: []}, blocks: {ok: true, errors: []}}
                },
                requests: 6,
                dependencies: []
            }
        });
        expect(getByText('Pybit added as a draft')).toBeTruthy();
        expect(stageStates(container).every(state => state.endsWith(':done'))).toBe(true);
        expect(getByTestId('makecode-import-progress').textContent).toBe('26 blocks added');
        expect(container.querySelector('#makecodeReport')).toBeNull();
        fireEvent.click(getByTestId('makecode-import-report-toggle'));
        expect(container.querySelector('#makecodeReport')).not.toBeNull();
    });

    test('without a commit, the default branch; a licence the authors did not state says so', () => {
        const {getByTestId} = show({
            request: {url: 'https://github.com/a/b', repo: 'a/b', commit: null, licence: 'unstated', name: 'B'}
        });
        const source = getByTestId('makecode-import-source');
        expect(source.querySelector('[data-source-field="version"]').textContent)
            .toBe('the latest on its default branch');
        expect(source.querySelector('[data-source-field="licence"]').textContent).toBe('not stated by its authors');
    });
});
