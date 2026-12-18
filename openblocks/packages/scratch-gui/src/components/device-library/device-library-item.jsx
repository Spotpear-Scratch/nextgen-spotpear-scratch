import {FormattedMessage} from 'react-intl';
import PropTypes from 'prop-types';
import React, {useCallback} from 'react';
import classNames from 'classnames';

import {BADGE_TEXT, featureGlyphDataUrl} from '@spotpear/boards';
import {KEY} from '../../lib/navigation-keys.js';

import styles from './device-library-item.css';

import bluetoothIconURL from './bluetooth.svg';
import serialportIconURL from './serialport.svg';
import internetConnectionIconURL from './internet-connection.svg';

import programModeRealtimeIconURL from './program-mode-realtime.svg';
import programModeUploadIconURL from './program-mode-upload.svg';

import programLanguageBlockIconURL from './program-language-block.svg';
import programLanguagePythonIconURL from './program-language-python.svg';
import programLanguageMicroPythonIconURL from './program-language-microPython.svg';

const stopPropagation = e => e.stopPropagation();

/*
 * One tile of the device picker. Devices are always "featured" tiles with a
 * local image (`iconURL`), so this is a reduced version of the generic
 * library item: no storage-backed thumbnails, no sound preview, no rotation.
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the tile.
 */
const DeviceLibraryItem = props => {
    const {
        bluetoothRequired,
        capability,
        description,
        features,
        deviceId,
        disabled,
        helpLink,
        hidden,
        iconURL,
        id,
        internetConnectionRequired,
        kitId,
        learnMore,
        manufactor,
        name,
        onRemove,
        onSelect,
        programLanguage,
        programMode,
        removable,
        serialportRequired,
        wip
    } = props;

    const handleClick = useCallback(e => {
        e.preventDefault();
        if (!disabled) onSelect(id);
    }, [disabled, id, onSelect]);

    const handleKeyDown = useCallback(e => {
        if (disabled) return;
        if (e.key === KEY.ENTER || e.key === KEY.SPACE) {
            e.preventDefault();
            onSelect(id);
        }
    }, [disabled, id, onSelect]);

    const requiresSomething = bluetoothRequired || serialportRequired || internetConnectionRequired;

    const handleRemove = useCallback(e => {
        e.preventDefault();
        e.stopPropagation();
        if (onRemove) onRemove(deviceId);
    }, [deviceId, onRemove]);
    const handleRemoveKeyDown = useCallback(e => {
        if (e.key === KEY.ENTER || e.key === KEY.SPACE) handleRemove(e);
    }, [handleRemove]);

    return (
        <button
            data-kit={kitId || null}
            id={kitId ? `${deviceId}-kit-${kitId}` : deviceId}
            className={classNames(
                styles.libraryItem,
                styles.featuredItem,
                {
                    [styles.disabled]: disabled,
                    [styles.hidden]: hidden
                }
            )}
            onClick={handleClick}
            onKeyDown={handleKeyDown}
        >
            <div className={styles.contentWrapper}>
                <div className={styles.featuredImageContainer}>
                    {disabled ? (
                        <div className={styles.comingSoonText}>
                            <FormattedMessage
                                defaultMessage="Coming Soon"
                                description="Label for extensions that are not yet implemented"
                                id="gui.deviceLibrary.comingSoon"
                            />
                        </div>
                    ) : null}
                    <img
                        className={styles.featuredImage}
                        src={iconURL}
                    />
                    {capability ? (
                        <span
                            className={classNames(styles.badge, styles[`badge${capability.state[0].toUpperCase()}${
                                capability.state.slice(1)}`])}
                            data-board-badge={capability.state}
                            title={(capability.reasons || []).join('\n')}
                        >
                            {BADGE_TEXT[capability.state] || '?'}
                        </span>
                    ) : null}
                    {wip ? (
                        <span
                            className={styles.wipLabel}
                            data-board-wip={deviceId}
                        >
                            <FormattedMessage
                                defaultMessage="Work in progress"
                                description="Label on a device card for a board whose support is a draft (manifest status wip)" // eslint-disable-line @stylistic/max-len
                                id="gui.deviceLibrary.workInProgress"
                            />
                        </span>
                    ) : null}
                    {removable && onRemove ? (
                        <span
                            className={styles.removeButton}
                            data-remove-board={deviceId}
                            role="button"
                            tabIndex={0}
                            onClick={handleRemove}
                            onKeyDown={handleRemoveKeyDown}
                        >
                            <FormattedMessage
                                defaultMessage="Remove"
                                description="Button on a device card that forgets a board added from a URL"
                                id="gui.deviceLibrary.removeBoard"
                            />
                        </span>
                    ) : null}
                </div>
                <div className={classNames(styles.featuredText, styles.featuredExtensionText)}>
                    {learnMore ? (
                        <a
                            className={styles.libraryItemName}
                            href={learnMore}
                            rel="noopener noreferrer"
                            target="_blank"
                            onClick={stopPropagation}
                        >
                            {name}
                        </a>
                    ) : (
                        <span className={styles.libraryItemName}>{name}</span>
                    )}
                    <br />
                    <span className={styles.featuredDescription}>{description}</span>
                    {wip ? (
                        <span
                            className={styles.wipNote}
                            data-board-wip-note={deviceId}
                        >
                            <FormattedMessage
                                defaultMessage="Draft: not yet tested on the real board. There is no firmware to install for it yet." // eslint-disable-line @stylistic/max-len
                                description="Note on a device card for a board whose support is a draft (manifest status wip)" // eslint-disable-line @stylistic/max-len
                                id="gui.deviceLibrary.workInProgressNote"
                            />
                        </span>
                    ) : null}
                </div>
                {features && features.length ? (
                    <div className={styles.featuredExtensionMetadata}>
                        <div className={styles.featuredExtensionMetadataColumn}>
                            <div>
                                <FormattedMessage
                                    defaultMessage="Features"
                                    description="Label for the capability features a board offers"
                                    id="gui.deviceLibrary.features"
                                />
                            </div>
                            <div
                                className={styles.featuredExtensionMetadataDetail}
                                data-board-glyphs={features.join(' ')}
                            >
                                {features.map(feature => (
                                    <img
                                        alt={feature}
                                        key={feature}
                                        src={featureGlyphDataUrl(feature)}
                                        title={feature}
                                    />
                                ))}
                            </div>
                        </div>
                    </div>
                ) : null}
                {requiresSomething || manufactor ? (
                    <div className={styles.featuredExtensionMetadata}>
                        <div className={styles.featuredExtensionMetadataColumn}>
                            {requiresSomething ? (
                                <div>
                                    <div>
                                        <FormattedMessage
                                            defaultMessage="Requires"
                                            description="Label for extension hardware requirements"
                                            id="gui.deviceLibrary.requires"
                                        />
                                    </div>
                                    <div className={styles.featuredExtensionMetadataDetail}>
                                        {bluetoothRequired ? (
                                            <img src={bluetoothIconURL} />
                                        ) : null}
                                        {serialportRequired ? (
                                            <img src={serialportIconURL} />
                                        ) : null}
                                        {internetConnectionRequired ? (
                                            <img src={internetConnectionIconURL} />
                                        ) : null}
                                    </div>
                                </div>
                            ) : null}
                        </div>
                        <div className={styles.featuredExtensionMetadataColumn}>
                            {manufactor ? (
                                <div>
                                    <div>
                                        <FormattedMessage
                                            defaultMessage="Manufactor"
                                            description="Label for device manufactor"
                                            id="gui.extensionLibrary.manufactor"
                                        />
                                    </div>
                                    <div className={styles.featuredExtensionMetadataDetail}>
                                        {manufactor}
                                    </div>
                                </div>
                            ) : null}
                        </div>
                    </div>
                ) : null}
                {programMode || programLanguage ? (
                    <div className={styles.featuredExtensionMetadata}>
                        <div className={styles.featuredExtensionMetadataColumn}>
                            {programMode ? (
                                <div>
                                    <div>
                                        <FormattedMessage
                                            defaultMessage="Program mode"
                                            description="Label for device program mode"
                                            id="gui.extensionLibrary.programMode"
                                        />
                                    </div>
                                    <div className={styles.featuredExtensionMetadataDetail}>
                                        {programMode.includes('realtime') ? (
                                            <img src={programModeRealtimeIconURL} />
                                        ) : null}
                                        {programMode.includes('upload') ? (
                                            <img src={programModeUploadIconURL} />
                                        ) : null}
                                    </div>
                                </div>
                            ) : null}
                        </div>
                        <div className={styles.featuredExtensionMetadataColumn}>
                            {programLanguage ? (
                                <div>
                                    <div>
                                        <FormattedMessage
                                            defaultMessage="Program language"
                                            description="Label for device program language"
                                            id="gui.extensionLibrary.programLanguage"
                                        />
                                    </div>
                                    <div className={styles.featuredExtensionMetadataDetail}>
                                        {programLanguage.includes('block') ? (
                                            <img src={programLanguageBlockIconURL} />
                                        ) : null}
                                        {programLanguage.includes('python') ? (
                                            <img src={programLanguagePythonIconURL} />
                                        ) : null}
                                        {programLanguage.includes('microPython') ? (
                                            <img src={programLanguageMicroPythonIconURL} />
                                        ) : null}
                                    </div>
                                </div>
                            ) : null}
                        </div>
                    </div>
                ) : null}
                {learnMore || helpLink ? (
                    <div className={classNames(styles.featuredExtensionMetadata, styles.featuredExtensionLinks)}>
                        <div className={styles.featuredExtensionMetadataColumn}>
                            {learnMore ? (
                                <a
                                    className={styles.featuredExtensionLink}
                                    href={learnMore}
                                    rel="noopener noreferrer"
                                    target="_blank"
                                    onClick={stopPropagation}
                                >
                                    <FormattedMessage
                                        defaultMessage="Learn more"
                                        description="Link text for device manufactor"
                                        id="gui.extensionLibrary.deviceLearnMore"
                                    />
                                </a>
                            ) : null}
                        </div>
                        <div className={styles.featuredExtensionMetadataColumn}>
                            {helpLink ? (
                                <a
                                    className={styles.featuredExtensionLink}
                                    href={helpLink}
                                    rel="noopener noreferrer"
                                    target="_blank"
                                    onClick={stopPropagation}
                                >
                                    <FormattedMessage
                                        defaultMessage="Help"
                                        description="link text for extension help"
                                        id="gui.extensionLibrary.extensionHelp"
                                    />
                                </a>
                            ) : null}
                        </div>
                    </div>
                ) : null}
            </div>
        </button>
    );
};

DeviceLibraryItem.propTypes = {
    bluetoothRequired: PropTypes.bool,
    capability: PropTypes.shape({state: PropTypes.string, reasons: PropTypes.arrayOf(PropTypes.string)}),
    features: PropTypes.arrayOf(PropTypes.string),
    description: PropTypes.oneOfType([
        PropTypes.string,
        PropTypes.node
    ]),
    deviceId: PropTypes.string,
    kitId: PropTypes.string, // OpenBlock / SpotPear: the tile of a kit (docs/design-kits.md)
    disabled: PropTypes.bool,
    helpLink: PropTypes.string,
    hidden: PropTypes.bool,
    iconURL: PropTypes.string,
    id: PropTypes.number.isRequired,
    internetConnectionRequired: PropTypes.bool,
    learnMore: PropTypes.string,
    manufactor: PropTypes.string,
    name: PropTypes.oneOfType([
        PropTypes.string,
        PropTypes.node
    ]),
    onRemove: PropTypes.func,
    onSelect: PropTypes.func.isRequired,
    programLanguage: PropTypes.arrayOf(PropTypes.string),
    programMode: PropTypes.arrayOf(PropTypes.string),
    removable: PropTypes.bool,
    serialportRequired: PropTypes.bool,
    wip: PropTypes.bool // OpenBlock / SpotPear: a draft board (manifest status "wip")
};

DeviceLibraryItem.defaultProps = {
    disabled: false,
    hidden: false,
    removable: false,
    wip: false
};

export default DeviceLibraryItem;
