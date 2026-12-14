/**
 * OpenBlock / SpotPear: the Wiring tab's parts list: everything the catalogue offers besides boards, grouped by
 * category. A part is placed by dragging it onto the canvas or by clicking it.
 */
/* eslint-disable react/jsx-no-bind -- function components: the handlers close over hook state */
import PropTypes from 'prop-types';
import React, {useMemo, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';

import {layoutOf} from '../../lib/wiring/diagram';
import {PartBody, PartPads} from './part-shape.jsx';
import {PART_MIME} from './wiring-canvas.jsx';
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
    sensors: {id: 'gui.wiring.category.sensors', defaultMessage: 'Sensors', description: 'Part category'},
    actuators: {id: 'gui.wiring.category.actuators', defaultMessage: 'Motors and sound', description: 'Part category'},
    lighting: {id: 'gui.wiring.category.lighting', defaultMessage: 'Lights', description: 'Part category'},
    basic: {id: 'gui.wiring.category.basic', defaultMessage: 'Basics', description: 'Part category'},
    prototyping: {
        id: 'gui.wiring.category.prototyping',
        defaultMessage: 'Breadboard',
        description: 'Part category'
    }
});

const CATEGORY_ORDER = ['basic', 'sensors', 'actuators', 'lighting', 'prototyping'];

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

const PartCatalogue = ({catalogue, onAdd}) => {
    const intl = useIntl();
    const [query, setQuery] = useState('');
    const groups = useMemo(() => {
        const wanted = query.trim().toLowerCase();
        const parts = Object.values(catalogue)
            .filter(part => part.kind !== 'board')
            .filter(part => !wanted ||
                `${part.name} ${part.description || ''} ${part.id}`.toLowerCase().includes(wanted))
            .sort((a, b) => a.name.localeCompare(b.name));
        const categories = [...new Set(parts.map(part => part.category || ''))].sort((a, b) => {
            const rank = id => (CATEGORY_ORDER.includes(id) ? CATEGORY_ORDER.indexOf(id) : CATEGORY_ORDER.length);
            return rank(a) - rank(b) || a.localeCompare(b);
        });
        return categories.map(id => ({id, parts: parts.filter(part => (part.category || '') === id)}));
    }, [catalogue, query]);

    return (
        <aside
            className={styles.catalogue}
            aria-label={intl.formatMessage(messages.title)}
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
                {groups.map(group => (
                    <section key={group.id}>
                        <h3 className={styles.categoryTitle}>
                            {messages[group.id] ? intl.formatMessage(messages[group.id]) : group.id}
                        </h3>
                        {group.parts.map(part => (
                            <button
                                key={part.id}
                                type="button"
                                className={styles.catalogueItem}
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
                        ))}
                    </section>
                ))}
            </div>
        </aside>
    );
};

PartCatalogue.propTypes = {
    catalogue: PropTypes.objectOf(PropTypes.object).isRequired,
    onAdd: PropTypes.func.isRequired
};

export default PartCatalogue;
