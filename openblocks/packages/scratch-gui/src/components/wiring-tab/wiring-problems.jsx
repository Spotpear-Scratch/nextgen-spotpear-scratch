/**
 * OpenBlock / SpotPear: the Wiring tab's problems list: every finding of the checker for the diagram as it is,
 * the most severe first. Clicking one points out the pins it is about.
 */
/* eslint-disable react/jsx-no-bind -- function components: the handlers close over hook state */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';

import WiringIcon from './wiring-icons.jsx';
import styles from './wiring-tab.css';

const messages = defineMessages({
    title: {
        id: 'gui.wiring.problemsTitle',
        defaultMessage: '{count, plural, =0 {No problems} one {# problem} other {# problems}}',
        description: 'Heading of the problems list of the wiring diagram'
    },
    toggle: {
        id: 'gui.wiring.problemsToggle',
        defaultMessage: 'Show or hide the problems',
        description: 'Accessibility label of the button that folds the problems list'
    },
    fine: {
        id: 'gui.wiring.problemsNone',
        defaultMessage: 'The wiring is fine.',
        description: 'Shown when the checker has nothing to report'
    }
});

const keyOf = verdict => `${verdict.code}|${verdict.pins.join(',')}|${verdict.parts.join(',')}`;

const WiringProblems = ({verdicts, onPointOut}) => {
    const intl = useIntl();
    const [open, setOpen] = useState(true);
    const worst = verdicts.length ? verdicts[0].level : 'ok';
    return (
        <section className={styles.problems}>
            <button
                type="button"
                className={styles.problemsHeader}
                aria-expanded={open}
                aria-label={intl.formatMessage(messages.toggle)}
                onClick={() => setOpen(!open)}
            >
                <span className={classNames(styles.levelDot, styles[`level-${worst}`])} />
                <span className={styles.problemsTitle}>
                    {intl.formatMessage(messages.title, {count: verdicts.length})}
                </span>
                <span className={classNames(styles.chevron, {[styles.chevronClosed]: !open})}>
                    <WiringIcon
                        name="chevron"
                        size={16}
                    />
                </span>
            </button>
            {open ? (
                <ul className={styles.problemsList}>
                    {verdicts.length ? null : (
                        <li className={classNames(styles.problemRow, styles.muted)}>
                            {intl.formatMessage(messages.fine)}
                        </li>
                    )}
                    {verdicts.map(verdict => (
                        <li key={keyOf(verdict)}>
                            <button
                                type="button"
                                className={styles.problemRow}
                                data-level={verdict.level}
                                data-verdict={verdict.code}
                                onClick={() => onPointOut(verdict)}
                            >
                                <span className={classNames(styles.levelDot, styles[`level-${verdict.level}`])} />
                                <span className={styles.problemText}>{verdict.message}</span>
                                <code className={styles.problemCode}>{verdict.code}</code>
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}
        </section>
    );
};

WiringProblems.propTypes = {
    onPointOut: PropTypes.func.isRequired,
    verdicts: PropTypes.arrayOf(PropTypes.shape({
        code: PropTypes.string,
        level: PropTypes.string,
        message: PropTypes.string,
        pins: PropTypes.arrayOf(PropTypes.string),
        parts: PropTypes.arrayOf(PropTypes.string)
    })).isRequired
};

export default WiringProblems;
