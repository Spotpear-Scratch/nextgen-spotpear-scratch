import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback, useState} from 'react';
import {connect} from 'react-redux';
import {defineMessages, FormattedMessage, injectIntl} from 'react-intl';

import intlShape from '../../lib/intlShape.js';
import {refreshCapabilities, uploadBlockedReason, useCapabilities} from '../../lib/spotpear-capabilities';
import {canReachBoards} from '../../lib/spotpear-browser';

import {openFileManager} from '../../reducers/modals';

import styles from './hardware-header.css';
import uploadIcon from './icon--upload.svg';
import refreshIcon from './icon--refresh.svg';
import filesIcon from './icon--files.svg';

const messages = defineMessages({
    upload: {
        defaultMessage: 'Upload',
        description: 'Label of the Upload button in the hardware header',
        id: 'gui.hardwareHeader.uploadButton'
    },
    refresh: {
        defaultMessage: 'Check the board and its peripherals again',
        description: 'Tooltip of the button that re-runs the capability check with a live peripheral probe',
        id: 'gui.hardwareHeader.refreshCapabilities'
    },
    refreshing: {
        defaultMessage: 'Checking the board…',
        description: 'Tooltip of the refresh button while the live check runs',
        id: 'gui.hardwareHeader.refreshingCapabilities'
    },
    offline: {
        defaultMessage: 'Connect a board to upload',
        description: 'Tooltip of the disabled Upload button while no board is connected (offline mode)',
        id: 'gui.hardwareHeader.uploadOffline'
    },
    files: {
        defaultMessage: 'Files on device…',
        description: 'Tooltip and name of the button next to Upload that opens the file manager of the connected board',
        id: 'gui.menuBar.filesOnDevice'
    },
    noBrowser: {
        defaultMessage: 'Upload needs Chrome, Edge or Opera',
        description: 'Reminder in the hardware header and tooltip of its buttons in a browser that cannot reach boards',
        id: 'gui.hardwareHeader.noBrowser'
    },
    filesOffline: {
        defaultMessage: 'Connect a board first',
        description: 'Tooltip of the disabled files button while no board is connected',
        id: 'gui.hardwareHeader.filesOffline'
    }
});

/**
 * OpenBlock / SpotPear: the Upload button of the hardware header, disabled with a tooltip when the connect
 * policy blocks uploads (no MicroPython, no compatible API, API major behind) and titled with the offending
 * blocks when the program uses ✗ blocks (docs section 5).
 * @param {object} props - `vm`, `intl`, `onClick`
 * @returns {React.ReactElement} the button
 */
const UploadButtonBase = ({intl, noBrowser, onClick, peripheralName, vm}) => {
    const {compatibility, uploadBlock} = useCapabilities(vm);
    // Offline mode (no board connected) disables the button with its own tooltip, ahead of the connect policy.
    const offline = !peripheralName;
    const hardBlocked = offline || Boolean(compatibility && compatibility.uploadBlocked);
    const offlineMessage = noBrowser ? messages.noBrowser : messages.offline;
    const title = offline ? intl.formatMessage(offlineMessage) :
        (uploadBlockedReason(vm, intl.locale) || '');
    return (
        <button
            className={classNames(styles.uploadButton, {[styles.uploadButtonBlocked]: uploadBlock.blocked})}
            data-offline={offline ? 'true' : 'false'}
            data-testid="upload-button"
            data-upload-blocked={uploadBlock.blocked ? 'true' : 'false'}
            disabled={hardBlocked}
            title={title}
            onClick={onClick}
        >
            <img
                alt={intl.formatMessage(messages.upload)}
                className={styles.uploadIcon}
                draggable={false}
                src={uploadIcon}
            />
            <FormattedMessage {...messages.upload} />
        </button>
    );
};

UploadButtonBase.propTypes = {
    intl: intlShape.isRequired,
    noBrowser: PropTypes.bool, // this browser cannot reach boards (TODO 24)
    onClick: PropTypes.func.isRequired,
    peripheralName: PropTypes.string,
    vm: PropTypes.shape({on: PropTypes.func, removeListener: PropTypes.func, runtime: PropTypes.object})
};

/**
 * OpenBlock / SpotPear: the Refresh button (TODO 41): re-runs `vm.checkCapabilities({live: true})`, spinning
 * while the board is probed.
 * @param {object} props - `vm`, `intl`
 * @returns {React.ReactElement} the button
 */
const RefreshButtonBase = ({intl, vm}) => {
    const {checking} = useCapabilities(vm);
    const [running, setRunning] = useState(false);
    const busy = checking || running;
    const handleClick = useCallback(() => {
        if (busy) return;
        setRunning(true);
        refreshCapabilities(vm).then(() => setRunning(false), () => setRunning(false));
    }, [vm, busy]);
    return (
        <button
            className={classNames(styles.refreshButton, {[styles.refreshButtonBusy]: busy})}
            data-testid="refresh-capabilities"
            data-checking={busy ? 'true' : 'false'}
            disabled={busy}
            title={intl.formatMessage(busy ? messages.refreshing : messages.refresh)}
            type="button"
            onClick={handleClick}
        >
            <img
                alt={intl.formatMessage(messages.refresh)}
                className={classNames(styles.refreshIcon, {[styles.refreshIconSpinning]: busy})}
                draggable={false}
                src={refreshIcon}
            />
        </button>
    );
};

RefreshButtonBase.propTypes = {
    intl: intlShape.isRequired,
    vm: PropTypes.shape({on: PropTypes.func, removeListener: PropTypes.func, runtime: PropTypes.object})
};

/**
 * OpenBlock / SpotPear: the button next to Upload that opens the file manager (files and assets on the board),
 * enabled once a board is connected.
 * @param {object} props - `intl`, `peripheralName`, `onClick`
 * @returns {React.ReactElement} the button
 */
const FilesButtonBase = ({intl, noBrowser, onClick, peripheralName}) => {
    const offline = !peripheralName;
    const offlineMessage = noBrowser ? messages.noBrowser : messages.filesOffline;
    const title = intl.formatMessage(offline ? offlineMessage : messages.files);
    return (
        <button
            className={styles.filesButton}
            data-testid="files-button"
            disabled={offline}
            title={title}
            type="button"
            onClick={onClick}
        >
            <img
                alt={intl.formatMessage(messages.files)}
                className={styles.refreshIcon}
                draggable={false}
                src={filesIcon}
            />
        </button>
    );
};

FilesButtonBase.propTypes = {
    intl: intlShape.isRequired,
    noBrowser: PropTypes.bool,
    onClick: PropTypes.func.isRequired,
    peripheralName: PropTypes.string
};

/**
 * OpenBlock / SpotPear: the reminder next to the buttons in a browser that cannot reach boards (TODO 24).
 * @param {object} props - `intl`, `noBrowser`
 * @returns {?React.ReactElement} the chip, or nothing in a browser that can reach boards
 */
const BrowserReminderBase = ({intl, noBrowser}) => (noBrowser ? (
    <span
        className={styles.browserReminder}
        data-testid="browser-reminder"
        title={intl.formatMessage(messages.noBrowser)}
    >
        <FormattedMessage {...messages.noBrowser} />
    </span>
) : null);

BrowserReminderBase.propTypes = {
    intl: intlShape.isRequired,
    noBrowser: PropTypes.bool
};

const mapStateToProps = state => ({vm: state.scratchGui.vm});

const mapUploadStateToProps = state => ({
    noBrowser: !canReachBoards(),
    peripheralName: state.scratchGui.connectionModal.peripheralName,
    vm: state.scratchGui.vm
});
const mapFilesStateToProps = state => ({
    noBrowser: !canReachBoards(),
    peripheralName: state.scratchGui.connectionModal.peripheralName
});
const mapFilesDispatchToProps = dispatch => ({onClick: () => dispatch(openFileManager())});
const UploadButton = injectIntl(connect(mapUploadStateToProps)(UploadButtonBase));
const RefreshButton = injectIntl(connect(mapStateToProps)(RefreshButtonBase));
const FilesButton = injectIntl(connect(mapFilesStateToProps, mapFilesDispatchToProps)(FilesButtonBase));
const BrowserReminder = injectIntl(props => (
    <BrowserReminderBase
        {...props}
        noBrowser={!canReachBoards()}
    />
));

export {
    BrowserReminder, UploadButton, RefreshButton, FilesButton,
    BrowserReminderBase, UploadButtonBase, RefreshButtonBase, FilesButtonBase
};
