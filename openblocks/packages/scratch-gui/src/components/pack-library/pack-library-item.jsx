import {defineMessages, FormattedMessage, useIntl} from 'react-intl';
import PropTypes from 'prop-types';
import React, {useCallback} from 'react';
import classNames from 'classnames';

import {featureGlyphDataUrl} from '@spotpear/boards';
import {KEY} from '../../lib/navigation-keys.js';
import {translateText} from '../../lib/spotpear-l10n';

import styles from './pack-library.css';

const BADGES = {ok: '✓', unknown: '?', missing: '✗'};

const messages = defineMessages({
    draftTooltip: {
        defaultMessage: 'Translated from a MakeCode extension by machine. Nobody has checked its blocks or its ' +
            'Python yet.',
        description: 'Tooltip of the badge on a pack card imported from MakeCode',
        id: 'gui.packLibrary.draftTooltip'
    },
    nativeBuiltTooltip: {
        defaultMessage: 'Its C++ was built in your browser for the SpotPear micro:bit firmware (V2, SpotPear ABI ' +
            '{abi}). The blocks that run it work on a micro:bit V2 with that firmware.',
        description: 'Tooltip of the C++ badge on an imported pack whose native modules were built',
        id: 'gui.packLibrary.nativeBuiltTooltip'
    },
    nativeBuiltEspTooltip: {
        defaultMessage: 'Its C++ was built in your browser for an ESP32 board whose SpotPear firmware has the ESP32 ' +
            'runtime for MakeCode C++ (SpotPear ESP ABI {abi}). The blocks that run it work on that board.',
        description: 'Tooltip of the C++ badge on an imported pack whose native modules were built for an ESP32 board',
        id: 'gui.packLibrary.nativeBuiltEspTooltip'
    },
    nativeNeededTooltip: {
        defaultMessage: 'Some blocks run C++, which needs the SpotPear micro:bit firmware (V2). Install it from ' +
            'Board information (the i button next to the board), then import the extension again.',
        description: 'Tooltip of the badge on an imported pack whose C++ was not built',
        id: 'gui.packLibrary.nativeNeededTooltip'
    }
});

/*
 * One card of the pack library: icon, name, description, the requirements, a capability badge (✓ / ? / ✗ with
 * its reasons as the title), an "imported, not checked" badge on a draft imported from MakeCode and, for packs
 * added this session, an "Added" label and a Remove control.
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the card.
 */
const PackLibraryItem = props => {
    const {added, capability, description, draft, iconURL, id, name, native, onRemove, onSelect, placeholder,
        removable, requires, url} = props;
    // A bundled pack's name and description are texts of the language pack.
    const intl = useIntl();

    const handleClick = useCallback(e => {
        e.preventDefault();
        onSelect(id);
    }, [id, onSelect]);
    const handleKeyDown = useCallback(e => {
        if (e.key === KEY.ENTER || e.key === KEY.SPACE) {
            e.preventDefault();
            onSelect(id);
        }
    }, [id, onSelect]);
    const handleRemove = useCallback(e => {
        e.preventDefault();
        e.stopPropagation();
        if (onRemove) onRemove(id);
    }, [id, onRemove]);
    const handleRemoveKeyDown = useCallback(e => {
        if (e.key === KEY.ENTER || e.key === KEY.SPACE) handleRemove(e);
    }, [handleRemove]);

    const state = capability ? capability.state : 'unknown';
    const reasons = capability && capability.reasons ?
        capability.reasons.map(reason => translateText(reason, intl.locale)).join('\n') : '';
    const features = (requires && requires.features) || [];
    const api = requires && requires.api;

    return (
        <button
            className={classNames(styles.libraryItem, {[styles.added]: added, [styles.placeholder]: !!placeholder})}
            data-pack-id={id}
            data-pack-state={state}
            id={`pack-${id}`}
            title={placeholder ? placeholder.tooltip : (url || '')}
            type="button"
            onClick={handleClick}
            onKeyDown={handleKeyDown}
        >
            <div className={styles.contentWrapper}>
                <div className={styles.imageContainer}>
                    {iconURL ? (
                        <img
                            className={styles.image}
                            src={iconURL}
                        />
                    ) : null}
                    <span
                        className={classNames(styles.badge, styles[`badge${state[0].toUpperCase()}${state.slice(1)}`])}
                        data-pack-badge={state}
                        title={reasons}
                    >
                        {BADGES[state] || '?'}
                    </span>
                    {removable && onRemove ? (
                        <span
                            className={styles.removeButton}
                            data-remove-pack={id}
                            role="button"
                            tabIndex={0}
                            onClick={handleRemove}
                            onKeyDown={handleRemoveKeyDown}
                        >
                            <FormattedMessage
                                defaultMessage="Remove"
                                description="Button on a pack card that removes a block pack added this session"
                                id="gui.packLibrary.removePack"
                            />
                        </span>
                    ) : null}
                </div>
                {draft ? (
                    <div
                        className={styles.draftBadge}
                        data-pack-draft="makecode"
                        title={intl.formatMessage(messages.draftTooltip)}
                    >
                        <FormattedMessage
                            defaultMessage="Imported, not checked"
                            description="Badge on a pack card imported from MakeCode: a draft nobody has checked"
                            id="gui.packLibrary.draftBadge"
                        />
                    </div>
                ) : null}
                {native ? (
                    <div
                        className={native.built ? styles.nativeBadge : styles.nativeNeededBadge}
                        data-pack-native={native.built ? 'built' : 'needs-firmware'}
                        title={native.built ?
                            intl.formatMessage(native.esp ? messages.nativeBuiltEspTooltip :
                                messages.nativeBuiltTooltip, {abi: native.abi}) :
                            intl.formatMessage(messages.nativeNeededTooltip)}
                    >
                        {native.built ? (
                            <FormattedMessage
                                defaultMessage="C++ for the SpotPear firmware"
                                description="Badge on an imported pack whose C++ was built for the SpotPear micro:bit firmware" // eslint-disable-line @stylistic/max-len
                                id="gui.packLibrary.nativeBuilt"
                            />
                        ) : (
                            <FormattedMessage
                                defaultMessage="Needs the SpotPear firmware"
                                description="Badge on an imported pack whose C++ blocks need the SpotPear micro:bit firmware" // eslint-disable-line @stylistic/max-len
                                id="gui.packLibrary.nativeNeeded"
                            />
                        )}
                    </div>
                ) : null}
                <div className={styles.text}>
                    <span>{translateText(name, intl.locale)}</span>
                    <br />
                    <span className={styles.description}>{translateText(description, intl.locale)}</span>
                </div>
                {api || features.length ? (
                    <div className={styles.metadata}>
                        <div>
                            <FormattedMessage
                                defaultMessage="Requires"
                                description="Label for a block pack's requirements"
                                id="gui.packLibrary.requires"
                            />
                        </div>
                        <div className={styles.metadataDetail}>
                            {features.length ? (
                                <span
                                    className={styles.glyphs}
                                    data-pack-glyphs={features.join(' ')}
                                >
                                    {features.map(feature => (
                                        <img
                                            alt={feature}
                                            className={styles.glyph}
                                            key={feature}
                                            src={featureGlyphDataUrl(feature)}
                                            title={feature}
                                        />
                                    ))}
                                </span>
                            ) : null}
                            {[api ? `API ${api}` : null].concat(features).filter(Boolean)
                                .join(' · ')}
                        </div>
                    </div>
                ) : null}
                {added ? (
                    <div className={styles.addedLabel}>
                        {placeholder ? (
                            <FormattedMessage
                                defaultMessage="Not available: the blocks are placeholders"
                                description="Label on a pack card whose pack could not be loaded"
                                id="gui.packLibrary.placeholder"
                            />
                        ) : (
                            <FormattedMessage
                                defaultMessage="Added to the palette"
                                description="Label on a pack card whose pack is in the palette"
                                id="gui.packLibrary.added"
                            />
                        )}
                    </div>
                ) : null}
            </div>
        </button>
    );
};

PackLibraryItem.propTypes = {
    added: PropTypes.bool,
    capability: PropTypes.shape({state: PropTypes.string, reasons: PropTypes.arrayOf(PropTypes.string)}),
    description: PropTypes.string,
    draft: PropTypes.bool,
    iconURL: PropTypes.string,
    id: PropTypes.string.isRequired,
    name: PropTypes.string.isRequired,
    /** Blocks that run the extension's C++: built for a firmware ABI, or not built. */
    native: PropTypes.shape({abi: PropTypes.number, built: PropTypes.bool, esp: PropTypes.bool}),
    onRemove: PropTypes.func,
    onSelect: PropTypes.func.isRequired,
    placeholder: PropTypes.shape({reason: PropTypes.string, tooltip: PropTypes.string}),
    removable: PropTypes.bool,
    requires: PropTypes.shape({api: PropTypes.string, features: PropTypes.arrayOf(PropTypes.string)}),
    url: PropTypes.string
};

export default PackLibraryItem;
