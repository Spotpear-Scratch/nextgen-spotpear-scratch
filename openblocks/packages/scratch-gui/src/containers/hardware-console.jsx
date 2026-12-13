import PropTypes from 'prop-types';
import React from 'react';
import bindAll from 'lodash.bindall';
import {connect} from 'react-redux';
import {compose} from 'redux';
import {injectIntl, defineMessages} from 'react-intl';
import VM from '@scratch/scratch-vm';

import intlShape from '../lib/intlShape.js';
import HardwareConsoleComponent from '../components/hardware-console/hardware-console.jsx';

import {
    openSerialportMenu,
    closeSerialportMenu,
    serialportMenuOpen
} from '../reducers/menus';

import {showAlertWithTimeout} from '../reducers/alerts';
import {
    setBaudrate, setEol, switchHexForm, switchAutoScroll, switchPause, switchShowProtocol, addToHistory
} from '../reducers/hardware-console';
import {historyMatches, stepHistory, SEARCH_LIMIT} from '../lib/spotpear-console-history';

const messages = defineMessages({
    noLineTerminators: {
        defaultMessage: 'No line terminators',
        description: 'no line terminators in the end of serialsport messge to send',
        id: 'gui.hardwareConsole.noLineTerminators'
    },
    lineFeed: {
        defaultMessage: 'Line feed',
        description: 'Line feed in the end of serialsport messge to send',
        id: 'gui.hardwareConsole.lineFeed'
    },
    carriageReturn: {
        defaultMessage: 'Carriage return',
        description: 'Carriage return in the end of serialsport messge to send',
        id: 'gui.hardwareConsole.carriageReturn'
    },
    lfAndCr: {
        defaultMessage: 'LF & CR',
        description: 'LF & CR in the end of serialsport messge to send',
        id: 'gui.hardwareConsole.lfAndCr'
    }
});

const baudrateList = [
    {key: '1200', value: 1200},
    {key: '2400', value: 2400},
    {key: '4800', value: 4800},
    {key: '9600', value: 9600},
    {key: '14400', value: 14400},
    {key: '19200', value: 19200},
    {key: '38400', value: 38400},
    {key: '57600', value: 57600},
    {key: '76800', value: 76800},
    {key: '115200', value: 115200},
    {key: '256000', value: 256000}
];

const eolList = [
    {key: 'null', value: messages.noLineTerminators},
    {key: 'lf', value: messages.lineFeed},
    {key: 'cr', value: messages.carriageReturn},
    {key: 'lfAndCr', value: messages.lfAndCr}
];

const MAX_CONSOLE_LENGTH = 32768;

class HardwareConsole extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleClickClean',
            'handleClickAutoScroll',
            'handleClickHexForm',
            'handleClickPause',
            'handleClickSend',
            'handleClickShowProtocol',
            'handleClickHistory',
            'handleSearchChange',
            'handleSearchKeyDown',
            'handlePickHistory',
            'handleInputChange',
            'handleKeyPress',
            'handleKeyDown',
            'handleSelectBaudrate',
            'handleSelectEol',
            'onReciveData',
            'onReciveProtocolData',
            'writeToPeripheral'
        ]);
        this.state = {
            consoleArray: new Uint8Array(0),
            dataToSend: '',
            // OpenBlock / SpotPear: history navigation (TODO 76). `historyIndex` is the entry Up/Down shows
            // (-1: the draft typed by hand), `draft` that text; the search panel filters the history.
            historyIndex: -1,
            draft: '',
            searchOpen: false,
            searchText: '',
            searchIndex: 0
        };
        this._receiveBuffer = new Uint8Array(0);
        this._updateTimeoutID = null;
    }

    componentDidMount () {
        this.props.vm.addListener('PERIPHERAL_RECIVE_DATA', this.onReciveData);
        // OpenBlock / SpotPear: the raw REPL traffic, shown only with "Show protocol" (TODO 45).
        this.props.vm.addListener('PERIPHERAL_RECIVE_PROTOCOL_DATA', this.onReciveProtocolData);
        if (this.props.peripheralName) {
            this.props.vm.setPeripheralBaudrate(this.props.deviceId, parseInt(this.props.baudrate, 10));
        }
    }

    componentWillUnmount () {
        this.props.vm.removeListener('PERIPHERAL_RECIVE_DATA', this.onReciveData);
        this.props.vm.removeListener('PERIPHERAL_RECIVE_PROTOCOL_DATA', this.onReciveProtocolData);
        if (this.props.serialportMenuOpen) {
            this.props.handleRequestSerialportMenu();
        }
        clearTimeout(this._updateTimeoutID);
    }

    appendBuffer (arr1, arr2) {
        const arr = new Uint8Array(arr1.byteLength + arr2.byteLength);
        arr.set(arr1, 0);
        arr.set(arr2, arr1.byteLength);
        return arr;
    }

    onReciveData (data) {
        if (this.props.isPause) {
            return;
        }

        // limit data length to MAX_CONSOLE_LENGTH
        if (this._receiveBuffer.byteLength + data.byteLength >= MAX_CONSOLE_LENGTH) {
            this._receiveBuffer = this._receiveBuffer.slice(
                this._receiveBuffer.byteLength + data.byteLength - MAX_CONSOLE_LENGTH);
        }

        this._receiveBuffer = this.appendBuffer(this._receiveBuffer, data);

        // coalesce display updates
        if (!this._updateTimeoutID) {
            this._updateTimeoutID = setTimeout(() => {
                this.setState({
                    consoleArray: this._receiveBuffer
                });
                this._updateTimeoutID = null;
            }, 50);
        }
    }

    /**
     * Protocol traffic (the raw REPL handshake of an upload or a probe): appended only while "Show protocol"
     * is on, so the console normally shows the program's output and the prompt alone.
     * @param {Uint8Array} data - the bytes.
     */
    onReciveProtocolData (data) {
        if (this.props.isShowProtocol) this.onReciveData(data);
    }

    handleClickShowProtocol () {
        this.props.onSwitchShowProtocol();
    }

    handleClickClean () {
        this._receiveBuffer = new Uint8Array(0);
        this.setState({
            consoleArray: new Uint8Array(0)
        });
    }

    handleClickPause () {
        this.props.onSwitchPause();
    }

    handleKeyPress (e) {
        // User pressed enter
        if (e.key === 'Enter') {
            this.handleClickSend();
        }
    }

    handleKeyDown (e) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            // OpenBlock / SpotPear: walk the history, only the entries starting with what was typed (TODO 76).
            e.preventDefault();
            const step = stepHistory(this.props.history, {
                index: this.state.historyIndex,
                draft: this.state.historyIndex === -1 ? this.state.dataToSend : this.state.draft
            }, e.key === 'ArrowUp' ? -1 : 1);
            this.setState({historyIndex: step.index, draft: step.draft, dataToSend: step.text});
            return;
        }
        const ctrlKey = e.ctrlKey || e.metaKey;
        if (!ctrlKey) return;

        // Ctrl+A .. Ctrl+D are forwarded to the MicroPython REPL as control characters.
        const controlCharacters = {
            a: 1,
            b: 2,
            c: 3,
            d: 4
        };
        const code = controlCharacters[e.key.toLowerCase()];
        if (code) {
            e.preventDefault();
            this.writeToPeripheral(String.fromCharCode(code));
        }
    }

    handleInputChange (e) {
        this.setState({
            dataToSend: e.target.value,
            historyIndex: -1
        });
    }

    handleClickHistory () {
        this.setState(state => ({searchOpen: !state.searchOpen, searchText: '', searchIndex: 0}));
    }

    handleSearchChange (e) {
        this.setState({searchText: e.target.value, searchIndex: 0});
    }

    handleSearchKeyDown (e) {
        const matches = historyMatches(this.props.history, this.state.searchText, SEARCH_LIMIT);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (matches.length === 0) return;
            const delta = e.key === 'ArrowDown' ? 1 : -1;
            this.setState(state => ({searchIndex: (state.searchIndex + delta + matches.length) % matches.length}));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (matches.length > 0) {
                this.handlePickHistory(matches[Math.min(this.state.searchIndex, matches.length - 1)]);
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            this.setState({searchOpen: false});
        }
    }

    handlePickHistory (text) {
        this.setState({dataToSend: text, historyIndex: -1, searchOpen: false, searchText: '', searchIndex: 0});
    }

    writeToPeripheral (data) {
        if (this.props.peripheralName) {
            this.props.vm.writeToPeripheral(this.props.deviceId, data);
        } else {
            this.props.onNoPeripheralIsConnected();
        }
    }

    handleClickSend () {
        let data = this.state.dataToSend;
        // OpenBlock / SpotPear: remember what was sent and clear the input, so Up brings it back (TODO 76).
        this.props.onAddToHistory(this.state.dataToSend);
        this.setState({dataToSend: '', historyIndex: -1, draft: ''});
        if (this.props.eol === 'lf') {
            data = `${data}\n`;
        } else if (this.props.eol === 'cr') {
            data = `${data}\r`;
        } else if (this.props.eol === 'lfAndCr') {
            data = `${data}\r\n`;
        }
        this.writeToPeripheral(data);
    }

    handleSelectBaudrate (e) {
        if (this.props.peripheralName) {
            const selected = baudrateList.find(item => item.key === e.target.value);
            if (!selected) return;
            this.props.onSetBaudrate(selected.key);
            this.props.vm.setPeripheralBaudrate(this.props.deviceId, selected.value);
        } else {
            this.props.onNoPeripheralIsConnected();
        }
    }

    handleSelectEol (e) {
        this.props.onSetEol(e.target.value);
    }

    handleClickHexForm () {
        this.props.onSwitchHexForm();
    }

    handleClickAutoScroll () {
        this.props.onSwitchAutoScroll();
    }

    render () {
        return (
            <HardwareConsoleComponent
                baudrate={this.props.baudrate}
                baudrateList={baudrateList}
                consoleArray={this.state.consoleArray}
                dataToSend={this.state.dataToSend}
                eol={this.props.eol}
                historyMatches={historyMatches(this.props.history, this.state.searchText, SEARCH_LIMIT)}
                peripheralName={this.props.peripheralName}
                searchIndex={this.state.searchIndex}
                searchOpen={this.state.searchOpen}
                searchText={this.state.searchText}
                onClickHistory={this.handleClickHistory}
                onSearchChange={this.handleSearchChange}
                onSearchKeyDown={this.handleSearchKeyDown}
                onPickHistory={this.handlePickHistory}
                eolList={eolList}
                intl={this.props.intl}
                isAutoScroll={this.props.isAutoScroll}
                isHexForm={this.props.isHexForm}
                isPause={this.props.isPause}
                isShowProtocol={this.props.isShowProtocol}
                onClickClean={this.handleClickClean}
                onClickPause={this.handleClickPause}
                onClickAutoScroll={this.handleClickAutoScroll}
                onClickHexForm={this.handleClickHexForm}
                onClickSend={this.handleClickSend}
                onClickSerialportMenu={this.props.handleClickSerialportMenu}
                onClickShowProtocol={this.handleClickShowProtocol}
                onKeyPress={this.handleKeyPress}
                onKeyDown={this.handleKeyDown}
                onInputChange={this.handleInputChange}
                onRequestSerialportMenu={this.props.handleRequestSerialportMenu}
                onSelectBaudrate={this.handleSelectBaudrate}
                onSelectEol={this.handleSelectEol}
                serialportMenuOpen={this.props.serialportMenuOpen}
            />
        );
    }
}

HardwareConsole.propTypes = {
    baudrate: PropTypes.string.isRequired,
    deviceId: PropTypes.string,
    eol: PropTypes.string.isRequired,
    handleClickSerialportMenu: PropTypes.func.isRequired,
    handleRequestSerialportMenu: PropTypes.func.isRequired,
    history: PropTypes.arrayOf(PropTypes.string).isRequired,
    isAutoScroll: PropTypes.bool.isRequired,
    isHexForm: PropTypes.bool.isRequired,
    isPause: PropTypes.bool.isRequired,
    isShowProtocol: PropTypes.bool.isRequired,
    intl: intlShape.isRequired,
    onAddToHistory: PropTypes.func.isRequired,
    onNoPeripheralIsConnected: PropTypes.func.isRequired,
    onSetBaudrate: PropTypes.func.isRequired,
    onSetEol: PropTypes.func.isRequired,
    onSwitchAutoScroll: PropTypes.func.isRequired,
    onSwitchHexForm: PropTypes.func.isRequired,
    onSwitchPause: PropTypes.func.isRequired,
    onSwitchShowProtocol: PropTypes.func.isRequired,
    peripheralName: PropTypes.string,
    serialportMenuOpen: PropTypes.bool.isRequired,
    vm: PropTypes.instanceOf(VM).isRequired
};

const mapStateToProps = state => ({
    baudrate: state.scratchGui.hardwareConsole.baudrate,
    deviceId: state.scratchGui.device.deviceId,
    eol: state.scratchGui.hardwareConsole.eol,
    history: state.scratchGui.hardwareConsole.history,
    isAutoScroll: state.scratchGui.hardwareConsole.isAutoScroll,
    isHexForm: state.scratchGui.hardwareConsole.isHexForm,
    isPause: state.scratchGui.hardwareConsole.isPause,
    isShowProtocol: state.scratchGui.hardwareConsole.isShowProtocol,
    peripheralName: state.scratchGui.connectionModal.peripheralName,
    serialportMenuOpen: serialportMenuOpen(state),
    vm: state.scratchGui.vm
});

const mapDispatchToProps = dispatch => ({
    handleClickSerialportMenu: () => dispatch(openSerialportMenu()),
    handleRequestSerialportMenu: () => dispatch(closeSerialportMenu()),
    onAddToHistory: text => dispatch(addToHistory(text)),
    onNoPeripheralIsConnected: () => showAlertWithTimeout(dispatch, 'connectAPeripheralFirst'),
    onSetBaudrate: baudrate => dispatch(setBaudrate(baudrate)),
    onSetEol: eol => dispatch(setEol(eol)),
    onSwitchAutoScroll: () => dispatch(switchAutoScroll()),
    onSwitchHexForm: () => dispatch(switchHexForm()),
    onSwitchPause: () => dispatch(switchPause()),
    onSwitchShowProtocol: () => dispatch(switchShowProtocol())
});

export default compose(
    injectIntl,
    connect(
        mapStateToProps,
        mapDispatchToProps
    )
)(HardwareConsole);
