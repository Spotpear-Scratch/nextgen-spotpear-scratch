/**
 * OpenBlock / SpotPear: the version question asked once a kit is chosen (docs/design-kits.md decision 7): "Which
 * micro:bit do you have?", the versions the kit works with and what differs with this kit. Opened by the
 * `KIT_CHOSEN` event that `selectKit` emits on the VM; the choice is put in force and remembered like the
 * V1 | V2 switch's. "Find out when I connect" leaves the version in force, and the board corrects it when it
 * says what it is.
 */
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useState} from 'react';
import {useIntl} from 'react-intl';

import VariantCompareDialog from '../components/spotpear-kit/variant-compare-dialog.jsx';
import {variantComparison} from '../lib/boards/kits';
import {chooseVariant, useBoardVariant} from '../lib/boards/variants';

const KitVariantQuestion = ({vm}) => {
    const intl = useIntl();
    const [asked, setAsked] = useState(null);
    const deviceId = asked ? asked.deviceId : null;
    const {variant} = useBoardVariant(vm, deviceId);
    useEffect(() => {
        const ask = ({id}) => {
            const device = vm.runtime.getDevice();
            const question = variantComparison(vm, device.deviceId, id, intl.locale);
            if (!question) return;
            setAsked({deviceId: device.deviceId, question});
            if (question.recommended) chooseVariant(vm, device.deviceId, question.recommended);
        };
        vm.on('KIT_CHOSEN', ask);
        return () => vm.removeListener('KIT_CHOSEN', ask);
    }, [vm, intl.locale]);
    const handleChoose = useCallback(id => chooseVariant(vm, deviceId, id), [vm, deviceId]);
    const handleClose = useCallback(() => setAsked(null), []);
    if (!asked) return null;
    const {question} = asked;
    return (
        <VariantCompareDialog
            boardName={question.boardName}
            chosen={variant}
            comparison={question.comparison}
            kitDescription={question.kitDescription}
            kitName={question.kitName}
            same={question.same}
            variants={question.variants}
            onChoose={handleChoose}
            onClose={handleClose}
            onDecideLater={handleClose}
        />
    );
};

KitVariantQuestion.propTypes = {
    vm: PropTypes.shape({
        on: PropTypes.func.isRequired,
        removeListener: PropTypes.func.isRequired,
        runtime: PropTypes.object.isRequired
    }).isRequired
};

export default KitVariantQuestion;
