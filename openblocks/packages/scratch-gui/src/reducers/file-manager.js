/**
 * State of the "Files on device" modal (SpotPear goals 5 and 6): the directory being shown, the asset
 * store index, the running operation and its progress, the main.py viewer and the pending confirmation.
 * The modal is transient, so the container owns this state with `useReducer`; the open/closed flag lives
 * in `reducers/modals.js` with the other modals.
 */
const SET_TAB = 'scratch-gui/file-manager/SET_TAB';
const SET_LOADING = 'scratch-gui/file-manager/SET_LOADING';
const SET_ENTRIES = 'scratch-gui/file-manager/SET_ENTRIES';
const SET_BUSY = 'scratch-gui/file-manager/SET_BUSY';
const SET_ERROR = 'scratch-gui/file-manager/SET_ERROR';
const CLEAR_ERROR = 'scratch-gui/file-manager/CLEAR_ERROR';
const SET_ASSETS = 'scratch-gui/file-manager/SET_ASSETS';
const SET_PROGRESS = 'scratch-gui/file-manager/SET_PROGRESS';
const SET_MAIN_PY = 'scratch-gui/file-manager/SET_MAIN_PY';
const CLEAR_MAIN_PY = 'scratch-gui/file-manager/CLEAR_MAIN_PY';
const SET_CONFIRM = 'scratch-gui/file-manager/SET_CONFIRM';
const CLEAR_CONFIRM = 'scratch-gui/file-manager/CLEAR_CONFIRM';
const SET_PROMPT = 'scratch-gui/file-manager/SET_PROMPT';
const SET_PROMPT_VALUE = 'scratch-gui/file-manager/SET_PROMPT_VALUE';
const CLEAR_PROMPT = 'scratch-gui/file-manager/CLEAR_PROMPT';
const OPEN_PICKER = 'scratch-gui/file-manager/OPEN_PICKER';
const SET_PICKER_SELECTION = 'scratch-gui/file-manager/SET_PICKER_SELECTION';
const SET_PICKER_PREVIEW = 'scratch-gui/file-manager/SET_PICKER_PREVIEW';
const CLOSE_PICKER = 'scratch-gui/file-manager/CLOSE_PICKER';
const RESET = 'scratch-gui/file-manager/RESET';

const TABS = {
    files: 'files',
    assets: 'assets'
};

const CONFIRM_KINDS = {
    deleteEntry: 'deleteEntry',
    removeAsset: 'removeAsset',
    factoryReset: 'factoryReset'
};

const PROMPT_KINDS = {
    rename: 'rename',
    newFolder: 'newFolder'
};

const ASSET_ROOT = '/assets';

const initialState = {
    tab: TABS.files,
    path: '/',
    entries: [],
    loading: false,
    /** Label of the operation in flight (a message id), or null. */
    busy: null,
    error: null,
    /** `{total, free}` of the filesystem holding `path`. */
    space: null,
    assets: [],
    assetsRoot: ASSET_ROOT,
    assetSpace: null,
    /** `{op, path, done, total}` while a write or an asset put runs. */
    progress: null,
    /** `{path, text}` once "View main.py" has loaded it; `text` null when the board has none. */
    mainPy: null,
    /** `{kind, target}` while a destructive action waits for confirmation. */
    confirm: null,
    /** `{kind, target, value}` while a rename or a new folder name is being typed. */
    prompt: null,
    /** `{items, selected, preview, converting}` while "Add from project" is open. */
    picker: null
};

const reducer = function (state, action) {
    if (typeof state === 'undefined') state = initialState;
    switch (action.type) {
    case SET_TAB:
        return Object.assign({}, state, {tab: action.tab, error: null, confirm: null, prompt: null});
    case SET_LOADING:
        return Object.assign({}, state, {loading: action.loading});
    case SET_ENTRIES:
        return Object.assign({}, state, {
            path: action.path,
            entries: action.entries,
            space: typeof action.space === 'undefined' ? state.space : action.space,
            loading: false
        });
    case SET_BUSY:
        return Object.assign({}, state, {busy: action.busy, progress: action.busy ? state.progress : null});
    case SET_ERROR:
        return Object.assign({}, state, {error: action.error, busy: null, loading: false, progress: null});
    case CLEAR_ERROR:
        return Object.assign({}, state, {error: null});
    case SET_ASSETS:
        return Object.assign({}, state, {
            assets: action.assets,
            assetsRoot: action.root || state.assetsRoot,
            assetSpace: typeof action.space === 'undefined' ? state.assetSpace : action.space,
            loading: false
        });
    case SET_PROGRESS:
        return Object.assign({}, state, {progress: action.progress});
    case SET_MAIN_PY:
        return Object.assign({}, state, {mainPy: {path: action.path, text: action.text}});
    case CLEAR_MAIN_PY:
        return Object.assign({}, state, {mainPy: null});
    case SET_CONFIRM:
        return Object.assign({}, state, {confirm: {kind: action.kind, target: action.target}, prompt: null});
    case CLEAR_CONFIRM:
        return Object.assign({}, state, {confirm: null});
    case SET_PROMPT:
        return Object.assign({}, state, {
            prompt: {kind: action.kind, target: action.target, value: action.value},
            confirm: null
        });
    case SET_PROMPT_VALUE:
        return state.prompt ?
            Object.assign({}, state, {prompt: Object.assign({}, state.prompt, {value: action.value})}) :
            state;
    case CLEAR_PROMPT:
        return Object.assign({}, state, {prompt: null});
    case OPEN_PICKER:
        return Object.assign({}, state, {
            picker: {items: action.items, selected: null, preview: null, converting: false},
            confirm: null,
            error: null
        });
    case SET_PICKER_SELECTION:
        return state.picker ?
            Object.assign({}, state, {
                picker: Object.assign({}, state.picker, {selected: action.selected, preview: null, converting: true})
            }) :
            state;
    case SET_PICKER_PREVIEW:
        return state.picker ?
            Object.assign({}, state, {
                picker: Object.assign({}, state.picker, {preview: action.preview, converting: false})
            }) :
            state;
    case CLOSE_PICKER:
        return Object.assign({}, state, {picker: null});
    case RESET:
        return initialState;
    default:
        return state;
    }
};

const setTab = tab => ({type: SET_TAB, tab});
const setLoading = loading => ({type: SET_LOADING, loading});
const setEntries = (path, entries, space) => ({type: SET_ENTRIES, path, entries, space});
const setBusy = busy => ({type: SET_BUSY, busy});
const setError = error => ({type: SET_ERROR, error});
const clearError = () => ({type: CLEAR_ERROR});
const setAssets = (assets, root, space) => ({type: SET_ASSETS, assets, root, space});
const setProgress = progress => ({type: SET_PROGRESS, progress});
const setMainPy = (path, text) => ({type: SET_MAIN_PY, path, text});
const clearMainPy = () => ({type: CLEAR_MAIN_PY});
const setConfirm = (kind, target) => ({type: SET_CONFIRM, kind, target});
const clearConfirm = () => ({type: CLEAR_CONFIRM});
const setPrompt = (kind, target, value) => ({type: SET_PROMPT, kind, target, value});
const setPromptValue = value => ({type: SET_PROMPT_VALUE, value});
const clearPrompt = () => ({type: CLEAR_PROMPT});
const openPicker = items => ({type: OPEN_PICKER, items});
const setPickerSelection = selected => ({type: SET_PICKER_SELECTION, selected});
const setPickerPreview = preview => ({type: SET_PICKER_PREVIEW, preview});
const closePicker = () => ({type: CLOSE_PICKER});
const reset = () => ({type: RESET});

/**
 * Join a directory and a name into a board path.
 * @param {string} dir - the directory (`/` or `/a/b`).
 * @param {string} name - the entry name.
 * @returns {string} the path.
 */
const joinPath = (dir, name) => (dir === '/' || dir === '' ? `/${name}` : `${dir.replace(/\/+$/, '')}/${name}`);

/**
 * The directory containing a path.
 * @param {string} path - a board path.
 * @returns {string} its parent (`/` for the root).
 */
const parentPath = path => {
    const trimmed = path.replace(/\/+$/, '');
    const at = trimmed.lastIndexOf('/');
    return at <= 0 ? '/' : trimmed.slice(0, at);
};

/**
 * Breadcrumb segments for a path: the root plus one entry per directory.
 * @param {string} path - a board path.
 * @returns {Array<{name: string, path: string}>} the segments.
 */
const breadcrumbs = path => {
    const parts = path.split('/').filter(part => part.length > 0);
    const crumbs = [{name: '/', path: '/'}];
    let current = '';
    for (const part of parts) {
        current = `${current}/${part}`;
        crumbs.push({name: part, path: current});
    }
    return crumbs;
};

/**
 * A size for people: bytes, KB or MB.
 * @param {number} bytes - the size.
 * @returns {string} the text.
 */
const formatBytes = bytes => {
    if (typeof bytes !== 'number' || isNaN(bytes)) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

/**
 * Whether a name is acceptable for a file or folder on the board.
 * @param {string} name - the name.
 * @returns {boolean} true when it is a single, non-empty path segment.
 */
const isValidEntryName = name => typeof name === 'string' && name.length > 0 && name !== '.' && name !== '..' &&
    !/[/\\\0]/.test(name);

export {
    reducer as default,
    initialState as fileManagerInitialState,
    TABS,
    CONFIRM_KINDS,
    PROMPT_KINDS,
    ASSET_ROOT,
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
};
