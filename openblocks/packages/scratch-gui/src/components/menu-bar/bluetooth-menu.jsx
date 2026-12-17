/**
 * OpenBlock / SpotPear: Settings > Bluetooth bridge: whether the person reaches boards through a Bluetooth bridge.
 * With a bridge, the connect dialog offers Bluetooth for every board, not only those with Bluetooth of their own
 * (docs/design-connect-flow.md, decision 36). The choice belongs to the person, kept in the browser.
 */
import PropTypes from 'prop-types';
import React, {useCallback, useState} from 'react';
import {defineMessages} from 'react-intl';

import PreferenceMenu from './preference-menu.jsx';
import {setUsesBluetoothBridge, usesBluetoothBridge} from '../../lib/connect-transport';

import bluetoothIcon from './icon--bluetooth.svg';

const messages = defineMessages({
    bridge: {
        id: 'gui.menuBar.bluetoothBridge',
        defaultMessage: 'Bluetooth bridge',
        description: 'Settings sub-menu: whether boards are reached through a Bluetooth bridge'
    },
    none: {
        id: 'gui.menuBar.bluetoothBridgeNone',
        defaultMessage: 'I don\'t use one',
        description: 'Settings > Bluetooth bridge: boards are reached by cable, or by their own Bluetooth'
    },
    used: {
        id: 'gui.menuBar.bluetoothBridgeUsed',
        defaultMessage: 'I use a Bluetooth bridge',
        description: 'Settings > Bluetooth bridge: the connect dialog offers Bluetooth for every board'
    }
});

const CHOICES = {
    none: {label: messages.none},
    used: {label: messages.used}
};

const BluetoothMenu = ({depth}) => {
    const [used, setUsed] = useState(usesBluetoothBridge);
    const handleChange = useCallback(key => {
        setUsesBluetoothBridge(key === 'used');
        setUsed(key === 'used');
    }, []);
    return (
        <PreferenceMenu
            itemsMap={CHOICES}
            defaultMenuIconSrc={bluetoothIcon}
            onChange={handleChange}
            submenuLabel={messages.bridge}
            selectedItemKey={used ? 'used' : 'none'}
            depth={depth}
        />
    );
};

BluetoothMenu.propTypes = {
    depth: PropTypes.number
};

export default BluetoothMenu;
