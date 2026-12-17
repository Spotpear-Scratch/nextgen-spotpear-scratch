/* eslint-disable react/jsx-no-bind */
// Handlers are plain closures over the reducer state of this render; the modal re-renders on every
// state change anyway, so memoising each of them buys nothing.
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useReducer, useRef} from 'react';
import {connect} from 'react-redux';
import {injectIntl} from 'react-intl';

import VM from '@scratch/scratch-vm';
import intlShape from '../lib/intlShape.js';
import {closeFileManager} from '../reducers/modals';
import {showAlertWithTimeout} from '../reducers/alerts';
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
    joinPath,
    isValidEntryName
} from '../reducers/file-manager';
import {
    callDevice,
    getDeviceDisplay,
    getDeviceSprites,
    bytesToBase64,
    base64ToBytes,
    readFileBytes,
    downloadBytes
} from '../lib/device-files';
import installDeviceLinkTestHooks from '../lib/device-link-test-hooks';

// The converters pull in `@spotpear/device-link` (an ES module); load them on first use so the menu bar,
// which mounts this container, does not carry them, and Jest never parses them.
const loadAssetConvert = () => import(/* webpackChunkName: "asset-convert" */ '../lib/asset-convert');

import FileManagerComponent from '../components/file-manager/file-manager.jsx';

const sortEntries = entries => entries.slice().sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
});

/**
 * The file manager modal: files on the board (list, upload, download, delete, rename, new folder, free
 * space, main.py viewer, factory reset) and the asset store (list, add from project, remove). Talks to the
 * board through the device's peripheral (`lib/device-files.js`); state lives in `reducers/file-manager.js`
 * with `useReducer` since it only exists while the modal is open.
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the modal.
 */
const FileManagerModalBase = props => {
    const {vm, deviceId, intl, onClose, onShowError, onShowSuccess} = props;
    const [state, dispatch] = useReducer(fileManagerReducer, fileManagerInitialState);
    const stateRef = useRef(state);
    stateRef.current = state;
    const mounted = useRef(true);
    useEffect(() => () => {
        mounted.current = false;
    }, []);

    const safeDispatch = useCallback(action => {
        if (mounted.current) dispatch(action);
    }, []);

    const call = useCallback((method, ...args) => callDevice(vm, deviceId, method, ...args), [vm, deviceId]);

    const fail = useCallback(error => {
        safeDispatch(setError((error && error.message) || String(error)));
        onShowError();
    }, [onShowError, safeDispatch]);

    const loadFiles = useCallback(async path => {
        safeDispatch(setLoading(true));
        safeDispatch(clearMainPy());
        try {
            const entries = sortEntries(await call('fsList', path));
            const space = await call('fsStatvfs', path).catch(() => null);
            safeDispatch(setEntries(path, entries, space));
        } catch (error) {
            fail(error);
        }
    }, [call, fail, safeDispatch]);

    const loadAssets = useCallback(async () => {
        safeDispatch(setLoading(true));
        try {
            const result = await call('assetList');
            const space = await call('fsStatvfs', result.root).catch(() => null);
            safeDispatch(setAssets(result.assets, result.root, space));
        } catch (error) {
            fail(error);
        }
    }, [call, fail, safeDispatch]);

    /**
     * Run an operation with the busy flag set; `after` runs on success.
     * @param {string} label - what is running (a message id, shown while busy).
     * @param {function(): Promise} task - the operation.
     * @param {function(*): (Promise|void)} [after] - continuation on success.
     * @returns {Promise<boolean>} whether it succeeded.
     */
    const run = useCallback(async (label, task, after) => {
        safeDispatch(setBusy(label));
        try {
            const result = await task();
            safeDispatch(setBusy(null));
            if (after) await after(result);
            return true;
        } catch (error) {
            fail(error);
            return false;
        }
    }, [fail, safeDispatch]);

    // First listing, and the assets when their tab is first shown.
    useEffect(() => {
        loadFiles('/');
    }, [loadFiles]);
    useEffect(() => {
        if (state.tab === TABS.assets) loadAssets();
    }, [state.tab, loadAssets]);

    // Progress of writes and asset puts, and the board going away.
    useEffect(() => {
        const handleProgress = progress => safeDispatch(setProgress(progress));
        const handleDisconnected = () => safeDispatch(
            setError(intl.formatMessage({
                defaultMessage: 'The board was disconnected',
                description: 'Error shown in the file manager when the connection is lost',
                id: 'gui.fileManager.disconnected'
            }))
        );
        vm.addListener('PERIPHERAL_FS_PROGRESS', handleProgress);
        vm.addListener('PERIPHERAL_DISCONNECTED', handleDisconnected);
        return () => {
            vm.removeListener('PERIPHERAL_FS_PROGRESS', handleProgress);
            vm.removeListener('PERIPHERAL_DISCONNECTED', handleDisconnected);
        };
    }, [vm, intl, safeDispatch]);

    const handleNavigate = path => loadFiles(path);
    const handleOpenDir = entry => loadFiles(joinPath(state.path, entry.name));
    const handleRefresh = () => (state.tab === TABS.files ? loadFiles(state.path) : loadAssets());

    const handleUploadFile = async event => {
        const file = event.target.files && event.target.files[0];
        event.target.value = '';
        if (!file) return;
        const path = state.path;
        let bytes;
        try {
            bytes = await readFileBytes(file);
        } catch (error) {
            fail(error);
            return;
        }
        await run('upload', () => call('fsWrite', joinPath(path, file.name), bytesToBase64(bytes)), async () => {
            onShowSuccess();
            await loadFiles(path);
        });
    };

    const handleDownload = entry => run('download',
        () => call('fsRead', joinPath(state.path, entry.name)),
        result => downloadBytes(entry.name, base64ToBytes(result.data)));

    const handleSubmitPrompt = async () => {
        const prompt = stateRef.current.prompt;
        if (!prompt) return;
        const path = stateRef.current.path;
        const name = prompt.value.trim();
        if (!isValidEntryName(name)) {
            fail(new Error(intl.formatMessage({
                defaultMessage: 'That name is not allowed',
                description: 'Error for an empty name or one containing a slash',
                id: 'gui.fileManager.badName'
            })));
            return;
        }
        safeDispatch(clearPrompt());
        if (prompt.kind === PROMPT_KINDS.rename) {
            if (name === prompt.target.name) return;
            await run('rename', () => call('fsRename', joinPath(path, prompt.target.name), joinPath(path, name)),
                () => loadFiles(path));
        } else {
            await run('mkdir', () => call('fsMkdir', joinPath(path, name)), () => loadFiles(path));
        }
    };

    const handleConfirm = async () => {
        const confirm = stateRef.current.confirm;
        if (!confirm) return;
        const path = stateRef.current.path;
        safeDispatch(clearConfirm());
        switch (confirm.kind) {
        case CONFIRM_KINDS.deleteEntry:
            await run('delete', () => call('fsRemove', joinPath(path, confirm.target.name)), () => loadFiles(path));
            break;
        case CONFIRM_KINDS.removeAsset:
            await run('removeAsset', () => call('assetRemove', confirm.target.name), () => loadAssets());
            break;
        case CONFIRM_KINDS.factoryReset:
            await run('factoryReset', () => call('factoryReset'), async () => {
                onShowSuccess();
                safeDispatch(setAssets([], null, null));
                await loadFiles('/');
            });
            break;
        default:
            break;
        }
    };

    const handleViewMainPy = () => run('readMainPy', () => call('readMainPy'),
        result => safeDispatch(setMainPy(result.path, result.text)));

    const handleAddFromProject = async () => {
        try {
            const {listProjectAssets} = await loadAssetConvert();
            safeDispatch(openPicker(listProjectAssets(vm)));
        } catch (error) {
            fail(error);
        }
    };

    const handlePickItem = async item => {
        safeDispatch(setPickerSelection(item));
        try {
            const {convertProjectAsset} = await loadAssetConvert();
            const preview = await convertProjectAsset(vm, item, getDeviceDisplay(vm, deviceId),
                getDeviceSprites(vm, deviceId).monochrome === true);
            if (stateRef.current.picker && stateRef.current.picker.selected === item) {
                safeDispatch(setPickerPreview(preview));
            }
        } catch (error) {
            safeDispatch(setPickerPreview(null));
            fail(error);
        }
    };

    const handleUploadAsset = async () => {
        const picker = stateRef.current.picker;
        const preview = picker && picker.preview;
        if (!preview) return;
        await run('assetPut', () => call('assetPut', preview.entry, bytesToBase64(preview.bytes)), async () => {
            safeDispatch(closePicker());
            onShowSuccess();
            await loadAssets();
        });
    };

    const handleCancelConfirm = () => safeDispatch(clearConfirm());
    const handleCancelPrompt = () => safeDispatch(clearPrompt());
    const handleClearError = () => safeDispatch(clearError());
    const handleCloseMainPy = () => safeDispatch(clearMainPy());
    const handleClosePicker = () => safeDispatch(closePicker());
    const handleDelete = entry => safeDispatch(setConfirm(CONFIRM_KINDS.deleteEntry, entry));
    const handleFactoryReset = () => safeDispatch(setConfirm(CONFIRM_KINDS.factoryReset, null));
    const handleNewFolder = () => safeDispatch(setPrompt(PROMPT_KINDS.newFolder, null, ''));
    const handlePromptChange = value => safeDispatch(setPromptValue(value));
    const handleRemoveAsset = asset => safeDispatch(setConfirm(CONFIRM_KINDS.removeAsset, asset));
    const handleRename = entry => safeDispatch(setPrompt(PROMPT_KINDS.rename, entry, entry.name));
    const handleSelectAssetsTab = () => safeDispatch(setTab(TABS.assets));
    const handleSelectFilesTab = () => safeDispatch(setTab(TABS.files));

    return (
        <FileManagerComponent
            assetSpace={state.assetSpace}
            assets={state.assets}
            busy={state.busy}
            confirm={state.confirm}
            entries={state.entries}
            error={state.error}
            intl={intl}
            loading={state.loading}
            mainPy={state.mainPy}
            path={state.path}
            peripheralName={props.peripheralName}
            picker={state.picker}
            progress={state.progress}
            prompt={state.prompt}
            space={state.space}
            tab={state.tab}
            onAddFromProject={handleAddFromProject}
            onCancelConfirm={handleCancelConfirm}
            onCancelPrompt={handleCancelPrompt}
            onClearError={handleClearError}
            onCloseMainPy={handleCloseMainPy}
            onClosePicker={handleClosePicker}
            onConfirm={handleConfirm}
            onDelete={handleDelete}
            onDownload={handleDownload}
            onFactoryReset={handleFactoryReset}
            onNavigate={handleNavigate}
            onNewFolder={handleNewFolder}
            onOpenDir={handleOpenDir}
            onPickItem={handlePickItem}
            onPromptChange={handlePromptChange}
            onRefresh={handleRefresh}
            onRemoveAsset={handleRemoveAsset}
            onRename={handleRename}
            onRequestClose={onClose}
            onSelectAssetsTab={handleSelectAssetsTab}
            onSelectFilesTab={handleSelectFilesTab}
            onSubmitPrompt={handleSubmitPrompt}
            onUploadAsset={handleUploadAsset}
            onUploadFile={handleUploadFile}
            onViewMainPy={handleViewMainPy}
        />
    );
};

FileManagerModalBase.propTypes = {
    deviceId: PropTypes.string,
    intl: intlShape.isRequired,
    onClose: PropTypes.func.isRequired,
    onShowError: PropTypes.func.isRequired,
    onShowSuccess: PropTypes.func.isRequired,
    peripheralName: PropTypes.string,
    vm: PropTypes.instanceOf(VM).isRequired
};

const FileManagerModal = injectIntl(FileManagerModalBase);

/**
 * Mounts the modal while `modals.fileManager` is open (the state resets on every opening) and installs the
 * browser-test hooks in development builds.
 * @param {object} props - see propTypes.
 * @returns {?React.ReactElement} the modal, or null.
 */
const FileManager = props => {
    useEffect(() => {
        if (props.vm) installDeviceLinkTestHooks(props.vm);
    }, [props.vm]);
    if (!props.visible || !props.vm) return null;
    return <FileManagerModal {...props} />;
};

FileManager.propTypes = {
    visible: PropTypes.bool,
    vm: PropTypes.instanceOf(VM)
};

const mapStateToProps = state => ({
    deviceId: state.scratchGui.device?.deviceId ?? null,
    peripheralName: state.scratchGui.connectionModal?.peripheralName ?? null,
    visible: state.scratchGui.modals?.fileManager ?? false,
    vm: state.scratchGui.vm
});

const mapDispatchToProps = dispatch => ({
    onClose: () => dispatch(closeFileManager()),
    onShowError: () => showAlertWithTimeout(dispatch, 'fileManagerError'),
    onShowSuccess: () => showAlertWithTimeout(dispatch, 'fileManagerSuccess')
});

export {
    FileManagerModal
};

export default connect(
    mapStateToProps,
    mapDispatchToProps
)(FileManager);
