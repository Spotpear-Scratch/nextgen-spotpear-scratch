/**
 * OpenBlock / SpotPear: the switch between the versions of the selected board (the micro:bit V1 and V2). The
 * version in force decides what the pin menus say a pin is used for, which blocks carry the ✗ badge and what
 * the board's pads say on the Wiring tab. Its ⓘ shows the versions side by side, for what the project's kit
 * uses when it is made from one (docs/design-kits.md decision 2). Rendered only for a board that has versions.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {connect} from 'react-redux';

import VariantCompareDialog from '../spotpear-kit/variant-compare-dialog.jsx';
import {variantComparison} from '../../lib/boards/kits';
import {chooseVariant, useBoardVariant} from '../../lib/boards/variants';
import {translateText} from '../../lib/spotpear-l10n';
import styles from './board-variant-switch.css';

const messages = defineMessages({
    label: {
        defaultMessage: 'Board version',
        description: 'Name of the switch between the versions of a board, such as the micro:bit V1 and V2',
        id: 'gui.boardVariant.label'
    },
    compare: {
        defaultMessage: 'What differs between the versions',
        description: 'Tooltip of the ⓘ button next to the board version switch, which compares the versions',
        id: 'gui.boardVariant.compare'
    }
});

/**
 * The kit the project is made from, following `KIT_CHANGED`.
 * @param {object} vm - the VM
 * @returns {?string} the kit's id, or null
 */
const useProjectKit = vm => {
    const kitOf = () => (vm && vm.runtime && vm.runtime.kit ? vm.runtime.kit.id : null);
    const [kit, setKit] = useState(kitOf);
    useEffect(() => {
        if (!vm || typeof vm.on !== 'function') return () => {};
        const update = record => setKit(record ? record.id : null);
        vm.on('KIT_CHANGED', update);
        return () => vm.removeListener('KIT_CHANGED', update);
    }, [vm]);
    return kit;
};

const BoardVariantSwitchBase = ({className, deviceId, vm}) => {
    const intl = useIntl();
    const {variants, variant} = useBoardVariant(vm, deviceId);
    const kit = useProjectKit(vm);
    const [comparing, setComparing] = useState(null);
    const handleChoose = useCallback(
        event => chooseVariant(vm, deviceId, event.currentTarget.dataset.variant),
        [vm, deviceId]
    );
    const handleCompare = useCallback(
        () => setComparing(variantComparison(vm, deviceId, kit, intl.locale)),
        [vm, deviceId, kit, intl.locale]
    );
    const handleCloseCompare = useCallback(() => setComparing(null), []);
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
            <button
                aria-label={intl.formatMessage(messages.compare)}
                className={classNames(styles.variantButton, styles.infoButton)}
                data-testid="board-variant-compare"
                title={intl.formatMessage(messages.compare)}
                type="button"
                onClick={handleCompare}
            >
                {'ⓘ'}
            </button>
            {comparing && (
                <VariantCompareDialog
                    boardName={comparing.boardName}
                    chosen={variant}
                    comparison={comparing.comparison}
                    kitDescription={comparing.kitDescription}
                    kitName={comparing.kitName}
                    same={comparing.same}
                    variants={comparing.variants}
                    onClose={handleCloseCompare}
                />
            )}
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
