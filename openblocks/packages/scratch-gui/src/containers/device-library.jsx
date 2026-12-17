import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import VM from '@scratch/scratch-vm';
import {connect} from 'react-redux';
import {compose} from 'redux';
import {defineMessages, injectIntl} from 'react-intl';

import intlShape from '../lib/intlShape.js';
import analytics from '../lib/analytics';
import log from '../lib/log.js';
import {setDeviceData} from '../reducers/device-data';
import {closeDeviceLibrary} from '../reducers/modals';

import {buildDeviceCatalogue, loadDeviceCatalogue} from '../lib/boards/catalogue';
import {selectDevice} from '../lib/boards/select-device';
import {selectKit, withKitEntries} from '../lib/boards/kits'; // OpenBlock / SpotPear: kits (docs/design-kits.md)
import {deleteCachedBoard} from '../lib/boards/board-store';
import {unregisterBoardPacks} from '../lib/boards/board-loader'; // OpenBlock / SpotPear: a board's packs leave with it

import {translateText} from '../lib/spotpear-l10n';
import DeviceLibraryComponent from '../components/device-library/device-library.jsx';
import AddBoardModal from './add-board-modal.jsx';

const messages = defineMessages({
    deviceTitle: {
        defaultMessage: 'Choose an Device',
        description: 'Heading for the device library',
        id: 'gui.deviceLibrary.chooseADevice'
    },
    microPythonTag: {
        defaultMessage: 'MicroPython',
        description: 'Micro python tag to filter all micro python devices.',
        id: 'gui.deviceLibrary.microPythonTag'
    }
});

const MICROPYTHON_TAG = {tag: 'MicroPython', intlLabel: messages.microPythonTag};
const tagListPrefix = [MICROPYTHON_TAG];

class DeviceLibrary extends React.PureComponent {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleAddBoard',
            'handleBoardAdded',
            'handleCloseAddBoard',
            'handleItemSelect',
            'handleRemoveBoard',
            'requestLoadDevice'
        ]);
        this.state = {addBoardVisible: false};
    }
    componentDidMount () {
        // Boards cached in this browser are registered before the list is shown.
        loadDeviceCatalogue(this.props.vm)
            .then(data => this.props.onSetDeviceData(data))
            .catch(err => {
                log.warn('Failed to load the cached boards, showing the bundled ones', err);
                this.props.onSetDeviceData(buildDeviceCatalogue(this.props.vm));
            });
    }

    requestLoadDevice (device) {
        const id = device.deviceId;
        // OpenBlock / SpotPear: the connect dialog's board switch loads devices the same way
        // (lib/boards/select-device.js); a kit's tile loads its board, then the kit
        const select = device.kitId ? selectKit : selectDevice;
        return select(this.props.vm, device).then(loaded => {
            if (!loaded) return;
            this.props.onDeviceSelected(id);
            analytics.event({
                category: 'devices',
                action: 'select device',
                label: id
            });
        });
    }

    handleItemSelect (item) {
        this.requestLoadDevice(item);
        this.props.onRequestClose();
    }

    handleAddBoard () {
        this.setState({addBoardVisible: true});
    }

    handleCloseAddBoard () {
        this.setState({addBoardVisible: false});
    }

    /**
     * A board was fetched, cached and registered: list it and select it.
     * @param {string} deviceId - the new board's device id
     */
    handleBoardAdded (deviceId) {
        this.setState({addBoardVisible: false});
        const data = buildDeviceCatalogue(this.props.vm);
        this.props.onSetDeviceData(data);
        const item = data.find(entry => entry.deviceId === deviceId);
        if (item) this.handleItemSelect(item);
    }

    /**
     * Forget a board added from a URL: drop it from the cache and the VM (which unloads it when selected).
     * @param {string} deviceId - the board's device id
     */
    handleRemoveBoard (deviceId) {
        deleteCachedBoard(deviceId)
            .catch(err => log.warn('Could not remove the board from the cache', err))
            .then(() => {
                try {
                    unregisterBoardPacks(this.props.vm, deviceId); // OpenBlock / SpotPear: its packs first
                    this.props.vm.removeBoard(deviceId);
                } catch (err) {
                    log.warn('Could not remove the board from the VM', err);
                }
                this.props.onSetDeviceData(buildDeviceCatalogue(this.props.vm));
            });
    }

    /**
     * OpenBlock / SpotPear: a bundled board's description is a text of the language pack.
     * @returns {Array.<object>} the boards as the library shows them
     */
    localizedData () {
        const say = text => translateText(text, this.props.locale);
        return withKitEntries(this.props.deviceData, this.props.locale || 'en').map(device => Object.assign({}, device,
            typeof device.description === 'string' ? {description: say(device.description)} : null,
            device.capability ? {
                capability: Object.assign({}, device.capability, {reasons: (device.capability.reasons || []).map(say)})
            } : null));
    }

    render () {
        return (
            <DeviceLibraryComponent
                addBoardModal={this.state.addBoardVisible ? (
                    <AddBoardModal
                        vm={this.props.vm}
                        onBoardAdded={this.handleBoardAdded}
                        onRequestClose={this.handleCloseAddBoard}
                    />
                ) : null}
                data={this.localizedData()}
                filterable
                tags={tagListPrefix}
                id="deviceLibrary"
                title={this.props.intl.formatMessage(messages.deviceTitle)}
                onAddBoard={this.handleAddBoard}
                onItemSelected={this.handleItemSelect}
                onRemoveBoard={this.handleRemoveBoard}
                onRequestClose={this.props.onRequestClose}
            />
        );
    }
}

DeviceLibrary.propTypes = {
    deviceData: PropTypes.arrayOf(PropTypes.shape({
        deviceId: PropTypes.string,
        deviceExtensions: PropTypes.arrayOf(PropTypes.string),
        disabled: PropTypes.bool
    })).isRequired,
    intl: intlShape.isRequired,
    locale: PropTypes.string,
    onDeviceSelected: PropTypes.func.isRequired,
    onRequestClose: PropTypes.func.isRequired,
    onSetDeviceData: PropTypes.func.isRequired,
    vm: PropTypes.instanceOf(VM).isRequired
};

const mapStateToProps = state => ({
    deviceData: state.scratchGui.deviceData.deviceData,
    locale: state.locales.locale,
    vm: state.scratchGui.vm
});

const mapDispatchToProps = dispatch => ({
    onRequestClose: () => dispatch(closeDeviceLibrary()),
    onSetDeviceData: data => dispatch(setDeviceData(data))
});

export default compose(
    injectIntl,
    connect(
        mapStateToProps,
        mapDispatchToProps
    )
)(DeviceLibrary);
