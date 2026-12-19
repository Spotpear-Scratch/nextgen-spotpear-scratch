import React from 'react';
import {fireEvent} from '@testing-library/react';

import {renderWithIntl} from '../../helpers/intl-helpers.jsx';
import AddPackModal from '../../../src/components/pack-library/add-pack-modal.jsx';
import PackLibraryItem from '../../../src/components/pack-library/pack-library-item.jsx';

const report = {
    extension: {name: 'pxt-pybit', version: '1.0.2', description: '', license: 'MIT'},
    source: {url: 'https://github.com/siyeenove/pxt_pybit'},
    translated: ['pybit.a', 'pybit.b'],
    flagged: [{
        name: 'pybit.irCallBack',
        reason: 'no MicroPython mapping for control.inBackground',
        where: 'main.ts:694',
        code: 'control.inBackground(() => {'
    }],
    native: [{name: 'pybit.irCode', shim: 'pybitInfrared::irCode', module: 'pybit_infrared.ir_code'}],
    nativeModules: [{module: 'pybit_infrared', functions: ['ir_code']}],
    nativeBlocks: ['irValue'],
    cppFiles: ['IR.cpp'],
    events: [
        {name: 'pybit.irCallBack', block: 'on IR receiving', hat: 'event_mcpybit_irCallBack', reason: null},
        {name: 'pybit.onThing', block: 'on thing %x', hat: null, reason: 'parameter x has no menu and no default'}
    ],
    dependencies: [
        {name: 'core', spec: '*', kind: 'core', status: 'core'},
        {name: 'OLED', spec: 'github:a/oled', kind: 'github', status: 'not imported', note: 'more than 5 dependencies: not fetched'},
        {name: 'neopixel', spec: 'github:microsoft/pxt-neopixel', kind: 'mapped', status: 'mapped', note: 'MicroPython\'s neopixel module'},
        {name: 'clock', spec: 'github:me/clock', kind: 'github', status: 'imported', pack: 'makecode-clock'}
    ],
    droppedBlocks: [],
    warnings: ['a note'],
    blockCount: 26,
    menuCount: 16,
    languages: ['zh-cn'],
    checks: {pack: {ok: true, errors: []}, blocks: {ok: true, errors: []}}
};

const noop = () => {};

describe('AddPackModal with a MakeCode import', () => {
    test('a GitHub URL makes the button an import', () => {
        const {getByText} = renderWithIntl(<AddPackModal
            makecode
            url="https://github.com/siyeenove/pxt_pybit"
            onChangeUrl={noop}
            onRequestClose={noop}
            onSubmit={noop}
        />);
        expect(getByText('Import from MakeCode')).toBeTruthy();
    });

    test('the report says what translated, what was left out and that C++ is not supported yet', () => {
        const onAddDraft = jest.fn();
        const onSubmit = jest.fn();
        const {container, getByText} = renderWithIntl(<AddPackModal
            makecode
            importResult={{
                report,
                requests: 5,
                rateLimit: {limit: 60, remaining: 57},
                dependencies: [{id: 'makecode-clock', name: 'Clock', report: {blockCount: 3, flagged: []}}]
            }}
            url="https://github.com/siyeenove/pxt_pybit"
            onAddDraft={onAddDraft}
            onChangeUrl={noop}
            onRequestClose={noop}
            onSubmit={onSubmit}
        />);
        const text = container.querySelector('#makecodeReport').textContent;
        expect(text).toContain('Imported from MakeCode: pxt-pybit 1.0.2');
        expect(text).toContain('nobody has checked');
        expect(text).toContain('Blocks: 26');
        expect(text).toContain('Functions translated: 2');
        expect(text).toContain('Left out: 1');
        expect(text).toContain('pybit.irCallBack (main.ts:694): no MicroPython mapping for control.inBackground');
        expect(text).toContain('C++: 1 function runs C++ from the extension');
        expect(text).toContain('pybit.irCode → pybit_infrared.ir_code');
        expect(text).toContain('Blocks that run C++: irValue');
        expect(text).toContain('OLED (github:a/oled): not imported: more than 5 dependencies: not fetched.');
        expect(text).toContain('neopixel (github:microsoft/pxt-neopixel): translated to MicroPython\'s own module');
        expect(text).toContain('clock (github:me/clock): imported as the draft pack Clock (3 blocks, 0 left out)');
        expect(text).not.toContain('core (*)');
        expect(text).toContain('Event blocks: 1 of 2 became hat blocks (in Events)');
        expect(container.querySelector('[data-event-hat="event_mcpybit_irCallBack"]')).toBeTruthy();
        expect(text).toContain('pybit.onThing: on thing %x (parameter x has no menu and no default)');
        expect(text).toContain('GitHub requests: 5');
        expect(text).toContain('57 of 60 GitHub API requests left this hour');
        fireEvent.click(getByText('Add as draft'));
        expect(onAddDraft).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
    });
});

describe('the C++ part of the report', () => {
    const render = native => renderWithIntl(<AddPackModal
        makecode
        importResult={{report, native, requests: 5, rateLimit: null}}
        url="https://github.com/siyeenove/pxt_pybit"
        onAddDraft={noop}
        onChangeUrl={noop}
        onRequestClose={noop}
        onSubmit={noop}
    />).container.querySelector('[data-section="native"]');

    test('built: the modules, their sizes and functions, and what could not be built', () => {
        const section = render({
            state: 'built',
            abi: 1,
            error: null,
            modules: [{
                module: 'pybit_infrared', abi: 1, size: 1234, functions: ['ir_code'], missing: ['read_bits']
            }]
        });
        expect(section.getAttribute('data-native-state')).toBe('built');
        expect(section.textContent).toContain('Built in your browser for the SpotPear micro:bit firmware (V2, ' +
            'SpotPear ABI 1)');
        expect(section.querySelector('[data-native-module="pybit_infrared"]').textContent)
            .toContain('pybit_infrared.mpy (1234 bytes): ir_code');
        expect(section.textContent).toContain('Not built (types not supported yet): read_bits');
        expect(section.textContent).not.toContain('To install it');
    });

    test('official firmware or no board yet: why, and how to install the SpotPear firmware', () => {
        const modules = [{module: 'pybit_infrared', functions: ['ir_code']}];
        const official = render({state: 'official', abi: null, error: null, modules});
        expect(official.textContent).toContain('your micro:bit runs another firmware');
        expect(official.textContent).toContain('choose Install SpotPear micro:bit firmware');
        const unknown = render({state: 'unknown', abi: null, error: null, modules});
        expect(unknown.textContent).toContain('no micro:bit has been connected yet');
        expect(render({state: 'v1', abi: null, error: null, modules}).textContent).toContain('not on a V1');
    });

    test('an ESP32 board: built for its chip, or why not (older firmware, not seen yet)', () => {
        const modules = [{module: 'pybit_infrared', functions: ['ir_code']}];
        const built = render({
            state: 'built',
            abi: 1,
            kind: 'esp',
            boardId: 'spotpear-c3-minitv-144',
            chip: 'esp32c3',
            error: null,
            modules: [{module: 'pybit_infrared', abi: 1, size: 4321, functions: ['ir_code'], missing: []}]
        });
        expect(built.textContent).toContain('Built in your browser for this board (ESP32C3, SpotPear ESP ABI 1)');
        expect(built.textContent).not.toContain('micro:bit');
        const old = render({state: 'esp-runtime', abi: null, error: null, modules});
        expect(old.textContent).toContain('the ESP32 runtime for MakeCode C++');
        expect(old.textContent).not.toContain('To install it');
        expect(render({state: 'esp-unknown', abi: null, error: null, modules}).textContent)
            .toContain('this board has not been connected yet');
    });

    test('in part: the modules that built, the one that did not, and its compiler messages', () => {
        const section = render({
            state: 'partial',
            abi: 1,
            error: 'infrared: a.cpp:3: error',
            modules: [
                {module: 'sonar', abi: 1, size: 99, functions: ['distance'], missing: []},
                {module: 'infrared', error: 'a.cpp:3: error', log: 'a.cpp:3:5: error: expected \';\'\n1 error'}
            ]
        });
        expect(section.textContent).toContain('Built in part for the SpotPear micro:bit firmware (V2, SpotPear ' +
            'ABI 1): 1 module did not compile.');
        expect(section.querySelector('[data-native-module="sonar"]').textContent).toContain('sonar.mpy (99 bytes)');
        expect(section.querySelector('[data-native-module="infrared"]').textContent)
            .toContain('infrared.mpy did not compile: a.cpp:3: error');
        const log = section.querySelector('details[data-native-log="infrared"]');
        expect(log.querySelector('summary').textContent).toBe('The compiler\'s messages for infrared');
        expect(log.querySelector('pre').textContent).toContain('expected \';\'\n1 error');
    });

    test('a failed build: no compiler on the site, or the reason', () => {
        const modules = [];
        expect(render({state: 'failed', code: 'missing', error: 'x', modules}).textContent)
            .toContain('this site does not have the C++ compiler');
        expect(render({state: 'failed', code: null, error: 'clang failed on bridge.cpp (exit 1)', modules})
            .textContent).toContain('Not built: clang failed on bridge.cpp (exit 1)');
    });

    test('the C++ build\'s progress while it runs', () => {
        const progress = p => renderWithIntl(<AddPackModal
            busy
            makecode
            importProgress={p}
            url="https://github.com/siyeenove/pxt_pybit"
            onChangeUrl={noop}
            onRequestClose={noop}
            onSubmit={noop}
        />).container.querySelector('#addPackProgress').textContent;
        expect(progress({stage: 'download', received: 9200000, total: 18400000}))
            .toBe('Downloading the C++ compiler (once): 9.2 of 18.4 MB');
        expect(progress({stage: 'build', module: 'pybit_infrared', index: 0, count: 2}))
            .toBe('Building the C++ (1 of 2): pybit_infrared');
    });

    test('the fetch from GitHub and the translation while they run', () => {
        const progress = p => renderWithIntl(<AddPackModal
            busy
            makecode
            importProgress={p}
            url="https://github.com/siyeenove/pxt_pybit"
            onChangeUrl={noop}
            onRequestClose={noop}
            onSubmit={noop}
        />).container.querySelector('#addPackProgress').textContent;
        expect(progress({stage: 'fetch', repo: 'siyeenove/pxt_pybit', done: 0, total: 0}))
            .toBe('Asking GitHub for siyeenove/pxt_pybit…');
        expect(progress({stage: 'fetch', repo: 'siyeenove/pxt_pybit', done: 3, total: 6}))
            .toBe('Fetching siyeenove/pxt_pybit: 3 of 6 files');
        expect(progress({stage: 'fetch', repo: 'me/clock', done: 1, total: 2, dependency: true}))
            .toBe('Fetching me/clock, which it needs: 1 of 2 files');
        expect(progress({stage: 'translate', repo: 'siyeenove/pxt_pybit'}))
            .toBe('Translating siyeenove/pxt_pybit into MicroPython');
    });
});

describe('PackLibraryItem', () => {
    test('a draft whose blocks run C++ says whether it was built for the SpotPear firmware', () => {
        const props = {id: 'makecode-pxt-pybit', name: 'pxt-pybit', onSelect: noop, draft: true};
        const built = renderWithIntl(<PackLibraryItem
            {...props}
            native={{built: true, abi: 1}}
        />).container.querySelector('[data-pack-native]');
        expect(built.getAttribute('data-pack-native')).toBe('built');
        expect(built.textContent).toBe('C++ for the SpotPear firmware');
        expect(built.getAttribute('title')).toContain('SpotPear ABI 1');
        const needed = renderWithIntl(<PackLibraryItem
            {...props}
            native={{built: false, abi: null}}
        />).container.querySelector('[data-pack-native]');
        expect(needed.getAttribute('data-pack-native')).toBe('needs-firmware');
        expect(needed.textContent).toBe('Needs the SpotPear firmware');
        expect(renderWithIntl(<PackLibraryItem {...props} />).container.querySelector('[data-pack-native]'))
            .toBeNull();
        const esp = renderWithIntl(<PackLibraryItem
            {...props}
            native={{built: true, abi: 1, esp: true}}
        />).container.querySelector('[data-pack-native]');
        expect(esp.getAttribute('data-pack-native')).toBe('built');
        expect(esp.getAttribute('title')).toContain('SpotPear ESP ABI 1');
    });


    test('a draft card says "Imported, not checked"; other cards do not', () => {
        const props = {id: 'makecode-pxt-pybit', name: 'pxt-pybit (imported from MakeCode)', onSelect: noop};
        const draft = renderWithIntl(<PackLibraryItem
            {...props}
            draft
        />);
        const badge = draft.container.querySelector('[data-pack-draft="makecode"]');
        expect(badge.textContent).toBe('Imported, not checked');
        expect(badge.getAttribute('title')).toContain('Nobody has checked');
        const plain = renderWithIntl(<PackLibraryItem {...props} />);
        expect(plain.container.querySelector('[data-pack-draft]')).toBeNull();
    });
});
