/**
 * OpenBlock / SpotPear: Settings > Pack drivers: whether the drivers of block packs go to the board compiled
 * (`.mpy`, where its firmware loads them: faster to import, less memory) or as Python source
 * (lib/packs/compiled-upload.js). The choice is kept in the browser; compiled is the default.
 */
import PropTypes from 'prop-types';
import React, {useCallback, useState} from 'react';
import {defineMessages} from 'react-intl';

import PreferenceMenu from './preference-menu.jsx';
import {compiledUploadEnabled, setCompiledUploadEnabled} from '../../lib/packs/compiled-upload';

import deviceIcon from './icon--device.svg';

const messages = defineMessages({
    drivers: {
        id: 'gui.menuBar.packDrivers',
        defaultMessage: 'Pack drivers',
        description: 'Settings sub-menu: how the drivers of block packs are sent to the board'
    },
    compiled: {
        id: 'gui.menuBar.packDriversCompiled',
        defaultMessage: 'Compiled (.mpy) where the board can load them',
        description: 'Settings > Pack drivers: drivers are compiled in the browser before the upload (faster ' +
            'on the board)'
    },
    source: {
        id: 'gui.menuBar.packDriversSource',
        defaultMessage: 'Always as Python source (.py)',
        description: 'Settings > Pack drivers: drivers are sent as Python files, the board compiles them'
    }
});

const CHOICES = {
    compiled: {label: messages.compiled},
    source: {label: messages.source}
};

const UploadMenu = ({depth}) => {
    const [compiled, setCompiled] = useState(compiledUploadEnabled);
    const handleChange = useCallback(key => {
        setCompiledUploadEnabled(key === 'compiled');
        setCompiled(key === 'compiled');
    }, []);
    return (
        <PreferenceMenu
            itemsMap={CHOICES}
            defaultMenuIconSrc={deviceIcon}
            onChange={handleChange}
            submenuLabel={messages.drivers}
            selectedItemKey={compiled ? 'compiled' : 'source'}
            depth={depth}
        />
    );
};

UploadMenu.propTypes = {
    depth: PropTypes.number
};

export default UploadMenu;
