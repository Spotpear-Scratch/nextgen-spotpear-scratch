import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import VM from '@scratch/scratch-vm';

import log from '../lib/log.js';
import {fetchBoardFromUrl, registerBoardInVM} from '../lib/boards/board-loader';
import {putCachedBoard} from '../lib/boards/board-store';
import {boardUrlFromText} from '../lib/boards/board-url-param';
import {startQrScan} from '../lib/qr-scan';

import AddBoardModalComponent from '../components/device-library/add-board-modal.jsx';

/**
 * OpenBlock / SpotPear: "Add board from URL". Fetches and validates the manifest and its blocks, caches the
 * board in the browser, registers it in the VM and hands its device id to the device library, which selects it.
 */
class AddBoardModal extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, ['handleChangeUrl', 'handleSubmit', 'handleScanQr', 'handleStopScan', 'setVideo']);
        this.scan = null;
        this.video = null;
        this.state = {url: '', busy: false, error: null, scanning: false, note: null};
    }
    componentWillUnmount () {
        this.unmounted = true;
        this.handleStopScan();
    }
    setVideo (video) {
        this.video = video;
    }
    handleStopScan () {
        if (this.scan) this.scan.then(handle => handle.stop());
        this.scan = null;
        if (!this.unmounted) this.setState({scanning: false});
    }
    /**
     * Scan a QR code with the camera: the code's URL (a manifest, or an editor link with ?boardurl=) fills the field.
     */
    handleScanQr () {
        if (this.state.scanning) return this.handleStopScan();
        this.setState({scanning: true, error: null, note: null});
        this.scan = startQrScan({
            video: this.video,
            onResult: text => {
                const url = boardUrlFromText(text);
                if (this.unmounted) return;
                this.scan = null;
                if (url) this.setState({url, scanning: false, note: 'QR code read: check the address and press Add.'});
                else this.setState({scanning: false, error: `The QR code does not hold a URL: ${text}`});
            },
            onError: message => {
                if (this.unmounted) return;
                this.scan = null;
                this.setState({scanning: false, error: message});
            }
        });
    }
    handleChangeUrl (url) {
        this.setState({url, error: null});
    }
    handleSubmit () {
        const url = this.state.url.trim();
        if (!url) return;
        this.setState({busy: true, error: null});
        fetchBoardFromUrl(url)
            .then(record => {
                if (this.props.vm.runtime.boards.has(record.deviceId)) {
                    const existing = this.props.vm.runtime.boards.get(record.deviceId);
                    const hint = existing.bundled ? '' : ' Remove it first to replace it.';
                    throw new Error(
                        `A board with device id "${record.deviceId}" is already in the library ` +
                        `(${existing.manifest.name}).${hint}`
                    );
                }
                registerBoardInVM(this.props.vm, record);
                return putCachedBoard(record).then(() => record);
            })
            .then(record => {
                if (this.unmounted) return;
                if (record.skipped && record.skipped.length) {
                    log.warn(`Board ${record.deviceId}: packs skipped:\n${record.skipped.join('\n')}`);
                }
                this.setState({busy: false});
                this.props.onBoardAdded(record.deviceId);
            })
            .catch(err => {
                log.warn('Adding a board failed', err);
                if (this.unmounted) return;
                this.setState({busy: false, error: err.message || String(err)});
            });
    }
    render () {
        return (
            <AddBoardModalComponent
                busy={this.state.busy}
                error={this.state.error}
                note={this.state.note}
                scanning={this.state.scanning}
                videoRef={this.setVideo}
                onScanQr={this.handleScanQr}
                url={this.state.url}
                onChangeUrl={this.handleChangeUrl}
                onRequestClose={this.props.onRequestClose}
                onSubmit={this.handleSubmit}
            />
        );
    }
}

AddBoardModal.propTypes = {
    onBoardAdded: PropTypes.func.isRequired,
    onRequestClose: PropTypes.func.isRequired,
    vm: PropTypes.instanceOf(VM).isRequired
};

export default AddBoardModal;
