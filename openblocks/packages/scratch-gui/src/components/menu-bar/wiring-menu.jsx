/**
 * OpenBlock / SpotPear: Settings > Wiring: how the wires of the Wiring tab are drawn. The choice belongs to the
 * person, not to the project (docs/design-wiring.md, decision 32).
 */
import PropTypes from 'prop-types';
import React from 'react';
import {defineMessages} from 'react-intl';

import PreferenceMenu from './preference-menu.jsx';
import {usePreference} from '../../lib/wiring/preferences';
import {DEFAULT_WIRE_STYLE, WIRE_STYLE_KEY} from '../../lib/wiring/wire-path';

import angledIcon from './icon--wires-angled.svg';
import curvedIcon from './icon--wires-curved.svg';

const messages = defineMessages({
    wiring: {
        id: 'gui.menuBar.wiring',
        defaultMessage: 'Wiring',
        description: 'Settings sub-menu for the Wiring tab'
    },
    curved: {
        id: 'gui.menuBar.wiringCurved',
        defaultMessage: 'Curved wires',
        description: 'Settings > Wiring: wires are drawn with wide, round corners'
    },
    angled: {
        id: 'gui.menuBar.wiringAngled',
        defaultMessage: 'Angled wires',
        description: 'Settings > Wiring: wires are drawn with square corners'
    }
});

const STYLES = {
    curved: {label: messages.curved, icon: curvedIcon},
    angled: {label: messages.angled, icon: angledIcon}
};

const WiringMenu = ({depth}) => {
    const [style, setStyle] = usePreference(WIRE_STYLE_KEY, DEFAULT_WIRE_STYLE);
    return (
        <PreferenceMenu
            itemsMap={STYLES}
            onChange={setStyle}
            submenuLabel={messages.wiring}
            selectedItemKey={STYLES[style] ? style : DEFAULT_WIRE_STYLE}
            depth={depth}
        />
    );
};

WiringMenu.propTypes = {
    depth: PropTypes.number
};

export default WiringMenu;
