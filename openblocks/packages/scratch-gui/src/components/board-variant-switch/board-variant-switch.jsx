/**
 * OpenBlock / SpotPear: the switch between the versions of the selected board (the micro:bit V1 and V2). The
 * version in force decides what the pin menus say a pin is used for, which blocks carry the ✗ badge and what
 * the board's pads say on the Wiring tab. Rendered only for a board that has versions.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {connect} from 'react-redux';

import {chooseVariant, useBoardVariant} from '../../lib/boards/variants';
import {translateText} from '../../lib/spotpear-l10n';
import styles from './board-variant-switch.css';

const messages = defineMessages({
    label: {
        defaultMessage: 'Board version',
        description: 'Name of the switch between the versions of a board, such as the micro:bit V1 and V2',
        id: 'gui.boardVariant.label'
    }
});

const BoardVariantSwitchBase = ({className, deviceId, vm}) => {
    const intl = useIntl();
    const {variants, variant} = useBoardVariant(vm, deviceId);
    const handleChoose = useCallback(
        event => chooseVariant(vm, deviceId, event.currentTarget.dataset.variant),
        [vm, deviceId]
    );
    if (variants.length < 2) return null;
    return (
        <div
            aria-label={intl.formatMessage(messages.label)}
            className={classNames(styles.variantSwitch, className)}
            data-testid="board-variant-switch"
            role="group"
            title={intl.formatMessage(messages.label)}
        >
            {variants.map(entry => (
                <button
                    aria-pressed={entry.id === variant}
                    className={classNames(styles.variantButton, entry.id === variant ? styles.variantButtonOn : null)}
                    data-variant={entry.id}
                    key={entry.id}
                    title={entry.description ? translateText(entry.description, intl.locale) : entry.name}
                    type="button"
                    onClick={handleChoose}
                >
                    {entry.name}
                </button>
            ))}
        </div>
    );
};

BoardVariantSwitchBase.propTypes = {
    className: PropTypes.string,
    deviceId: PropTypes.string,
    vm: PropTypes.shape({
        on: PropTypes.func,
        removeListener: PropTypes.func,
        runtime: PropTypes.object,
        setBoardVariant: PropTypes.func
    })
};

const mapStateToProps = state => ({
    deviceId: state.scratchGui.device.deviceId,
    vm: state.scratchGui.vm
});

const BoardVariantSwitch = connect(mapStateToProps)(BoardVariantSwitchBase);

export {BoardVariantSwitch as default, BoardVariantSwitchBase};
