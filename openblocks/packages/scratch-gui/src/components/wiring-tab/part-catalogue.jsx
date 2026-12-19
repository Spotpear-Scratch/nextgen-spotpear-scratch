/**
 * OpenBlock / SpotPear: the Wiring tab's parts list: everything the catalogue offers besides boards, in folding
 * categories. A part is placed by dragging it onto the canvas or by clicking it; the round X on a card takes
 * the part off the list, its ⓘ shows the part's details, and the "+" under the list opens the library, where
 * it can be put back and further parts are found. While a placed part is dragged, the list is the bin: dropping
 * the part on it deletes it.
 */
/* eslint-disable react/jsx-no-bind -- function components: the handlers close over hook state */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useMemo, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';

import {layoutOf} from '../../lib/wiring/diagram';
import {HIDDEN_KEY} from '../../lib/wiring/library';
import {readPreference, usePreference, writePreference} from '../../lib/wiring/preferences';
import {InfoButton} from './part-details.jsx';
import {PartBody, PartPads} from './part-shape.jsx';
import {BIN_ATTRIBUTE, PART_MIME} from './wiring-canvas.jsx';
import WiringIcon from './wiring-icons.jsx';
import styles from './wiring-tab.css';

const messages = defineMessages({
    title: {id: 'gui.wiring.catalogueTitle', defaultMessage: 'Parts', description: 'Heading of the parts list'},
    search: {
        id: 'gui.wiring.catalogueSearch',
        defaultMessage: 'Search parts',
        description: 'Placeholder of the search box above the parts list'
    },
    empty: {
        id: 'gui.wiring.catalogueEmpty',
        defaultMessage: 'No part matches.',
        description: 'Shown when the search finds no part'
    },
    add: {
        id: 'gui.wiring.catalogueAdd',
        defaultMessage: 'Add {name} to the diagram',
        description: 'Accessibility label of a part in the parts list'
    },
    hide: {
        id: 'gui.wiring.catalogueHide',
        defaultMessage: 'Remove {name} from the list',
        description: 'Label of the round X button on a part in the parts list'
    },
    hideMenu: {
        id: 'gui.wiring.catalogueHideMenu',
        defaultMessage: 'Remove from list',
        description: 'Context menu item on a part in the parts list'
    },
    library: {
        id: 'gui.wiring.catalogueLibrary',
        defaultMessage: 'Add parts',
        description: 'Button under the parts list that opens the parts library'
    },
    libraryHidden: {
        id: 'gui.wiring.catalogueLibraryHidden',
        defaultMessage: '{count, plural, one {# part is off the list} other {# parts are off the list}}',
        description: 'Note under the parts list: how many parts were taken off it and wait in the library'
    },
    bin: {
        id: 'gui.wiring.catalogueBin',
        defaultMessage: 'Drop here to delete',
        description: 'Shown over the parts list while a placed part is dragged'
    }
});

/** The names of the standard categories; a catalogue from elsewhere may bring categories of its own. */
const CATEGORY_MESSAGES = defineMessages({
    basics: {id: 'gui.wiring.category.basics', defaultMessage: 'Basics', description: 'Part category'},
    power: {id: 'gui.wiring.category.power', defaultMessage: 'Power supply', description: 'Part category'},
    sensors: {id: 'gui.wiring.category.sensors', defaultMessage: 'Sensors', description: 'Part category'},
    motors: {id: 'gui.wiring.category.motors', defaultMessage: 'Motors', description: 'Part category'},
    sound: {id: 'gui.wiring.category.sound', defaultMessage: 'Sound', description: 'Part category'},
    lights: {id: 'gui.wiring.category.lights', defaultMessage: 'Lights', description: 'Part category'},
    displays: {id: 'gui.wiring.category.displays', defaultMessage: 'Displays', description: 'Part category'},
    input: {id: 'gui.wiring.category.input', defaultMessage: 'Input', description: 'Part category'},
    communication: {
        id: 'gui.wiring.category.communication',
        defaultMessage: 'Communication',
        description: 'Part category'
    },
    prototyping: {id: 'gui.wiring.category.prototyping', defaultMessage: 'Breadboards', description: 'Part category'},
    kits: {
        id: 'gui.wiring.category.kits',
        defaultMessage: 'Kits',
        description: 'Part category: robot cars, starter sets and other kits'
    },
    expansion: {
        id: 'gui.wiring.category.expansion',
        defaultMessage: 'Expansion boards',
        description: 'Part category: boards the micro:bit or another board plugs into, with sockets and drivers'
    },
    other: {id: 'gui.wiring.category.other', defaultMessage: 'Other', description: 'Part category'}
});

/** The standard categories, in the order they are listed; a catalogue's own categories follow by name. */
const CATEGORY_ORDER = [
    'basics', 'power', 'sensors', 'motors', 'sound', 'lights', 'displays', 'input', 'communication', 'prototyping',
    'kits', 'expansion'
];

const Thumbnail = ({part}) => {
    const layout = layoutOf(part);
    return (
        <svg
            className={styles.thumbnail}
            viewBox={`-0.6 -0.6 ${layout.width + 1.2} ${layout.height + 1.2}`}
            aria-hidden="true"
        >
            <PartBody
                part={part}
                layout={layout}
            />
            <PartPads
                part={part}
                layout={layout}
                showLabels={false}
            />
        </svg>
    );
};

Thumbnail.propTypes = {
    part: PropTypes.shape({id: PropTypes.string}).isRequired
};

const PartCatalogue = ({bin, catalogue, categories, onAdd, onOpenLibrary, onShowDetails}) => {
    const intl = useIntl();
    const [query, setQuery] = useState('');
    const [folded, setFolded] = useState(() => readPreference('folded', []));
    const [hidden, setHidden] = usePreference(HIDDEN_KEY, []);
    const [menu, setMenu] = useState(null);
    const wanted = query.trim().toLowerCase();

    const groups = useMemo(() => {
        const parts = Object.values(catalogue)
            .filter(part => part.kind !== 'board' && !hidden.includes(part.id))
            .filter(part => !wanted ||
                `${part.name} ${part.description || ''} ${part.id}`.toLowerCase().includes(wanted))
            .sort((a, b) => a.name.localeCompare(b.name));
        const used = [...new Set(parts.map(part => part.category || 'other'))].sort((a, b) => {
            const rank = id => (CATEGORY_ORDER.includes(id) ? CATEGORY_ORDER.indexOf(id) : CATEGORY_ORDER.length);
            return rank(a) - rank(b) || a.localeCompare(b);
        });
        return used.map(id => ({id, parts: parts.filter(part => (part.category || 'other') === id)}));
    }, [catalogue, hidden, wanted]);
    const hiddenCount = hidden.filter(id => catalogue[id]).length;

    const toggle = id => {
        const next = folded.includes(id) ? folded.filter(other => other !== id) : [...folded, id];
        setFolded(next);
        writePreference('folded', next);
    };
    const hide = ids => {
        setHidden(ids);
        setMenu(null);
    };

    return (
        <aside
            className={classNames(styles.catalogue, {[styles.catalogueBinOver]: bin === 'over'})}
            aria-label={intl.formatMessage(messages.title)}
            {...{[BIN_ATTRIBUTE]: ''}}
            onClick={() => setMenu(null)}
        >
            <h2 className={styles.paneTitle}>{intl.formatMessage(messages.title)}</h2>
            <input
                className={styles.search}
                type="search"
                value={query}
                placeholder={intl.formatMessage(messages.search)}
                aria-label={intl.formatMessage(messages.search)}
                onChange={event => setQuery(event.target.value)}
            />
            <div className={styles.catalogueList}>
                {groups.length ? null : <p className={styles.muted}>{intl.formatMessage(messages.empty)}</p>}
                {groups.map(group => {
                    // A search shows what it found, folded or not.
                    const open = Boolean(wanted) || !folded.includes(group.id);
                    return (
                        <section key={group.id}>
                            <button
                                type="button"
                                className={styles.categoryHeader}
                                aria-expanded={open}
                                onClick={() => toggle(group.id)}
                            >
                                <span className={classNames(styles.categoryArrow, {[styles.categoryFolded]: !open})}>
                                    <WiringIcon
                                        name="chevron"
                                        size={14}
                                    />
                                </span>
                                <span className={styles.categoryName}>
                                    {CATEGORY_MESSAGES[group.id] ?
                                        intl.formatMessage(CATEGORY_MESSAGES[group.id]) :
                                        categories[group.id] || group.id}
                                </span>
                                <span className={styles.categoryCount}>{group.parts.length}</span>
                            </button>
                            {open ? group.parts.map(part => (
                                <div
                                    key={part.id}
                                    className={styles.catalogueCard}
                                    onContextMenu={event => {
                                        event.preventDefault();
                                        const box = event.currentTarget.getBoundingClientRect();
                                        setMenu({id: part.id, x: event.clientX - box.left, y: event.clientY - box.top});
                                    }}
                                >
                                    <button
                                        type="button"
                                        className={styles.catalogueItem}
                                        data-catalogue-part={part.id}
                                        draggable
                                        aria-label={intl.formatMessage(messages.add, {name: part.name})}
                                        title={part.description}
                                        onClick={() => onAdd(part.id)}
                                        onDragStart={event => {
                                            event.dataTransfer.setData(PART_MIME, part.id);
                                            event.dataTransfer.effectAllowed = 'copy';
                                        }}
                                    >
                                        <Thumbnail part={part} />
                                        <span className={styles.catalogueText}>
                                            <span className={styles.catalogueName}>{part.name}</span>
                                            <span className={styles.catalogueDescription}>{part.description}</span>
                                        </span>
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.cardRemove}
                                        aria-label={intl.formatMessage(messages.hide, {name: part.name})}
                                        title={intl.formatMessage(messages.hide, {name: part.name})}
                                        onClick={() => hide([...hidden, part.id])}
                                    >
                                        <WiringIcon
                                            name="close"
                                            size={12}
                                        />
                                    </button>
                                    <span className={styles.cardInfo}>
                                        <InfoButton
                                            name={part.name}
                                            onClick={() => onShowDetails(part.id)}
                                        />
                                    </span>
                                    {menu && menu.id === part.id ? (
                                        <div
                                            className={styles.contextMenu}
                                            style={{left: `${menu.x}px`, top: `${menu.y}px`}}
                                            role="menu"
                                        >
                                            <button
                                                type="button"
                                                role="menuitem"
                                                className={styles.menuItem}
                                                onClick={() => hide([...hidden, part.id])}
                                            >
                                                {intl.formatMessage(messages.hideMenu)}
                                            </button>
                                        </div>
                                    ) : null}
                                </div>
                            )) : null}
                        </section>
                    );
                })}
            </div>
            <div className={styles.catalogueFooter}>
                <button
                    type="button"
                    className={styles.addParts}
                    onClick={onOpenLibrary}
                >
                    <WiringIcon
                        name="plus"
                        size={16}
                    />
                    {intl.formatMessage(messages.library)}
                </button>
                {hiddenCount ? (
                    <span className={styles.muted}>
                        {intl.formatMessage(messages.libraryHidden, {count: hiddenCount})}
                    </span>
                ) : null}
            </div>
            {bin ? (
                <div className={styles.binOverlay}>
                    <WiringIcon
                        name="remove"
                        size={28}
                    />
                    <span>{intl.formatMessage(messages.bin)}</span>
                </div>
            ) : null}
        </aside>
    );
};

PartCatalogue.propTypes = {
    bin: PropTypes.oneOf(['dragging', 'over']),
    catalogue: PropTypes.objectOf(PropTypes.object).isRequired,
    categories: PropTypes.objectOf(PropTypes.string),
    onAdd: PropTypes.func.isRequired,
    onOpenLibrary: PropTypes.func.isRequired,
    /** Shows the details of a part (its ⓘ) */
    onShowDetails: PropTypes.func.isRequired
};

PartCatalogue.defaultProps = {
    categories: {}
};

export {PartCatalogue as default, CATEGORY_MESSAGES, Thumbnail};
