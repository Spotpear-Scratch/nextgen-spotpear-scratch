/**
 * OpenBlock / SpotPear: the C++ of an imported MakeCode extension built into native modules (the compiler, the
 * headers and the worker are stood in for: `@spotpear/native-build` is tested in its own package).
 */
import {buildNativeModules} from '../../../src/lib/packs/native-modules';

const report = {nativeModules: [{module: 'pybit_infrared', functions: ['ir_code', 'read_bits']}]};
const files = {'pxt.json': '{}', 'main.ts': '', 'IR.cpp': '//% int irCode() {}', 'ir.h': '#pragma once'};
const board = {manifest: {firmware: {alternatives: []}}, baseUrl: 'static/boards/bbc-microbit/'};

const deps = run => ({
    loadClangWasm: jest.fn(({onProgress}) => {
        onProgress(5, 10);
        return Promise.resolve(new Uint8Array([0, 97, 115, 109]));
    }),
    loadHeaderBundle: jest.fn(({onProgress}) => {
        onProgress(1, 2);
        return Promise.resolve(new Uint8Array([31, 139]));
    }),
    loadFirmwareInfo: jest.fn(() => Promise.resolve({name: 'spotpear-microbit-abi1', arch: 'armv7em'})),
    run
});

test('the C++ files go to every module; the result says what each module lacks', async () => {
    const run = jest.fn(({jobs, onProgress}) => {
        onProgress({module: jobs[0].module, index: 0});
        return Promise.resolve([{
            module: 'pybit_infrared',
            mpy: new Uint8Array(7),
            functions: ['ir_code'],
            warnings: ['IR.cpp: skipped pybitInfrared::readBits (types uint8_t*)']
        }]);
    });
    const d = deps(run);
    const progress = [];
    const modules = await buildNativeModules({
        report,
        files,
        abi: 1,
        board,
        deps: d,
        onProgress: p => progress.push(p)
    });
    expect(d.loadHeaderBundle).toHaveBeenCalledWith(expect.objectContaining({
        abi: 1, firmware: board.manifest.firmware, boardBaseUrl: 'static/boards/bbc-microbit/'
    }));
    expect(d.loadFirmwareInfo).toHaveBeenCalledWith(1, {target: null});
    const job = run.mock.calls[0][0];
    expect(job.jobs).toEqual([{module: 'pybit_infrared', cpp: {'IR.cpp': files['IR.cpp'], 'ir.h': files['ir.h']}}]);
    expect(job.firmware).toEqual({name: 'spotpear-microbit-abi1', arch: 'armv7em'});
    expect(modules).toEqual([{
        module: 'pybit_infrared',
        abi: 1,
        mpy: new Uint8Array(7),
        size: 7,
        functions: ['ir_code'],
        missing: ['read_bits'],
        warnings: ['IR.cpp: skipped pybitInfrared::readBits (types uint8_t*)']
    }]);
    expect(progress).toEqual([
        {stage: 'download', received: 5, total: 10},
        {stage: 'download', received: 6, total: 12},
        {stage: 'build', module: 'pybit_infrared', index: 0, count: 1}
    ]);
});

test('a module that does not compile carries the compiler\'s message', async () => {
    const run = () => Promise.resolve([
        {module: 'pybit_infrared', error: {name: 'BuildError', message: 'clang failed'}}
    ]);
    const modules = await buildNativeModules({report, files, abi: 1, board, deps: deps(run)});
    expect(modules).toEqual([{module: 'pybit_infrared', error: 'clang failed', log: ''}]);
});

test('for an ESP32 board: its chip\'s clang.wasm, headers and firmware; the modules name the board', async () => {
    const run = jest.fn(() => Promise.resolve([
        {
            module: 'pybit_infrared',
            mpy: new Uint8Array(5),
            functions: ['ir_code', 'read_bits'],
            warnings: [],
            tableEntries: 196
        }
    ]));
    const d = deps(run);
    const target = {
        state: 'ready',
        abi: 1,
        kind: 'esp',
        boardId: 'spotpear-c3-minitv-144',
        arch: 'rv32imc',
        chip: 'esp32c3',
        backend: 'riscv'
    };
    const c3 = {manifest: {firmware: {}}, baseUrl: 'static/boards/spotpear-c3-minitv-144/'};
    const modules = await buildNativeModules({report, files, abi: 1, target, board: c3, deps: d});
    expect(d.loadClangWasm).toHaveBeenCalledWith(expect.objectContaining({backend: 'riscv'}));
    expect(d.loadHeaderBundle).toHaveBeenCalledWith(expect.objectContaining({abi: 1, target}));
    expect(d.loadFirmwareInfo).toHaveBeenCalledWith(1, {target});
    expect(modules).toEqual([{
        module: 'pybit_infrared',
        abi: 1,
        board: 'spotpear-c3-minitv-144',
        arch: 'rv32imc',
        entries: 196,
        mpy: new Uint8Array(5),
        size: 5,
        functions: ['ir_code', 'read_bits'],
        missing: [],
        warnings: []
    }]);
});
