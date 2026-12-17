/**
 * OpenBlock / SpotPear: a button in the hardware header that shows what the connected board said
 * (docs/design-connect-flow.md decision 6): the board / editor version table of the connect dialog and the
 * board's features. Only rendered while a board is connected.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback, useState} from 'react';
import {connect} from 'react-redux';
import {FormattedMessage, defineMessages, injectIntl} from 'react-intl';

import intlShape from '../../lib/intlShape.js';
import {useCapabilities} from '../../lib/spotpear-capabilities';
import {versionColumns} from '../../lib/connect-flow';
import {spotpearFirmwareOf, spotpearFirmwareState} from '../../lib/boards/alternative-firmware';
import {firmwareInstallOf, startFirmwareInstall} from '../../lib/boards/firmware-install';
import {openUploadProgress} from '../../reducers/modals';
import {setRealtimeConnection} from '../../reducers/connection-modal';
import {VersionTable} from '../connection-modal/board-steps.jsx';
import styles from './hardware-header.css';

const messages = defineMessages({
    boardInfo: {
        defaultMessage: 'Board information',
        description: 'Tooltip of the hardware header button that shows the connected board\'s versions',
        id: 'gui.hardwareHeader.boardInfo'
    }
});

/**
 * The selected board's profile in the VM registry.
 * @param {object} vm - the VM
 * @param {string} deviceId - the device id
 * @returns {?object} the registry entry
 */
const boardOf = (vm, deviceId) => {
    const boards = vm && vm.runtime && vm.runtime.boards;
    return boards && boards.get && deviceId ? boards.get(deviceId) : null;
};

/**
 * The SpotPear micro:bit firmware, offered next to the official one (`firmware.alternatives`): one line on what it
 * is for and, on a micro:bit V2 that does not run it, the button that installs it.
 * @param {object} props - `alternative`, `state` (`spotpearFirmwareState`), `onInstall`
 * @returns {React.ReactElement} the section
 */
const SpotpearFirmware = ({alternative, state, onInstall}) => (
    <div
        className={styles.boardInfoLine}
        data-spotpear-firmware={state}
    >
        {state === 'installed' ? (
            <FormattedMessage
                defaultMessage="This micro:bit runs the SpotPear micro:bit firmware (SpotPear ABI {abi}): it loads MakeCode extensions with C++." // eslint-disable-line @stylistic/max-len
                description="Board information: the micro:bit runs the SpotPear firmware"
                id="gui.hardwareHeader.spotpearFirmware.installed"
                values={{abi: alternative.abi}}
            />
        ) : (
            <React.Fragment>
                <FormattedMessage
                    defaultMessage="The SpotPear micro:bit firmware {version} is MicroPython that also loads MakeCode extensions with C++. For the micro:bit V2 only." // eslint-disable-line @stylistic/max-len
                    description="Board information: what the SpotPear micro:bit firmware is for, next to the official one" // eslint-disable-line @stylistic/max-len
                    id="gui.hardwareHeader.spotpearFirmware.why"
                    values={{version: alternative.version || ''}}
                />
                {state === 'offer' || state === 'other-abi' ? (
                    <div
                        className={styles.boardInfoWarning}
                        data-testid="install-spotpear-firmware-erases"
                    >
                        <FormattedMessage
                            defaultMessage="Installing erases every file on the micro:bit: the program and any files saved on it." // eslint-disable-line @stylistic/max-len
                            description="Board information: warning before installing the SpotPear micro:bit firmware" // eslint-disable-line @stylistic/max-len
                            id="gui.hardwareHeader.spotpearFirmware.erases"
                        />
                    </div>
                ) : null}
                {state === 'offer' || state === 'other-abi' ? (
                    <button
                        className={styles.boardInfoAction}
                        data-testid="install-spotpear-firmware"
                        type="button"
                        onClick={onInstall}
                    >
                        <FormattedMessage
                            defaultMessage="Install SpotPear micro:bit firmware"
                            description="Board information: button that installs the SpotPear micro:bit firmware"
                            id="gui.hardwareHeader.spotpearFirmware.install"
                        />
                    </button>
                ) : null}
            </React.Fragment>
        )}
    </div>
);
SpotpearFirmware.propTypes = {
    alternative: PropTypes.shape({abi: PropTypes.number, version: PropTypes.string}).isRequired,
    onInstall: PropTypes.func.isRequired,
    state: PropTypes.string.isRequired
};

const BoardInfoPopoverBase = ({intl, deviceId, peripheralName, vm, onOpenUploadProgress, onSetRealtimeConnection}) => {
    const {compatibility} = useCapabilities(vm);
    const [open, setOpen] = useState(false);
    const handleToggle = useCallback(() => setOpen(wasOpen => !wasOpen), []);
    const board = boardOf(vm, deviceId);
    const alternative = spotpearFirmwareOf(board);
    const handleInstall = useCallback(() => {
        if (!board || !alternative) return;
        setOpen(false);
        const install = firmwareInstallOf(board, alternative);
        startFirmwareInstall(vm, deviceId, install);
        onSetRealtimeConnection(false);
        onOpenUploadProgress(install);
    }, [vm, deviceId, board, alternative, onOpenUploadProgress, onSetRealtimeConnection]);
    if (!peripheralName || !compatibility) return null;
    const firmwareState = spotpearFirmwareState(alternative, compatibility.machine);
    const columns = versionColumns(compatibility, board ? board.manifest.firmware || null : null,
        board ? board.manifest.name : null);
    const features = compatibility.features || [];
    return (
        <div className={styles.boardInfo}>
            <button
                className={classNames(styles.refreshButton, styles.boardInfoButton)}
                data-testid="board-info-button"
                title={intl.formatMessage(messages.boardInfo)}
                type="button"
                onClick={handleToggle}
            >
                {'i'}
            </button>
            {open ? (
                <div
                    className={styles.boardInfoPopover}
                    data-testid="board-info-popover"
                >
                    <div className={styles.boardInfoTitle}>{compatibility.boardName || compatibility.machine}</div>
                    <VersionTable columns={columns} />
                    <div className={styles.boardInfoLine}>{compatibility.reason}</div>
                    {features.length ? (
                        <div
                            className={styles.boardInfoLine}
                            data-testid="board-info-features"
                        >
                            <FormattedMessage
                                defaultMessage="Features: {features}"
                                description="The connected board's feature list in the board information popover"
                                id="gui.hardwareHeader.boardFeatures"
                                values={{features: features.join(', ')}}
                            />
                        </div>
                    ) : null}
                    {firmwareState === 'none' || firmwareState === 'not-v2' ? null : (
                        <SpotpearFirmware
                            alternative={alternative}
                            state={firmwareState}
                            onInstall={handleInstall}
                        />
                    )}
                </div>
            ) : null}
        </div>
    );
};
BoardInfoPopoverBase.propTypes = {
    deviceId: PropTypes.string,
    intl: intlShape.isRequired,
    peripheralName: PropTypes.string,
    onOpenUploadProgress: PropTypes.func,
    onSetRealtimeConnection: PropTypes.func,
    vm: PropTypes.shape({
        on: PropTypes.func,
        removeListener: PropTypes.func,
        runtime: PropTypes.object,
        uploadFirmwareToPeripheral: PropTypes.func
    })
};
BoardInfoPopoverBase.defaultProps = {
    onOpenUploadProgress: () => {},
    onSetRealtimeConnection: () => {}
};

const mapStateToProps = state => ({
    deviceId: state.scratchGui.device.deviceId,
    peripheralName: state.scratchGui.connectionModal.peripheralName,
    vm: state.scratchGui.vm
});
const mapDispatchToProps = dispatch => ({
    onOpenUploadProgress: install => dispatch(openUploadProgress(install)),
    onSetRealtimeConnection: connected => dispatch(setRealtimeConnection(connected))
});
const BoardInfoPopover = injectIntl(connect(mapStateToProps, mapDispatchToProps)(BoardInfoPopoverBase));

export {BoardInfoPopover, BoardInfoPopoverBase};
