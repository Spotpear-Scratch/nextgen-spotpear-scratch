import PropTypes from 'prop-types';
import React from 'react';
import bindAll from 'lodash.bindall';

import {connect} from 'react-redux';
import {compose} from 'redux';
import {injectIntl} from 'react-intl';

import VM from '@scratch/scratch-vm';
import * as ScratchBlocks from 'scratch-blocks';

import intlShape from '../lib/intlShape.js';
import {setStageSize} from '../reducers/stage-size';
import {STAGE_SIZE_MODES, STAGE_DISPLAY_SIZES} from '../lib/layout-constants';
import {openUploadProgress} from '../reducers/modals';
import {showAlertWithTimeout} from '../reducers/alerts';

import HardwareHeaderComponent from '../components/hardware-header/hardware-header.jsx';
import {uploadBlockedReason} from '../lib/spotpear-capabilities'; // OpenBlock / SpotPear: the upload gate
import {prepareSpriteBundles} from '../lib/sprite-bundles'; // OpenBlock / SpotPear: sprites
import {prepareSoundBundle} from '../lib/sound-bundles'; // OpenBlock / SpotPear: sounds

/**
 * Whether the main Blockly workspace has no top-level blocks. Used to refuse
 * uploading an empty program. Callers that know better can pass
 * `isWorkspaceEmpty` explicitly instead.
 * @returns {boolean} true when there is no workspace or it holds no blocks.
 */
const mainWorkspaceIsEmpty = () => {
    const workspace = ScratchBlocks.getMainWorkspace();
    if (!workspace) return true;
    return workspace.getTopBlocks(false).length === 0;
};

class HardwareHeader extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleUpload'
        ]);
    }

    handleUpload () {
        // OpenBlock / SpotPear: the version mismatch is a note, not a block (docs section 3)
        if (this.props.isFirmwareUpdateRequired) this.props.onFirmwareUpdateRequired();
        // OpenBlock / SpotPear: ✗ blocks in use or a board that cannot take a program block the upload
        if (uploadBlockedReason(this.props.vm)) return this.props.onUploadBlocked();

        if (!this.props.peripheralName) {
            this.props.onNoPeripheralIsConnected();
            return;
        }

        const isEmpty = typeof this.props.isWorkspaceEmpty === 'boolean' ?
            this.props.isWorkspaceEmpty : mainWorkspaceIsEmpty();
        if (isEmpty) {
            this.props.onWorkspaceIsEmpty();
            return;
        }

        // OpenBlock / SpotPear: the project's sprite costumes travel with the program (lib/sprite-bundles.js)
        const {vm, deviceId, codeEditorValue} = this.props;
        prepareSpriteBundles(vm, deviceId)
            .then(() => prepareSoundBundle(vm, deviceId, codeEditorValue)) // OpenBlock / SpotPear: sounds
            .then(() => {
                vm.uploadToPeripheral(deviceId, codeEditorValue);
                this.props.onOpenUploadProgress();
            });
    }

    render () {
        return (
            <HardwareHeaderComponent
                intl={this.props.intl}
                stageSize={this.props.stageSize}
                onSetStageLarge={this.props.onSetStageLarge}
                onSetStageSmall={this.props.onSetStageSmall}
                onSetStageHide={this.props.onSetStageHide}
                onUpload={this.handleUpload}
            />
        );
    }
}

HardwareHeader.propTypes = {
    codeEditorValue: PropTypes.string,
    deviceId: PropTypes.string,
    intl: intlShape.isRequired,
    isFirmwareUpdateRequired: PropTypes.bool,
    isWorkspaceEmpty: PropTypes.bool,
    onFirmwareUpdateRequired: PropTypes.func.isRequired,
    onNoPeripheralIsConnected: PropTypes.func.isRequired,
    onUploadBlocked: PropTypes.func.isRequired,
    onOpenUploadProgress: PropTypes.func.isRequired,
    onSetStageHide: PropTypes.func.isRequired,
    onSetStageLarge: PropTypes.func.isRequired,
    onSetStageSmall: PropTypes.func.isRequired,
    onWorkspaceIsEmpty: PropTypes.func.isRequired,
    peripheralName: PropTypes.string,
    stageSize: PropTypes.oneOf(Object.keys(STAGE_DISPLAY_SIZES)).isRequired,
    vm: PropTypes.instanceOf(VM).isRequired
};

const mapStateToProps = state => ({
    codeEditorValue: state.scratchGui.code.codeEditorValue,
    deviceId: state.scratchGui.device.deviceId,
    isFirmwareUpdateRequired: state.scratchGui.programMode.isFirmwareUpdateRequired,
    peripheralName: state.scratchGui.connectionModal.peripheralName,
    vm: state.scratchGui.vm
});

const mapDispatchToProps = dispatch => ({
    onFirmwareUpdateRequired: () => showAlertWithTimeout(dispatch, 'firmwareUpdateRequired'),
    onUploadBlocked: () => showAlertWithTimeout(dispatch, 'uploadBlocked'), // OpenBlock / SpotPear
    onNoPeripheralIsConnected: () => showAlertWithTimeout(dispatch, 'connectAPeripheralFirst'),
    onSetStageLarge: () => dispatch(setStageSize(STAGE_SIZE_MODES.large)),
    onSetStageSmall: () => dispatch(setStageSize(STAGE_SIZE_MODES.small)),
    onSetStageHide: () => dispatch(setStageSize(STAGE_SIZE_MODES.hide)),
    onOpenUploadProgress: () => dispatch(openUploadProgress()),
    onWorkspaceIsEmpty: () => showAlertWithTimeout(dispatch, 'workspaceIsEmpty')
});

export default compose(
    injectIntl,
    connect(
        mapStateToProps,
        mapDispatchToProps
    )
)(HardwareHeader);
