import {FormattedMessage} from 'react-intl';
import PropTypes from 'prop-types';
import classNames from 'classnames';
import React from 'react';

import Box from '../box/box.jsx';
import Dots from './dots.jsx';
import helpIcon from './icons/help.svg';
import refreshIcon from './icons/refresh.svg'; // OpenBlock / SpotPear: retry uses the refresh glyph
import {otherWayLabel} from './board-steps.jsx';

import styles from './connection-modal.css';

const ErrorStep = props => (
    <Box className={styles.body}>
        <Box className={styles.activityArea}>
            <Box className={styles.centeredRow}>
                <div className={styles.peripheralActivity}>
                    <img
                        className={styles.peripheralActivityIcon}
                        src={props.connectionIconURL}
                    />
                </div>
            </Box>
        </Box>
        <Box className={styles.bottomArea}>
            <div className={classNames(styles.bottomAreaItem, styles.instructions)}>
                {props.isSerialport && props.errorMessage === 'Access denied' ? (
                    <FormattedMessage
                        defaultMessage={
                            'Oops, serial port access denied, please check whether ' +
                            'the serial port is in use by another program.'
                        }
                        description="The device serial port connection has encountered an 'Access denied' error."
                        id="gui.connection.accessDeniedError.errorMessage"
                    />
                ) : props.isSerialport && props.errorMessage ? (
                    <FormattedMessage
                        defaultMessage="Oops, the connection failed: {message}"
                        description="The device serial port connection failed with a message from the browser"
                        id="gui.connection.serialError.errorMessage"
                        values={{message: props.errorMessage}}
                    />
                ) : (
                    <FormattedMessage
                        defaultMessage="Oops, looks like something went wrong."
                        description="The device connection process has encountered an error."
                        id="gui.connection.error.errorMessage"
                    />
                )}
            </div>
            <Dots
                error
                className={styles.bottomAreaItem}
                total={3}
            />
            <Box className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                <button
                    className={styles.connectionButton}
                    onClick={props.onScanning}
                >
                    <img
                        className={styles.buttonIconLeft}
                        src={refreshIcon}
                    />
                    <FormattedMessage
                        defaultMessage="Try again"
                        description="Button to initiate trying the device connection again after an error"
                        id="gui.connection.error.tryagainbutton"
                    />
                </button>
                {/* OpenBlock / SpotPear: a board that can be reached by cable or Bluetooth: the other route */}
                {props.isSerialport && props.onOtherWay ? (
                    <button
                        className={styles.connectionButton}
                        data-testid="connect-other-way"
                        onClick={props.onOtherWay}
                    >
                        {otherWayLabel(props.connectBy)}
                    </button>
                ) : null}
                <button
                    className={styles.connectionButton}
                    onClick={props.onHelp}
                >
                    <img
                        className={styles.buttonIconLeft}
                        src={helpIcon}
                    />
                    <FormattedMessage
                        defaultMessage="Help"
                        description="Button to view help content"
                        id="gui.connection.error.helpbutton"
                    />
                </button>
            </Box>
        </Box>
    </Box>
);

ErrorStep.propTypes = {
    connectBy: PropTypes.string,
    connectionIconURL: PropTypes.string.isRequired,
    errorMessage: PropTypes.string,
    isSerialport: PropTypes.bool,
    onHelp: PropTypes.func,
    onOtherWay: PropTypes.func,
    onScanning: PropTypes.func
};

export default ErrorStep;
