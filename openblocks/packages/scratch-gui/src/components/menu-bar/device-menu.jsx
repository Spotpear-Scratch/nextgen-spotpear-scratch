import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import {FormattedMessage} from 'react-intl';
import Switch from 'react-switch';

import Divider from '../divider/divider.jsx';

import menuBarStyles from './menu-bar.css';
import styles from './device-menu.css';

import deviceIcon from './icon--device.svg';
import connectedIcon from './icon--connected.svg';
import unconnectedIcon from './icon--unconnected.svg';

/*
 * Menu-bar button showing the selected device (or "No device selected") that
 * opens the device library.
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the button.
 */
const DeviceSelectorButton = ({deviceName, onOpenDeviceLibrary}) => (
    <button
        className={classNames(menuBarStyles.menuBarItem, menuBarStyles.hoverable, styles.deviceButton)}
        onClick={onOpenDeviceLibrary}
    >
        <img
            className={styles.deviceIcon}
            src={deviceIcon}
        />
        <span className={styles.label}>
            {deviceName ? deviceName : (
                <FormattedMessage
                    defaultMessage="No device selected"
                    description="Text for menubar no device select button"
                    id="gui.menuBar.noDeviceSelected"
                />
            )}
        </span>
    </button>
);

DeviceSelectorButton.propTypes = {
    deviceName: PropTypes.string,
    onOpenDeviceLibrary: PropTypes.func
};

/*
 * Menu-bar button showing the peripheral connection state that opens the
 * connection modal.
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the button.
 */
const ConnectionStatusButton = ({peripheralName, onOpenConnectionModal}) => (
    <button
        className={classNames(menuBarStyles.menuBarItem, menuBarStyles.hoverable, styles.connectionButton)}
        data-connected={peripheralName ? 'true' : 'false'}
        data-testid="connection-status"
        onClick={onOpenConnectionModal}
    >
        {peripheralName ? (
            <React.Fragment>
                <img
                    className={styles.connectedIcon}
                    src={connectedIcon}
                />
                <span className={styles.label}>{peripheralName}</span>
            </React.Fragment>
        ) : (
            <React.Fragment>
                <img
                    className={styles.unconnectedIcon}
                    src={unconnectedIcon}
                />
                <span className={styles.label}>
                    {/* OpenBlock / SpotPear: the editor works offline until this button connects a board */}
                    <FormattedMessage
                        defaultMessage="Offline · Connect"
                        description="Menu bar button while no board is connected; it opens the connection dialog"
                        id="gui.menuBar.offlineConnect"
                    />
                </span>
            </React.Fragment>
        )}
    </button>
);

ConnectionStatusButton.propTypes = {
    onOpenConnectionModal: PropTypes.func,
    peripheralName: PropTypes.string
};

/*
 * Realtime / upload program-mode toggle. Checked means upload mode.
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the switch with its label.
 */
const ProgramModeSwitch = ({isRealtimeMode, isSupportSwitchMode, isToolboxUpdating, onToggleProgramMode}) => {
    const disabled = isToolboxUpdating || !isSupportSwitchMode;
    return (
        <div className={classNames(menuBarStyles.menuBarItem, styles.programModeGroup)}>
            <span className={styles.label}>
                <FormattedMessage
                    defaultMessage="Program Mode"
                    description="Button to switch to upload mode"
                    id="gui.menu-bar.programMode"
                />
            </span>
            <Switch
                className={styles.programModeSwitch}
                onChange={onToggleProgramMode}
                checked={!isRealtimeMode}
                disabled={disabled}
                height={25}
                width={45}
                onColor={disabled ? '#888888' : '#008800'}
                offColor={disabled ? '#888888' : '#FF8C1A'}
                uncheckedIcon={false}
                checkedIcon={false}
            />
        </div>
    );
};

ProgramModeSwitch.propTypes = {
    isRealtimeMode: PropTypes.bool,
    isSupportSwitchMode: PropTypes.bool,
    isToolboxUpdating: PropTypes.bool,
    onToggleProgramMode: PropTypes.func
};

ProgramModeSwitch.defaultProps = {
    isRealtimeMode: true,
    isSupportSwitchMode: false,
    isToolboxUpdating: false
};

/*
 * The OpenBlock hardware controls for the menu bar: device selector,
 * connection status, program-mode switch and upload-firmware button.
 * Purely presentational; the menu bar supplies state and callbacks.
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the controls.
 */
const DeviceMenu = ({
    deviceName,
    isRealtimeMode,
    isSupportSwitchMode,
    isToolboxUpdating,
    onOpenConnectionModal,
    onOpenDeviceLibrary,
    onToggleProgramMode,
    peripheralName
}) => (
    <React.Fragment>
        <Divider className={classNames(menuBarStyles.divider)} />
        <DeviceSelectorButton
            deviceName={deviceName}
            onOpenDeviceLibrary={onOpenDeviceLibrary}
        />
        <Divider className={classNames(menuBarStyles.divider)} />
        <ConnectionStatusButton
            peripheralName={peripheralName}
            onOpenConnectionModal={onOpenConnectionModal}
        />
        <Divider className={classNames(menuBarStyles.divider)} />
        {/* SpotPear: the firmware is flashed from the connection dialog, the files button sits by Upload */}
        <ProgramModeSwitch
            isRealtimeMode={isRealtimeMode}
            isSupportSwitchMode={isSupportSwitchMode}
            isToolboxUpdating={isToolboxUpdating}
            onToggleProgramMode={onToggleProgramMode}
        />
    </React.Fragment>
);

DeviceMenu.propTypes = {
    deviceName: PropTypes.string,
    isRealtimeMode: PropTypes.bool,
    isSupportSwitchMode: PropTypes.bool,
    isToolboxUpdating: PropTypes.bool,
    onOpenConnectionModal: PropTypes.func,
    onOpenDeviceLibrary: PropTypes.func,
    onToggleProgramMode: PropTypes.func,
    peripheralName: PropTypes.string
};

export {
    DeviceMenu as default,
    DeviceSelectorButton,
    ConnectionStatusButton,
    ProgramModeSwitch
};
