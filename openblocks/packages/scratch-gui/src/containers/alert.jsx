import React from 'react';
import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import {connect} from 'react-redux';
import SB3Downloader from './sb3-downloader.jsx';
import AlertComponent from '../components/alerts/alert.jsx';
import {openConnectionModal, openUploadProgress} from '../reducers/modals';
import {firmwareInstallOf, startFirmwareInstall} from '../lib/boards/firmware-install';
import {setConnectionModalExtensionId} from '../reducers/connection-modal';
import {manualUpdateProject} from '../reducers/project-state';
import {showAlertWithTimeout} from '../reducers/alerts';

class Alert extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleOnCloseAlert',
            'handleOnReconnect',
            'handleUploadFirmware'
        ]);
    }
    handleOnCloseAlert () {
        this.props.onCloseAlert(this.props.index);
    }
    handleOnReconnect () {
        this.props.onOpenConnectionModal(this.props.extensionId);
        this.handleOnCloseAlert();
    }
    // OpenBlock: "Upload firmware" button on device alerts
    handleUploadFirmware () {
        if (this.props.deviceName) {
            const {vm, deviceId} = this.props;
            const boards = vm.runtime && vm.runtime.boards;
            const install = firmwareInstallOf(boards && boards.get ? boards.get(deviceId) : null);
            startFirmwareInstall(vm, deviceId, install);
            this.props.onOpenUploadProgress(install);
        } else {
            this.props.onNoPeripheralIsConnected();
        }
        this.handleOnCloseAlert();
    }
    render () {
        const {
            closeButton,
            content,
            extensionMessage,
            extensionName,
            index,
            level,
            iconSpinner,
            iconURL,
            message,
            onSaveNow,
            showDownload,
            showReconnect,
            showSaveNow,
            showUploadFirmware
        } = this.props;
        return (
            <SB3Downloader>{(_, downloadProject) => (
                <AlertComponent
                    closeButton={closeButton}
                    content={content}
                    extensionMessage={extensionMessage}
                    extensionName={extensionName}
                    iconSpinner={iconSpinner}
                    iconURL={iconURL}
                    level={level}
                    message={message}
                    showDownload={showDownload}
                    showReconnect={showReconnect}
                    showSaveNow={showSaveNow}
                    showUploadFirmware={showUploadFirmware}
                    onCloseAlert={this.handleOnCloseAlert}
                    onDownload={downloadProject}
                    onReconnect={this.handleOnReconnect}
                    onSaveNow={onSaveNow}
                    onUploadFirmware={this.handleUploadFirmware}
                />
            )}</SB3Downloader>
        );
    }
}

const mapStateToProps = state => ({
    // OpenBlock device state (reducers/device.js) and the VM for firmware upload
    deviceId: state.scratchGui.device ? state.scratchGui.device.deviceId : null,
    deviceName: state.scratchGui.device ? state.scratchGui.device.deviceName : null,
    vm: state.scratchGui.vm
});

const mapDispatchToProps = dispatch => ({
    onOpenConnectionModal: id => {
        dispatch(setConnectionModalExtensionId(id));
        dispatch(openConnectionModal());
    },
    onSaveNow: () => {
        dispatch(manualUpdateProject());
    },
    onOpenUploadProgress: install => dispatch(openUploadProgress(install)),
    onNoPeripheralIsConnected: () => showAlertWithTimeout(dispatch, 'connectAPeripheralFirst')
});

Alert.propTypes = {
    closeButton: PropTypes.bool,
    content: PropTypes.element,
    deviceId: PropTypes.string,
    deviceName: PropTypes.string,
    extensionId: PropTypes.string,
    extensionMessage: PropTypes.string,
    extensionName: PropTypes.string,
    iconSpinner: PropTypes.bool,
    iconURL: PropTypes.string,
    index: PropTypes.number,
    level: PropTypes.string.isRequired,
    message: PropTypes.string,
    onCloseAlert: PropTypes.func.isRequired,
    onNoPeripheralIsConnected: PropTypes.func,
    onOpenConnectionModal: PropTypes.func,
    onOpenUploadProgress: PropTypes.func,
    onSaveNow: PropTypes.func,
    showDownload: PropTypes.bool,
    showReconnect: PropTypes.bool,
    showSaveNow: PropTypes.bool,
    showUploadFirmware: PropTypes.bool,
    vm: PropTypes.shape({runtime: PropTypes.object, uploadFirmwareToPeripheral: PropTypes.func})
};

export default connect(
    mapStateToProps,
    mapDispatchToProps
)(Alert);
