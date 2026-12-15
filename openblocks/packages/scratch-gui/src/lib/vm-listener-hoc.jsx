import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import VM from '@scratch/scratch-vm';

import {connect} from 'react-redux';

import {updateTargets} from '../reducers/targets';
import {updateBlockDrag} from '../reducers/block-drag';
import {updateMonitors} from '../reducers/monitors';
import {setProjectChanged, setProjectUnchanged} from '../reducers/project-changed';
import {setRunningState, setTurboState, setStartedState} from '../reducers/vm-status';
import {
    showExtensionAlert, showStandardAlert, closeAlertWithId,
    showDeviceAlert, showDeviceRealtimeAlert, clearDeviceRealtimeAlert
} from '../reducers/alerts';
import {updateMicIndicator} from '../reducers/mic-indicator';
// OpenBlock / SpotPear hardware device support
import {setRealtimeConnection, clearConnectionModalPeripheralName} from '../reducers/connection-modal';
import {setDeviceData} from '../reducers/device-data';
import {setIsFirmwareUpdateRequired, setRealtimeMode, setUploadMode} from '../reducers/program-mode';
import {buildDeviceCatalogue, loadDeviceCatalogue} from '../lib/boards/catalogue';
import {addBoardFromAddress} from '../lib/boards/startup-board'; // OpenBlock / SpotPear: ?boardurl=
import {setDeviceId} from '../reducers/device'; // OpenBlock / SpotPear: ?boardurl=
import {loadWiring} from '../reducers/wiring'; // OpenBlock / SpotPear: the Wiring tab's diagram
import {firmwareNoteCleared} from '../lib/spotpear-capabilities'; // OpenBlock / SpotPear: the firmware note

/*
 * Higher Order Component to manage events emitted by the VM
 * @param {React.Component} WrappedComponent component to manage VM events for
 * @returns {React.Component} connected component with vm events bound to redux
 */
const vmListenerHOC = function (WrappedComponent) {
    class VMListener extends React.Component {
        constructor (props) {
            super(props);
            bindAll(this, [
                'handleKeyDown',
                'handleKeyUp',
                'handleProjectChanged',
                'handleTargetsUpdate',
                'handlePeripheralConnectionLost',
                'handleDeviceRealtimeAlert',
                'handleDeviceRealtimeSuccess',
                'handleRequiresFirmwareUpdate',
                'handleBoardCompatibility', // OpenBlock / SpotPear
                'handleProgramModeUpdate',
                'handlePeripheralDisconnected'
            ]);
            // We have to start listening to the vm here rather than in
            // componentDidMount because the HOC mounts the wrapped component,
            // so the HOC componentDidMount triggers after the wrapped component
            // mounts.
            // If the wrapped component uses the vm in componentDidMount, then
            // we need to start listening before mounting the wrapped component.
            this.props.vm.on('targetsUpdate', this.handleTargetsUpdate);
            this.props.vm.on('MONITORS_UPDATE', this.props.onMonitorsUpdate);
            this.props.vm.on('BLOCK_DRAG_UPDATE', this.props.onBlockDragUpdate);
            this.props.vm.on('TURBO_MODE_ON', this.props.onTurboModeOn);
            this.props.vm.on('TURBO_MODE_OFF', this.props.onTurboModeOff);
            this.props.vm.on('PROJECT_RUN_START', this.props.onProjectRunStart);
            this.props.vm.on('PROJECT_RUN_STOP', this.props.onProjectRunStop);
            this.props.vm.on('PROJECT_CHANGED', this.handleProjectChanged);
            this.props.vm.on('RUNTIME_STARTED', this.props.onRuntimeStarted);
            this.props.vm.on('PROJECT_START', this.props.onGreenFlag);
            this.props.vm.on('PERIPHERAL_CONNECTION_LOST_ERROR', this.handlePeripheralConnectionLost);
            this.props.vm.on('MIC_LISTENING', this.props.onMicListeningUpdate);
            this.props.vm.on('EXTENSION_DATA_LOADING', this.props.onExtensionDataLoading);
            // OpenBlock device events
            this.props.vm.on('PERIPHERAL_REALTIME_CONNECTION_LOST_ERROR', this.handleDeviceRealtimeAlert);
            this.props.vm.on('PERIPHERAL_REALTIME_CONNECT_SUCCESS', this.handleDeviceRealtimeSuccess);
            this.props.vm.on('REQUIRES_FIRMWARE_UPDATE', this.handleRequiresFirmwareUpdate);
            this.props.vm.on('BOARD_COMPATIBILITY', this.handleBoardCompatibility); // OpenBlock / SpotPear
            this.props.vm.on('PROGRAM_MODE_UPDATE', this.handleProgramModeUpdate);
            this.props.vm.on('PERIPHERAL_DISCONNECTED', this.handlePeripheralDisconnected);
            this.props.vm.on('PROJECT_NEWER_THAN_EDITOR', this.props.onShowProjectNewerAlert); // OpenBlock / SpotPear
            this.props.vm.on('WIRING_LOADED', this.props.onWiringLoaded); // OpenBlock / SpotPear
            // Populate the device library: bundled boards plus the boards cached in this browser
            loadDeviceCatalogue(this.props.vm)
                .then(data => this.props.onSetDeviceData(data))
                .catch(() => this.props.onSetDeviceData(buildDeviceCatalogue(this.props.vm)))
                // OpenBlock / SpotPear: a board named in the address (?boardurl=) is added and selected
                .then(() => addBoardFromAddress(
                    this.props.vm, this.props.onSetDeviceData, this.props.onStartupDeviceSelected));
        }
        componentDidMount () {
            if (this.props.attachKeyboardEvents) {
                document.addEventListener('keydown', this.handleKeyDown);
                document.addEventListener('keyup', this.handleKeyUp);
            }
            this.props.vm.postIOData('userData', {username: this.props.username});
        }
        componentDidUpdate (prevProps) {
            if (prevProps.username !== this.props.username) {
                this.props.vm.postIOData('userData', {username: this.props.username});
            }

            // Re-request a targets update when the shouldUpdateTargets state changes to true
            // i.e. when the editor transitions out of fullscreen/player only modes
            if (this.props.shouldUpdateTargets && !prevProps.shouldUpdateTargets) {
                this.props.vm.emitTargetsUpdate(false /* Emit the event, but do not trigger project change */);
            }
        }
        componentWillUnmount () {
            this.props.vm.removeListener('targetsUpdate', this.handleTargetsUpdate);
            this.props.vm.removeListener('MONITORS_UPDATE', this.props.onMonitorsUpdate);
            this.props.vm.removeListener('BLOCK_DRAG_UPDATE', this.props.onBlockDragUpdate);
            this.props.vm.removeListener('TURBO_MODE_ON', this.props.onTurboModeOn);
            this.props.vm.removeListener('TURBO_MODE_OFF', this.props.onTurboModeOff);
            this.props.vm.removeListener('PROJECT_RUN_START', this.props.onProjectRunStart);
            this.props.vm.removeListener('PROJECT_RUN_STOP', this.props.onProjectRunStop);
            this.props.vm.removeListener('PROJECT_CHANGED', this.handleProjectChanged);
            this.props.vm.removeListener('RUNTIME_STARTED', this.props.onRuntimeStarted);
            this.props.vm.removeListener('PROJECT_START', this.props.onGreenFlag);
            this.props.vm.removeListener('PERIPHERAL_CONNECTION_LOST_ERROR', this.handlePeripheralConnectionLost);
            this.props.vm.removeListener('MIC_LISTENING', this.props.onMicListeningUpdate);
            this.props.vm.removeListener('EXTENSION_DATA_LOADING', this.props.onExtensionDataLoading);
            this.props.vm.removeListener('PERIPHERAL_REALTIME_CONNECTION_LOST_ERROR', this.handleDeviceRealtimeAlert);
            this.props.vm.removeListener('PERIPHERAL_REALTIME_CONNECT_SUCCESS', this.handleDeviceRealtimeSuccess);
            this.props.vm.removeListener('REQUIRES_FIRMWARE_UPDATE', this.handleRequiresFirmwareUpdate);
            this.props.vm.removeListener('BOARD_COMPATIBILITY', this.handleBoardCompatibility); // OpenBlock / SpotPear
            this.props.vm.removeListener('PROGRAM_MODE_UPDATE', this.handleProgramModeUpdate);
            this.props.vm.removeListener('PERIPHERAL_DISCONNECTED', this.handlePeripheralDisconnected);
            this.props.vm.removeListener('PROJECT_NEWER_THAN_EDITOR', this.props.onShowProjectNewerAlert); // SpotPear
            this.props.vm.removeListener('WIRING_LOADED', this.props.onWiringLoaded); // OpenBlock / SpotPear

            if (this.props.attachKeyboardEvents) {
                document.removeEventListener('keydown', this.handleKeyDown);
                document.removeEventListener('keyup', this.handleKeyUp);
            }
        }
        // A lost connection may be a Scratch extension peripheral (micro:bit etc.) or an OpenBlock device.
        handlePeripheralConnectionLost (data) {
            const device = this.props.deviceData.find(dev => dev.deviceId === data.deviceId);
            if (device) {
                this.props.onShowDeviceAlert(device);
            } else {
                this.props.onShowExtensionAlert(data);
            }
        }
        handleDeviceRealtimeAlert (data) {
            const device = this.props.deviceData.find(dev => dev.deviceId === data.deviceId);
            if (device) {
                this.props.onShowDeviceRealtimeAlert(Object.assign({}, device, {message: data.message}));
                this.props.onSetRealtimeConnection(false);
            }
        }
        handleDeviceRealtimeSuccess (data) {
            const device = this.props.deviceData.find(dev => dev.deviceId === data.deviceId);
            if (device) {
                this.props.onClearDeviceRealtimeAlert(device);
                this.props.onSetRealtimeConnection(true);
            }
        }
        // SpotPear: the VM compared the board firmware version with the expected one and they differ
        handleRequiresFirmwareUpdate () {
            this.props.onSetIsFirmwareUpdateRequired(true);
            this.props.onShowFirmwareUpdateRequiredAlert();
        }
        // OpenBlock / SpotPear: a board that now runs the editor's image (a flash from the editor) withdraws the note
        handleBoardCompatibility (info) {
            if (!firmwareNoteCleared(info)) return;
            this.props.onSetIsFirmwareUpdateRequired(false);
            this.props.onCloseFirmwareUpdateRequiredAlert();
        }
        // OpenBlock: the VM is the source of truth for realtime/upload mode
        handleProgramModeUpdate (data) {
            if (data && data.isRealtimeMode) {
                this.props.onSetRealtimeMode();
            } else {
                this.props.onSetUploadMode();
            }
        }
        handlePeripheralDisconnected () {
            this.props.onClearPeripheralName();
            this.props.onSetRealtimeConnection(false);
        }
        handleProjectChanged () {
            if (this.props.shouldUpdateProjectChanged && !this.props.projectChanged) {
                this.props.onProjectChanged();
            }
        }
        handleTargetsUpdate (data) {
            if (this.props.shouldUpdateTargets) {
                this.props.onTargetsUpdate(data);
            }
        }
        handleKeyDown (e) {
            // Don't capture keys intended for HTML inputs (e.g. project title).
            // The Blockly workspace is rendered as SVG, so SVG-targeted events
            // should always reach the VM for key-sensing — even when a block has
            // Blockly focus — so that game controls are never silently dropped
            // while the user is on the Code tab.
            if (e.target !== document && e.target !== document.body) {
                if (!(e.target instanceof SVGElement)) return;
            }

            const key = (!e.key || e.key === 'Dead') ? e.keyCode : e.key;
            this.props.vm.postIOData('keyboard', {
                key: key,
                isDown: true
            });

            // Prevent space/arrow key from scrolling the page.
            if (e.keyCode === 32 || // 32=space
                (e.keyCode >= 37 && e.keyCode <= 40)) { // 37, 38, 39, 40 are arrows
                e.preventDefault();
            }
        }
        handleKeyUp (e) {
            // Always capture up events,
            // even those that have switched to other targets.
            const key = (!e.key || e.key === 'Dead') ? e.keyCode : e.key;
            this.props.vm.postIOData('keyboard', {
                key: key,
                isDown: false
            });

            // E.g., prevent scroll.
            if (e.target !== document && e.target !== document.body) {
                e.preventDefault();
            }
        }
        render () {
            const {

                attachKeyboardEvents,
                deviceData,
                projectChanged,
                shouldUpdateTargets,
                shouldUpdateProjectChanged,
                onBlockDragUpdate,
                onGreenFlag,
                onKeyDown,
                onKeyUp,
                onMicListeningUpdate,
                onExtensionDataLoading,
                onMonitorsUpdate,
                onTargetsUpdate,
                onProjectChanged,
                onProjectRunStart,
                onProjectRunStop,
                onProjectSaved,
                onRuntimeStarted,
                onTurboModeOff,
                onTurboModeOn,
                onShowExtensionAlert,
                onShowDeviceAlert,
                onShowDeviceRealtimeAlert,
                onClearDeviceRealtimeAlert,
                onSetDeviceData,
                onStartupDeviceSelected, // OpenBlock / SpotPear: ?boardurl=
                onSetRealtimeConnection,
                onSetIsFirmwareUpdateRequired,
                onShowFirmwareUpdateRequiredAlert,
                onCloseFirmwareUpdateRequiredAlert, // OpenBlock / SpotPear
                onShowProjectNewerAlert, // OpenBlock / SpotPear
                onWiringLoaded, // OpenBlock / SpotPear
                onSetRealtimeMode,
                onSetUploadMode,
                onClearPeripheralName,

                ...props
            } = this.props;
            return <WrappedComponent {...props} />;
        }
    }
    VMListener.propTypes = {
        attachKeyboardEvents: PropTypes.bool,
        deviceData: PropTypes.arrayOf(PropTypes.object),
        onBlockDragUpdate: PropTypes.func.isRequired,
        onClearDeviceRealtimeAlert: PropTypes.func.isRequired,
        onExtensionDataLoading: PropTypes.func.isRequired,
        onGreenFlag: PropTypes.func,
        onKeyDown: PropTypes.func,
        onKeyUp: PropTypes.func,
        onMicListeningUpdate: PropTypes.func.isRequired,
        onMonitorsUpdate: PropTypes.func.isRequired,
        onProjectChanged: PropTypes.func.isRequired,
        onProjectRunStart: PropTypes.func.isRequired,
        onProjectRunStop: PropTypes.func.isRequired,
        onProjectSaved: PropTypes.func.isRequired,
        onRuntimeStarted: PropTypes.func.isRequired,
        onSetDeviceData: PropTypes.func.isRequired,
        onStartupDeviceSelected: PropTypes.func, // OpenBlock / SpotPear: ?boardurl=
        onSetIsFirmwareUpdateRequired: PropTypes.func.isRequired,
        onSetRealtimeConnection: PropTypes.func.isRequired,
        onShowDeviceAlert: PropTypes.func.isRequired,
        onShowDeviceRealtimeAlert: PropTypes.func.isRequired,
        onShowExtensionAlert: PropTypes.func.isRequired,
        onShowFirmwareUpdateRequiredAlert: PropTypes.func.isRequired,
        onCloseFirmwareUpdateRequiredAlert: PropTypes.func.isRequired, // OpenBlock / SpotPear
        onShowProjectNewerAlert: PropTypes.func.isRequired, // OpenBlock / SpotPear
        onWiringLoaded: PropTypes.func.isRequired, // OpenBlock / SpotPear
        onSetRealtimeMode: PropTypes.func.isRequired,
        onSetUploadMode: PropTypes.func.isRequired,
        onClearPeripheralName: PropTypes.func.isRequired,
        onTargetsUpdate: PropTypes.func.isRequired,
        onTurboModeOff: PropTypes.func.isRequired,
        onTurboModeOn: PropTypes.func.isRequired,
        projectChanged: PropTypes.bool,
        shouldUpdateTargets: PropTypes.bool,
        shouldUpdateProjectChanged: PropTypes.bool,
        username: PropTypes.string,
        vm: PropTypes.instanceOf(VM).isRequired
    };
    VMListener.defaultProps = {
        attachKeyboardEvents: true,
        deviceData: [],
        onGreenFlag: () => ({})
    };
    const mapStateToProps = (state, ownProps) => ({
        deviceData: state.scratchGui.deviceData ? state.scratchGui.deviceData.deviceData : [],
        projectChanged: state.scratchGui.projectChanged,
        // Do not emit target or project updates in fullscreen or player only mode
        // or when recording sounds (it leads to garbled recordings on low-power machines)
        shouldUpdateTargets: !state.scratchGui.mode.isFullScreen && !state.scratchGui.mode.isPlayerOnly &&
            !state.scratchGui.modals.soundRecorder,
        // Do not update the projectChanged state in fullscreen or player only mode
        shouldUpdateProjectChanged: !state.scratchGui.mode.isFullScreen && !state.scratchGui.mode.isPlayerOnly,
        vm: state.scratchGui.vm,
        username: ownProps.username ?? (
            state.session && state.session.session && state.session.session.user ?
                state.session.session.user.username :
                ''
        )
    });
    const mapDispatchToProps = dispatch => ({
        onTargetsUpdate: data => {
            dispatch(updateTargets(data.targetList, data.editingTarget));
        },
        onMonitorsUpdate: monitorList => {
            dispatch(updateMonitors(monitorList));
        },
        onBlockDragUpdate: areBlocksOverGui => {
            dispatch(updateBlockDrag(areBlocksOverGui));
        },
        onProjectRunStart: () => dispatch(setRunningState(true)),
        onProjectRunStop: () => dispatch(setRunningState(false)),
        onProjectChanged: () => dispatch(setProjectChanged()),
        onProjectSaved: () => dispatch(setProjectUnchanged()),
        onRuntimeStarted: () => dispatch(setStartedState(true)),
        onTurboModeOn: () => dispatch(setTurboState(true)),
        onTurboModeOff: () => dispatch(setTurboState(false)),
        onShowExtensionAlert: data => {
            dispatch(showExtensionAlert(data));
        },
        onShowDeviceAlert: device => dispatch(showDeviceAlert(device)),
        onShowDeviceRealtimeAlert: device => dispatch(showDeviceRealtimeAlert(device)),
        onClearDeviceRealtimeAlert: device => dispatch(clearDeviceRealtimeAlert(device)),
        onSetDeviceData: data => dispatch(setDeviceData(data)),
        onStartupDeviceSelected: id => dispatch(setDeviceId(id)), // OpenBlock / SpotPear: ?boardurl=
        onSetRealtimeConnection: isConnected => dispatch(setRealtimeConnection(isConnected)),
        onSetIsFirmwareUpdateRequired: value => dispatch(setIsFirmwareUpdateRequired(value)),
        onShowFirmwareUpdateRequiredAlert: () => dispatch(showStandardAlert('firmwareUpdateRequired')),
        // OpenBlock / SpotPear: withdrawn once the board runs the editor's image
        onCloseFirmwareUpdateRequiredAlert: () => dispatch(closeAlertWithId('firmwareUpdateRequired')),
        // OpenBlock / SpotPear: saved by a newer editor or for a newer block set (docs/design-project-upgrades.md)
        onShowProjectNewerAlert: () => dispatch(showStandardAlert('projectNewerThanEditor')),
        // OpenBlock / SpotPear: a loaded project brings its wiring diagram, or none (docs/design-wiring.md)
        onWiringLoaded: diagram => dispatch(loadWiring(diagram)),
        onSetRealtimeMode: () => dispatch(setRealtimeMode()),
        onSetUploadMode: () => dispatch(setUploadMode()),
        onClearPeripheralName: () => dispatch(clearConnectionModalPeripheralName()),
        onMicListeningUpdate: listening => {
            dispatch(updateMicIndicator(listening));
        },
        onExtensionDataLoading: loading => {
            if (loading) {
                dispatch(showStandardAlert('loadingExtensionData'));
            } else {
                dispatch(closeAlertWithId('loadingExtensionData'));
            }
        }
    });
    return connect(
        mapStateToProps,
        mapDispatchToProps
    )(VMListener);
};

export default vmListenerHOC;
