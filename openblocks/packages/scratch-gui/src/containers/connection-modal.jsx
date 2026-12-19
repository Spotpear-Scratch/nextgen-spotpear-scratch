import PropTypes from 'prop-types';
import React from 'react';
import bindAll from 'lodash.bindall';
import ConnectionModalComponent, {PHASES} from '../components/connection-modal/connection-modal.jsx';
import VM from '@scratch/scratch-vm';
import analytics from '../lib/analytics';
import extensionData from '../lib/libraries/extensions/index.jsx';
import {connect} from 'react-redux';

import {closeConnectionModal} from '../reducers/modals';
// OpenBlock / SpotPear hardware devices share this modal with Scratch extensions
import {setConnectionModalPeripheralName, setListAll} from '../reducers/connection-modal';
import {isMicroBitUpdateSupported, selectAndUpdateMicroBit} from '../lib/microbit-update';
// OpenBlock / SpotPear: the board flow (docs/design-connect-flow.md)
import {OUTCOMES, flashPercentOf, flashStageOf, outcomeFor, versionColumns, versionVerdict} from '../lib/connect-flow';
import {announceConnected, connectedToastDetail} from '../lib/spotpear-toast';
import {buildDeviceCatalogue} from '../lib/boards/catalogue';
import {checkChosenFiles, imageName, releaseUrl, universalFile} from '../lib/firmware-fallback';
import {alternativeDescriptor, spotpearFirmwareOf} from '../lib/boards/alternative-firmware';
import {canReachBoards} from '../lib/spotpear-browser';
import {
    CONNECT_BY, forgetChoice, needsCable, offersTransportChoice, rememberChoice, rememberedChoice, transportFor,
    usesBluetoothBridge
} from '../lib/connect-transport';
import {selectDevice} from '../lib/boards/select-device';
import {getIsShowingProject, requestNewProject} from '../reducers/project-state';
import SB3Downloader from './sb3-downloader.jsx';

/** How long the dialog waits for the board to answer again after a flash (decision 21). */
const REIDENTIFY_TIMEOUT_MS = 20000;
/** How many flasher log lines the flashing step keeps on screen. */
const FLASH_LOG_LINES = 12;

class ConnectionModal extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleScanning',
            'handleCancel',
            'handleConnected',
            'handleConnecting',
            'handleDisconnect',
            'handleError',
            'handleHelp',
            'handleSendUpdate',
            'handleUpdatePeripheral',
            // OpenBlock / SpotPear: the board flow
            'handleBoardCompatibility',
            'handleChooseFirmwareFiles',
            'handleChooseTransport',
            'handleOtherWay',
            'handleFirmwareFilesBack',
            'handleFlash',
            'handleFlashSpotpear',
            'handleFlashFiles',
            'handleFlashError',
            'handleFlashStdout',
            'handleFlashSuccess',
            'handleOk',
            'handleRetryAfterFlash',
            'handlePeripheralListUpdate',
            'handleScanTimeout',
            'handleSwitchBoard',
            'startIdentify'
        ]);
        // A hardware device (from the device library) takes precedence over a Scratch extension
        const device = props.deviceId ? props.deviceData.find(dev => dev.deviceId === props.deviceId) : null;
        const peripheralExtensionId = device ? device.deviceId : props.extensionId;
        // OpenBlock / SpotPear: a serial board goes through identification and the version dialog
        const boardFlow = !!(device && device.serialportRequired);
        const connected = props.vm.getPeripheralIsConnected(peripheralExtensionId);
        const checker = props.vm.runtime && props.vm.runtime.capabilities;
        // a serial board in a browser without Web Serial, WebUSB or Web Bluetooth: say so (TODO 24)
        const noBrowser = boardFlow && !connected && !canReachBoards();
        // by USB cable or Bluetooth: asked when both routes exist, unless the answer is remembered (decisions 36-37)
        const transportChoice = boardFlow ? this.transportChoiceFor(peripheralExtensionId) : null;
        const askTransport = Boolean(transportChoice && !(transportChoice.remember && transportChoice.last));
        let phase = boardFlow ? PHASES.identifying : PHASES.scanning;
        if (askTransport) phase = PHASES.transport;
        if (noBrowser) phase = PHASES.noBrowser;
        if (connected) phase = PHASES.connected;
        this.state = {
            extension: device || extensionData.find(ext => ext.extensionId === props.extensionId),
            isDevice: !!device,
            boardFlow,
            peripheralExtensionId,
            phase,
            transportChoice,
            // what the person answered (lib/connect-transport.js CONNECT_BY), or null: the browser decides
            connectBy: transportChoice && !askTransport ? transportChoice.last : null,
            peripheralId: null,
            peripheralName: null,
            errorMessage: null,
            compatibility: connected && checker ? checker.compatibility : null,
            flashLines: [],
            flashPercent: 0,
            flashStage: 0,
            // a board switch in progress: `{target, stage: 'project' | 'device', armed}` (see componentDidUpdate)
            switching: null
        };
        this.reidentifyTimer = null;
        // a connect the dialog made: on PERIPHERAL_CONNECTED it closes and the toast says so (decisions 14, 20)
        this.toastPending = false;
        // what the connect in flight is about: the verdict that led to it (the toast and the status name use it; a
        // list update or a later verdict may not have reached the state yet)
        this.connecting = null;
        this.pendingCompatibility = null;
        // the board's verdict arrived during this flash (the link sends it with, or before, the success)
        this.verdictSeen = false;
    }
    componentDidMount () {
        this.props.vm.on('PERIPHERAL_CONNECTED', this.handleConnected);
        this.props.vm.on('PERIPHERAL_REQUEST_ERROR', this.handleError);
        if (this.state.boardFlow) {
            this.props.vm.on('BOARD_COMPATIBILITY', this.handleBoardCompatibility);
            this.props.vm.on('PERIPHERAL_LIST_UPDATE', this.handlePeripheralListUpdate);
            this.props.vm.on('PERIPHERAL_SCAN_TIMEOUT', this.handleScanTimeout);
            this.props.vm.on('PERIPHERAL_UPLOAD_STDOUT', this.handleFlashStdout);
            this.props.vm.on('PERIPHERAL_UPLOAD_ERROR', this.handleFlashError);
            this.props.vm.on('PERIPHERAL_UPLOAD_SUCCESS', this.handleFlashSuccess);
            if (this.state.phase === PHASES.identifying) this.startIdentify();
        }
    }
    componentDidUpdate () {
        const {switching} = this.state;
        if (!switching) return;
        if (switching.stage === 'project') {
            // The blank project replaces the current one asynchronously and clears the device on the way; the
            // request first leaves the "showing" state, and once the editor shows a project again it is the new one.
            if (!getIsShowingProject(this.props.loadingState)) {
                if (!switching.armed) this.setState({switching: Object.assign({}, switching, {armed: true})});
                return;
            }
            if (!switching.armed) return;
            this.setState({switching: Object.assign({}, switching, {stage: 'device'})});
            selectDevice(this.props.vm, switching.target).then(loaded => {
                if (!loaded) {
                    this.setState({
                        phase: PHASES.error,
                        errorMessage: 'Could not load the board profile',
                        switching: null
                    });
                }
            });
            return;
        }
        if (switching.stage === 'device' && this.props.deviceId === switching.target.deviceId) {
            // The profile is selected: the dialog starts over for it, on the port it already holds.
            this.setState({
                extension: switching.target,
                isDevice: true,
                boardFlow: true,
                peripheralExtensionId: switching.target.deviceId,
                peripheralId: null,
                peripheralName: null,
                compatibility: null,
                transportChoice: this.transportChoiceFor(switching.target.deviceId),
                switching: null
            }, () => this.startIdentify());
        }
    }
    componentWillUnmount () {
        this.props.vm.removeListener('PERIPHERAL_CONNECTED', this.handleConnected);
        this.props.vm.removeListener('PERIPHERAL_REQUEST_ERROR', this.handleError);
        if (this.state.boardFlow) {
            this.props.vm.removeListener('BOARD_COMPATIBILITY', this.handleBoardCompatibility);
            this.props.vm.removeListener('PERIPHERAL_LIST_UPDATE', this.handlePeripheralListUpdate);
            this.props.vm.removeListener('PERIPHERAL_SCAN_TIMEOUT', this.handleScanTimeout);
            this.props.vm.removeListener('PERIPHERAL_UPLOAD_STDOUT', this.handleFlashStdout);
            this.props.vm.removeListener('PERIPHERAL_UPLOAD_ERROR', this.handleFlashError);
            this.props.vm.removeListener('PERIPHERAL_UPLOAD_SUCCESS', this.handleFlashSuccess);
        }
        this.clearReidentifyTimer();
    }
    // ---- OpenBlock / SpotPear: the board flow -------------------------------------------------------------
    clearReidentifyTimer () {
        if (this.reidentifyTimer) {
            clearTimeout(this.reidentifyTimer);
            this.reidentifyTimer = null;
        }
    }
    /** The selected board's profile (the registry entry behind the device). */
    selectedBoard () {
        const boards = this.props.vm.runtime && this.props.vm.runtime.boards;
        return boards && boards.get ? boards.get(this.state.peripheralExtensionId) : null;
    }
    /**
     * Whether the dialog asks how a board is connected, and what it knows from last time.
     * @param {string} deviceId - the selected device
     * @returns {?{last: ?string, remember: boolean, bluetoothReach: string}} null when there is nothing to ask
     */
    transportChoiceFor (deviceId) {
        const boards = this.props.vm.runtime && this.props.vm.runtime.boards;
        const board = boards && boards.get ? boards.get(deviceId) : null;
        const manifest = board ? board.manifest : null;
        const bridge = usesBluetoothBridge();
        if (!offersTransportChoice(manifest, {bridge})) return null;
        const direct = (manifest.features || []).includes('ble-direct');
        let bluetoothReach = 'bridge';
        if (direct) bluetoothReach = bridge ? 'both' : 'direct';
        return Object.assign({bluetoothReach}, rememberedChoice(manifest.id));
    }
    /** The device catalogue (the library's list, or a fresh one when the library was never opened). */
    catalogue () {
        return this.props.deviceData && this.props.deviceData.length ?
            this.props.deviceData : buildDeviceCatalogue(this.props.vm);
    }
    /**
     * The catalogue entry of a board id, when this editor has a profile for it.
     * @param {string} boardId - a manifest id
     * @returns {?object} the entry
     */
    findBoard (boardId) {
        return this.catalogue().find(entry => entry.boardId === boardId) || null;
    }
    /**
     * Scan the port and identify what answers; the verdict picks the next step.
     * @param {object} [options] - `{reusePort}`: the port the last session used, no chooser (decision 21)
     * @param {?string} [connectBy] - by cable or Bluetooth (CONNECT_BY); the person's answer when not given
     */
    startIdentify (options, connectBy = this.state.connectBy) {
        this.setState({phase: PHASES.identifying, compatibility: null, errorMessage: null, connectBy});
        this.props.vm.scanForPeripheral(this.state.peripheralExtensionId, this.props.isListAll,
            Object.assign({}, options, {transport: transportFor(connectBy)}));
    }
    /**
     * The transport step's answer: remember it for the board and look for the board that way. The click is the
     * user gesture the browser's port list needs.
     * @param {string} connectBy - CONNECT_BY
     * @param {boolean} remember - connect this way next time without asking
     */
    handleChooseTransport (connectBy, remember) {
        const board = this.selectedBoard();
        if (board) rememberChoice(board.manifest.id, connectBy, remember);
        this.setState(state => ({
            transportChoice: Object.assign({}, state.transportChoice, {last: connectBy, remember})
        }));
        this.startIdentify(null, connectBy);
    }
    /** Over Bluetooth: use the cable instead; by cable: ask again how the board is connected. */
    handleOtherWay () {
        if (this.state.connectBy === CONNECT_BY.bluetooth) {
            const {remember} = this.state.transportChoice || {remember: false};
            this.handleChooseTransport(CONNECT_BY.cable, remember);
            return;
        }
        try {
            this.props.vm.disconnectPeripheral(this.state.peripheralExtensionId);
        } catch (e) {
            // the port may already be closed
        }
        const board = this.selectedBoard();
        if (board) forgetChoice(board.manifest.id);
        this.setState(state => ({
            phase: PHASES.transport,
            compatibility: null,
            transportChoice: Object.assign({}, state.transportChoice, {remember: false})
        }));
    }
    /** Try again after a board that did not come back: scan the port it had, without asking Chrome again. */
    handleRetryAfterFlash () {
        this.startIdentify({reusePort: true});
    }
    /**
     * Connect to the identified board; the dialog closes once connected and the toast announces it.
     * @param {boolean} [keepStep] - stay on the current step while connecting (an automatic connect)
     * @param {?number} [verdictPeripheralId] - the verdict's peripheral id: the list update that names it may not be
     * applied to the state yet (it comes in the same tick as the verdict)
     */
    connectBoard (keepStep, verdictPeripheralId) {
        this.toastPending = true;
        this.connecting = {compatibility: this.pendingCompatibility || this.state.compatibility};
        this.pendingCompatibility = null;
        if (keepStep) {
            const id = this.state.peripheralExtensionId;
            const peripheralId = verdictPeripheralId || this.state.peripheralId;
            if (this.state.isDevice && this.props.isRealtimeMode === false) {
                this.props.vm.connectPeripheral(id, peripheralId, parseInt(this.props.baudrate, 10));
            } else {
                this.props.vm.connectPeripheral(id, peripheralId);
            }
            return;
        }
        this.handleConnecting(this.state.peripheralId, this.state.peripheralName);
    }
    handlePeripheralListUpdate (list) {
        const found = Object.keys(list || {}).map(id => list[id]);
        if (found.length) this.setState({peripheralId: found[0].peripheralId, peripheralName: found[0].name});
    }
    handleScanTimeout () {
        if (this.state.phase !== PHASES.identifying) return;
        this.setState({phase: PHASES.error, errorMessage: 'No board answered on the port'});
    }
    handleBoardCompatibility (info) {
        if (!info || (info.deviceId && info.deviceId !== this.state.peripheralExtensionId)) return;
        // A verdict is only acted on while the dialog is identifying (a scan, or the check after a flash).
        const {phase} = this.state;
        const afterFlash = phase === PHASES.flashing || phase === PHASES.reconnecting || phase === PHASES.notBack;
        if (phase !== PHASES.identifying && !afterFlash) return;
        if (this.toastPending) return; // a connect is in flight: its verdict stands
        if (afterFlash) this.verdictSeen = true;
        this.clearReidentifyTimer();
        const board = this.selectedBoard();
        const selectedBoardId = board ? board.manifest.id : null;
        const outcome = outcomeFor(info, selectedBoardId, boardId => this.findBoard(boardId));
        if (outcome === OUTCOMES.error) {
            this.setState({compatibility: info, phase: PHASES.error, errorMessage: info.reason || null});
            return;
        }
        const verdict = outcome === OUTCOMES.version ? versionVerdict(info) : null;
        if (verdict && verdict.autoConnect) {
            // Up to date (decision 14), or just installed (decision 20): connect without asking.
            this.setState({compatibility: info, phase: afterFlash ? PHASES.reconnecting : PHASES.identifying});
            this.pendingCompatibility = info;
            this.connectBoard(true, info.peripheralId);
            return;
        }
        this.setState({compatibility: info, phase: PHASES[outcome]});
    }
    /** Use as it is (the version step): connect to the board as it is. */
    handleOk () {
        this.connectBoard(false);
    }
    /** Update board / Install / Reflash: the selected profile's image, progress in the dialog. */
    handleFlash () {
        this.verdictSeen = false;
        this.setState({phase: PHASES.flashing, flashLines: [], flashPercent: 0, flashStage: 0});
        this.props.vm.uploadFirmwareToPeripheral(this.state.peripheralExtensionId);
    }
    /** The SpotPear micro:bit firmware instead of the board's own (`firmware.alternatives`), the same way. */
    handleFlashSpotpear () {
        const board = this.selectedBoard();
        const alternative = spotpearFirmwareOf(board);
        if (!alternative) return;
        this.verdictSeen = false;
        this.setState({phase: PHASES.flashing, flashLines: [], flashPercent: 0, flashStage: 0});
        this.props.vm.uploadFirmwareToPeripheral(this.state.peripheralExtensionId, null,
            alternativeDescriptor(board, alternative));
    }
    /**
     * The flash fallback: check the firmware files the user chose (the file input's change) against the manifest.
     * @param event
     */
    handleChooseFirmwareFiles (event) {
        const files = Array.from(event.target.files || []);
        event.target.value = ''; // choosing the same files again still fires a change
        const board = this.selectedBoard();
        const firmware = board ? board.manifest.firmware : null;
        if (!firmware || !files.length) return;
        return checkChosenFiles(firmware, files).then(fileCheck => {
            if (this.state.phase !== PHASES.flashFailed) return;
            this.setState({phase: PHASES.filesReady, fileCheck});
        });
    }
    handleFirmwareFilesBack () {
        this.setState({phase: PHASES.flashFailed, fileCheck: null});
    }
    /** Flash the chosen files (checked again against the manifest by device-link while flashing). */
    handleFlashFiles () {
        const {fileCheck} = this.state;
        if (!fileCheck || !fileCheck.ready) return;
        this.verdictSeen = false;
        this.setState({phase: PHASES.flashing, flashLines: [], flashPercent: 0, flashStage: 0});
        this.props.vm.uploadFirmwareToPeripheral(this.state.peripheralExtensionId, fileCheck.files);
    }
    handleFlashStdout (data) {
        if (this.state.phase !== PHASES.flashing) return;
        // the upload console event carries `{message}` (the link's uploadStdout notification)
        const text = data && typeof data === 'object' ? data.message : data;
        const lines = String(text || '').split(/\r?\n/)
            .filter(line => line.length);
        if (!lines.length) return;
        const percents = lines.map(flashPercentOf).filter(value => value !== null);
        const percent = percents.length ? percents[percents.length - 1] : null;
        const stages = lines.map(flashStageOf).filter(value => value !== null);
        const stage = Math.max(-1, ...stages);
        this.setState(state => ({
            flashLines: state.flashLines.concat(lines).slice(-FLASH_LOG_LINES),
            flashPercent: percent === null ? state.flashPercent : percent,
            flashStage: Math.max(state.flashStage, stage)
        }));
    }
    handleFlashError (data) {
        if (this.state.phase !== PHASES.flashing) return;
        if (data && ['download', 'integrity', 'usb'].includes(data.kind)) {
            // Offer the release's files (the flash fallback). `usb`: the board's interface chip refused, the
            // file can still be copied onto the board's drive.
            this.setState({phase: PHASES.flashFailed, flashFailure: data, fileCheck: null});
            return;
        }
        if (data && ['chip', 'flashSize'].includes(data.kind) && data.board) {
            // The flasher refused the board before writing: the firmware is not for it, so trying again cannot help.
            this.setState({phase: PHASES.flashRefused, flashFailure: data});
            return;
        }
        this.setState({phase: PHASES.error, errorMessage: (data && data.message) || 'the flash failed'});
    }
    handleFlashSuccess () {
        // The link identifies the board again after a flash and sends that verdict in the same tick as this success,
        // so React has not applied the verdict's phase yet: decide on the state the update will see, not on
        // `this.state` (TODO 106). Installed: say so and reconnect (decision 20).
        this.setState(state => (state.phase === PHASES.flashing ? {phase: PHASES.reconnecting} : null));
        if (this.verdictSeen) return;
        this.clearReidentifyTimer();
        this.reidentifyTimer = setTimeout(() => {
            this.reidentifyTimer = null;
            // not back in time: the board is fine, say what to do (decision 21)
            if (this.state.phase === PHASES.reconnecting) this.setState({phase: PHASES.notBack});
        }, REIDENTIFY_TIMEOUT_MS);
    }
    /** The board on the cable is another known profile: a blank project under it, then identify again. */
    handleSwitchBoard () {
        const target = this.state.compatibility ? this.findBoard(this.state.compatibility.boardId) : null;
        if (!target) return;
        try {
            this.props.vm.disconnectPeripheral(this.state.peripheralExtensionId);
        } catch (e) {
            // the port may already be closed
        }
        this.setState({
            phase: PHASES.identifying,
            compatibility: null,
            switching: {target, stage: 'project', armed: false}
        });
        this.props.onRequestNewProject();
    }
    /** Whether the workspace holds any block (a project worth a replace warning). */
    projectHasBlocks () {
        const targets = (this.props.vm.runtime && this.props.vm.runtime.targets) || [];
        return targets.some(target => target.blocks && Object.keys(target.blocks._blocks || {}).length > 0);
    }
    handleScanning () {
        if (this.state.boardFlow) {
            this.startIdentify();
            return;
        }
        this.setState({
            phase: PHASES.scanning
        });
    }
    handleConnecting (peripheralId, peripheralName) {
        if (this.state.isDevice && this.props.isRealtimeMode === false) {
            // OpenBlock upload mode: the serial link is opened at the console baudrate
            this.props.vm.connectPeripheral(this.state.peripheralExtensionId, peripheralId,
                parseInt(this.props.baudrate, 10));
        } else {
            this.props.vm.connectPeripheral(this.state.peripheralExtensionId, peripheralId);
        }
        this.setState({
            phase: PHASES.connecting,
            peripheralName: peripheralName || null
        });
        analytics.event({
            category: this.state.isDevice ? 'devices' : 'extensions',
            action: 'connecting',
            label: this.state.peripheralExtensionId
        });
    }
    handleDisconnect () {
        try {
            this.props.vm.disconnectPeripheral(this.state.peripheralExtensionId);
        } finally {
            this.props.onCancel();
        }
    }
    handleCancel () {
        try {
            // If we're not connected to a peripheral, close the websocket so we stop scanning.
            if (!this.props.vm.getPeripheralIsConnected(this.state.peripheralExtensionId)) {
                this.props.vm.disconnectPeripheral(this.state.peripheralExtensionId);
            }
        } finally {
            // Close the modal.
            this.props.onCancel();
        }
    }
    handleError (err) {
        if (this.state.isDevice) {
            // Devices talk over Web Serial directly: errors are real errors, not "Scratch Link missing"
            this.setState({
                phase: PHASES.error,
                errorMessage: err && err.message ? err.message : null
            });
            analytics.event({
                category: 'devices',
                action: 'connecting error',
                label: this.state.peripheralExtensionId
            });
            return;
        }
        // Assume errors that come in during scanning phase are the result of not
        // having scratch-link installed.
        if (this.state.phase === PHASES.scanning || this.state.phase === PHASES.unavailable) {
            this.setState({
                phase: PHASES.unavailable
            });
        } else {
            this.setState({
                phase: PHASES.error
            });
            analytics.event({
                category: 'extensions',
                action: 'connecting error',
                label: this.props.extensionId
            });
        }
    }
    handleConnected () {
        if (this.state.boardFlow && this.toastPending) {
            // A connect the dialog made: close and let the toast say it (decisions 14, 20).
            this.toastPending = false;
            this.clearReidentifyTimer();
            const compatibility = (this.connecting && this.connecting.compatibility) || this.state.compatibility;
            this.connecting = null;
            // The verdict that led to this connect names the board as it is now; the name in the state may
            // still be the one from before an install (its update comes in the same tick as the verdict).
            this.props.onConnected((compatibility && compatibility.name) || this.state.peripheralName ||
                (this.state.extension && this.state.extension.name));
            announceConnected(connectedToastDetail({
                boardName: this.state.extension && this.state.extension.name,
                compatibility,
                verdict: versionVerdict(compatibility)
            }));
            this.props.onCancel();
            return;
        }
        this.setState({
            phase: PHASES.connected
        });
        if (this.state.isDevice) {
            this.props.onConnected(this.state.peripheralName);
        }
        analytics.event({
            category: this.state.isDevice ? 'devices' : 'extensions',
            action: 'connected',
            label: this.state.peripheralExtensionId
        });
    }
    handleHelp () {
        window.open(this.state.extension.helpLink, '_blank');
        analytics.event({
            category: 'extensions',
            action: 'help',
            label: this.props.extensionId
        });
    }
    handleUpdatePeripheral () {
        this.setState({
            phase: PHASES.updatePeripheral
        });
        analytics.event({
            category: 'extensions',
            action: 'enter peripheral update flow',
            label: this.props.extensionId
        });
    }
    /**
     * Handle sending an update to the peripheral.
     * @param {function(number): void} [progressCallback] Optional callback for progress updates in the range of [0..1].
     * @returns {Promise} Resolves when the update is complete.
     */
    handleSendUpdate (progressCallback) {
        analytics.event({
            category: 'extensions',
            action: 'send update to peripheral',
            label: this.props.extensionId
        });

        // TODO: get this functionality from the extension
        return selectAndUpdateMicroBit(progressCallback);
    }
    render () {
        const canUpdatePeripheral = (this.props.extensionId === 'microbit') && isMicroBitUpdateSupported();
        const isSerialport = !!(this.state.isDevice && this.state.extension && this.state.extension.serialportRequired);
        // OpenBlock / SpotPear: what the board steps show
        const board = this.selectedBoard();
        const manifestFirmware = board ? board.manifest.firmware || null : null;
        const {compatibility} = this.state;
        // a board reached straight over Bluetooth cannot be flashed: that needs the cable (decision 39)
        const cableNeeded = Boolean(compatibility && needsCable(compatibility.connection));
        const extensionName = this.state.extension && this.state.extension.name;
        const columns = versionColumns(compatibility, manifestFirmware, extensionName);
        const switchTarget = compatibility && compatibility.boardId ? this.findBoard(compatibility.boardId) : null;
        const failure = this.state.flashFailure;
        // a board on its maker's own MicroPython (the micro:bit): what is installed is MicroPython, not ours
        const stock = Boolean(board && board.manifest.connection.probe &&
            board.manifest.connection.probe.identity === 'uname');
        const flashFailure = failure ? {
            kind: failure.kind,
            message: failure.message,
            touched: Boolean(failure.touched),
            universal: universalFile(manifestFirmware, board ? board.baseUrl : null),
            imageName: imageName(failure.url),
            imageNames: manifestFirmware ? manifestFirmware.images.map(image => imageName(image.url)) : [],
            releaseHref: releaseUrl(manifestFirmware),
            releaseTag: manifestFirmware ? manifestFirmware.release || null : null,
            // a refusal (`chip`, `flashSize`): what the board has and what the firmware needs
            board: failure.board || null,
            firmware: failure.firmware || null
        } : null;
        return (
            <SB3Downloader>{((_className, downloadProject) => (
                <ConnectionModalComponent
                    canFlash={Boolean(manifestFirmware) && !cableNeeded}
                    connectBy={this.state.connectBy}
                    needsCable={cableNeeded}
                    transportChoice={this.state.transportChoice}
                    onChooseTransport={this.handleChooseTransport}
                    onOtherWay={this.state.transportChoice ? this.handleOtherWay : null}
                    stock={stock}
                    columns={columns}
                    compatibility={compatibility}
                    flashLines={this.state.flashLines}
                    flashPercent={this.state.flashPercent}
                    flashStage={this.state.flashStage}
                    notBackSeconds={REIDENTIFY_TIMEOUT_MS / 1000}
                    onRetryAfterFlash={this.handleRetryAfterFlash}
                    fileCheck={this.state.fileCheck}
                    flashFailure={flashFailure}
                    onChooseFirmwareFiles={this.handleChooseFirmwareFiles}
                    onFirmwareFilesBack={this.handleFirmwareFilesBack}
                    onFlashFiles={this.handleFlashFiles}
                    projectChanged={this.props.projectChanged}
                    projectHasBlocks={this.projectHasBlocks()}
                    switchTarget={switchTarget}
                    switchingTo={this.state.switching ? this.state.switching.target.name : null}
                    versionVerdict={versionVerdict(compatibility)}
                    onFlash={this.handleFlash}
                    spotpearFirmware={spotpearFirmwareOf(board)}
                    onFlashSpotpear={this.handleFlashSpotpear}
                    onOk={this.handleOk}
                    onSaveProject={downloadProject}
                    onSwitchBoard={this.handleSwitchBoard}
                    connectingMessage={this.state.extension && this.state.extension.connectingMessage}
                    connectionIconURL={this.state.extension && this.state.extension.connectionIconURL}
                    connectionSmallIconURL={this.state.extension && this.state.extension.connectionSmallIconURL}
                    connectionTipIconURL={this.state.extension && this.state.extension.connectionTipIconURL}
                    extensionId={this.state.peripheralExtensionId}
                    errorMessage={this.state.errorMessage}
                    isSerialport={isSerialport}
                    isListAll={this.props.isListAll}
                    name={this.state.extension && this.state.extension.name}
                    phase={this.state.phase}
                    prescanMessage={this.state.extension && this.state.extension.prescanMessage}
                    scanBeginMessage={this.state.extension && this.state.extension.scanBeginMessage}
                    title={this.state.peripheralExtensionId}
                    useAutoScan={this.state.extension && this.state.extension.useAutoScan}
                    useExternalPeripheralList={this.props.useExternalPeripheralList}
                    vm={this.props.vm}
                    onClickListAll={this.props.onClickListAll}
                    onCancel={this.handleCancel}
                    onConnected={this.handleConnected}
                    onConnecting={this.handleConnecting}
                    onDisconnect={this.handleDisconnect}
                    onHelp={this.handleHelp}
                    onScanning={this.handleScanning}
                    onSendPeripheralUpdate={canUpdatePeripheral ? this.handleSendUpdate : null}
                    onUpdatePeripheral={canUpdatePeripheral ? this.handleUpdatePeripheral : null}
                />
            ))}</SB3Downloader>
        );
    }
}

ConnectionModal.propTypes = {
    baudrate: PropTypes.string,
    deviceData: PropTypes.arrayOf(PropTypes.object),
    deviceId: PropTypes.string,
    extensionId: PropTypes.string,
    isListAll: PropTypes.bool,
    isRealtimeMode: PropTypes.bool,
    onCancel: PropTypes.func.isRequired,
    onClickListAll: PropTypes.func,
    onConnected: PropTypes.func,
    loadingState: PropTypes.string,
    onRequestNewProject: PropTypes.func,
    projectChanged: PropTypes.bool,
    useExternalPeripheralList: PropTypes.bool,
    vm: PropTypes.instanceOf(VM).isRequired
};

const mapStateToProps = state => ({
    extensionId: state.scratchGui.connectionModal.extensionId,
    projectChanged: state.scratchGui.projectChanged,
    loadingState: state.scratchGui.projectState.loadingState,
    // OpenBlock / SpotPear
    baudrate: state.scratchGui.hardwareConsole?.baudrate ?? '115200',
    deviceData: state.scratchGui.deviceData?.deviceData ?? [],
    deviceId: state.scratchGui.device?.deviceId ?? null,
    isListAll: state.scratchGui.connectionModal.isListAll ?? false,
    isRealtimeMode: state.scratchGui.programMode?.isRealtimeMode ?? true
});

const mapDispatchToProps = dispatch => ({
    onCancel: () => {
        dispatch(closeConnectionModal());
    },
    onConnected: peripheralName => dispatch(setConnectionModalPeripheralName(peripheralName)),
    onClickListAll: e => dispatch(setListAll(e.target.checked)),
    // OpenBlock / SpotPear: the board switch
    onRequestNewProject: () => dispatch(requestNewProject(false))
});

export default connect(
    mapStateToProps,
    mapDispatchToProps
)(ConnectionModal);
