/**
 * OpenBlock / SpotPear: the steps of the connection dialog for a hardware board (docs/design-connect-flow.md).
 * The container (containers/connection-modal.jsx) drives the identification and decides the step from the
 * VM's connect-policy verdict (lib/connect-flow.js); these components only render and call back.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback, useState} from 'react';
import {FormattedMessage} from 'react-intl';

import Box from '../box/box.jsx';
import {copyEditorAddress} from '../../lib/spotpear-browser';
import Dots from './dots.jsx';
import backIcon from './icons/back.svg';
import flashIcon from './icons/flash-chip.svg'; // the chip with an arrow down into it (the user's design)
import radarIcon from './icons/searching.png';
import refreshIcon from './icons/refresh.svg';
import styles from './connection-modal.css';

/** The glyph of a dialog button: the back arrow, the flash glyph or the refresh arrows, left of the label. */
const ButtonGlyph = ({src, back}) => (
    <img
        alt=""
        className={classNames(styles.buttonIconLeft, {[styles.buttonIconBack]: back})}
        draggable={false}
        src={src}
    />
);
ButtonGlyph.propTypes = {back: PropTypes.bool, src: PropTypes.string.isRequired};

const BackToEditorButton = ({onClick, className}) => (
    <button
        className={classNames(styles.connectionButton, className)}
        data-testid="connect-back"
        onClick={onClick}
    >
        <ButtonGlyph
            back
            src={backIcon}
        />
        <FormattedMessage
            defaultMessage="Back to editor"
            description="Button of the connection dialog that returns to the editor without a board"
            id="gui.connection.backToEditor"
        />
    </button>
);
BackToEditorButton.propTypes = {className: PropTypes.string, onClick: PropTypes.func};

/**
 * The two-column table of a board and the editor's image.
 * @param {object} props - `columns` from `versionColumns`
 * @returns {React.ReactElement} the table
 */
const VersionTable = ({columns}) => {
    const dash = '—';
    const cell = value => (value ? value : dash);
    return (
        <table
            className={styles.versionTable}
            data-testid="version-table"
        >
            <thead>
                <tr>
                    <th />
                    <th>
                        <FormattedMessage
                            defaultMessage="Board"
                            description="Column of the version dialog: what the connected board reports"
                            id="gui.connection.version.board"
                        />
                    </th>
                    <th>
                        <FormattedMessage
                            defaultMessage="Editor"
                            description="Column of the version dialog: the image this editor ships"
                            id="gui.connection.version.editor"
                        />
                    </th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <td>
                        <FormattedMessage
                            defaultMessage="Name"
                            description="Row of the version dialog"
                            id="gui.connection.version.name"
                        />
                    </td>
                    <td data-testid="version-board-name">{cell(columns.board.name)}</td>
                    <td>{cell(columns.editor.name)}</td>
                </tr>
                <tr>
                    <td>
                        <FormattedMessage
                            defaultMessage="Image"
                            description="Row of the version dialog: the firmware image version"
                            id="gui.connection.version.image"
                        />
                    </td>
                    <td data-testid="version-board-image">{cell(columns.board.image)}</td>
                    <td data-testid="version-editor-image">{cell(columns.editor.image)}</td>
                </tr>
                <tr>
                    <td>
                        <FormattedMessage
                            defaultMessage="Built"
                            description="Row of the version dialog: the build date"
                            id="gui.connection.version.built"
                        />
                    </td>
                    <td>{cell(columns.board.built)}</td>
                    <td>{cell(columns.editor.built)}</td>
                </tr>
                <tr>
                    <td>
                        <FormattedMessage
                            defaultMessage="API"
                            description="Row of the version dialog: the board API version"
                            id="gui.connection.version.api"
                        />
                    </td>
                    <td data-testid="version-board-api">{cell(columns.board.api)}</td>
                    <td data-testid="version-editor-api">{cell(columns.editor.api)}</td>
                </tr>
            </tbody>
        </table>
    );
};
VersionTable.propTypes = {
    columns: PropTypes.shape({board: PropTypes.object, editor: PropTypes.object}).isRequired
};

/** Looking for the board on the port and identifying it. */
const IdentifyStep = props => (
    <Box className={styles.body}>
        <Box className={styles.activityArea}>
            <div className={styles.activityAreaInfo}>
                <div className={styles.centeredRow}>
                    <img
                        className={classNames(styles.radarSmall, styles.radarSpin)}
                        src={radarIcon}
                    />
                    {props.switchingTo ? (
                        <FormattedMessage
                            defaultMessage="Switching the editor to {board}…"
                            description="Text of the connection dialog while the editor switches to the detected board"
                            id="gui.connection.switching"
                            values={{board: props.switchingTo}}
                        />
                    ) : (
                        <FormattedMessage
                            defaultMessage="Looking for the board and checking it…"
                            description="Text of the connection dialog while the board on the port is identified"
                            id="gui.connection.identifying"
                        />
                    )}
                </div>
            </div>
        </Box>
        <Box className={styles.bottomArea}>
            <Dots
                className={styles.bottomAreaItem}
                counter={0}
                total={3}
            />
            <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                <BackToEditorButton onClick={props.onCancel} />
            </div>
        </Box>
    </Box>
);
IdentifyStep.propTypes = {onCancel: PropTypes.func.isRequired, switchingTo: PropTypes.string};

/** Nothing that answers like our firmware: offer the selected board's image. */
const UnknownSoftwareStep = props => (
    <Box className={styles.body}>
        <Box className={classNames(styles.activityArea, styles.boardStep)}>
            <div
                className={styles.boardStepTitle}
                data-testid="connect-outcome"
                data-outcome="unknownSoftware"
            >
                <FormattedMessage
                    defaultMessage="Unknown board software"
                    description="Title of the connection dialog step for a board without the Scratch MicroPython firmware"
                    id="gui.connection.unknownSoftware.title"
                />
            </div>
            <div className={styles.boardStepText}>
                <FormattedMessage
                    defaultMessage="This board does not answer like a board with the Scratch MicroPython software. You may flash it with the Scratch MicroPython software for {board} to use it with this editor (API {api}, image {image} built {built})."
                    description="Explanation shown for a board without the Scratch MicroPython firmware"
                    id="gui.connection.unknownSoftware.text"
                    values={{
                        board: props.boardName || '?',
                        api: props.editor.api || '?',
                        image: props.editor.image || '?',
                        built: props.editor.built || '?'
                    }}
                />
            </div>
            {props.detail ? <div className={styles.boardStepDetail}>{props.detail}</div> : null}
        </Box>
        <Box className={styles.bottomArea}>
            <Dots
                error
                className={styles.bottomAreaItem}
                total={3}
            />
            <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                <BackToEditorButton onClick={props.onCancel} />
                <button
                    className={styles.connectionButton}
                    data-testid="connect-flash"
                    disabled={!props.canFlash}
                    onClick={props.onFlash}
                >
                    <ButtonGlyph src={flashIcon} />
                    <FormattedMessage
                        defaultMessage="Flash / Update board"
                        description="Button that flashes the selected board's firmware onto the board"
                        id="gui.connection.flashUpdateBoard"
                    />
                </button>
            </div>
        </Box>
    </Box>
);
/**
 * The chip sits in the ROM's download mode (BOOT0 low at reset): the ladder reset it once and it came back the
 * same way (docs/design-board-recovery.md, decisions 17-18). Try again once the key is released, or flash it.
 */
const InBootloaderStep = props => (
    <Box className={styles.body}>
        <Box className={classNames(styles.activityArea, styles.boardStep)}>
            <div
                className={styles.boardStepTitle}
                data-testid="connect-outcome"
                data-outcome="inBootloader"
            >
                <FormattedMessage
                    defaultMessage="Board in BOOT0 reflash mode"
                    description="Title of the connection dialog step for a board sitting in the ESP32 ROM download mode"
                    id="gui.connection.inBootloader.title"
                />
            </div>
            <div className={styles.boardStepText}>
                <FormattedMessage
                    defaultMessage="This board is in its ROM download mode (the BOOT0 emergency / reflash mode): its BOOT0 key is held down or GPIO0 is tied low, so it did not start its firmware. The editor reset it once and it came back the same way. Release the key and try again to boot normally, or flash the Scratch MicroPython software for {board} and then release it."
                    description="Explanation shown for a board sitting in the ESP32 ROM download mode"
                    id="gui.connection.inBootloader.text"
                    values={{board: props.boardName || '?'}}
                />
            </div>
        </Box>
        <Box className={styles.bottomArea}>
            <Dots
                error
                className={styles.bottomAreaItem}
                total={3}
            />
            <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                <BackToEditorButton onClick={props.onCancel} />
                <button
                    className={styles.connectionButton}
                    data-testid="connect-retry"
                    onClick={props.onRetry}
                >
                    <ButtonGlyph src={refreshIcon} />
                    <FormattedMessage
                        defaultMessage="Try again"
                        description="Button that identifies the board again after the BOOT0 key was released"
                        id="gui.connection.inBootloader.tryAgain"
                    />
                </button>
                <button
                    className={styles.connectionButton}
                    data-testid="connect-flash"
                    disabled={!props.canFlash}
                    onClick={props.onFlash}
                >
                    <ButtonGlyph src={flashIcon} />
                    <FormattedMessage
                        defaultMessage="Flash / Update board"
                        description="Button that flashes the selected board's firmware onto the board"
                        id="gui.connection.flashUpdateBoard"
                    />
                </button>
            </div>
        </Box>
    </Box>
);
InBootloaderStep.propTypes = {
    boardName: PropTypes.string,
    canFlash: PropTypes.bool,
    onCancel: PropTypes.func.isRequired,
    onFlash: PropTypes.func,
    onRetry: PropTypes.func
};

UnknownSoftwareStep.propTypes = {
    boardName: PropTypes.string,
    canFlash: PropTypes.bool,
    detail: PropTypes.string,
    editor: PropTypes.object.isRequired,
    onCancel: PropTypes.func.isRequired,
    onFlash: PropTypes.func.isRequired
};

/** Our firmware, but a board id this editor has no profile for. */
const UnknownBoardStep = props => (
    <Box className={styles.body}>
        <Box className={classNames(styles.activityArea, styles.boardStep)}>
            <div
                className={styles.boardStepTitle}
                data-testid="connect-outcome"
                data-outcome="unknownBoard"
            >
                <FormattedMessage
                    defaultMessage="Unknown board"
                    description="Title of the connection dialog step for a board id the editor does not know"
                    id="gui.connection.unknownBoard.title"
                />
            </div>
            <div className={styles.boardStepText}>
                <FormattedMessage
                    defaultMessage="This board runs the Scratch MicroPython software and calls itself {boardId} ({name}, image {image}, API {api}), but this editor has no profile for it. It may be added from its URL on the boards page."
                    description="Explanation shown for a board whose id is not in the editor's board list"
                    id="gui.connection.unknownBoard.text"
                    values={{
                        boardId: props.compatibility.boardId || '?',
                        name: props.compatibility.boardName || '?',
                        image: props.compatibility.firmwareVersion || '?',
                        api: props.compatibility.boardApi || '?'
                    }}
                />
            </div>
        </Box>
        <Box className={styles.bottomArea}>
            <Dots
                error
                className={styles.bottomAreaItem}
                total={3}
            />
            <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                <BackToEditorButton onClick={props.onCancel} />
            </div>
        </Box>
    </Box>
);
UnknownBoardStep.propTypes = {
    compatibility: PropTypes.object.isRequired,
    onCancel: PropTypes.func.isRequired
};

/** The board on the cable is another profile this editor knows: switch, with the project prompts. */
class SwitchBoardStep extends React.Component {
    constructor (props) {
        super(props);
        this.state = {stage: 'ask'}; // ask | save | replace
        this.handleSwitch = this.handleSwitch.bind(this);
        this.handleSaved = this.handleSaved.bind(this);
        this.handleSkipSave = this.handleSkipSave.bind(this);
    }
    handleSwitch () {
        if (this.props.projectChanged) {
            this.setState({stage: 'save'});
        } else if (this.props.projectHasBlocks) {
            this.setState({stage: 'replace'});
        } else {
            // a new, unchanged project: nothing to lose, switch silently
            this.props.onSwitchBoard();
        }
    }
    handleSaved () {
        if (this.props.onSaveProject) this.props.onSaveProject();
        this.setState({stage: 'replace'});
    }
    handleSkipSave () {
        this.setState({stage: 'replace'});
    }
    render () {
        const {target, compatibility, selectedName, editor, canFlash} = this.props;
        const {stage} = this.state;
        return (
            <Box className={styles.body}>
                <Box className={classNames(styles.activityArea, styles.boardStep)}>
                    <div
                        className={styles.boardStepTitle}
                        data-testid="connect-outcome"
                        data-outcome="switchBoard"
                        data-stage={stage}
                    >
                        <FormattedMessage
                            defaultMessage="The board you connected to identifies as a {detected}, but the project is set up for {selected}."
                            description="Title of the connection dialog step when the connected board is another known board"
                            id="gui.connection.switchBoard.title"
                            values={{detected: target.name, selected: selectedName}}
                        />
                    </div>
                    {stage === 'ask' && (
                        <div className={styles.boardStepDetail}>
                            <FormattedMessage
                                defaultMessage="{name}, image {image}, API {api}"
                                description="What the connected board reported, under the switch-board step's title"
                                id="gui.connection.switchBoard.detected"
                                values={{
                                    name: compatibility.boardName || '?',
                                    image: compatibility.firmwareVersion || '?',
                                    api: compatibility.boardApi || '?'
                                }}
                            />
                        </div>
                    )}
                    <div className={styles.boardStepText}>
                        {stage === 'ask' && (
                            // docs/design-connect-flow.md decision 8: the three ways out, each with its button.
                            <ol
                                className={styles.boardStepOptions}
                                data-testid="switch-options"
                            >
                                <li className={styles.boardStepOption}>
                                    <FormattedMessage
                                        defaultMessage="Keep the editor's board, {selected}, as it is and disconnect from the {detected}."
                                        description="First option of the switch-board step"
                                        id="gui.connection.switchBoard.option.keep"
                                        values={{detected: target.name, selected: selectedName}}
                                    />
                                </li>
                                <li className={styles.boardStepOption}>
                                    <FormattedMessage
                                        defaultMessage="Switch the editor to {detected}. A fresh project opens with the palette for this board."
                                        description="Second option of the switch-board step"
                                        id="gui.connection.switchBoard.option.switch"
                                        values={{detected: target.name}}
                                    />
                                </li>
                                <li className={styles.boardStepOption}>
                                    <FormattedMessage
                                        defaultMessage="Reflash the connected board to match the editor's board, {selected} (image {image}, API {api})."
                                        description="Third option of the switch-board step"
                                        id="gui.connection.switchBoard.option.reflash"
                                        values={{
                                            selected: selectedName,
                                            image: (editor && editor.image) || '?',
                                            api: (editor && editor.api) || '?'
                                        }}
                                    />
                                    <div className={styles.boardStepWarning}>
                                        <FormattedMessage
                                            defaultMessage="NOTE: flashing the wrong software onto a board can result in permanent hardware damage. This editor cannot detect which hardware board is connected; please confirm it visually before proceeding."
                                            description="Warning under the reflash option of the switch-board step"
                                            id="gui.connection.switchBoard.reflashWarning"
                                        />
                                    </div>
                                    {canFlash ? null : (
                                        <div className={styles.boardStepDetail}>
                                            <FormattedMessage
                                                defaultMessage="No software image is bundled for {selected} yet."
                                                description="Shown when the selected board has no firmware image to flash"
                                                id="gui.connection.switchBoard.noImage"
                                                values={{selected: selectedName}}
                                            />
                                        </div>
                                    )}
                                </li>
                            </ol>
                        )}
                        {stage === 'save' && (
                            <FormattedMessage
                                defaultMessage="Your project has unsaved changes. Save it to your computer first?"
                                description="Save prompt of the switch-board step"
                                id="gui.connection.switchBoard.save"
                            />
                        )}
                        {stage === 'replace' && (
                            <FormattedMessage
                                defaultMessage="The project will be replaced with a blank one because the board changed. Continue?"
                                description="Replace warning of the switch-board step"
                                id="gui.connection.switchBoard.replace"
                            />
                        )}
                    </div>
                </Box>
                <Box className={styles.bottomArea}>
                    <Dots
                        className={styles.bottomAreaItem}
                        counter={1}
                        total={3}
                    />
                    <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                        {stage === 'ask' && (
                            <React.Fragment>
                                <button
                                    className={styles.connectionButton}
                                    data-testid="connect-keep"
                                    onClick={this.props.onCancel}
                                >
                                    <ButtonGlyph
                                        back
                                        src={backIcon}
                                    />
                                    <FormattedMessage
                                        defaultMessage="1. Return to editor"
                                        description="Button of the switch-board step that keeps the selected board and closes the dialog"
                                        id="gui.connection.switchBoard.keep"
                                    />
                                </button>
                                <button
                                    className={styles.connectionButton}
                                    data-testid="connect-switch"
                                    onClick={this.handleSwitch}
                                >
                                    <FormattedMessage
                                        defaultMessage="2. Switch"
                                        description="Button of the switch-board step that switches the editor to the detected board"
                                        id="gui.connection.switchBoard.switch"
                                    />
                                </button>
                                <button
                                    className={classNames(styles.connectionButton, styles.redButton)}
                                    data-testid="connect-reflash"
                                    disabled={!canFlash}
                                    onClick={this.props.onFlash}
                                >
                                    <ButtonGlyph src={flashIcon} />
                                    <FormattedMessage
                                        defaultMessage="3. Reflash"
                                        description="Button of the switch-board step that flashes the selected board's software onto the connected board"
                                        id="gui.connection.switchBoard.reflash"
                                    />
                                </button>
                            </React.Fragment>
                        )}
                        {stage === 'save' && (
                            <React.Fragment>
                                <button
                                    className={styles.connectionButton}
                                    data-testid="connect-save"
                                    onClick={this.handleSaved}
                                >
                                    <FormattedMessage
                                        defaultMessage="Save to your computer"
                                        description="Button that downloads the project before the board switch"
                                        id="gui.connection.switchBoard.saveButton"
                                    />
                                </button>
                                <button
                                    className={classNames(styles.connectionButton, styles.redButton)}
                                    data-testid="connect-skip-save"
                                    onClick={this.handleSkipSave}
                                >
                                    <FormattedMessage
                                        defaultMessage="Continue without saving"
                                        description="Button that skips saving before the board switch"
                                        id="gui.connection.switchBoard.skipSave"
                                    />
                                </button>
                            </React.Fragment>
                        )}
                        {stage === 'replace' && (
                            <React.Fragment>
                                <BackToEditorButton onClick={this.props.onCancel} />
                                <button
                                    className={classNames(styles.connectionButton, styles.redButton)}
                                    data-testid="connect-replace"
                                    onClick={this.props.onSwitchBoard}
                                >
                                    <FormattedMessage
                                        defaultMessage="Replace the project and switch"
                                        description="Button that confirms the project replacement and the board switch"
                                        id="gui.connection.switchBoard.replaceButton"
                                    />
                                </button>
                            </React.Fragment>
                        )}
                    </div>
                </Box>
            </Box>
        );
    }
}
SwitchBoardStep.propTypes = {
    canFlash: PropTypes.bool,
    compatibility: PropTypes.object.isRequired,
    editor: PropTypes.shape({image: PropTypes.string, api: PropTypes.string}),
    onCancel: PropTypes.func.isRequired,
    onFlash: PropTypes.func,
    onSaveProject: PropTypes.func,
    onSwitchBoard: PropTypes.func.isRequired,
    projectChanged: PropTypes.bool,
    projectHasBlocks: PropTypes.bool,
    selectedName: PropTypes.string,
    target: PropTypes.shape({name: PropTypes.string, deviceId: PropTypes.string}).isRequired
};

/** The version dialog: the two columns, the verdict, Cancel / OK / Reflash. */
const VersionStep = props => {
    const {buttons, columns, compatibility} = props;
    return (
        <Box className={styles.body}>
            <Box className={classNames(styles.activityArea, styles.boardStep)}>
                <div
                    className={styles.boardStepTitle}
                    data-testid="connect-outcome"
                    data-outcome="version"
                    data-state={compatibility.state}
                >
                    {compatibility.boardName || compatibility.machine}
                </div>
                <VersionTable columns={columns} />
                <div
                    className={classNames(styles.boardStepText, {[styles.boardStepWarning]: !buttons.ok || buttons.warning})}
                    data-testid="version-verdict"
                >
                    {compatibility.reason}
                </div>
            </Box>
            <Box className={styles.bottomArea}>
                <Dots
                    className={styles.bottomAreaItem}
                    counter={1}
                    total={3}
                />
                <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                    <BackToEditorButton onClick={props.onCancel} />
                    <button
                        className={classNames(styles.connectionButton, {[styles.redButton]: !buttons.ok})}
                        data-testid="connect-flash"
                        disabled={!props.canFlash}
                        onClick={props.onFlash}
                    >
                        <ButtonGlyph src={flashIcon} />
                        {buttons.flashLabel === 'Flash to latest' ? (
                            <FormattedMessage
                                defaultMessage="Flash to latest"
                                description="Button that flashes the editor's newer image onto the board"
                                id="gui.connection.flashToLatest"
                            />
                        ) : (
                            <FormattedMessage
                                defaultMessage="Reflash"
                                description="Button that flashes the editor's image onto the board again"
                                id="gui.connection.reflash"
                            />
                        )}
                    </button>
                    {buttons.ok && (
                        <button
                            className={styles.connectionButton}
                            data-testid="connect-ok"
                            onClick={props.onOk}
                        >
                            <FormattedMessage
                                defaultMessage="OK"
                                description="Button that connects to the board as it is"
                                id="gui.connection.versionOk"
                            />
                        </button>
                    )}
                </div>
            </Box>
        </Box>
    );
};
VersionStep.propTypes = {
    buttons: PropTypes.shape({ok: PropTypes.bool, warning: PropTypes.bool, flashLabel: PropTypes.string}).isRequired,
    canFlash: PropTypes.bool,
    columns: PropTypes.object.isRequired,
    compatibility: PropTypes.object.isRequired,
    onCancel: PropTypes.func.isRequired,
    onFlash: PropTypes.func.isRequired,
    onOk: PropTypes.func.isRequired
};

/** The flash in progress. */
const FlashingStep = props => (
    <Box className={styles.body}>
        <Box className={classNames(styles.activityArea, styles.boardStep)}>
            <div
                className={styles.boardStepTitle}
                data-testid="connect-outcome"
                data-outcome="flashing"
            >
                <FormattedMessage
                    defaultMessage="Flashing {board}…"
                    description="Title of the connection dialog step while the firmware is written"
                    id="gui.connection.flashing.title"
                    values={{board: props.boardName || ''}}
                />
            </div>
            <div className={styles.flashBar}>
                <div
                    className={styles.flashBarFill}
                    data-testid="flash-percent"
                    data-percent={props.percent}
                    style={{width: `${props.percent}%`}}
                />
            </div>
            <pre
                className={styles.flashLog}
                data-testid="flash-log"
            >
                {props.lines.join('\n')}
            </pre>
        </Box>
        <Box className={styles.bottomArea}>
            <Dots
                className={styles.bottomAreaItem}
                counter={2}
                total={3}
            />
            <div className={classNames(styles.bottomAreaItem, styles.instructions)}>
                <FormattedMessage
                    defaultMessage="Keep the board plugged in. It restarts when the flash is done and is checked again."
                    description="Instruction shown while the firmware is written"
                    id="gui.connection.flashing.text"
                />
            </div>
        </Box>
    </Box>
);
FlashingStep.propTypes = {
    boardName: PropTypes.string,
    lines: PropTypes.arrayOf(PropTypes.string).isRequired,
    percent: PropTypes.number.isRequired
};

/**
 * The firmware could not be downloaded, or a download did not match the board's manifest (the flash fallback,
 * docs/design-repo-migration.md decision 7). The board was not touched: device-link checks every image before it
 * puts the board into its bootloader. Offers "Try again", the image's GitHub release and a file chooser.
 */
const FlashFailedStep = props => {
    const integrity = props.kind === 'integrity';
    return (
        <Box className={styles.body}>
            <Box className={classNames(styles.activityArea, styles.boardStep, styles.boardStepTall)}>
                <div
                    className={styles.boardStepTitle}
                    data-testid="connect-outcome"
                    data-outcome={integrity ? 'flashIntegrity' : 'flashDownload'}
                >
                    {integrity ? (
                        <FormattedMessage
                            defaultMessage="A firmware file is not the expected one"
                            description="Title of the connection dialog step when a downloaded firmware image does not match the board's manifest" // eslint-disable-line @stylistic/max-len
                            id="gui.connection.flashIntegrity.title"
                        />
                    ) : (
                        <FormattedMessage
                            defaultMessage="The firmware could not be downloaded"
                            description="Title of the connection dialog step when a firmware image could not be downloaded" // eslint-disable-line @stylistic/max-len
                            id="gui.connection.flashDownload.title"
                        />
                    )}
                </div>
                <div className={styles.boardStepText}>
                    {integrity ? (
                        <FormattedMessage
                            defaultMessage="{image} does not match this editor's board manifest (its checksum differs). Nothing was written to the board." // eslint-disable-line @stylistic/max-len
                            description="Explanation when a downloaded firmware image does not match the board's manifest" // eslint-disable-line @stylistic/max-len
                            id="gui.connection.flashIntegrity.text"
                            values={{image: props.imageName || '?'}}
                        />
                    ) : (
                        <FormattedMessage
                            defaultMessage="{image} could not be downloaded ({reason}). Your board was not touched: it still runs its current software." // eslint-disable-line @stylistic/max-len
                            description="Explanation when a firmware image could not be downloaded"
                            id="gui.connection.flashDownload.text"
                            values={{image: props.imageName || '?', reason: props.message || '?'}}
                        />
                    )}
                </div>
                <div className={classNames(styles.boardStepTitle, styles.fallbackHeading)}>
                    <FormattedMessage
                        defaultMessage="Or flash files you downloaded yourself"
                        description="Heading of the connection dialog's way to flash firmware files the user downloaded"
                        id="gui.connection.flashFallback.heading"
                    />
                </div>
                <ol className={styles.boardStepOptions}>
                    <li className={styles.boardStepOption}>
                        <FormattedMessage
                            defaultMessage="Download the files of {release} (GitHub)"
                            description="Step 1 of flashing downloaded firmware: the link to the image's GitHub release"
                            id="gui.connection.flashFallback.download"
                            values={{
                                release: (
                                    <a
                                        data-testid="flash-release-link"
                                        href={props.releaseHref}
                                        rel="noopener noreferrer"
                                        target="_blank"
                                    >
                                        {props.releaseTag || props.releaseHref}
                                    </a>
                                )
                            }}
                        />
                    </li>
                    <li className={styles.boardStepOption}>
                        <label className={classNames(styles.connectionButton, styles.fileButton)}>
                            <input
                                hidden
                                multiple
                                accept=".bin"
                                data-testid="flash-choose-files"
                                type="file"
                                onChange={props.onChooseFiles}
                            />
                            <FormattedMessage
                                defaultMessage="Choose the files…"
                                description="Button that opens a file chooser for firmware files the user downloaded"
                                id="gui.connection.flashFallback.choose"
                            />
                        </label>
                    </li>
                </ol>
                <div className={styles.boardStepDetail}>
                    {integrity ? (
                        <FormattedMessage
                            defaultMessage="A mismatch usually means a cached page and a newer site: reloading the editor also fixes it." // eslint-disable-line @stylistic/max-len
                            description="Hint when a downloaded firmware image does not match the board's manifest"
                            id="gui.connection.flashIntegrity.hint"
                        />
                    ) : (
                        <FormattedMessage
                            defaultMessage="Pick {images} together. Each is checked against the board's manifest before anything is written." // eslint-disable-line @stylistic/max-len
                            description="Hint on which firmware files to choose"
                            id="gui.connection.flashFallback.hint"
                            values={{images: props.imageNames.join(', ')}}
                        />
                    )}
                </div>
            </Box>
            <Box className={styles.bottomArea}>
                <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                    <BackToEditorButton onClick={props.onCancel} />
                    <button
                        className={styles.connectionButton}
                        data-testid="connect-retry"
                        onClick={props.onRetry}
                    >
                        <ButtonGlyph src={refreshIcon} />
                        <FormattedMessage
                            defaultMessage="Try again"
                            description="Button that downloads the firmware again"
                            id="gui.connection.flashFallback.tryAgain"
                        />
                    </button>
                </div>
            </Box>
        </Box>
    );
};
FlashFailedStep.propTypes = {
    imageName: PropTypes.string,
    imageNames: PropTypes.arrayOf(PropTypes.string).isRequired,
    kind: PropTypes.oneOf(['download', 'integrity']).isRequired,
    message: PropTypes.string,
    onCancel: PropTypes.func.isRequired,
    onChooseFiles: PropTypes.func.isRequired,
    onRetry: PropTypes.func.isRequired,
    releaseHref: PropTypes.string,
    releaseTag: PropTypes.string
};

/** The status of a chosen firmware file, as shown next to its name. */
const FILE_STATUS = {
    ok: '✓',
    missing: '✗',
    mismatch: '✗',
    extra: '–'
};

/** The files the user chose, checked against the manifest (lib/firmware-fallback.js `checkChosenFiles`). */
const FilesReadyStep = props => (
    <Box className={styles.body}>
        <Box className={classNames(styles.activityArea, styles.boardStep, styles.boardStepTall)}>
            <div
                className={styles.boardStepTitle}
                data-testid="connect-outcome"
                data-outcome={props.ready ? 'filesReady' : 'filesWrong'}
            >
                {props.ready ? (
                    <FormattedMessage
                        defaultMessage="Your files are ready"
                        description="Title of the connection dialog step when the chosen firmware files match the manifest" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.filesReady.title"
                    />
                ) : (
                    <FormattedMessage
                        defaultMessage="These files cannot be flashed"
                        description="Title of the connection dialog step when a chosen firmware file is missing or does not match" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.filesWrong.title"
                    />
                )}
            </div>
            <ul
                className={styles.fileRows}
                data-testid="flash-file-rows"
            >
                {props.rows.map(row => (
                    <li
                        className={classNames(styles.fileRow, {
                            [styles.fileRowBad]: row.status === 'missing' || row.status === 'mismatch'
                        })}
                        data-status={row.status}
                        key={row.name}
                    >
                        <span className={styles.fileRowMark}>{FILE_STATUS[row.status]}</span>
                        {row.name}
                        {row.status === 'missing' && (
                            <FormattedMessage
                                defaultMessage=" (not chosen)"
                                description="After a firmware file name: the file was not among the chosen files"
                                id="gui.connection.filesReady.missing"
                            />
                        )}
                        {row.status === 'mismatch' && (
                            <FormattedMessage
                                defaultMessage=" (does not match the manifest)"
                                description="After a firmware file name: its size or checksum differs from the manifest"
                                id="gui.connection.filesReady.mismatch"
                            />
                        )}
                        {row.status === 'extra' && (
                            <FormattedMessage
                                defaultMessage=" (not part of this image: ignored)"
                                description="After a chosen file name that is not one of the firmware images"
                                id="gui.connection.filesReady.extra"
                            />
                        )}
                    </li>
                ))}
            </ul>
            <div className={styles.boardStepText}>
                {props.ready ? (
                    <FormattedMessage
                        defaultMessage="They match the manifest of this editor's {board} image{version}."
                        description="Explanation when the chosen firmware files match the manifest"
                        id="gui.connection.filesReady.text"
                        values={{board: props.boardName || '', version: props.version ? `, version ${props.version}` : ''}} // eslint-disable-line @stylistic/max-len
                    />
                ) : (
                    <FormattedMessage
                        defaultMessage="Go back and choose the files of the release linked there, all together."
                        description="Explanation when a chosen firmware file is missing or does not match"
                        id="gui.connection.filesWrong.text"
                    />
                )}
            </div>
        </Box>
        <Box className={styles.bottomArea}>
            <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                <button
                    className={styles.connectionButton}
                    data-testid="flash-files-back"
                    onClick={props.onBack}
                >
                    <ButtonGlyph
                        back
                        src={backIcon}
                    />
                    <FormattedMessage
                        defaultMessage="Back"
                        description="Button that returns from the chosen firmware files to the previous step"
                        id="gui.connection.filesReady.back"
                    />
                </button>
                <button
                    className={styles.connectionButton}
                    data-testid="flash-files"
                    disabled={!props.ready}
                    onClick={props.onFlash}
                >
                    <ButtonGlyph src={flashIcon} />
                    <FormattedMessage
                        defaultMessage="Flash {board}"
                        description="Button that flashes the chosen firmware files"
                        id="gui.connection.filesReady.flash"
                        values={{board: props.boardName || ''}}
                    />
                </button>
            </div>
        </Box>
    </Box>
);
FilesReadyStep.propTypes = {
    boardName: PropTypes.string,
    onBack: PropTypes.func.isRequired,
    onFlash: PropTypes.func.isRequired,
    ready: PropTypes.bool.isRequired,
    rows: PropTypes.arrayOf(PropTypes.shape({name: PropTypes.string, status: PropTypes.string})).isRequired,
    version: PropTypes.string
};

/**
 * This browser has none of Web Serial, WebUSB or Web Bluetooth (TODO 24, lib/spotpear-browser.js): say so instead
 * of a connect attempt that fails. Projects can still be built and saved.
 */
const NoBrowserStep = props => {
    const [copied, setCopied] = useState(false);
    const handleCopy = useCallback(() => {
        copyEditorAddress().then(setCopied);
    }, []);
    return (
        <Box className={styles.body}>
            <Box className={classNames(styles.activityArea, styles.boardStep)}>
                <div
                    className={styles.boardStepTitle}
                    data-testid="connect-outcome"
                    data-outcome="noBrowser"
                >
                    <FormattedMessage
                        defaultMessage="This browser cannot reach boards"
                        description="Title of the connection dialog in a browser without Web Serial, WebUSB or Web Bluetooth" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.noBrowser.title"
                    />
                </div>
                <div className={styles.boardStepText}>
                    <FormattedMessage
                        defaultMessage="SpotPear Blocks talks to boards over USB with Web Serial, which Firefox and Safari do not have." // eslint-disable-line @stylistic/max-len
                        description="Why a browser without Web Serial cannot reach a board"
                        id="gui.connection.noBrowser.text"
                    />
                </div>
                <div className={styles.boardStepText}>
                    <FormattedMessage
                        defaultMessage="Open this page in {desktop} on a computer, or in {android}."
                        description="Which browsers can reach a board"
                        id="gui.connection.noBrowser.which"
                        values={{
                            desktop: <strong>{'Chrome, Edge or Opera'}</strong>,
                            android: <strong>{'Chrome on Android'}</strong>
                        }}
                    />
                </div>
                <div className={styles.boardStepDetail}>
                    <FormattedMessage
                        defaultMessage="You can still build, save and open projects here; connecting, uploading and flashing need one of those browsers." // eslint-disable-line @stylistic/max-len
                        description="What still works in a browser without Web Serial"
                        id="gui.connection.noBrowser.detail"
                    />
                </div>
            </Box>
            <Box className={styles.bottomArea}>
                <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                    <button
                        className={styles.connectionButton}
                        data-testid="copy-editor-address"
                        onClick={handleCopy}
                    >
                        {copied ? (
                            <FormattedMessage
                                defaultMessage="Address copied"
                                description="The copy-address button after the editor's address was copied"
                                id="gui.connection.noBrowser.copied"
                            />
                        ) : (
                            <FormattedMessage
                                defaultMessage="Copy the editor's address"
                                description="Button that copies the editor's address to open it in another browser"
                                id="gui.connection.noBrowser.copy"
                            />
                        )}
                    </button>
                    <button
                        className={styles.connectionButton}
                        data-testid="connect-back"
                        onClick={props.onCancel}
                    >
                        <FormattedMessage
                            defaultMessage="Keep working without a board"
                            description="Button that closes the connection dialog in a browser that cannot reach boards"
                            id="gui.connection.noBrowser.keepWorking"
                        />
                    </button>
                </div>
            </Box>
        </Box>
    );
};
NoBrowserStep.propTypes = {onCancel: PropTypes.func.isRequired};

export {
    BackToEditorButton,
    FilesReadyStep,
    FlashFailedStep,
    FlashingStep,
    NoBrowserStep,
    IdentifyStep,
    SwitchBoardStep,
    UnknownBoardStep,
    UnknownSoftwareStep,
    InBootloaderStep,
    VersionStep,
    VersionTable
};
