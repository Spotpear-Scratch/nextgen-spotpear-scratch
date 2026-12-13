import React from 'react';
import PropTypes from 'prop-types';
import Box from '../box/box.jsx';
import classNames from 'classnames';

import {STAGE_DISPLAY_SIZES} from '../../lib/layout-constants.js';
import {getStageDimensions} from '../../lib/screen-utils.js';
import CodeEditor from '../../containers/code-editor.jsx';
import HardwareConsole from '../../containers/hardware-console.jsx';
import Splitter from './splitter.jsx';
import BoardBanner from '../../containers/board-banner.jsx'; // OpenBlock / SpotPear: connect policy banner

import styles from './hardware.css';

import lockIcon from './icon--lock.svg';
import unlockIcon from './icon--unlock.svg';

const HardwareComponent = props => {
    const {
        codeEditorLanguage,
        codeEditorValue,
        isCodeEditorLocked,
        onCodeEditorDidMount,
        onCodeEditorChange,
        onCodeEditorReadOnlyEditAttempt,
        onClickCodeEditorLock,
        stageSize,
        panelWidth,
        consoleHeight,
        onDragPanelEdge,
        onDragConsoleEdge,
        onDragEnd
    } = props;
    const stageDimensions = getStageDimensions(stageSize, null);
    // The panel is as wide as the stage it replaces unless the user dragged its edge (container state).
    const width = panelWidth || (stageDimensions.width + 2);
    return (
        <Box
            className={styles.hardwareWrapper}
            data-testid="hardware-panel"
            style={{width}}
        >
            <Splitter
                label="Resize the code panel"
                orientation="vertical"
                testId="hardware-panel-splitter"
                onDrag={onDragPanelEdge}
                onDragEnd={onDragEnd}
            />
            <BoardBanner />{/* OpenBlock / SpotPear: connect-policy banner (docs section 3) */}
            <Box className={classNames(styles.codeEditorWrapper)}>
                <button
                    className={classNames(styles.button, styles.lockButton)}
                    onClick={onClickCodeEditorLock}
                >
                    <img
                        alt="Lock"
                        className={classNames(styles.lockIcon)}
                        src={isCodeEditorLocked ? lockIcon : unlockIcon}
                    />
                </button>
                <CodeEditor
                    value={codeEditorValue}
                    language={codeEditorLanguage}
                    readOnly={isCodeEditorLocked}
                    editorDidMount={onCodeEditorDidMount}
                    onChange={onCodeEditorChange}
                    onReadOnlyEditAttempt={onCodeEditorReadOnlyEditAttempt}
                />
            </Box>
            <Box
                className={classNames(styles.hardwareConsoleWrapper)}
                data-testid="hardware-console-panel"
                style={consoleHeight ? {'--spotpear-console-height': `${consoleHeight}px`} : null}
            >
                <Splitter
                    label="Resize the console"
                    orientation="horizontal"
                    testId="hardware-console-splitter"
                    onDrag={onDragConsoleEdge}
                    onDragEnd={onDragEnd}
                />
                <HardwareConsole />
            </Box>
        </Box>
    );
};

HardwareComponent.propTypes = {
    codeEditorLanguage: PropTypes.string,
    codeEditorValue: PropTypes.string,
    isCodeEditorLocked: PropTypes.bool,
    onCodeEditorDidMount: PropTypes.func,
    onCodeEditorChange: PropTypes.func,
    onCodeEditorReadOnlyEditAttempt: PropTypes.func,
    onClickCodeEditorLock: PropTypes.func,
    consoleHeight: PropTypes.number,
    onDragConsoleEdge: PropTypes.func,
    onDragEnd: PropTypes.func,
    onDragPanelEdge: PropTypes.func,
    panelWidth: PropTypes.number,
    stageSize: PropTypes.oneOf(Object.keys(STAGE_DISPLAY_SIZES)).isRequired
};

export default HardwareComponent;
