/**
 * OpenBlock / SpotPear: a MakeCode extension on GitHub as a draft pack (the importer itself is tested in
 * spotpear-makecode-import; here: the URL test, the checks before a draft is offered, the record and the card).
 */
import fs from 'fs';
import path from 'path';
import {validateBlocks, validatePack} from '@spotpear/boards';

import {MAKECODE_SOURCE, importMakeCodeExtension, isMakeCodeUrl} from '../../../src/lib/packs/makecode-import';
import {buildPackCatalogue} from '../../../src/lib/packs/catalogue';

const FIXTURES = path.join(__dirname, '../../../../spotpear-makecode-import/test/fixtures');

/**
 * A fetch serving a fixture folder as raw.githubusercontent.com does.
 * @param {string} repo - `owner/repo`
 * @param {string} dir - the folder under the importer's test fixtures
 * @returns {function(string): Promise<object>} the fetch
 */
const fakeGitHub = (repo, dir) => jest.fn(url => {
    const prefix = `https://raw.githubusercontent.com/${repo}/HEAD/`;
    const file = url.startsWith(prefix) ?
        path.join(FIXTURES, dir, decodeURIComponent(url.slice(prefix.length))) :
        null;
    if (!file || !fs.existsSync(file)) {
        return Promise.resolve({ok: false, status: 404, headers: {get: () => null}, text: () => Promise.resolve('')});
    }
    const body = fs.readFileSync(file, 'utf8');
    return Promise.resolve({ok: true, status: 200, headers: {get: () => null}, text: () => Promise.resolve(body)});
});

/**
 * A fetch serving extensions given as files, at any ref, as raw.githubusercontent.com does.
 * @param {object} repos - `owner/repo` -> path -> text
 * @returns {function(string): Promise<object>} the fetch
 */
const fakeRepos = repos => jest.fn(url => {
    const raw = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/[^/]+\/(.+)$/.exec(url);
    const body = raw && repos[raw[1]] ? repos[raw[1]][decodeURIComponent(raw[2])] : null;
    return Promise.resolve(typeof body === 'string' ?
        {ok: true, status: 200, headers: {get: () => null}, text: () => Promise.resolve(body)} :
        {ok: false, status: 404, headers: {get: () => null}, text: () => Promise.resolve('')});
});

describe('isMakeCodeUrl', () => {
    test('GitHub repositories are MakeCode extensions; pack and index URLs are not', () => {
        expect(isMakeCodeUrl('https://github.com/siyeenove/pxt_pybit')).toBe(true);
        expect(isMakeCodeUrl(' github.com/siyeenove/pxt_pybit/tree/v1.0.2 ')).toBe(true);
        expect(isMakeCodeUrl('github:siyeenove/pxt_pybit')).toBe(true);
        expect(isMakeCodeUrl('https://github.com/siyeenove')).toBe(false);
        expect(isMakeCodeUrl('https://packs.example.org/index.json')).toBe(false);
        expect(isMakeCodeUrl('packs/index.json')).toBe(false);
        expect(isMakeCodeUrl('static/packs/example-led-strip/pack.json')).toBe(false);
    });
});

describe('importMakeCodeExtension', () => {
    test('a draft record with source makecode that passes the pack checks', async () => {
        const fetch = fakeGitHub('siyeenove/pxt_pybit', 'siyeenove_pxt_pybit');
        const {record, report, fetched} = await importMakeCodeExtension('https://github.com/siyeenove/pxt_pybit',
            {fetch});
        expect(record).toMatchObject({
            id: 'makecode-pxt-pybit',
            source: MAKECODE_SOURCE,
            url: 'https://github.com/siyeenove/pxt_pybit',
            icon: null
        });
        expect(validatePack(record.pack).ok).toBe(true);
        expect(validateBlocks(record.blocks).ok).toBe(true);
        expect(record.driver).toMatch(/^# mc_pybit: MicroPython translation/);
        expect(record.hash).toMatch(/^([0-9a-f]{64}|fnv1a64-[0-9a-f]{16})$/);
        expect(record.translations['zh-cn'].texts['on IR receiving']).toBe('当接收到红外信号');
        // The ESP32 boards' driver, as pack.targets names it.
        expect(record.pack.targets['spotpear-c3-minitv-144'].driver).toBe('esp32/mc_pybit.py');
        expect(record.targetDrivers['esp32/mc_pybit.py']).toMatch(/^# mc_pybit: .*\n# for the SpotPear ESP32 boards/);
        expect(report.targets[0].unavailable.map(item => item.opcode)).toContain('sonar');
        expect(report.blockCount).toBe(26);
        expect(report.native[0].module).toBe('pybit_infrared.ir_code');
        expect(fetched.requests).toEqual({raw: 6, api: 0});
    });

    test('a GitHub dependency becomes a draft of its own, before the extension that needs it', async () => {
        const pxt = (name, dependencies) => JSON.stringify({name, version: '1.0.0', files: ['main.ts'], dependencies});
        const fetch = fakeRepos({
            'me/alarm': {
                'pxt.json': pxt('alarm', {core: '*', clock: 'github:me/clock#v1', gone: 'github:me/gone'}),
                'main.ts': 'namespace alarm {\n//% block="alarm hour"\nexport function h(): number ' +
                    '{ return clock.hour() + 1 }\n}'
            },
            'me/clock': {
                'pxt.json': pxt('clock', {}),
                'main.ts': 'namespace clock {\n//% block="hour"\nexport function hour(): number { return 7 }\n}'
            }
        });
        const {record, report, requests, dependencies} = await importMakeCodeExtension('github:me/alarm', {fetch});
        expect(dependencies.map(dep => dep.record.id)).toEqual(['makecode-clock']);
        expect(dependencies[0].record).toMatchObject({source: MAKECODE_SOURCE, url: 'https://github.com/me/clock/tree/v1'});
        expect(record.driver).toContain('mc_clock.hour() + 1');
        expect(report.dependencies.map(dep => [dep.name, dep.status])).toEqual([
            ['core', 'core'], ['clock', 'imported'], ['gone', 'not imported']
        ]);
        expect(requests).toBe(fetch.mock.calls.length);
    });

    test('GitHub and import failures are PackLoadErrors with the reason', async () => {
        const fetch = fakeGitHub('a/b', 'nowhere');
        await expect(importMakeCodeExtension('https://github.com/a/b', {fetch})).rejects.toMatchObject({
            name: 'PackLoadError',
            message: expect.stringContaining('No pxt.json in a/b')
        });
    });
});

describe('the progress of an import, and cancelling it', () => {
    const url = 'https://github.com/siyeenove/pxt_pybit';

    test('the files fetched, then the translation, by repository', async () => {
        const events = [];
        await importMakeCodeExtension(url, {
            fetch: fakeGitHub('siyeenove/pxt_pybit', 'siyeenove_pxt_pybit'),
            onProgress: progress => events.push(progress)
        });
        const fetches = events.filter(event => event.stage === 'fetch');
        expect(fetches[0]).toMatchObject({repo: 'siyeenove/pxt_pybit', done: 0, total: 0});
        expect(fetches[fetches.length - 1]).toMatchObject({name: 'pxt-pybit', version: '1.0.2', done: 6, total: 6});
        expect(events[events.length - 1]).toEqual({stage: 'translate', repo: 'siyeenove/pxt_pybit', ref: null});
    });

    test('a cancelled import stops fetching and rejects with an AbortError', async () => {
        const controller = new AbortController();
        const fetch = fakeGitHub('siyeenove/pxt_pybit', 'siyeenove_pxt_pybit');
        const run = importMakeCodeExtension(url, {
            fetch,
            signal: controller.signal,
            onProgress: progress => {
                if (progress.stage === 'fetch' && progress.done === 1) controller.abort();
            }
        });
        await expect(run).rejects.toMatchObject({name: 'AbortError'});
        // pxt.json only: what was asked after the abort was refused before it reached GitHub.
        expect(fetch.mock.calls.map(call => call[0])).toEqual([
            'https://raw.githubusercontent.com/siyeenove/pxt_pybit/HEAD/pxt.json'
        ]);
    });
});

describe('importMakeCodeExtension with C++', () => {
    const url = 'https://github.com/siyeenove/pxt_pybit';
    const board = {id: 'bbc-microbit', variant: 'v2', manifest: {firmware: {}}, baseUrl: 'static/boards/bbc-microbit/'};

    test('on a micro:bit V2 with the SpotPear firmware the native modules are built and go into the record', async () => {
        const fetch = fakeGitHub('siyeenove/pxt_pybit', 'siyeenove_pxt_pybit');
        const mpy = new Uint8Array([77, 6, 0x2b, 31]);
        const buildNative = jest.fn(() => Promise.resolve([
            {module: 'pybit_infrared', abi: 1, mpy, size: 4, functions: ['ir_code', 'read_pulse_in'], missing: []}
        ]));
        const onProgress = jest.fn();
        const {record, native} = await importMakeCodeExtension(url,
            {fetch, board, target: {state: 'ready', abi: 1}, buildNative, onProgress});
        const args = buildNative.mock.calls[0][0];
        expect(args.abi).toBe(1);
        expect(args.board).toBe(board);
        expect(args.onProgress).toBe(onProgress);
        expect(Object.keys(args.files)).toContain('IR.cpp');
        expect(args.report.nativeModules).toEqual([
            {module: 'pybit_infrared', functions: ['ir_code'], blocks: ['event_mcpybit_irCallBack']}
        ]);
        expect(native).toMatchObject({state: 'built', abi: 1, error: null});
        expect(record.natives).toEqual([{module: 'pybit_infrared', abi: 1, mpy}]);
        expect(record.nativeBlocks).toEqual(['event_mcpybit_irCallBack']);
        expect(record.unbuiltBlocks).toEqual([]);
    });

    test.each([
        ['official', 'a micro:bit V2 on another firmware'],
        ['unknown', 'no micro:bit seen yet'],
        ['v1', 'a micro:bit V1'],
        ['not-microbit', 'another board']
    ])('%s (%s): nothing is built, the report says why', async state => {
        const fetch = fakeGitHub('siyeenove/pxt_pybit', 'siyeenove_pxt_pybit');
        const buildNative = jest.fn();
        const {record, native} = await importMakeCodeExtension(url,
            {fetch, board, target: {state, abi: null}, buildNative});
        expect(buildNative).not.toHaveBeenCalled();
        expect(native).toEqual({
            state,
            abi: null,
            modules: [{module: 'pybit_infrared', functions: ['ir_code']}],
            error: null
        });
        expect(record.natives).toEqual([]);
    });

    test('a build that fails keeps the draft, without native modules, and says why', async () => {
        const fetch = fakeGitHub('siyeenove/pxt_pybit', 'siyeenove_pxt_pybit');
        const failure = Object.assign(new Error('static/toolchain/clang/t/clang.wasm.gz is not on this site.'),
            {code: 'missing'});
        const {record, native} = await importMakeCodeExtension(url,
            {fetch, board, target: {state: 'ready', abi: 1}, buildNative: () => Promise.reject(failure)});
        expect(native).toMatchObject({state: 'failed', code: 'missing', error: failure.message});
        expect(record.natives).toEqual([]);
        expect(record.id).toBe('makecode-pxt-pybit');
    });

    test('a module that does not link says which module and why', async () => {
        const fetch = fakeGitHub('siyeenove/pxt_pybit', 'siyeenove_pxt_pybit');
        const buildNative = () => Promise.resolve([
            {module: 'pybit_infrared', error: 'bridge.o: undefined symbol: f', log: 'ld: undefined symbol: f'}
        ]);
        const {record, native} = await importMakeCodeExtension(url,
            {fetch, board, target: {state: 'ready', abi: 1}, buildNative});
        expect(native).toMatchObject({state: 'failed', error: 'pybit_infrared: bridge.o: undefined symbol: f'});
        expect(native.modules[0].log).toBe('ld: undefined symbol: f');
        expect(record.natives).toEqual([]);
    });

    test('when one module does not compile, the others are kept and only its blocks are marked', async () => {
        const files = {
            'pxt.json': JSON.stringify({name: 'kit', files: ['shims.d.ts', 'a.cpp']}),
            'shims.d.ts': 'declare namespace kit {\n//% block="distance" shim=sonar::distance\n' +
                'function distance(): number;\n//% block="IR code" shim=infrared::code\nfunction code(): number;\n}',
            'a.cpp': '// C++'
        };
        const fetch = fakeRepos({'me/kit': files});
        const mpy = new Uint8Array([77, 6, 0x2b, 31]);
        const buildNative = () => Promise.resolve([
            {module: 'sonar', abi: 1, mpy, size: 4, functions: ['distance'], missing: []},
            {module: 'infrared', error: 'a.cpp:3: error: expected ;', log: 'a.cpp:3:5: error: expected \';\''}
        ]);
        const {record, native} = await importMakeCodeExtension('github:me/kit',
            {fetch, board, target: {state: 'ready', abi: 1}, buildNative});
        expect(native).toMatchObject({state: 'partial', error: 'infrared: a.cpp:3: error: expected ;'});
        expect(record.natives).toEqual([{module: 'sonar', abi: 1, mpy}]);
        expect(record.nativeBlocks).toEqual(['distance', 'code']);
        expect(record.unbuiltBlocks).toEqual(['code']);
    });

    test('on an ESP32 board with the runtime, the built modules go with its driver and its blocks work', async () => {
        const files = {
            'pxt.json': JSON.stringify({name: 'kit', files: ['shims.d.ts', 'a.cpp']}),
            'shims.d.ts': 'declare namespace kit {\n//% block="distance" shim=sonar::distance\n' +
                'function distance(): number;\n//% block="IR code" shim=infrared::code\nfunction code(): number;\n}',
            'a.cpp': '// C++'
        };
        const fetch = fakeRepos({'me/kit': files});
        const mpy = new Uint8Array([77, 6, 0x2b, 31]);
        const c3 = {id: 'spotpear-c3-minitv-144', manifest: {firmware: {}}, baseUrl: 'static/boards/c3/'};
        const target = {
            state: 'ready',
            abi: 1,
            kind: 'esp',
            boardId: 'spotpear-c3-minitv-144',
            arch: 'rv32imc',
            chip: 'esp32c3',
            backend: 'riscv'
        };
        const buildNative = jest.fn(() => Promise.resolve([
            {
                module: 'sonar',
                abi: 1,
                board: 'spotpear-c3-minitv-144',
                arch: 'rv32imc',
                entries: 195,
                mpy,
                size: 4,
                functions: ['distance'],
                missing: []
            },
            {module: 'infrared', error: 'a.cpp:3: error: expected ;', log: ''}
        ]));
        const {record, native} = await importMakeCodeExtension('github:me/kit',
            {fetch, board: c3, target, buildNative});
        expect(buildNative.mock.calls[0][0].target).toBe(target);
        expect(native).toMatchObject({
            state: 'partial', abi: 1, kind: 'esp', boardId: 'spotpear-c3-minitv-144', chip: 'esp32c3'
        });
        expect(record.natives).toEqual([
            {module: 'sonar', abi: 1, board: 'spotpear-c3-minitv-144', arch: 'rv32imc', entries: 195, mpy}
        ]);
        expect(record.unbuiltBlocks).toEqual([]);
        const unavailable = record.pack.targets['spotpear-c3-minitv-144'].unavailable;
        expect(Object.keys(unavailable)).toEqual(['code']);
        expect(unavailable.code).toContain('(native module infrared)');
        // The other ESP32 boards keep every block that reaches C++ marked.
        expect(Object.keys(record.pack.targets['spotpear-s3-lcd-128-box'].unavailable).sort())
            .toEqual(['code', 'distance']);
    });

    test('an extension without C++ has no C++ part', async () => {
        const fetch = fakeGitHub('pisupply/pxt-tinker-kit', 'pisupply_pxt-tinker-kit');
        const buildNative = jest.fn();
        const {native, record} = await importMakeCodeExtension('https://github.com/pisupply/pxt-tinker-kit',
            {fetch, target: {state: 'ready', abi: 1}, buildNative});
        expect(native).toBeNull();
        expect(buildNative).not.toHaveBeenCalled();
        expect(record.natives).toEqual([]);
    });
});

describe('catalogue', () => {
    test('a draft whose blocks run C++ says whether it was built', () => {
        const pack = id => ({packVersion: 2, id, name: id, boards: ['*'], blocks: 'blocks.json'});
        const packs = [
            {
                id: 'built',
                source: MAKECODE_SOURCE,
                pack: pack('built'),
                nativeBlocks: ['a'],
                natives: [{module: 'm', abi: 1, mpy: new Uint8Array(1)}]
            },
            {id: 'not-built', source: MAKECODE_SOURCE, pack: pack('not-built'), nativeBlocks: ['a'], natives: []},
            {id: 'no-cpp', source: MAKECODE_SOURCE, pack: pack('no-cpp'), nativeBlocks: [], natives: []}
        ];
        const vm = {runtime: {getDevice: () => ({deviceId: null}), packs: {list: () => packs}}};
        const cards = buildPackCatalogue(vm).filter(card => card.source !== 'bundled');
        expect(cards.map(card => [card.id, card.native])).toEqual([
            ['built', {built: true, abi: 1, esp: false}],
            ['not-built', {built: false, abi: null, esp: false}],
            ['no-cpp', null]
        ]);
    });

    test('a pack imported from MakeCode is a draft card; other packs are not', () => {
        const pack = id => ({packVersion: 2, id, name: id, boards: ['*'], blocks: 'blocks.json'});
        const packs = [
            {id: 'makecode-x', source: MAKECODE_SOURCE, pack: pack('makecode-x')},
            {id: 'from-url', source: 'url', pack: pack('from-url')}
        ];
        const vm = {
            runtime: {
                getDevice: () => ({deviceId: null}),
                packs: {list: () => packs}
            }
        };
        const cards = buildPackCatalogue(vm).filter(card => card.source !== 'bundled');
        expect(cards.map(card => [card.id, card.draft])).toEqual([['makecode-x', true], ['from-url', false]]);
    });
});
