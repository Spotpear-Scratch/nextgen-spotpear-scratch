/**
 * OpenBlock / SpotPear: the pack-driver compiler the VM calls (lib/packs/compiled-upload.js) and its setting.
 */
import {
    clearCompiledModules,
    compiledUploadEnabled,
    makeModuleCompiler,
    setCompiledUploadEnabled
} from '../../../src/lib/packs/compiled-upload';
import {translateText} from '../../../src/lib/spotpear-l10n';

const OPTIONS = {micropython: '1.18', march: 'armv7em', file: 'pybit.py'};

const fakeMpyCross = () => {
    const compile = jest.fn((source, options) => Promise.resolve({
        mpy: new Uint8Array([77, options.micropython === '1.18' ? 5 : 6, source.length]),
        stderr: ''
    }));
    return {compile, load: () => Promise.resolve({compile})};
};

describe('compiled pack drivers', () => {
    beforeEach(() => {
        window.localStorage.clear();
        clearCompiledModules();
    });

    test('compiled is the default, and the setting is kept', () => {
        expect(compiledUploadEnabled()).toBe(true);
        setCompiledUploadEnabled(false);
        expect(compiledUploadEnabled()).toBe(false);
        setCompiledUploadEnabled(true);
        expect(compiledUploadEnabled()).toBe(true);
    });

    test('compiles with the version, architecture and file the VM asks for, once per source', async () => {
        const {compile, load} = fakeMpyCross();
        const compileModule = makeModuleCompiler({load});
        const first = await compileModule('x = 1\n', OPTIONS);
        expect(compile).toHaveBeenCalledWith('x = 1\n', OPTIONS);
        expect(Array.from(first.mpy)).toEqual([77, 5, 6]);
        const again = await compileModule('x = 1\n', OPTIONS);
        expect(again.mpy).toBe(first.mpy);
        expect(compile).toHaveBeenCalledTimes(1);
        await compileModule('x = 2\n', OPTIONS);
        await compileModule('x = 1\n', {micropython: '1.24', march: 'rv32imc', file: 'pybit.py'});
        expect(compile).toHaveBeenCalledTimes(3);
        // MicroPython 1.29 writes the same .mpy version as 1.24, but its own compile is kept apart.
        await compileModule('x = 1\n', {micropython: '1.29', march: 'rv32imc', file: 'pybit.py'});
        expect(compile).toHaveBeenCalledTimes(4);
        expect(compile).toHaveBeenLastCalledWith('x = 1\n', {micropython: '1.29', march: 'rv32imc', file: 'pybit.py'});
    });

    test('turned off: nothing is loaded, the VM sends the source', async () => {
        const load = jest.fn();
        setCompiledUploadEnabled(false);
        expect(await makeModuleCompiler({load})('x = 1\n', OPTIONS)).toBeNull();
        expect(load).not.toHaveBeenCalled();
    });

    test('a compile error reaches the VM, which says it in the app\'s language', async () => {
        const error = Object.assign(new Error('SyntaxError on line 3: invalid syntax'), {kind: 'SyntaxError', line: 3});
        const load = () => Promise.resolve({compile: () => Promise.reject(error)});
        await expect(makeModuleCompiler({load})('def (:\n', OPTIONS)).rejects.toBe(error);
        const sentence = 'pybit.py could not be compiled (SyntaxError on line 3: invalid syntax); ' +
            'it is uploaded as Python source instead.';
        expect(translateText(sentence, 'de')).toBe('pybit.py ließ sich nicht kompilieren (SyntaxError in Zeile 3: ' +
            'invalid syntax); es wird stattdessen als Python-Quelltext hochgeladen.');
        expect(translateText('Uploading driver pybit.mpy (2771 bytes)...', 'ja'))
            .toBe('ドライバー pybit.mpy をアップロードしています (2771 バイト)...');
    });
});
