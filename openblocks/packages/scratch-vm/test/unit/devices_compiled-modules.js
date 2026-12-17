const test = require('tap').test;
const {boardLoads, compileDrivers, compileTarget, counterpartPath} = require('../../src/devices/compiled-modules');

// device-link `parseMpyFormat` of the boards as measured (2026-12-17).
const MICROBIT = {version: 5, feature: 2, arch: 6, archName: 'armv7em', value: 6661};
const C3 = {version: 6, feature: 3, arch: 11, archName: 'rv32imc', value: 12038};
const S3 = {version: 6, feature: 3, arch: 10, archName: 'xtensawin', value: 11014};

test('compileTarget: the mpy-cross version and architecture of each board', t => {
    t.same(compileTarget(MICROBIT), {micropython: '1.18', march: 'armv7em'});
    t.same(compileTarget(C3), {micropython: '1.24', march: 'rv32imc'});
    t.same(compileTarget(S3), {micropython: '1.24', march: 'xtensawin'});
    t.same(compileTarget({version: 5, feature: 2, arch: 11, archName: 'rv32imc'}), {micropython: '1.18', march: void 0},
        'an architecture mpy-cross 1.18 does not have is left out (bytecode only)');
    t.equal(compileTarget({version: 4, feature: 0, arch: 0, archName: null}), null, 'no compiler for version 4');
    t.equal(compileTarget(null), null, 'the board loads no .mpy files');
    t.end();
});

test('boardLoads checks the header as the board\'s loader does', t => {
    t.ok(boardLoads(new Uint8Array([77, 5, 2, 31]), MICROBIT), 'bytecode, matching flags');
    t.notOk(boardLoads(new Uint8Array([77, 5, 0, 31]), MICROBIT), 'version 5: other feature flags');
    t.ok(boardLoads(new Uint8Array([77, 5, (6 << 2) | 2, 31]), MICROBIT), 'native code for armv7em');
    t.notOk(boardLoads(new Uint8Array([77, 5, (7 << 2) | 2, 31]), MICROBIT), 'native code for another architecture');
    t.ok(boardLoads(new Uint8Array([77, 6, 0, 31]), C3), 'version 6 bytecode: no sub-version');
    t.ok(boardLoads(new Uint8Array([77, 6, (11 << 2) | 3, 31]), C3), 'native code of sub-version 3');
    t.notOk(boardLoads(new Uint8Array([77, 6, (11 << 2) | 2, 31]), C3), 'native code of another sub-version');
    t.notOk(boardLoads(new Uint8Array([77, 6, 0, 31]), MICROBIT), 'another version');
    t.end();
});

test('counterpartPath', t => {
    t.equal(counterpartPath('/lib/pybit.py'), '/lib/pybit.mpy');
    t.equal(counterpartPath('/lib/pybit.mpy'), '/lib/pybit.py');
    t.end();
});

test('compileDrivers leaves binary modules alone and compiles Python ones', async t => {
    const native = {path: '/lib/ir.mpy', bytes: new Uint8Array([77, 5]), abi: 1};
    const python = {path: '/lib/pybit.py', module: 'pybit', pack: 'pybit', text: 'x = 1\n'};
    const compile = () => Promise.resolve({mpy: new Uint8Array([77, 5, 2, 31, 0])});
    const [first, second] = await compileDrivers([native, python], MICROBIT, compile);
    t.equal(first.path, '/lib/ir.mpy');
    t.equal(first.stale, '/lib/ir.py');
    t.same(second, {path: '/lib/pybit.mpy',
        module: 'pybit',
        pack: 'pybit',
        bytes: new Uint8Array([77, 5, 2, 31, 0]),
        compiledFrom: 'pybit.py',
        micropython: '1.18',
        stale: '/lib/pybit.py'});
    const [plain] = await compileDrivers([python], MICROBIT, null);
    t.equal(plain.path, '/lib/pybit.py', 'no compiler: Python, nothing to clean up');
    t.equal(plain.stale, null);
    t.end();
});
