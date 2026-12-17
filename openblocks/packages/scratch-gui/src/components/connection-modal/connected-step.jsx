import {FormattedMessage} from 'react-intl';
import PropTypes from 'prop-types';
import React from 'react';

import Box from '../box/box.jsx';
import Dots from './dots.jsx';
import bluetoothIcon from './icons/bluetooth-white.svg';
import usbIcon from './icons/usb-white.svg';
import styles from './connection-modal.css';
import {ConnectionLine, VersionTable} from './board-steps.jsx';
import classNames from 'classnames';

const ConnectedStep = props => (
    <Box className={styles.body}>
        <Box className={styles.activityArea}>
            <Box className={styles.centeredRow}>
                <div className={styles.peripheralActivity}>
                    <img
                        className={styles.peripheralActivityIcon}
                        src={props.connectionIconURL}
                    />
                    <img
                        className={styles.bluetoothConnectedIcon}
                        // OpenBlock / SpotPear: a board reached over Bluetooth shows the Bluetooth glyph
                        src={(props.connection ? props.connection.bluetooth : !props.isSerialport) ?
                            bluetoothIcon : usbIcon}
                    />
                </div>
            </Box>
        </Box>
        <Box className={styles.bottomArea}>
            <Box className={classNames(styles.bottomAreaItem, styles.instructions)}>
                <FormattedMessage
                    defaultMessage="Connected"
                    description="Message indicating that a device was connected"
                    id="gui.connection.connected"
                />
            </Box>
            <ConnectionLine connection={props.connection} />
            {/* OpenBlock / SpotPear: what the board said (docs/design-connect-flow.md decision 6) */}
            {props.columns ? (
                <Box
                    className={classNames(styles.bottomAreaItem, styles.boardStep)}
                    data-testid="connected-board-info"
                >
                    <VersionTable columns={props.columns} />
                    {props.features && props.features.length ? (
                        <div
                            className={styles.boardStepDetail}
                            data-testid="connected-board-features"
                        >
                            {props.features.join(', ')}
                        </div>
                    ) : null}
                </Box>
            ) : null}
            <Dots
                success
                className={styles.bottomAreaItem}
                total={3}
            />
            <div className={classNames(styles.bottomAreaItem, styles.cornerButtons)}>
                <button
                    className={classNames(styles.redButton, styles.connectionButton)}
                    onClick={props.onDisconnect}
                >
                    <FormattedMessage
                        defaultMessage="Disconnect"
                        description="Button to disconnect the device"
                        id="gui.connection.disconnect"
                    />
                </button>
                <button
                    className={styles.connectionButton}
                    onClick={props.onCancel}
                >
                    <FormattedMessage
                        defaultMessage="Go to Editor"
                        description="Button to return to the editor"
                        id="gui.connection.go-to-editor"
                    />
                </button>
            </div>
        </Box>
    </Box>
);

ConnectedStep.propTypes = {
    columns: PropTypes.object,
    connection: PropTypes.object,
    features: PropTypes.arrayOf(PropTypes.string),
    isSerialport: PropTypes.bool,
    connectionIconURL: PropTypes.string.isRequired,
    onCancel: PropTypes.func,
    onDisconnect: PropTypes.func
};

export default ConnectedStep;
