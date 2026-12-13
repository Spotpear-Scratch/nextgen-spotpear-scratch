import PropTypes from 'prop-types';
import React from 'react';
import bindAll from 'lodash.bindall';

import {connect} from 'react-redux';
import {compose} from 'redux';
import {injectIntl} from 'react-intl';

import {showAlertWithTimeout} from '../reducers/alerts';
import {setCodeEditorValue, toggleLock} from '../reducers/code';

import {STAGE_DISPLAY_SIZES} from '../lib/layout-constants.js';
import {loadLayout, saveLayout, resizePanel, resizeConsole} from '../lib/hardware-layout';
import {getLanguageFromDeviceType} from '../lib/device';

import HardwareComponent from '../components/hardware/hardware.jsx';

class Hardware extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleCodeEditorDidMount',
            'handleCodeEditorReadOnlyEditAttempt',
            'handleCodeEditorChange',
            'handleClickCodeEditorLock',
            'handleDragPanelEdge',
            'handleDragConsoleEdge',
            'handleDragEnd'
        ]);
        const storage = typeof localStorage === 'undefined' ? null : localStorage;
        const saved = loadLayout(storage);
        this.state = {panelWidth: saved.panelWidth, consoleHeight: saved.consoleHeight};
        this.dragStart = null;
    }

    componentDidUpdate (prevProps, prevState) {
        if (prevState.panelWidth !== this.state.panelWidth) {
            // Blockly sizes its workspace from the window; tell it the panel moved.
            window.dispatchEvent(new Event('resize'));
        }
    }

    currentSizes () {
        const panel = document.querySelector('[data-testid="hardware-panel"]');
        const console_ = document.querySelector('[data-testid="hardware-console-panel"] [class*="console-array"]');
        return {
            panelWidth: panel ? panel.getBoundingClientRect().width : this.state.panelWidth,
            panelHeight: panel ? panel.getBoundingClientRect().height : window.innerHeight,
            consoleHeight: console_ ? console_.getBoundingClientRect().height : this.state.consoleHeight
        };
    }

    handleDragPanelEdge (dx) {
        if (!this.dragStart) this.dragStart = this.currentSizes();
        this.setState({panelWidth: resizePanel(this.dragStart.panelWidth, dx, window.innerWidth)});
    }

    handleDragConsoleEdge (dx, dy) {
        if (!this.dragStart) this.dragStart = this.currentSizes();
        this.setState({consoleHeight: resizeConsole(this.dragStart.consoleHeight, dy, this.dragStart.panelHeight)});
    }

    handleDragEnd () {
        this.dragStart = null;
        const storage = typeof localStorage === 'undefined' ? null : localStorage;
        saveLayout(storage, {panelWidth: this.state.panelWidth, consoleHeight: this.state.consoleHeight});
    }

    handleCodeEditorDidMount (view) {
        if (process.env.NODE_ENV !== 'production' && typeof window !== 'undefined') {
            // Test hook (see test/playwright/spotpear-device.spec.js)
            window.__spotpearTestHooks = Object.assign(window.__spotpearTestHooks || {}, {codeEditorView: view});
        }
    }

    handleCodeEditorReadOnlyEditAttempt () {
        this.props.onCodeEditorIsLocked();
    }

    handleCodeEditorChange (newValue) {
        this.props.onSetCodeEditorValue(newValue);
    }

    handleClickCodeEditorLock () {
        this.props.onToggleCodeEditorLock();
    }

    render () {
        const isCodeEditorLocked = this.props.isCodeEditorLocked;
        const codeEditorLanguage = getLanguageFromDeviceType(this.props.deviceType);
        return (
            <HardwareComponent
                codeEditorLanguage={codeEditorLanguage}
                codeEditorValue={this.props.codeEditorValue}
                isCodeEditorLocked={isCodeEditorLocked}
                stageSize={this.props.stageSize}
                panelWidth={this.state.panelWidth}
                consoleHeight={this.state.consoleHeight}
                onDragPanelEdge={this.handleDragPanelEdge}
                onDragConsoleEdge={this.handleDragConsoleEdge}
                onDragEnd={this.handleDragEnd}
                onCodeEditorDidMount={this.handleCodeEditorDidMount}
                onCodeEditorReadOnlyEditAttempt={this.handleCodeEditorReadOnlyEditAttempt}
                onCodeEditorChange={this.handleCodeEditorChange}
                onClickCodeEditorLock={this.handleClickCodeEditorLock}
            />
        );
    }
}

Hardware.propTypes = {
    codeEditorValue: PropTypes.string,
    deviceType: PropTypes.string,
    isCodeEditorLocked: PropTypes.bool.isRequired,
    onCodeEditorIsLocked: PropTypes.func.isRequired,
    onSetCodeEditorValue: PropTypes.func.isRequired,
    onToggleCodeEditorLock: PropTypes.func.isRequired,
    stageSize: PropTypes.oneOf(Object.keys(STAGE_DISPLAY_SIZES)).isRequired
};

const mapStateToProps = state => ({
    codeEditorValue: state.scratchGui.code.codeEditorValue,
    deviceType: state.scratchGui.device.deviceType,
    isCodeEditorLocked: state.scratchGui.code.isCodeEditorLocked
});

const mapDispatchToProps = dispatch => ({
    onCodeEditorIsLocked: () => showAlertWithTimeout(dispatch, 'codeEditorIsLocked'),
    onSetCodeEditorValue: value => {
        dispatch(setCodeEditorValue(value));
    },
    onToggleCodeEditorLock: () => dispatch(toggleLock())
});

export default compose(
    injectIntl,
    connect(
        mapStateToProps,
        mapDispatchToProps
    )
)(Hardware);
