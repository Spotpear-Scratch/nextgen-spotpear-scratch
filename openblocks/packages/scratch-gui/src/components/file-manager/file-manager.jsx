import React from 'react';
import PropTypes from 'prop-types';
import classNames from 'classnames';
import {defineMessages} from 'react-intl';

import intlShape from '../../lib/intlShape.js';
import Box from '../box/box.jsx';
import Modal from '../../containers/modal.jsx';
import CodeEditor from '../../containers/code-editor.jsx';
import {
    TABS,
    CONFIRM_KINDS,
    PROMPT_KINDS,
    breadcrumbs,
    formatBytes
} from '../../reducers/file-manager';

import styles from './file-manager.css';

const messages = defineMessages({
    title: {
        defaultMessage: 'Files on device',
        description: 'Title of the modal that manages files and assets on the connected board',
        id: 'gui.fileManager.title'
    },
    filesTab: {
        defaultMessage: 'Files',
        description: 'Tab listing the files on the board',
        id: 'gui.fileManager.filesTab'
    },
    assetsTab: {
        defaultMessage: 'Assets',
        description: 'Tab listing the images and sounds stored on the board',
        id: 'gui.fileManager.assetsTab'
    },
    upload: {
        defaultMessage: 'Upload file',
        description: 'Button to copy a file from the computer to the board',
        id: 'gui.fileManager.upload'
    },
    newFolder: {
        defaultMessage: 'New folder',
        description: 'Button to create a folder on the board',
        id: 'gui.fileManager.newFolder'
    },
    viewMainPy: {
        defaultMessage: 'View main.py',
        description: 'Button to show the program the board runs',
        id: 'gui.fileManager.viewMainPy'
    },
    refresh: {
        defaultMessage: 'Refresh',
        description: 'Button to reload the list',
        id: 'gui.fileManager.refresh'
    },
    factoryReset: {
        defaultMessage: 'Factory reset',
        description: 'Button to remove the program and all assets from the board',
        id: 'gui.fileManager.factoryReset'
    },
    download: {
        defaultMessage: 'Download',
        description: 'Button to copy a file from the board to the computer',
        id: 'gui.fileManager.download'
    },
    rename: {
        defaultMessage: 'Rename',
        description: 'Button to rename a file on the board',
        id: 'gui.fileManager.rename'
    },
    delete: {
        defaultMessage: 'Delete',
        description: 'Button to delete a file on the board',
        id: 'gui.fileManager.delete'
    },
    remove: {
        defaultMessage: 'Remove',
        description: 'Button to remove an asset from the board',
        id: 'gui.fileManager.remove'
    },
    addFromProject: {
        defaultMessage: 'Add from project',
        description: 'Button to convert a costume or sound of the project into a board asset',
        id: 'gui.fileManager.addFromProject'
    },
    addToBoard: {
        defaultMessage: 'Add to board',
        description: 'Button to upload the converted asset',
        id: 'gui.fileManager.addToBoard'
    },
    cancel: {
        defaultMessage: 'Cancel',
        description: 'Button to cancel a pending action',
        id: 'gui.fileManager.cancel'
    },
    confirm: {
        defaultMessage: 'Confirm',
        description: 'Button to carry out a pending action',
        id: 'gui.fileManager.confirm'
    },
    ok: {
        defaultMessage: 'OK',
        description: 'Button to accept the typed name',
        id: 'gui.fileManager.ok'
    },
    close: {
        defaultMessage: 'Close',
        description: 'Button to close the main.py viewer',
        id: 'gui.fileManager.close'
    },
    dismiss: {
        defaultMessage: 'Dismiss',
        description: 'Button to hide an error',
        id: 'gui.fileManager.dismiss'
    },
    nameHeader: {
        defaultMessage: 'Name',
        description: 'Column header',
        id: 'gui.fileManager.nameHeader'
    },
    sizeHeader: {
        defaultMessage: 'Size',
        description: 'Column header',
        id: 'gui.fileManager.sizeHeader'
    },
    kindHeader: {
        defaultMessage: 'Kind',
        description: 'Column header',
        id: 'gui.fileManager.kindHeader'
    },
    detailsHeader: {
        defaultMessage: 'Details',
        description: 'Column header',
        id: 'gui.fileManager.detailsHeader'
    },
    emptyFolder: {
        defaultMessage: 'This folder is empty',
        description: 'Shown when a directory on the board has no entries',
        id: 'gui.fileManager.emptyFolder'
    },
    noAssets: {
        defaultMessage: 'No images or sounds are stored on the board yet',
        description: 'Shown when the asset store is empty',
        id: 'gui.fileManager.noAssets'
    },
    noProjectAssets: {
        defaultMessage: 'The project has no costumes or sounds',
        description: 'Shown when the picker finds nothing to add',
        id: 'gui.fileManager.noProjectAssets'
    },
    loading: {
        defaultMessage: 'Loading…',
        description: 'Shown while the list is fetched from the board',
        id: 'gui.fileManager.loading'
    },
    converting: {
        defaultMessage: 'Converting…',
        description: 'Shown while a costume or sound is converted',
        id: 'gui.fileManager.converting'
    },
    pickAnAsset: {
        defaultMessage: 'Pick a costume or a sound',
        description: 'Prompt in the empty preview area of the picker',
        id: 'gui.fileManager.pickAnAsset'
    },
    freeSpace: {
        defaultMessage: '{free} free of {total}',
        description: 'Free space on the board filesystem',
        id: 'gui.fileManager.freeSpace'
    },
    progress: {
        defaultMessage: 'Writing {path}: {done} of {total}',
        description: 'Progress of a file write',
        id: 'gui.fileManager.progress'
    },
    confirmDelete: {
        defaultMessage: 'Delete {name} from the board?',
        description: 'Confirmation before deleting a file',
        id: 'gui.fileManager.confirmDelete'
    },
    confirmRemoveAsset: {
        defaultMessage: 'Remove the asset {name} from the board?',
        description: 'Confirmation before removing an asset',
        id: 'gui.fileManager.confirmRemoveAsset'
    },
    confirmFactoryReset: {
        defaultMessage: 'Factory reset deletes main.py and every stored image and sound, then restarts the board. Other files are kept. Continue?', // eslint-disable-line @stylistic/max-len
        description: 'Confirmation before a factory reset',
        id: 'gui.fileManager.confirmFactoryReset'
    },
    renamePrompt: {
        defaultMessage: 'New name for {name}',
        description: 'Prompt when renaming a file',
        id: 'gui.fileManager.renamePrompt'
    },
    newFolderPrompt: {
        defaultMessage: 'Name of the new folder',
        description: 'Prompt when creating a folder',
        id: 'gui.fileManager.newFolderPrompt'
    },
    noMainPy: {
        defaultMessage: 'There is no main.py on the board',
        description: 'Shown by the main.py viewer when the file is missing',
        id: 'gui.fileManager.noMainPy'
    },
    imageKind: {
        defaultMessage: 'image',
        description: 'Asset kind',
        id: 'gui.fileManager.imageKind'
    },
    soundKind: {
        defaultMessage: 'sound',
        description: 'Asset kind',
        id: 'gui.fileManager.soundKind'
    },
    busyLabel: {
        defaultMessage: 'Working…',
        description: 'Shown while the board carries out a request',
        id: 'gui.fileManager.busy'
    },
    previewImage: {
        defaultMessage: '{width} × {height} pixels, RGB565, {size}',
        description: 'Preview details of a converted costume',
        id: 'gui.fileManager.previewImage'
    },
    previewSound: {
        defaultMessage: '{seconds} s, 16 kHz mono WAV, {size}',
        description: 'Preview details of a converted sound',
        id: 'gui.fileManager.previewSound'
    }
});

const SpaceBar = ({intl, space, warnBelow}) => {
    if (!space || !(space.total > 0)) return null;
    const used = Math.max(0, space.total - space.free);
    const percent = Math.min(100, Math.round((used / space.total) * 100));
    return (
        <React.Fragment>
            <div className={styles.bar}>
                <div
                    className={classNames(styles.barFill, {[styles.barFillWarn]: space.free < warnBelow})}
                    style={{width: `${percent}%`}}
                />
            </div>
            <span
                className={styles.spaceLabel}
                data-testid="file-manager-space"
            >
                {intl.formatMessage(messages.freeSpace, {
                    free: formatBytes(space.free),
                    total: formatBytes(space.total)
                })}
            </span>
        </React.Fragment>
    );
};

SpaceBar.propTypes = {
    intl: intlShape.isRequired,
    space: PropTypes.shape({total: PropTypes.number, free: PropTypes.number}),
    warnBelow: PropTypes.number
};

SpaceBar.defaultProps = {
    warnBelow: 64 * 1024
};

const ProgressBar = ({intl, progress}) => {
    if (!progress || !(progress.total > 0)) return null;
    const percent = Math.min(100, Math.round((progress.done / progress.total) * 100));
    return (
        <div
            className={styles.statusRow}
            data-testid="file-manager-progress"
        >
            <div className={styles.bar}>
                <div
                    className={classNames(styles.barFill, styles.progressFill)}
                    style={{width: `${percent}%`}}
                />
            </div>
            <span className={styles.spaceLabel}>
                {intl.formatMessage(messages.progress, {
                    path: progress.path,
                    done: formatBytes(progress.done),
                    total: formatBytes(progress.total)
                })}
            </span>
        </div>
    );
};

ProgressBar.propTypes = {
    intl: intlShape.isRequired,
    progress: PropTypes.shape({path: PropTypes.string, done: PropTypes.number, total: PropTypes.number})
};

const Breadcrumbs = ({path, onNavigate}) => {
    const crumbs = breadcrumbs(path);
    return (
        <div
            className={styles.breadcrumbs}
            data-testid="file-manager-breadcrumbs"
        >
            {crumbs.map((crumb, i) => (
                <React.Fragment key={crumb.path}>
                    {i > 0 && i < crumbs.length && crumb.path !== '/' && crumbs[i - 1].path !== '/' ? (
                        <span>{'/'}</span>
                    ) : null}
                    <button
                        className={classNames(styles.crumb, {[styles.crumbCurrent]: i === crumbs.length - 1})}
                        disabled={i === crumbs.length - 1}
                        onClick={() => onNavigate(crumb.path)} // eslint-disable-line react/jsx-no-bind
                    >
                        {crumb.name}
                    </button>
                </React.Fragment>
            ))}
        </div>
    );
};

Breadcrumbs.propTypes = {
    onNavigate: PropTypes.func.isRequired,
    path: PropTypes.string.isRequired
};

const ConfirmPanel = ({intl, confirm, busy, onConfirm, onCancel}) => {
    if (!confirm) return null;
    let text;
    switch (confirm.kind) {
    case CONFIRM_KINDS.deleteEntry:
        text = intl.formatMessage(messages.confirmDelete, {name: confirm.target.name});
        break;
    case CONFIRM_KINDS.removeAsset:
        text = intl.formatMessage(messages.confirmRemoveAsset, {name: confirm.target.name});
        break;
    default:
        text = intl.formatMessage(messages.confirmFactoryReset);
    }
    return (
        <div
            className={styles.panel}
            data-testid="file-manager-confirm"
        >
            <span className={styles.panelText}>{text}</span>
            <button
                className={classNames(styles.button, styles.buttonSecondary)}
                onClick={onCancel}
            >
                {intl.formatMessage(messages.cancel)}
            </button>
            <button
                className={classNames(styles.button, styles.buttonDanger)}
                disabled={!!busy}
                onClick={onConfirm}
            >
                {intl.formatMessage(messages.confirm)}
            </button>
        </div>
    );
};

ConfirmPanel.propTypes = {
    busy: PropTypes.string,
    confirm: PropTypes.shape({kind: PropTypes.string, target: PropTypes.object}),
    intl: intlShape.isRequired,
    onCancel: PropTypes.func.isRequired,
    onConfirm: PropTypes.func.isRequired
};

const PromptPanel = ({intl, prompt, busy, onChange, onSubmit, onCancel}) => {
    if (!prompt) return null;
    const label = prompt.kind === PROMPT_KINDS.rename ?
        intl.formatMessage(messages.renamePrompt, {name: prompt.target.name}) :
        intl.formatMessage(messages.newFolderPrompt);
    return (
        <form
            className={styles.panel}
            data-testid="file-manager-prompt"
            onSubmit={e => { // eslint-disable-line react/jsx-no-bind
                e.preventDefault();
                onSubmit();
            }}
        >
            <span>{label}</span>
            <input
                autoFocus
                className={styles.textInput}
                type="text"
                value={prompt.value}
                onChange={e => onChange(e.target.value)} // eslint-disable-line react/jsx-no-bind
            />
            <button
                className={classNames(styles.button, styles.buttonSecondary)}
                type="button"
                onClick={onCancel}
            >
                {intl.formatMessage(messages.cancel)}
            </button>
            <button
                className={styles.button}
                disabled={!!busy || prompt.value.length === 0}
                type="submit"
            >
                {intl.formatMessage(messages.ok)}
            </button>
        </form>
    );
};

PromptPanel.propTypes = {
    busy: PropTypes.string,
    intl: intlShape.isRequired,
    onCancel: PropTypes.func.isRequired,
    onChange: PropTypes.func.isRequired,
    onSubmit: PropTypes.func.isRequired,
    prompt: PropTypes.shape({kind: PropTypes.string, target: PropTypes.object, value: PropTypes.string})
};

const FilesTab = props => {
    const {intl, busy, entries, loading, path} = props;
    const disabled = !!busy || loading;
    return (
        <React.Fragment>
            <div className={styles.toolbar}>
                <label className={styles.button}>
                    {intl.formatMessage(messages.upload)}
                    <input
                        className={styles.fileInput}
                        data-testid="file-manager-upload-input"
                        disabled={disabled}
                        type="file"
                        onChange={props.onUploadFile}
                    />
                </label>
                <button
                    className={styles.button}
                    disabled={disabled}
                    onClick={props.onNewFolder}
                >
                    {intl.formatMessage(messages.newFolder)}
                </button>
                <button
                    className={styles.button}
                    disabled={disabled}
                    onClick={props.onViewMainPy}
                >
                    {intl.formatMessage(messages.viewMainPy)}
                </button>
                <button
                    className={classNames(styles.button, styles.buttonSecondary)}
                    disabled={disabled}
                    onClick={props.onRefresh}
                >
                    {intl.formatMessage(messages.refresh)}
                </button>
                <span className={styles.spacer} />
                <button
                    className={classNames(styles.button, styles.buttonDanger)}
                    disabled={disabled}
                    onClick={props.onFactoryReset}
                >
                    {intl.formatMessage(messages.factoryReset)}
                </button>
            </div>
            <Breadcrumbs
                path={path}
                onNavigate={props.onNavigate}
            />
            {props.mainPy ? (
                <div
                    className={styles.viewer}
                    data-testid="file-manager-main-py"
                >
                    <div className={styles.viewerHeader}>
                        <span className={styles.panelText}>{props.mainPy.path}</span>
                        <button
                            className={classNames(styles.button, styles.buttonSecondary, styles.buttonSmall)}
                            onClick={props.onCloseMainPy}
                        >
                            {intl.formatMessage(messages.close)}
                        </button>
                    </div>
                    {props.mainPy.text === null ? (
                        <div className={styles.empty}>{intl.formatMessage(messages.noMainPy)}</div>
                    ) : (
                        <div className={styles.viewerEditor}>
                            <CodeEditor
                                language="python"
                                readOnly
                                value={props.mainPy.text}
                            />
                        </div>
                    )}
                </div>
            ) : (
                <div className={styles.listWrapper}>
                    {loading ? (
                        <div className={styles.empty}>{intl.formatMessage(messages.loading)}</div>
                    ) : entries.length === 0 ? (
                        <div className={styles.empty}>{intl.formatMessage(messages.emptyFolder)}</div>
                    ) : (
                        <table
                            className={styles.table}
                            data-testid="file-manager-list"
                        >
                            <thead>
                                <tr>
                                    <th>{intl.formatMessage(messages.nameHeader)}</th>
                                    <th className={styles.sizeCell}>{intl.formatMessage(messages.sizeHeader)}</th>
                                    <th />
                                </tr>
                            </thead>
                            <tbody>
                                {entries.map(entry => (
                                    <tr key={entry.name}>
                                        <td className={styles.nameCell}>
                                            {entry.isDir ? (
                                                <button
                                                    className={styles.dirLink}
                                                    // eslint-disable-next-line react/jsx-no-bind
                                                    onClick={() => props.onOpenDir(entry)}
                                                >
                                                    <span
                                                        aria-hidden="true"
                                                        className={styles.dirIcon}
                                                    />
                                                    {entry.name}
                                                </button>
                                            ) : entry.name}
                                        </td>
                                        <td className={styles.sizeCell}>
                                            {entry.isDir ? '' : formatBytes(entry.size)}
                                        </td>
                                        <td className={styles.actionsCell}>
                                            {entry.isDir ? null : (
                                                <button
                                                    className={classNames(styles.button, styles.buttonSmall)}
                                                    disabled={disabled}
                                                    // eslint-disable-next-line react/jsx-no-bind
                                                    onClick={() => props.onDownload(entry)}
                                                >
                                                    {intl.formatMessage(messages.download)}
                                                </button>
                                            )}
                                            <button
                                                className={classNames(
                                                    styles.button, styles.buttonSecondary, styles.buttonSmall
                                                )}
                                                disabled={disabled}
                                                // eslint-disable-next-line react/jsx-no-bind
                                                onClick={() => props.onRename(entry)}
                                            >
                                                {intl.formatMessage(messages.rename)}
                                            </button>
                                            <button
                                                className={classNames(
                                                    styles.button, styles.buttonDanger, styles.buttonSmall
                                                )}
                                                disabled={disabled}
                                                // eslint-disable-next-line react/jsx-no-bind
                                                onClick={() => props.onDelete(entry)}
                                            >
                                                {intl.formatMessage(messages.delete)}
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            )}
            <div className={styles.statusRow}>
                <SpaceBar
                    intl={intl}
                    space={props.space}
                />
            </div>
        </React.Fragment>
    );
};

FilesTab.propTypes = {
    busy: PropTypes.string,
    entries: PropTypes.arrayOf(PropTypes.shape({
        name: PropTypes.string,
        size: PropTypes.number,
        isDir: PropTypes.bool
    })).isRequired,
    intl: intlShape.isRequired,
    loading: PropTypes.bool,
    mainPy: PropTypes.shape({path: PropTypes.string, text: PropTypes.string}),
    onCloseMainPy: PropTypes.func.isRequired,
    onDelete: PropTypes.func.isRequired,
    onDownload: PropTypes.func.isRequired,
    onFactoryReset: PropTypes.func.isRequired,
    onNavigate: PropTypes.func.isRequired,
    onNewFolder: PropTypes.func.isRequired,
    onOpenDir: PropTypes.func.isRequired,
    onRefresh: PropTypes.func.isRequired,
    onRename: PropTypes.func.isRequired,
    onUploadFile: PropTypes.func.isRequired,
    onViewMainPy: PropTypes.func.isRequired,
    path: PropTypes.string.isRequired,
    space: PropTypes.shape({total: PropTypes.number, free: PropTypes.number})
};

const AssetPicker = props => {
    const {intl, picker, busy} = props;
    if (!picker) return null;
    const preview = picker.preview;
    return (
        <div
            className={styles.picker}
            data-testid="file-manager-picker"
        >
            <div className={styles.pickerList}>
                {picker.items.length === 0 ? (
                    <div className={styles.empty}>{intl.formatMessage(messages.noProjectAssets)}</div>
                ) : picker.items.map(item => (
                    <button
                        key={item.id}
                        className={classNames(styles.pickerItem, {
                            [styles.pickerItemSelected]: picker.selected && picker.selected.id === item.id
                        })}
                        // eslint-disable-next-line react/jsx-no-bind
                        onClick={() => props.onPickItem(item)}
                    >
                        {item.name}
                        <span className={styles.pickerItemKind}>
                            {`${item.targetName} · ${intl.formatMessage(
                                item.kind === 'image' ? messages.imageKind : messages.soundKind
                            )}`}
                        </span>
                    </button>
                ))}
            </div>
            <div
                className={styles.pickerPreview}
                data-testid="file-manager-preview"
            >
                {picker.converting ? (
                    <div className={styles.previewText}>{intl.formatMessage(messages.converting)}</div>
                ) : preview ? (
                    <React.Fragment>
                        {preview.previewUrl ? (
                            <img
                                alt={preview.entry.name}
                                className={styles.previewImage}
                                src={preview.previewUrl}
                            />
                        ) : null}
                        <div className={styles.previewText}>
                            <strong>{preview.entry.name}</strong>
                            <br />
                            {preview.entry.kind === 'image' ?
                                intl.formatMessage(messages.previewImage, {
                                    width: preview.width,
                                    height: preview.height,
                                    size: formatBytes(preview.bytes.length)
                                }) :
                                intl.formatMessage(messages.previewSound, {
                                    seconds: (preview.seconds || 0).toFixed(1),
                                    size: formatBytes(preview.bytes.length)
                                })}
                        </div>
                        <div className={styles.previewActions}>
                            <button
                                className={classNames(styles.button, styles.buttonSecondary)}
                                onClick={props.onClosePicker}
                            >
                                {intl.formatMessage(messages.cancel)}
                            </button>
                            <button
                                className={styles.button}
                                disabled={!!busy}
                                onClick={props.onUploadAsset}
                            >
                                {intl.formatMessage(messages.addToBoard)}
                            </button>
                        </div>
                    </React.Fragment>
                ) : (
                    <React.Fragment>
                        <div className={styles.previewText}>{intl.formatMessage(messages.pickAnAsset)}</div>
                        <button
                            className={classNames(styles.button, styles.buttonSecondary)}
                            onClick={props.onClosePicker}
                        >
                            {intl.formatMessage(messages.cancel)}
                        </button>
                    </React.Fragment>
                )}
            </div>
        </div>
    );
};

AssetPicker.propTypes = {
    busy: PropTypes.string,
    intl: intlShape.isRequired,
    onClosePicker: PropTypes.func.isRequired,
    onPickItem: PropTypes.func.isRequired,
    onUploadAsset: PropTypes.func.isRequired,
    picker: PropTypes.shape({
        items: PropTypes.arrayOf(PropTypes.object),
        selected: PropTypes.object,
        preview: PropTypes.object,
        converting: PropTypes.bool
    })
};

const AssetsTab = props => {
    const {intl, assets, busy, loading} = props;
    const disabled = !!busy || loading;
    return (
        <React.Fragment>
            <div className={styles.toolbar}>
                <button
                    className={styles.button}
                    disabled={disabled || !!props.picker}
                    onClick={props.onAddFromProject}
                >
                    {intl.formatMessage(messages.addFromProject)}
                </button>
                <button
                    className={classNames(styles.button, styles.buttonSecondary)}
                    disabled={disabled}
                    onClick={props.onRefresh}
                >
                    {intl.formatMessage(messages.refresh)}
                </button>
            </div>
            <AssetPicker
                busy={busy}
                intl={intl}
                picker={props.picker}
                onClosePicker={props.onClosePicker}
                onPickItem={props.onPickItem}
                onUploadAsset={props.onUploadAsset}
            />
            <div className={styles.listWrapper}>
                {loading ? (
                    <div className={styles.empty}>{intl.formatMessage(messages.loading)}</div>
                ) : assets.length === 0 ? (
                    <div className={styles.empty}>{intl.formatMessage(messages.noAssets)}</div>
                ) : (
                    <table
                        className={styles.table}
                        data-testid="file-manager-assets"
                    >
                        <thead>
                            <tr>
                                <th>{intl.formatMessage(messages.nameHeader)}</th>
                                <th>{intl.formatMessage(messages.kindHeader)}</th>
                                <th>{intl.formatMessage(messages.detailsHeader)}</th>
                                <th className={styles.sizeCell}>{intl.formatMessage(messages.sizeHeader)}</th>
                                <th />
                            </tr>
                        </thead>
                        <tbody>
                            {assets.map(asset => (
                                <tr key={asset.name}>
                                    <td className={styles.nameCell}>{asset.name}</td>
                                    <td>
                                        {intl.formatMessage(
                                            asset.kind === 'image' ? messages.imageKind : messages.soundKind
                                        )}
                                    </td>
                                    <td>
                                        {asset.kind === 'image' && asset.width ?
                                            `${asset.width} × ${asset.height} ${asset.format}` :
                                            asset.format}
                                    </td>
                                    <td className={styles.sizeCell}>{formatBytes(asset.bytes)}</td>
                                    <td className={styles.actionsCell}>
                                        <button
                                            className={classNames(
                                                styles.button, styles.buttonDanger, styles.buttonSmall
                                            )}
                                            disabled={disabled}
                                            // eslint-disable-next-line react/jsx-no-bind
                                            onClick={() => props.onRemoveAsset(asset)}
                                        >
                                            {intl.formatMessage(messages.remove)}
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
            <div className={styles.statusRow}>
                <SpaceBar
                    intl={intl}
                    space={props.assetSpace}
                />
            </div>
        </React.Fragment>
    );
};

AssetsTab.propTypes = {
    assetSpace: PropTypes.shape({total: PropTypes.number, free: PropTypes.number}),
    assets: PropTypes.arrayOf(PropTypes.object).isRequired,
    busy: PropTypes.string,
    intl: intlShape.isRequired,
    loading: PropTypes.bool,
    onAddFromProject: PropTypes.func.isRequired,
    onClosePicker: PropTypes.func.isRequired,
    onPickItem: PropTypes.func.isRequired,
    onRefresh: PropTypes.func.isRequired,
    onRemoveAsset: PropTypes.func.isRequired,
    onUploadAsset: PropTypes.func.isRequired,
    picker: PropTypes.object
};

const FileManagerComponent = props => {
    const {intl, tab} = props;
    const title = props.peripheralName ?
        `${intl.formatMessage(messages.title)} — ${props.peripheralName}` :
        intl.formatMessage(messages.title);
    return (
        <Modal
            className={styles.modalContent}
            contentLabel={title}
            headerClassName={styles.header}
            id="fileManager"
            onRequestClose={props.onRequestClose}
        >
            <Box className={styles.body}>
                <div
                    className={styles.tabs}
                    role="tablist"
                >
                    <button
                        aria-selected={tab === TABS.files}
                        className={classNames(styles.tab, {[styles.tabActive]: tab === TABS.files})}
                        role="tab"
                        onClick={props.onSelectFilesTab}
                    >
                        {intl.formatMessage(messages.filesTab)}
                    </button>
                    <button
                        aria-selected={tab === TABS.assets}
                        className={classNames(styles.tab, {[styles.tabActive]: tab === TABS.assets})}
                        role="tab"
                        onClick={props.onSelectAssetsTab}
                    >
                        {intl.formatMessage(messages.assetsTab)}
                    </button>
                    <span className={styles.spacer} />
                    {props.busy ? (
                        <span
                            className={classNames(styles.busy, styles.tab)}
                            data-testid="file-manager-busy"
                        >
                            {intl.formatMessage(messages.busyLabel)}
                        </span>
                    ) : null}
                </div>
                {props.error ? (
                    <div
                        className={styles.error}
                        data-testid="file-manager-error"
                        role="alert"
                    >
                        <span className={styles.errorText}>{props.error}</span>
                        <button
                            className={classNames(styles.button, styles.buttonSecondary, styles.buttonSmall)}
                            onClick={props.onClearError}
                        >
                            {intl.formatMessage(messages.dismiss)}
                        </button>
                    </div>
                ) : null}
                <ConfirmPanel
                    busy={props.busy}
                    confirm={props.confirm}
                    intl={intl}
                    onCancel={props.onCancelConfirm}
                    onConfirm={props.onConfirm}
                />
                <PromptPanel
                    busy={props.busy}
                    intl={intl}
                    prompt={props.prompt}
                    onCancel={props.onCancelPrompt}
                    onChange={props.onPromptChange}
                    onSubmit={props.onSubmitPrompt}
                />
                {tab === TABS.files ? (
                    <FilesTab
                        busy={props.busy}
                        entries={props.entries}
                        intl={intl}
                        loading={props.loading}
                        mainPy={props.mainPy}
                        path={props.path}
                        space={props.space}
                        onCloseMainPy={props.onCloseMainPy}
                        onDelete={props.onDelete}
                        onDownload={props.onDownload}
                        onFactoryReset={props.onFactoryReset}
                        onNavigate={props.onNavigate}
                        onNewFolder={props.onNewFolder}
                        onOpenDir={props.onOpenDir}
                        onRefresh={props.onRefresh}
                        onRename={props.onRename}
                        onUploadFile={props.onUploadFile}
                        onViewMainPy={props.onViewMainPy}
                    />
                ) : (
                    <AssetsTab
                        assetSpace={props.assetSpace}
                        assets={props.assets}
                        busy={props.busy}
                        intl={intl}
                        loading={props.loading}
                        picker={props.picker}
                        onAddFromProject={props.onAddFromProject}
                        onClosePicker={props.onClosePicker}
                        onPickItem={props.onPickItem}
                        onRefresh={props.onRefresh}
                        onRemoveAsset={props.onRemoveAsset}
                        onUploadAsset={props.onUploadAsset}
                    />
                )}
                <ProgressBar
                    intl={intl}
                    progress={props.progress}
                />
            </Box>
        </Modal>
    );
};

FileManagerComponent.propTypes = {
    assetSpace: PropTypes.shape({total: PropTypes.number, free: PropTypes.number}),
    assets: PropTypes.arrayOf(PropTypes.object).isRequired,
    busy: PropTypes.string,
    confirm: PropTypes.object,
    entries: PropTypes.arrayOf(PropTypes.object).isRequired,
    error: PropTypes.string,
    intl: intlShape.isRequired,
    loading: PropTypes.bool,
    mainPy: PropTypes.object,
    onAddFromProject: PropTypes.func.isRequired,
    onCancelConfirm: PropTypes.func.isRequired,
    onCancelPrompt: PropTypes.func.isRequired,
    onClearError: PropTypes.func.isRequired,
    onCloseMainPy: PropTypes.func.isRequired,
    onClosePicker: PropTypes.func.isRequired,
    onConfirm: PropTypes.func.isRequired,
    onDelete: PropTypes.func.isRequired,
    onDownload: PropTypes.func.isRequired,
    onFactoryReset: PropTypes.func.isRequired,
    onNavigate: PropTypes.func.isRequired,
    onNewFolder: PropTypes.func.isRequired,
    onOpenDir: PropTypes.func.isRequired,
    onPickItem: PropTypes.func.isRequired,
    onPromptChange: PropTypes.func.isRequired,
    onRefresh: PropTypes.func.isRequired,
    onRemoveAsset: PropTypes.func.isRequired,
    onRename: PropTypes.func.isRequired,
    onRequestClose: PropTypes.func.isRequired,
    onSelectAssetsTab: PropTypes.func.isRequired,
    onSelectFilesTab: PropTypes.func.isRequired,
    onSubmitPrompt: PropTypes.func.isRequired,
    onUploadAsset: PropTypes.func.isRequired,
    onUploadFile: PropTypes.func.isRequired,
    onViewMainPy: PropTypes.func.isRequired,
    path: PropTypes.string.isRequired,
    peripheralName: PropTypes.string,
    picker: PropTypes.object,
    progress: PropTypes.object,
    prompt: PropTypes.object,
    space: PropTypes.shape({total: PropTypes.number, free: PropTypes.number}),
    tab: PropTypes.oneOf(Object.keys(TABS)).isRequired
};

export {
    FileManagerComponent as default,
    messages
};
