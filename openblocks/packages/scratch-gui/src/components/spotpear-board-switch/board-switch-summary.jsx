/**
 * OpenBlock / SpotPear: what a change of board did to the project (docs/design-board-switch.md decision 6),
 * shown once after `vm.switchBoard` emits `BOARD_SWITCHED`: the blocks that moved and those marked ✗, the pins to
 * choose again, the wires that moved and those left unattached. "Undo switch" puts the old board and the project
 * back; "Keep" (or closing the dialog) keeps the new board.
 */
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useState} from 'react';
import {FormattedMessage, defineMessages, useIntl} from 'react-intl';

import Modal from '../../containers/modal.jsx';
import {translateText} from '../../lib/spotpear-l10n';

import styles from './board-switch-summary.css';

const messages = defineMessages({
    title: {
        id: 'gui.spotpearBoardSwitch.title',
        defaultMessage: 'Board changed',
        description: 'Title of the dialog shown after the project changed board'
    }
});

/**
 * A block's text as the dialog names it: in the app's language, without its `[ARGUMENT]`s.
 * @param {string} text - the block's English text
 * @param {string} locale - the app's language
 * @returns {string} the words of the block
 */
const blockWords = (text, locale) => translateText(text, locale).replace(/\s*\[[A-Z0-9_]+\]\s*/g, ' ')
    .trim();

const BoardSwitchSummary = ({vm}) => {
    const intl = useIntl();
    const [summary, setSummary] = useState(null);
    useEffect(() => {
        vm.on('BOARD_SWITCHED', setSummary);
        return () => vm.removeListener('BOARD_SWITCHED', setSummary);
    }, [vm]);
    const handleKeep = useCallback(() => {
        vm.forgetBoardSwitch();
        setSummary(null);
    }, [vm]);
    const handleUndo = useCallback(() => {
        setSummary(null);
        vm.undoBoardSwitch();
    }, [vm]);
    if (!summary) return null;
    const to = summary.to.name;
    const {moved, notMoved} = summary.blocks;
    const {wires, pins} = summary;
    return (
        <Modal
            className={styles.modalContent}
            contentLabel={intl.formatMessage(messages.title)}
            id="spotpearBoardSwitch"
            onRequestClose={handleKeep}
        >
            <div
                className={styles.body}
                data-testid="spotpear-board-switch"
            >
                <div className={styles.lead}>
                    <FormattedMessage
                        defaultMessage="The project now uses the {to} instead of the {from}."
                        description="The board-change dialog: which board the project changed to"
                        id="gui.spotpearBoardSwitch.lead"
                        values={{to, from: summary.from.name}}
                    />
                </div>
                {moved > 0 && (
                    <div>
                        <FormattedMessage
                            defaultMessage="{count, plural, one {# block now runs on the {to}.} other {# blocks now run on the {to}.}}" // eslint-disable-line @stylistic/max-len
                            description="The board-change dialog: how many blocks exist on the new board too"
                            id="gui.spotpearBoardSwitch.moved"
                            values={{count: moved, to}}
                        />
                    </div>
                )}
                {notMoved.length > 0 && (
                    <div
                        className={styles.problem}
                        data-testid="spotpear-board-switch-not-moved"
                    >
                        <div className={styles.heading}>
                            <FormattedMessage
                                defaultMessage="Not on the {to}: these blocks are marked ✗ and the program cannot be uploaded until you replace or delete them." // eslint-disable-line @stylistic/max-len
                                description="The board-change dialog: heading of the blocks the new board does not have"
                                id="gui.spotpearBoardSwitch.notMoved"
                                values={{to}}
                            />
                        </div>
                        <ul className={styles.list}>
                            {notMoved.map(entry => (
                                <li key={entry.text}>
                                    {blockWords(entry.text, intl.locale)}
                                    {entry.count > 1 ? ` ×${entry.count}` : ''}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
                {pins.length > 0 && (
                    <div className={styles.problem}>
                        <div className={styles.heading}>
                            <FormattedMessage
                                defaultMessage="Choose these pins again: the {to} has no pin of that name."
                                description="The board-change dialog: heading of the pin menus that kept a pin the new board lacks" // eslint-disable-line @stylistic/max-len
                                id="gui.spotpearBoardSwitch.pins"
                                values={{to}}
                            />
                        </div>
                        <ul className={styles.list}>
                            {pins.map((entry, index) => (
                                <li key={index}>{`${blockWords(entry.block, intl.locale)}: ${entry.pin}`}</li>
                            ))}
                        </ul>
                    </div>
                )}
                {wires.moved.length > 0 && (
                    <div>
                        <div className={styles.heading}>
                            <FormattedMessage
                                defaultMessage="Wires moved to pads that can do the same:"
                                description="The board-change dialog: heading of the wires that went to another pad"
                                id="gui.spotpearBoardSwitch.wiresMoved"
                            />
                        </div>
                        <ul className={styles.list}>
                            {wires.moved.map(wire => (
                                <li key={`${wire.part}:${wire.pin}`}>
                                    {`${wire.part} ${wire.pin}: ${wire.from} → ${wire.to}`}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
                {wires.unattached.length > 0 && (
                    <div
                        className={styles.problem}
                        data-testid="spotpear-board-switch-unattached"
                    >
                        <div className={styles.heading}>
                            <FormattedMessage
                                defaultMessage="No pad of the {to} fits these wires, so they are no longer attached. Wire them again on the Wiring tab." // eslint-disable-line @stylistic/max-len
                                description="The board-change dialog: heading of the wires that could not be fitted"
                                id="gui.spotpearBoardSwitch.unattached"
                                values={{to}}
                            />
                        </div>
                        <ul className={styles.list}>
                            {wires.unattached.map(wire => (
                                <li key={`${wire.part}:${wire.pin}`}>
                                    <FormattedMessage
                                        defaultMessage="{part} {pin} (was on {was})"
                                        description="The board-change dialog: a wire left unattached and the pad it was on" // eslint-disable-line @stylistic/max-len
                                        id="gui.spotpearBoardSwitch.unattachedWire"
                                        values={{part: wire.part, pin: wire.pin, was: wire.was}}
                                    />
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
                <div className={styles.buttons}>
                    <button
                        className={styles.secondary}
                        data-testid="spotpear-board-switch-undo"
                        onClick={handleUndo}
                    >
                        <FormattedMessage
                            defaultMessage="Undo switch"
                            description="The board-change dialog: button that puts the old board and project back"
                            id="gui.spotpearBoardSwitch.undo"
                        />
                    </button>
                    <button
                        className={styles.primary}
                        data-testid="spotpear-board-switch-keep"
                        onClick={handleKeep}
                    >
                        <FormattedMessage
                            defaultMessage="Keep"
                            description="The board-change dialog: button that keeps the new board"
                            id="gui.spotpearBoardSwitch.keep"
                        />
                    </button>
                </div>
            </div>
        </Modal>
    );
};

BoardSwitchSummary.propTypes = {
    vm: PropTypes.shape({
        on: PropTypes.func.isRequired,
        removeListener: PropTypes.func.isRequired,
        forgetBoardSwitch: PropTypes.func.isRequired,
        undoBoardSwitch: PropTypes.func.isRequired
    }).isRequired
};

export default BoardSwitchSummary;
