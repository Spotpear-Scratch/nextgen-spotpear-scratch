import PropTypes from 'prop-types';
import React, {useCallback, useState} from 'react';
import {useIntl} from 'react-intl';
import {connect} from 'react-redux';

import BoardBannerComponent from '../components/board-banner/board-banner.jsx';
import {bannerFor, useCapabilities} from '../lib/spotpear-capabilities';
import {firmwareInstallOf, startFirmwareInstall} from '../lib/boards/firmware-install';
import {openUploadProgress} from '../reducers/modals';
import {setRealtimeConnection} from '../reducers/connection-modal';

/**
 * OpenBlock / SpotPear: the connect-policy banner in the hardware panel (TODO 38). Reads the VM's
 * `BOARD_COMPATIBILITY` result; its Reflash / Reflash suggested / Update button launches the existing
 * firmware-update flow (the same call the menu bar makes), and its Retry button (a port this browser cannot
 * read, a board that went away) scans again.
 * @param {object} props - `vm`, `deviceId`, dispatchers
 * @returns {React.ReactElement} the banner
 */
const BoardBanner = ({vm, deviceId, onOpenUploadProgress, onSetRealtimeConnection}) => {
    const {compatibility, checking} = useCapabilities(vm);
    const [busy, setBusy] = useState(false);
    const intl = useIntl();
    const banner = bannerFor(compatibility, intl.locale);
    const handleAction = useCallback(() => {
        if (!deviceId || !vm) return;
        setBusy(true);
        try {
            if (banner && banner.action === 'retry') {
                // The port could not be read or the board went away: look for it again, nothing to flash.
                vm.scanForPeripheral(deviceId);
                return;
            }
            const boards = vm.runtime && vm.runtime.boards;
            const install = firmwareInstallOf(boards && boards.get ? boards.get(deviceId) : null);
            startFirmwareInstall(vm, deviceId, install);
            onSetRealtimeConnection(false);
            onOpenUploadProgress(install);
        } finally {
            setTimeout(() => setBusy(false), 1000);
        }
    }, [vm, deviceId, banner, onOpenUploadProgress, onSetRealtimeConnection]);
    return (
        <BoardBannerComponent
            banner={banner}
            busy={busy || checking}
            onAction={handleAction}
        />
    );
};

BoardBanner.propTypes = {
    deviceId: PropTypes.string,
    onOpenUploadProgress: PropTypes.func.isRequired,
    onSetRealtimeConnection: PropTypes.func.isRequired,
    vm: PropTypes.shape({
        on: PropTypes.func,
        removeListener: PropTypes.func,
        uploadFirmwareToPeripheral: PropTypes.func,
        scanForPeripheral: PropTypes.func,
        runtime: PropTypes.object
    })
};

const mapStateToProps = state => ({
    deviceId: state.scratchGui.device.deviceId,
    vm: state.scratchGui.vm
});

const mapDispatchToProps = dispatch => ({
    onOpenUploadProgress: install => dispatch(openUploadProgress(install)),
    onSetRealtimeConnection: connected => dispatch(setRealtimeConnection(connected))
});

export default connect(mapStateToProps, mapDispatchToProps)(BoardBanner);
