import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import keyMirror from 'keymirror';

import Box from '../box/box.jsx';
import Modal from '../../containers/modal.jsx';

import ScanningStep from '../../containers/scanning-step.jsx';
import AutoScanningStep from '../../containers/auto-scanning-step.jsx';
import ConnectingStep from './connecting-step.jsx';
import ConnectedStep from './connected-step.jsx';
import ErrorStep from './error-step.jsx';
import UnavailableStep from './unavailable-step.jsx';
import UpdatePeripheralStep from './update-peripheral-step.jsx';
import {
    FilesReadyStep, FlashFailedStep, FlashingStep, FlashRefusedStep, HexInstallFailedStep, IdentifyStep,
    InBootloaderStep, NoBrowserStep, NotBackStep, ReconnectingStep, SwitchBoardStep, TransportStep, UnknownBoardStep,
    UnknownSoftwareStep, VersionStep
} from './board-steps.jsx';

import styles from './connection-modal.css';

const PHASES = keyMirror({
    scanning: null,
    connecting: null,
    connected: null,
    error: null,
    unavailable: null,
    updatePeripheral: null,
    // OpenBlock / SpotPear: the board flow (docs/design-connect-flow.md, board-steps.jsx)
    transport: null, // by USB cable or Bluetooth (decisions 35-39)
    identifying: null,
    unknownSoftware: null,
    inBootloader: null,
    unknownBoard: null,
    switchBoard: null,
    version: null,
    flashing: null,
    reconnecting: null, // installed; the board restarts and the editor reconnects (decision 20)
    notBack: null, //  ... it did not come back in time (decision 21)
    flashFailed: null, // the flash fallback: an image could not be downloaded or did not match
    flashRefused: null, // the flasher refused the board: another chip, or too little flash memory
    filesReady: null, //  ... the files the user chose, checked
    noBrowser: null // this browser cannot reach boards (TODO 24)
});

const ConnectionModalComponent = props => {
    // ScanningStep allows the user to choose a peripheral from a list.
    // AutoScanningStep connects to the first peripheral found.
    // Also, AutoScanningStep adds "prescan" and "pressbutton" phases before the actual scan.
    // When useExternalPeripheralList is true, force the use of AutoScanningStep:
    // - We want to automatically connect to the first peripheral "found" since it's actually the one selected by the
    //   user from the external list.
    // - We want to show the "prescan" phase to inform the user before the external list appears.
    // - The "pressbutton" phase doesn't hurt: it might be hidden behind the external list (especially with Android
    //   CDM) or it might help the user to keep the peripheral device awake.
    // TODO: does forcing AutoScanningStep mean we can eliminate the `USER_PICKED_PERIPHERAL` message?
    const ScanningStepContainer = (
        (props.useAutoScan || props.useExternalPeripheralList) ?
            AutoScanningStep :
            ScanningStep
    );
    return (<Modal
        className={classNames(styles.modalContent, {[styles.modalContentBoard]: props.isSerialport})}
        contentLabel={props.name}
        headerClassName={styles.header}
        headerImage={props.connectionSmallIconURL}
        id="connectionModal"
        onHelp={props.onHelp}
        onRequestClose={props.onCancel}
    >
        <Box className={styles.body}>
            {props.phase === PHASES.scanning && <ScanningStepContainer {...props} />}
            {props.phase === PHASES.connecting && <ConnectingStep {...props} />}
            {props.phase === PHASES.connected && (
                <ConnectedStep
                    {...props}
                    columns={props.compatibility ? props.columns : null}
                    connection={props.compatibility ? props.compatibility.connection : null}
                    features={props.compatibility ? props.compatibility.features : null}
                />
            )}
            {props.phase === PHASES.error && <ErrorStep {...props} />}
            {props.phase === PHASES.unavailable && <UnavailableStep {...props} />}
            {props.phase === PHASES.updatePeripheral && <UpdatePeripheralStep {...props} />}
            {props.phase === PHASES.transport && (
                <TransportStep
                    bluetoothReach={props.transportChoice.bluetoothReach}
                    boardName={props.name}
                    last={props.transportChoice.last}
                    remember={props.transportChoice.remember}
                    onCancel={props.onCancel}
                    onChoose={props.onChooseTransport}
                />
            )}
            {props.phase === PHASES.identifying && (
                <IdentifyStep
                    connectBy={props.connectBy}
                    switchingTo={props.switchingTo}
                    onCancel={props.onCancel}
                    onOtherWay={props.onOtherWay}
                    onRetry={props.onScanning}
                />
            )}
            {props.phase === PHASES.unknownSoftware && (
                <UnknownSoftwareStep
                    canFlash={props.canFlash}
                    stock={props.stock}
                    compatibility={props.compatibility}
                    detail={props.compatibility ? props.compatibility.reason : null}
                    editor={props.columns.editor}
                    spotpearFirmware={props.spotpearFirmware}
                    onCancel={props.onCancel}
                    onFlash={props.onFlash}
                    onFlashSpotpear={props.onFlashSpotpear}
                />
            )}
            {props.phase === PHASES.inBootloader && (
                <InBootloaderStep
                    boardName={props.name}
                    canFlash={props.canFlash}
                    onCancel={props.onCancel}
                    onFlash={props.onFlash}
                    onRetry={props.onScanning}
                />
            )}
            {props.phase === PHASES.unknownBoard && (
                <UnknownBoardStep
                    compatibility={props.compatibility}
                    onCancel={props.onCancel}
                />
            )}
            {props.phase === PHASES.switchBoard && (
                <SwitchBoardStep
                    // a board with our firmware is not reflashed with another maker's MicroPython
                    canFlash={props.canFlash && !props.stock}
                    compatibility={props.compatibility}
                    editor={props.columns.editor}
                    needsCable={props.needsCable}
                    projectChanged={props.projectChanged}
                    projectHasBlocks={props.projectHasBlocks}
                    selectedName={props.name}
                    target={props.switchTarget}
                    onCancel={props.onCancel}
                    onFlash={props.onFlash}
                    onSaveProject={props.onSaveProject}
                    onSwitchBoard={props.onSwitchBoard}
                />
            )}
            {props.phase === PHASES.version && (
                <VersionStep
                    canFlash={props.canFlash}
                    columns={props.columns}
                    compatibility={props.compatibility}
                    needsCable={props.needsCable}
                    verdict={props.versionVerdict}
                    onCancel={props.onCancel}
                    onFlash={props.onFlash}
                    onOk={props.onOk}
                />
            )}
            {props.phase === PHASES.flashing && (
                <FlashingStep
                    stock={props.stock}
                    lines={props.flashLines}
                    percent={props.flashPercent}
                    stage={props.flashStage}
                    version={props.columns.editor.api}
                />
            )}
            {props.phase === PHASES.reconnecting && (
                <ReconnectingStep
                    stock={props.stock}
                    version={props.columns.editor.api}
                    onCancel={props.onCancel}
                />
            )}
            {props.phase === PHASES.notBack && (
                <NotBackStep
                    seconds={props.notBackSeconds}
                    onCancel={props.onCancel}
                    onRetry={props.onRetryAfterFlash}
                />
            )}
            {props.phase === PHASES.flashFailed && props.flashFailure.universal && (
                <HexInstallFailedStep
                    file={props.flashFailure.universal}
                    imageName={props.flashFailure.imageName}
                    kind={props.flashFailure.kind}
                    message={props.flashFailure.message}
                    releaseHref={props.flashFailure.releaseHref}
                    releaseTag={props.flashFailure.releaseTag}
                    touched={props.flashFailure.touched}
                    onCancel={props.onCancel}
                    onRetry={props.onFlash}
                />
            )}
            {props.phase === PHASES.flashFailed && !props.flashFailure.universal && (
                <FlashFailedStep
                    imageName={props.flashFailure.imageName}
                    imageNames={props.flashFailure.imageNames}
                    kind={props.flashFailure.kind}
                    message={props.flashFailure.message}
                    releaseHref={props.flashFailure.releaseHref}
                    releaseTag={props.flashFailure.releaseTag}
                    onCancel={props.onCancel}
                    onChooseFiles={props.onChooseFirmwareFiles}
                    onRetry={props.onFlash}
                />
            )}
            {props.phase === PHASES.flashRefused && (
                <FlashRefusedStep
                    board={props.flashFailure.board}
                    boardName={props.name}
                    firmware={props.flashFailure.firmware}
                    kind={props.flashFailure.kind}
                    onCancel={props.onCancel}
                />
            )}
            {props.phase === PHASES.noBrowser && <NoBrowserStep onCancel={props.onCancel} />}
            {props.phase === PHASES.filesReady && (
                <FilesReadyStep
                    boardName={props.name}
                    ready={props.fileCheck.ready}
                    rows={props.fileCheck.rows}
                    version={props.columns.editor.image}
                    onBack={props.onFirmwareFilesBack}
                    onFlash={props.onFlashFiles}
                />
            )}
        </Box>
    </Modal>);
};

ConnectionModalComponent.propTypes = {
    // OpenBlock / SpotPear: the board flow
    canFlash: PropTypes.bool,
    connectBy: PropTypes.oneOf(['cable', 'bluetooth']),
    needsCable: PropTypes.bool,
    onChooseTransport: PropTypes.func,
    onOtherWay: PropTypes.func,
    transportChoice: PropTypes.shape({
        bluetoothReach: PropTypes.oneOf(['direct', 'bridge', 'both']),
        last: PropTypes.oneOf(['cable', 'bluetooth']),
        remember: PropTypes.bool
    }),
    stock: PropTypes.bool,
    columns: PropTypes.object,
    compatibility: PropTypes.object,
    flashLines: PropTypes.arrayOf(PropTypes.string),
    flashPercent: PropTypes.number,
    flashStage: PropTypes.number,
    notBackSeconds: PropTypes.number,
    onRetryAfterFlash: PropTypes.func,
    fileCheck: PropTypes.object,
    flashFailure: PropTypes.object,
    onChooseFirmwareFiles: PropTypes.func,
    onFirmwareFilesBack: PropTypes.func,
    onFlash: PropTypes.func,
    onFlashFiles: PropTypes.func,
    /** The SpotPear micro:bit firmware the manifest offers next to its own (`firmware.alternatives`), if any. */
    spotpearFirmware: PropTypes.shape({name: PropTypes.string, version: PropTypes.string}),
    onFlashSpotpear: PropTypes.func,
    onScanning: PropTypes.func,
    onOk: PropTypes.func,
    onSaveProject: PropTypes.func,
    onSwitchBoard: PropTypes.func,
    projectChanged: PropTypes.bool,
    projectHasBlocks: PropTypes.bool,
    switchTarget: PropTypes.object,
    switchingTo: PropTypes.string,
    versionVerdict: PropTypes.object,
    connectingMessage: PropTypes.node.isRequired,
    connectionIconURL: PropTypes.string,
    connectionSmallIconURL: PropTypes.string,
    connectionTipIconURL: PropTypes.string,
    errorMessage: PropTypes.string,
    isListAll: PropTypes.bool,
    isSerialport: PropTypes.bool,
    name: PropTypes.node,
    onClickListAll: PropTypes.func,
    onCancel: PropTypes.func.isRequired,
    onHelp: PropTypes.func.isRequired,
    phase: PropTypes.oneOf(Object.keys(PHASES)).isRequired,
    prescanMessage: PropTypes.node,
    scanBeginMessage: PropTypes.node,
    title: PropTypes.string.isRequired,
    useAutoScan: PropTypes.bool.isRequired,
    useExternalPeripheralList: PropTypes.bool
};

ConnectionModalComponent.defaultProps = {
    connectingMessage: 'Connecting'
};

export {
    ConnectionModalComponent as default,
    PHASES
};
