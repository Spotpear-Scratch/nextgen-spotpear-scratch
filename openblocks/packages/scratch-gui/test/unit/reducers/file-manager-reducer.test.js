/* eslint-env jest */
import fileManagerReducer, {
    fileManagerInitialState,
    TABS,
    CONFIRM_KINDS,
    PROMPT_KINDS,
    setTab,
    setLoading,
    setEntries,
    setBusy,
    setError,
    clearError,
    setAssets,
    setProgress,
    setMainPy,
    clearMainPy,
    setConfirm,
    clearConfirm,
    setPrompt,
    setPromptValue,
    clearPrompt,
    openPicker,
    setPickerSelection,
    setPickerPreview,
    closePicker,
    reset,
    joinPath,
    parentPath,
    breadcrumbs,
    formatBytes,
    isValidEntryName
} from '../../../src/reducers/file-manager';

test('initial state', () => {
    let defaultState;
    const state = fileManagerReducer(defaultState, {type: 'anything'});
    expect(state).toEqual(fileManagerInitialState);
    expect(state.tab).toBe(TABS.files);
    expect(state.path).toBe('/');
    expect(state.entries).toEqual([]);
});

test('listing a directory replaces the entries, path and space and ends loading', () => {
    let state = fileManagerReducer(fileManagerInitialState, setLoading(true));
    expect(state.loading).toBe(true);
    const entries = [{name: 'lib', size: 0, isDir: true}, {name: 'main.py', size: 9, isDir: false}];
    state = fileManagerReducer(state, setEntries('/x', entries, {total: 100, free: 40}));
    expect(state).toMatchObject({path: '/x', entries, space: {total: 100, free: 40}, loading: false});
    // Space is kept when a listing does not carry one.
    state = fileManagerReducer(state, setEntries('/y', []));
    expect(state.space).toEqual({total: 100, free: 40});
});

test('busy, error and progress', () => {
    let state = fileManagerReducer(fileManagerInitialState, setBusy('upload'));
    expect(state.busy).toBe('upload');
    state = fileManagerReducer(state, setProgress({op: 'write', path: '/a', done: 1, total: 2}));
    expect(state.progress).toEqual({op: 'write', path: '/a', done: 1, total: 2});
    state = fileManagerReducer(state, setBusy(null));
    expect(state.busy).toBeNull();
    expect(state.progress).toBeNull();

    state = fileManagerReducer(fileManagerReducer(state, setBusy('x')), setError('ENOENT'));
    expect(state).toMatchObject({error: 'ENOENT', busy: null, loading: false, progress: null});
    expect(fileManagerReducer(state, clearError()).error).toBeNull();
});

test('switching tab clears transient panels', () => {
    let state = fileManagerReducer(fileManagerInitialState, setConfirm(CONFIRM_KINDS.factoryReset, null));
    state = fileManagerReducer(state, setError('boom'));
    state = fileManagerReducer(state, setTab(TABS.assets));
    expect(state).toMatchObject({tab: TABS.assets, confirm: null, prompt: null, error: null});
});

test('assets', () => {
    const assets = [{name: 'cat', kind: 'image', file: 'cat.bin', format: 'rgb565', bytes: 10, md5: 'x'}];
    let state = fileManagerReducer(fileManagerInitialState, setAssets(assets, '/assets', {total: 10, free: 5}));
    expect(state).toMatchObject({assets, assetsRoot: '/assets', assetSpace: {total: 10, free: 5}, loading: false});
    state = fileManagerReducer(state, setAssets([], null));
    expect(state.assetsRoot).toBe('/assets');
    expect(state.assetSpace).toEqual({total: 10, free: 5});
});

test('main.py viewer', () => {
    let state = fileManagerReducer(fileManagerInitialState, setMainPy('/main.py', 'print(1)\n'));
    expect(state.mainPy).toEqual({path: '/main.py', text: 'print(1)\n'});
    state = fileManagerReducer(state, setMainPy('/main.py', null));
    expect(state.mainPy).toEqual({path: '/main.py', text: null});
    expect(fileManagerReducer(state, clearMainPy()).mainPy).toBeNull();
});

test('confirm and prompt exclude each other', () => {
    const entry = {name: 'a.txt', size: 1, isDir: false};
    let state = fileManagerReducer(fileManagerInitialState, setPrompt(PROMPT_KINDS.rename, entry, 'a.txt'));
    expect(state.prompt).toEqual({kind: PROMPT_KINDS.rename, target: entry, value: 'a.txt'});
    state = fileManagerReducer(state, setPromptValue('b.txt'));
    expect(state.prompt.value).toBe('b.txt');
    state = fileManagerReducer(state, setConfirm(CONFIRM_KINDS.deleteEntry, entry));
    expect(state.prompt).toBeNull();
    expect(state.confirm).toEqual({kind: CONFIRM_KINDS.deleteEntry, target: entry});
    state = fileManagerReducer(state, setPrompt(PROMPT_KINDS.newFolder, null, ''));
    expect(state.confirm).toBeNull();
    expect(fileManagerReducer(state, clearPrompt()).prompt).toBeNull();
    const confirmed = fileManagerReducer(state, setConfirm(CONFIRM_KINDS.factoryReset, null));
    expect(fileManagerReducer(confirmed, clearConfirm()).confirm).toBeNull();
    // A value change without a prompt is ignored.
    expect(fileManagerReducer(fileManagerInitialState, setPromptValue('x')).prompt).toBeNull();
});

test('asset picker', () => {
    const items = [{id: '1', kind: 'image', name: 'costume1'}];
    let state = fileManagerReducer(fileManagerInitialState, openPicker(items));
    expect(state.picker).toEqual({items, selected: null, preview: null, converting: false});
    state = fileManagerReducer(state, setPickerSelection(items[0]));
    expect(state.picker).toMatchObject({selected: items[0], preview: null, converting: true});
    const preview = {entry: {name: 'costume1'}, bytes: new Uint8Array(3)};
    state = fileManagerReducer(state, setPickerPreview(preview));
    expect(state.picker).toMatchObject({preview, converting: false});
    expect(fileManagerReducer(state, closePicker()).picker).toBeNull();
    expect(fileManagerReducer(fileManagerInitialState, setPickerPreview(preview)).picker).toBeNull();
    expect(fileManagerReducer(state, reset())).toEqual(fileManagerInitialState);
});

test('path helpers', () => {
    expect(joinPath('/', 'a')).toBe('/a');
    expect(joinPath('/lib', 'util.py')).toBe('/lib/util.py');
    expect(joinPath('/lib/', 'x')).toBe('/lib/x');
    expect(parentPath('/lib/util.py')).toBe('/lib');
    expect(parentPath('/lib')).toBe('/');
    expect(parentPath('/')).toBe('/');
    expect(breadcrumbs('/')).toEqual([{name: '/', path: '/'}]);
    expect(breadcrumbs('/a/b')).toEqual([{name: '/', path: '/'}, {name: 'a', path: '/a'}, {name: 'b', path: '/a/b'}]);
});

test('formatBytes and isValidEntryName', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(200 * 1024)).toBe('200 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.00 MB');
    expect(formatBytes(null)).toBe('');
    expect(isValidEntryName('main.py')).toBe(true);
    expect(isValidEntryName('')).toBe(false);
    expect(isValidEntryName('a/b')).toBe(false);
    expect(isValidEntryName('..')).toBe(false);
});
