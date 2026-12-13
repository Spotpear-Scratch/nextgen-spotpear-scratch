import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import VM from '@scratch/scratch-vm';
import {FormattedMessage} from 'react-intl';

import log from '../lib/log.js';
import {buildPackCatalogue, selectedBoard} from '../lib/packs/catalogue';
import {bundledPackRecord, fetchPacksFromUrl, registerPackInVM} from '../lib/packs/pack-loader';
import {deleteCachedPack, putCachedPack} from '../lib/packs/pack-store';
import {ensureOriginConfirmed, originOf} from '../lib/packs/origins';
import {setDeviceData} from '../reducers/device-data';
import {buildDeviceCatalogue} from '../lib/boards/catalogue';
import {connect} from 'react-redux';

import PackLibraryComponent from '../components/pack-library/pack-library.jsx';
import AddPackModal from '../components/pack-library/add-pack-modal.jsx';
import {pearAddIcon as packIcon} from '../components/spotpear-branding'; // OpenBlock / SpotPear

/**
 * OpenBlock / SpotPear: the pack library, what the Extensions button opens in upload mode (TODO 39). Cards for
 * the bundled packs that apply to the selected board and for the packs added this session; selecting a card adds
 * the pack to the palette (and remembers it in this browser), "Add from URL" fetches a pack or an index of packs,
 * "Remove" forgets a pack.
 */
class PackLibrary extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleAddFromUrl',
            'handleChangeUrl',
            'handleCloseAddPack',
            'handleItemSelect',
            'handleRemovePack',
            'handleSubmitUrl',
            'refresh'
        ]);
        this.state = {
            data: [],
            loaded: false,
            addPackVisible: false,
            url: '',
            busy: false,
            error: null,
            notice: null
        };
    }
    componentDidMount () {
        // Let the modal paint before the cards are computed (the bundled index is synchronous but not free).
        setTimeout(this.refresh);
    }
    componentWillUnmount () {
        this.unmounted = true;
    }
    refresh (notice = null) {
        if (this.unmounted) return;
        this.setState({data: buildPackCatalogue(this.props.vm, packIcon), loaded: true, notice});
        // Pack hats and categories changed: the device catalogue's hat list is live, but the device data in the
        // store is what the menu bar and the connection modal read.
        this.props.onSetDeviceData(buildDeviceCatalogue(this.props.vm));
    }
    /**
     * Add a record to the VM and remember it; select its first category in the toolbox.
     * @param {object} record - a pack record
     * @param {boolean} remember - store it in the browser
     * @returns {Promise<void>} resolves once added
     */
    addRecord (record, remember = true) {
        const vm = this.props.vm;
        if (vm.runtime.packs.has(record.id)) {
            const existing = vm.runtime.packs.get(record.id);
            if (existing.placeholder) vm.removeBlockPack(record.id); // a real pack replaces its placeholder
            else return Promise.resolve();
        }
        registerPackInVM(vm, record);
        const stored = record.source === 'bundled' ?
            {id: record.id, source: 'bundled'} :
            {
                id: record.id,
                source: record.source,
                pack: record.pack,
                blocks: record.blocks,
                baseUrl: record.baseUrl,
                url: record.url,
                hash: record.hash,
                icon: record.icon,
                driver: record.driver
            };
        return (remember ? putCachedPack(stored) : Promise.resolve()).then(() => {
            const device = vm.runtime.getDevice();
            const entry = vm.runtime.packs.get(record.id);
            if (device.type && entry && entry.categoryIds.length && this.props.onCategorySelected) {
                this.props.onCategorySelected(`${device.type}_${entry.categoryIds[0]}`);
            }
        });
    }
    handleItemSelect (id) {
        const card = this.state.data.find(item => item.id === id);
        if (!card) return;
        if (card.added && !card.placeholder) {
            // Already in the palette: jump to it.
            const device = this.props.vm.runtime.getDevice();
            const entry = this.props.vm.runtime.packs.get(id);
            if (device.type && entry && entry.categoryIds.length && this.props.onCategorySelected) {
                this.props.onCategorySelected(`${device.type}_${entry.categoryIds[0]}`);
            }
            this.props.onRequestClose();
            return;
        }
        if (card.source !== 'bundled') return; // a placeholder from a URL: use "Add from URL" again
        bundledPackRecord(id)
            .then(record => this.addRecord(record))
            .then(() => this.props.onRequestClose())
            .catch(err => {
                log.warn('Adding a bundled pack failed', err);
                this.refresh(String(err.message || err));
            });
    }
    handleRemovePack (id) {
        deleteCachedPack(id)
            .catch(err => log.warn('Could not forget the pack', err))
            .then(() => {
                try {
                    this.props.vm.removeBlockPack(id);
                } catch (err) {
                    log.warn('Could not remove the pack from the VM', err);
                }
                this.refresh();
            });
    }
    handleAddFromUrl () {
        this.setState({addPackVisible: true, error: null});
    }
    handleCloseAddPack () {
        this.setState({addPackVisible: false});
    }
    handleChangeUrl (url) {
        this.setState({url, error: null});
    }
    handleSubmitUrl () {
        const url = this.state.url.trim();
        if (!url) return;
        this.setState({busy: true, error: null});
        fetchPacksFromUrl(url)
            .then(({name, packs}) => ensureOriginConfirmed(originOf(url), name, this.props.confirm)
                .then(confirmed => {
                    if (!confirmed) throw new Error(`Not added: packs from ${originOf(url)} were not confirmed.`);
                    return packs.reduce((chain, record) => chain.then(() => this.addRecord(record)), Promise.resolve())
                        .then(() => packs);
                }))
            .then(packs => {
                if (this.unmounted) return;
                this.setState({busy: false, addPackVisible: false, url: ''});
                this.refresh(packs.length === 1 ? null : (
                    <FormattedMessage
                        defaultMessage="Added {count} packs from {url}"
                        description="Notice after an index of packs was added"
                        id="gui.packLibrary.addedFromIndex"
                        values={{count: packs.length, url}}
                    />
                ));
            })
            .catch(err => {
                log.warn('Adding packs failed', err);
                if (this.unmounted) return;
                this.setState({busy: false, error: err.message || String(err)});
                this.refresh();
            });
    }
    render () {
        const board = selectedBoard(this.props.vm);
        return (
            <PackLibraryComponent
                addPackModal={this.state.addPackVisible ? (
                    <AddPackModal
                        busy={this.state.busy}
                        error={this.state.error}
                        url={this.state.url}
                        onChangeUrl={this.handleChangeUrl}
                        onRequestClose={this.handleCloseAddPack}
                        onSubmit={this.handleSubmitUrl}
                    />
                ) : null}
                data={this.state.data}
                loaded={this.state.loaded}
                notice={this.state.notice || (board ? null : (
                    <FormattedMessage
                        defaultMessage="Select a board first: packs add blocks to the selected board."
                        description="Notice in the pack library when no board is selected"
                        id="gui.packLibrary.noBoard"
                    />
                ))}
                onAddFromUrl={this.handleAddFromUrl}
                onItemSelected={this.handleItemSelect}
                onRemovePack={this.handleRemovePack}
                onRequestClose={this.props.onRequestClose}
            />
        );
    }
}

PackLibrary.propTypes = {
    /** Asks the user to confirm a new origin (defaults to window.confirm); injectable for tests. */
    confirm: PropTypes.func,
    onCategorySelected: PropTypes.func,
    onRequestClose: PropTypes.func.isRequired,
    onSetDeviceData: PropTypes.func.isRequired,
    vm: PropTypes.instanceOf(VM).isRequired
};

const mapDispatchToProps = dispatch => ({
    onSetDeviceData: data => dispatch(setDeviceData(data))
});

export {PackLibrary};
export default connect(null, mapDispatchToProps)(PackLibrary);
