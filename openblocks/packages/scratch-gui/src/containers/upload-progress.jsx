import PropTypes from 'prop-types';
import React from 'react';
import bindAll from 'lodash.bindall';

import {connect} from 'react-redux';
import {compose} from 'redux';
import {injectIntl, defineMessages} from 'react-intl';

import VM from '@scratch/scratch-vm';
import intlShape from '../lib/intlShape.js';
import analytics from '../lib/analytics';
import {closeUploadProgress} from '../reducers/modals';
import {showAlertWithTimeout} from '../reducers/alerts';

import UploadProgressComponent, {PHASES} from '../components/upload-progress/upload-progress.jsx';
// OpenBlock / SpotPear: stages, bar, causes and Upload again (docs/design-connect-flow.md decisions 27-34)
import {firmwareCause, uploadCause} from '../components/upload-progress/upload-steps.jsx';
import startUpload from '../lib/spotpear-upload';
import {flashPercentOf, flashStageOf} from '../lib/connect-flow';
import {startFirmwareInstall} from '../lib/boards/firmware-install';
import {translateText} from '../lib/spotpear-l10n';

/**
 * OpenBlock / SpotPear: what the link writes to the upload log, line by line in the app's language (the VM writes
 * English; `english.json` lists its sentences).
 * @param {string} text - one or more lines
 * @param {string} locale - the app's language
 * @returns {string} the text, each line the language pack has translated
 */
const translateLog = (text, locale) => String(text).split(/(\r?\n)/)
    .map(part => (part === '' || /^\r?\n$/.test(part) ? part : translateText(part, locale)))
    .join('');

const messages = defineMessages({
    uploadErrorMessage: {
        defaultMessage: 'Upload error',
        description: 'Prompt for upload error',
        id: 'gui.uploadProgress.uploadErrorMessage'
    },
    uploadTimeout: {
        defaultMessage: 'Upload timeout',
        description: 'Prompt for upload timeout',
        id: 'gui.uploadProgress.uploadTimeoutMessage'
    }
});

/**
 * OpenBlock / SpotPear: what the stages and the bar show at the start of an upload.
 * @returns {object} the state's upload fields
 */
const freshUpload = () => ({
    stage: 'stop',
    sending: null,
    programBytes: null,
    sendStarted: null,
    result: null,
    cause: null,
    causeValues: null,
    warnings: [],
    flashStage: 0,
    flashPercent: 0
});

const UPLOAD_TIMEOUT_TIME = 60 * 1000; // 60s
const AUTO_CLOSE_TIME = 3 * 1000; // 3s

class UploadProgress extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleAbort',
            'handleCancel',
            'handleConnectionLostError',
            'handleHelp',
            'handleSetUploadAbortEnabled',
            'handleStdout',
            'handleUploadError',
            'handleUploadSuccess',
            'handleUploadWarning',
            'handleUploadTimeout',
            'handleStopAutoClose',
            'handleRetry',
            'handleStage',
            'handleBytes'
        ]);
        this.state = {
            device: this.props.deviceData.find(dev => dev.deviceId === props.deviceId),
            phase: PHASES.uploading,
            abortEnabled: false,
            text: '',
            autoCloseCount: AUTO_CLOSE_TIME,
            ...freshUpload()
        };
        this.uploadTimeout = null;
        this.autoCloseInterval = null;
        this.scrollableRef = React.createRef();
    }
    componentDidMount () {
        this.props.vm.addListener('PERIPHERAL_UPLOAD_STAGE', this.handleStage); // OpenBlock / SpotPear
        this.props.vm.addListener('PERIPHERAL_UPLOAD_BYTES', this.handleBytes); // OpenBlock / SpotPear
        this.props.vm.addListener('PERIPHERAL_UPLOAD_STDOUT', this.handleStdout);
        this.props.vm.addListener('PERIPHERAL_UPLOAD_ERROR', this.handleUploadError);
        this.props.vm.addListener('PERIPHERAL_UPLOAD_WARNING', this.handleUploadWarning); // OpenBlock / SpotPear
        this.props.vm.addListener('PERIPHERAL_CONNECTION_LOST_ERROR', this.handleConnectionLostError);
        this.props.vm.addListener('PERIPHERAL_UPLOAD_SUCCESS', this.handleUploadSuccess);
        this.props.vm.addListener('PERIPHERAL_SET_UPLOAD_ABORT_ENABLED', this.handleSetUploadAbortEnabled);
        // If the upload produces no output for a while, switch to the timeout
        // phase so the user can close the modal.
        this.restartUploadTimeout();
        analytics.event({
            category: 'devices',
            action: 'uploading',
            label: this.props.deviceId
        });
    }
    componentWillUnmount () {
        this.props.vm.removeListener('PERIPHERAL_UPLOAD_STAGE', this.handleStage); // OpenBlock / SpotPear
        this.props.vm.removeListener('PERIPHERAL_UPLOAD_BYTES', this.handleBytes); // OpenBlock / SpotPear
        this.props.vm.removeListener('PERIPHERAL_UPLOAD_STDOUT', this.handleStdout);
        this.props.vm.removeListener('PERIPHERAL_UPLOAD_ERROR', this.handleUploadError);
        this.props.vm.removeListener('PERIPHERAL_UPLOAD_WARNING', this.handleUploadWarning); // OpenBlock / SpotPear
        this.props.vm.removeListener('PERIPHERAL_CONNECTION_LOST_ERROR', this.handleConnectionLostError);
        this.props.vm.removeListener('PERIPHERAL_UPLOAD_SUCCESS', this.handleUploadSuccess);
        this.props.vm.removeListener('PERIPHERAL_SET_UPLOAD_ABORT_ENABLED', this.handleSetUploadAbortEnabled);
        clearTimeout(this.uploadTimeout);
        clearInterval(this.autoCloseInterval);
    }
    restartUploadTimeout () {
        clearTimeout(this.uploadTimeout);
        this.uploadTimeout = setTimeout(this.handleUploadTimeout, UPLOAD_TIMEOUT_TIME);
    }
    handleAbort () {
        this.props.vm.abortUploadToPeripheral(this.props.deviceId);
        clearTimeout(this.uploadTimeout);
        this.setState({abortEnabled: false});
    }
    handleCancel () {
        this.props.onCloseUploadProgress();
    }
    handleHelp () {
        if (this.state.device && this.state.device.helpLink) {
            window.open(this.state.device.helpLink, '_blank');
        }
        analytics.event({
            category: 'devices',
            action: 'upload help',
            label: this.props.deviceId
        });
    }
    handleStdout (data) {
        this.setState(prevState => ({
            text: prevState.text + translateLog(data.message, this.props.intl.locale)
        }));
        if (this.props.firmware) this.followFlash(data.message);
        if (this.scrollableRef.current) {
            this.scrollableRef.current.scrollToBottom();
        }
        this.restartUploadTimeout();
    }
    // ---- OpenBlock / SpotPear: the stages, the bar and Upload again ----
    /**
     * A firmware install has no stage events: its stages and its bar follow the flasher's log lines, as in the
     * connection dialog (Download, Connect, Write, Restart).
     * @param {string} message - what the link wrote to the upload log
     */
    followFlash (message) {
        const lines = String(message || '').split(/\r?\n/)
            .filter(line => line.length);
        const percents = lines.map(flashPercentOf).filter(value => value !== null);
        const stages = lines.map(flashStageOf).filter(value => value !== null);
        if (!percents.length && !stages.length) return;
        this.setState(prev => ({
            flashPercent: percents.length ? percents[percents.length - 1] : prev.flashPercent,
            flashStage: Math.max(prev.flashStage, ...stages)
        }));
    }
    handleStage ({stage}) {
        this.setState(prev => ({
            stage,
            sendStarted: stage === 'send' && prev.sendStarted === null ? Date.now() : prev.sendStarted
        }));
        this.restartUploadTimeout();
    }
    handleBytes ({path, written, total}) {
        this.setState({
            sending: {path, written, total},
            programBytes: path === 'main.py' ? total : this.state.programBytes
        });
    }
    handleRetry () {
        clearInterval(this.autoCloseInterval);
        this.setState({
            phase: PHASES.uploading,
            text: '',
            autoCloseCount: AUTO_CLOSE_TIME,
            ...freshUpload()
        });
        this.restartUploadTimeout();
        if (this.props.firmware) {
            // the same firmware again, never the program
            startFirmwareInstall(this.props.vm, this.props.deviceId, this.props.firmware);
            return;
        }
        startUpload(this.props.vm, this.props.deviceId, this.props.codeEditorValue);
    }
    handleSetUploadAbortEnabled (enabled) {
        this.setState({abortEnabled: Boolean(enabled)});
    }
    handleConnectionLostError (data) {
        this.setState(prevState => ({
            text: `${prevState.text + data.message} ${data.deviceId}\r\n`,
            phase: PHASES.error,
            cause: 'portLost' // OpenBlock / SpotPear
        }));
        clearTimeout(this.uploadTimeout);
    }
    handleUploadError (data) {
        // if the upload has already succeeded, ignore late errors.
        if (this.state.phase !== PHASES.success) {
            this.setState(prevState => ({
                text: `${prevState.text + translateLog(data.message, this.props.intl.locale)}\r\n` +
                    `${this.props.intl.formatMessage(messages.uploadErrorMessage)}\r\n`,
                phase: PHASES.error,
                cause: this.props.firmware ? firmwareCause(data) : uploadCause(data), // OpenBlock / SpotPear
                // OpenBlock / SpotPear: a refused install names what the board has and what the firmware needs
                causeValues: data && data.board ? {board: data.board, firmware: data.firmware} : null
            }));
            // OpenBlock / SpotPear: the window says how an install ended; the program's alert is not for it
            if (!this.props.firmware) this.props.onUploadError();
            analytics.event({
                category: 'devices',
                action: 'upload error',
                label: this.props.deviceId
            });
            clearTimeout(this.uploadTimeout);
        }
    }
    /**
     * OpenBlock / SpotPear: a sentence the person should see in the dialog itself (a pack driver that did not
     * compile went as Python source); the dialog then stays open until closed.
     * @param {{message: string}} data - the `uploadWarning` notification's params
     */
    handleUploadWarning (data) {
        const warning = translateText(data.message, this.props.intl.locale);
        this.setState(prev => (prev.warnings.includes(warning) ? null : {warnings: prev.warnings.concat(warning)}));
    }
    handleUploadSuccess (aborted) {
        // OpenBlock / SpotPear: the firmware's window says what was installed and what to do next, and stays until
        // it is closed; an install whose board was lost on the way keeps saying so.
        if (this.props.firmware) {
            if (this.state.phase === PHASES.error) return;
            clearTimeout(this.uploadTimeout);
            this.setState({phase: PHASES.success, autoCloseCount: 0, flashStage: 4, flashPercent: 100});
            return;
        }
        // if aborted, don't show the success alert.
        if (aborted) {
            this.setState({
                phase: PHASES.aborted
            });
        } else {
            this.setState(prev => ({
                phase: PHASES.success,
                stage: 'restart',
                // OpenBlock / SpotPear: "701 bytes in 0.4 s", timed from the start of Send
                result: prev.programBytes === null ? null : {
                    bytes: prev.programBytes,
                    seconds: (Date.now() - (prev.sendStarted || Date.now())) / 1000
                }
            }));
            this.props.onUploadSuccess();
        }
        clearInterval(this.autoCloseInterval);
        // OpenBlock / SpotPear: a dialog with warnings waits for the person to read them.
        if (this.state.warnings.length) {
            this.autoCloseInterval = null;
            this.setState({autoCloseCount: 0});
            clearTimeout(this.uploadTimeout);
            return;
        }
        this.autoCloseInterval = setInterval(() => {
            const remaining = this.state.autoCloseCount - 1000;
            this.setState({autoCloseCount: remaining});
            if (remaining <= 0) {
                clearInterval(this.autoCloseInterval);
                this.autoCloseInterval = null;
                this.handleCancel();
            }
        }, 1000);

        clearTimeout(this.uploadTimeout);
    }
    handleUploadTimeout () {
        this.setState(prevState => ({
            text: `${prevState.text}\r\n${this.props.intl.formatMessage(messages.uploadTimeout)}`,
            phase: PHASES.timeout
        }));
        if (!this.props.firmware) this.props.onUploadError(); // OpenBlock / SpotPear
        analytics.event({
            category: 'devices',
            action: 'upload timeout',
            label: this.props.deviceId
        });
    }
    handleStopAutoClose () {
        if (this.autoCloseInterval) {
            clearInterval(this.autoCloseInterval);
            this.autoCloseInterval = null;
            this.setState({
                autoCloseCount: 0
            });
        }
    }

    render () {
        const device = this.state.device;
        return (
            <UploadProgressComponent
                connectionSmallIconURL={device && device.connectionSmallIconURL}
                name={device && device.name}
                abortEnabled={this.state.abortEnabled}
                autoCloseCount={this.state.autoCloseCount}
                onAbort={this.handleAbort}
                onCancel={this.handleCancel}
                onHelp={device && device.helpLink ? this.handleHelp : null}
                onStopAutoClose={this.handleStopAutoClose}
                text={this.state.text}
                phase={this.state.phase}
                scrollableRef={this.scrollableRef}
                // OpenBlock / SpotPear: the stages and the bar
                cause={this.state.cause}
                causeValues={this.state.causeValues}
                result={this.state.result}
                sending={this.state.sending}
                stage={this.state.stage}
                warnings={this.state.warnings}
                onRetry={this.handleRetry}
                // OpenBlock / SpotPear: a firmware install
                firmware={this.props.firmware}
                flashPercent={this.state.flashPercent}
                flashStage={this.state.flashStage}
            />
        );
    }
}

UploadProgress.propTypes = {
    codeEditorValue: PropTypes.string, // OpenBlock / SpotPear: Upload again
    deviceData: PropTypes.arrayOf(PropTypes.shape({
        connectionSmallIconURL: PropTypes.string,
        deviceId: PropTypes.string,
        helpLink: PropTypes.string,
        name: PropTypes.oneOfType([PropTypes.string, PropTypes.node])
    })).isRequired,
    deviceId: PropTypes.string.isRequired,
    // OpenBlock / SpotPear: a firmware install (lib/boards/firmware-install.js) instead of a program upload
    firmware: PropTypes.shape({
        descriptor: PropTypes.object,
        erases: PropTypes.bool,
        kind: PropTypes.string,
        version: PropTypes.string
    }),
    intl: intlShape.isRequired,
    vm: PropTypes.instanceOf(VM).isRequired,
    onCloseUploadProgress: PropTypes.func.isRequired,
    onUploadError: PropTypes.func.isRequired,
    onUploadSuccess: PropTypes.func.isRequired
};

const mapStateToProps = state => ({
    codeEditorValue: state.scratchGui.code.codeEditorValue, // OpenBlock / SpotPear: Upload again
    deviceData: state.scratchGui.deviceData.deviceData,
    deviceId: state.scratchGui.device.deviceId,
    firmware: state.scratchGui.modals.uploadProgressFirmware || null, // OpenBlock / SpotPear
    vm: state.scratchGui.vm
});

const mapDispatchToProps = dispatch => ({
    onCloseUploadProgress: () => dispatch(closeUploadProgress()),
    onUploadError: () => showAlertWithTimeout(dispatch, 'uploadError'),
    onUploadSuccess: () => showAlertWithTimeout(dispatch, 'uploadSuccess')
});

export default compose(
    injectIntl,
    connect(
        mapStateToProps,
        mapDispatchToProps
    )
)(UploadProgress);
