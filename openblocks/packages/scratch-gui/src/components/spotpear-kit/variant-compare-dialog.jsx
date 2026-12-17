/**
 * OpenBlock / SpotPear: the versions of a board side by side (docs/design-kits.md decision 2). Asked when a kit
 * is chosen ("Which micro:bit do you have?": the versions with their pictures and how to tell them apart, then
 * what differs with this kit), and shown by the ⓘ next to the V1 | V2 switch. What differs comes from
 * `compareVariants` in `@spotpear/boards`; this component only lays it out.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback} from 'react';
import {FormattedMessage, defineMessages, useIntl} from 'react-intl';

import Modal from '../../containers/modal.jsx';
import {translateText} from '../../lib/spotpear-l10n';

import styles from './variant-compare-dialog.css';

const messages = defineMessages({
    question: {
        id: 'gui.spotpearKit.question',
        defaultMessage: 'Which {board} do you have?',
        description: 'Title of the dialog that asks which version of a board the person has, e.g. the micro:bit'
    },
    compare: {
        id: 'gui.spotpearKit.compare',
        defaultMessage: 'The versions of the {board}',
        description: 'Title of the dialog that compares the versions of a board'
    }
});

const STATUS_MARK = {ok: '✓', warn: '!', missing: '✗', info: ''};

const VariantCompareDialog = ({
    boardName, chosen, comparison, kitName, kitDescription, same, variants, onChoose, onClose, onDecideLater
}) => {
    const intl = useIntl();
    const say = useCallback(text => (text ? translateText(text, intl.locale) : ''), [intl.locale]);
    const handleChoose = useCallback(
        event => onChoose && onChoose(event.currentTarget.dataset.variant),
        [onChoose]
    );
    const asking = Boolean(onChoose);
    const title = intl.formatMessage(asking ? messages.question : messages.compare, {board: boardName});
    const rows = comparison ? comparison.rows : [];
    return (
        <Modal
            className={styles.modalContent}
            contentLabel={title}
            id="spotpearVariantCompare"
            onRequestClose={onClose}
        >
            <div
                className={styles.body}
                data-testid="spotpear-variant-compare"
            >
                {kitName && (
                    <div className={styles.kit}>
                        <div className={styles.kitName}>{kitName}</div>
                        {kitDescription && <div className={styles.kitDescription}>{kitDescription}</div>}
                    </div>
                )}
                <div className={styles.cards}>
                    {variants.map(variant => {
                        const content = (
                            <React.Fragment>
                                {variant.art && (
                                    <img
                                        alt=""
                                        className={styles.art}
                                        src={variant.art}
                                    />
                                )}
                                <span className={styles.cardName}>{`${boardName} ${variant.name}`}</span>
                                {variant.looks && <span className={styles.looks}>{say(variant.looks)}</span>}
                            </React.Fragment>
                        );
                        return asking ? (
                            <button
                                aria-pressed={variant.id === chosen}
                                className={classNames(styles.card, variant.id === chosen ? styles.cardOn : null)}
                                data-testid={`spotpear-variant-${variant.id}`}
                                data-variant={variant.id}
                                key={variant.id}
                                type="button"
                                onClick={handleChoose}
                            >
                                {content}
                            </button>
                        ) : (
                            <div
                                className={classNames(styles.card, variant.id === chosen ? styles.cardOn : null)}
                                key={variant.id}
                            >
                                {content}
                            </div>
                        );
                    })}
                </div>
                {onDecideLater && (
                    <button
                        className={styles.link}
                        data-testid="spotpear-variant-later"
                        type="button"
                        onClick={onDecideLater}
                    >
                        <FormattedMessage
                            defaultMessage="Not sure? Find out when I connect"
                            description="The board-version question: leave the choice to the board, which says its version when it connects" // eslint-disable-line @stylistic/max-len
                            id="gui.spotpearKit.later"
                        />
                    </button>
                )}
                {rows.length > 0 && (
                    <table
                        className={styles.table}
                        data-testid="spotpear-variant-table"
                    >
                        <thead>
                            <tr>
                                <th>
                                    {kitName ? (
                                        <FormattedMessage
                                            defaultMessage="What's different with this kit"
                                            description="The board-version dialog: heading of the table of differences when a kit is chosen" // eslint-disable-line @stylistic/max-len
                                            id="gui.spotpearKit.differentWithKit"
                                        />
                                    ) : (
                                        <FormattedMessage
                                            defaultMessage="What's different"
                                            description="The board-version dialog: heading of the table of differences" // eslint-disable-line @stylistic/max-len
                                            id="gui.spotpearKit.different"
                                        />
                                    )}
                                </th>
                                {comparison.variants.map(variant => <th key={variant.id}>{variant.name}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(row => (
                                <tr
                                    data-kind={row.kind}
                                    key={`${row.kind}:${row.id}`}
                                >
                                    <th scope="row">{say(row.label)}</th>
                                    {comparison.variants.map(variant => {
                                        const cell = row.cells[variant.id] || {status: 'info', text: ''};
                                        return (
                                            <td
                                                className={styles[cell.status]}
                                                key={variant.id}
                                            >
                                                {STATUS_MARK[cell.status] && (
                                                    <span className={styles.mark}>{STATUS_MARK[cell.status]}</span>
                                                )}
                                                {say(cell.text)}
                                                {cell.status === 'warn' && row.remedy && (
                                                    <div className={styles.remedy}>{say(row.remedy)}</div>
                                                )}
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
                {same && same.length > 0 && (
                    <div className={styles.same}>
                        <FormattedMessage
                            defaultMessage="The same on both: {things}."
                            description="The board-version dialog: what the kit uses that works the same on every version" // eslint-disable-line @stylistic/max-len
                            id="gui.spotpearKit.same"
                            values={{things: same.map(say).join(', ')}}
                        />
                    </div>
                )}
                <div className={styles.buttons}>
                    <button
                        className={styles.primary}
                        data-testid="spotpear-variant-close"
                        type="button"
                        onClick={onClose}
                    >
                        {asking ? (
                            <FormattedMessage
                                defaultMessage="Continue"
                                description="The board-version question: button that goes on with the version chosen"
                                id="gui.spotpearKit.continue"
                            />
                        ) : (
                            <FormattedMessage
                                defaultMessage="Close"
                                description="The board-version dialog: button that closes it"
                                id="gui.spotpearKit.close"
                            />
                        )}
                    </button>
                </div>
            </div>
        </Modal>
    );
};

const cellShape = PropTypes.shape({
    status: PropTypes.oneOf(['ok', 'warn', 'missing', 'info']).isRequired,
    text: PropTypes.string
});

VariantCompareDialog.propTypes = {
    boardName: PropTypes.string.isRequired,
    chosen: PropTypes.string,
    comparison: PropTypes.shape({
        variants: PropTypes.arrayOf(PropTypes.shape({id: PropTypes.string, name: PropTypes.string})),
        rows: PropTypes.arrayOf(PropTypes.shape({
            kind: PropTypes.string.isRequired,
            id: PropTypes.string.isRequired,
            label: PropTypes.string.isRequired,
            cells: PropTypes.objectOf(cellShape).isRequired,
            remedy: PropTypes.string
        }))
    }),
    kitDescription: PropTypes.string,
    kitName: PropTypes.string,
    same: PropTypes.arrayOf(PropTypes.string),
    variants: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string.isRequired,
        name: PropTypes.string.isRequired,
        looks: PropTypes.string,
        art: PropTypes.string
    })).isRequired,
    onChoose: PropTypes.func,
    onClose: PropTypes.func.isRequired,
    onDecideLater: PropTypes.func
};

export default VariantCompareDialog;
