/**
 * OpenBlock / SpotPear: the parts library the "+" under the parts list opens (docs/design-wiring.md, decision
 * 34): every part the editor knows, by where it came from, with its groups; each can be put on the parts list
 * or taken off it. A catalogue of further parts is added from the web address of its `index.yaml`.
 */
/* eslint-disable react/jsx-no-bind -- function components: the handlers close over hook state */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';

import Modal from '../../containers/modal.jsx';
import {HIDDEN_KEY, fetchCatalogue, partMatches} from '../../lib/wiring/library';
import {usePreference} from '../../lib/wiring/preferences';
import {CATEGORY_MESSAGES, Thumbnail} from './part-catalogue.jsx';
import WiringIcon from './wiring-icons.jsx';
import styles from './wiring-tab.css';

const messages = defineMessages({
    title: {id: 'gui.wiring.libraryTitle', defaultMessage: 'Parts library', description: 'Title of the parts library'},
    addressLabel: {
        id: 'gui.wiring.libraryAddressLabel',
        defaultMessage: 'Add a catalogue of parts from a web address',
        description: 'Label of the box for the address of a parts catalogue (an index.yaml file on a web site)'
    },
    addressAdd: {
        id: 'gui.wiring.libraryAddressAdd',
        defaultMessage: 'Add',
        description: 'Button: fetch the parts catalogue at the address typed'
    },
    fetching: {
        id: 'gui.wiring.libraryFetching',
        defaultMessage: 'Fetching the catalogue…',
        description: 'Shown while a parts catalogue is downloaded'
    },
    fetched: {
        id: 'gui.wiring.libraryFetched',
        defaultMessage: '{count, plural, one {# part} other {# parts}} from {name} added to the parts list.',
        description: 'Shown when a parts catalogue was downloaded'
    },
    failed: {
        id: 'gui.wiring.libraryFailed',
        defaultMessage: 'The catalogue could not be added.',
        description: 'Shown above the reason when a parts catalogue could not be downloaded or is not valid'
    },
    leftOut: {
        id: 'gui.wiring.libraryLeftOut',
        defaultMessage: '{count, plural, one {# part was left out} other {# parts were left out}}',
        description: 'Heading above the reasons why parts of a catalogue cannot be used'
    },
    bundled: {
        id: 'gui.wiring.libraryBundled',
        defaultMessage: 'Comes with the editor',
        description: 'Note beside the parts catalogue that is built in'
    },
    project: {
        id: 'gui.wiring.libraryProject',
        defaultMessage: 'Saved in this project',
        description: 'Heading of the parts that only the open project carries'
    },
    projectNote: {
        id: 'gui.wiring.libraryProjectNote',
        defaultMessage: 'These parts came with the project. They are not in any catalogue you added.',
        description: 'Note under the heading of the parts that only the open project carries'
    },
    update: {
        id: 'gui.wiring.libraryUpdate',
        defaultMessage: 'Fetch again',
        description: 'Button: download an added parts catalogue again'
    },
    forget: {
        id: 'gui.wiring.libraryForget',
        defaultMessage: 'Remove catalogue',
        description: 'Button: forget an added parts catalogue'
    },
    groupCount: {
        id: 'gui.wiring.libraryGroupCount',
        defaultMessage: '{count, plural, one {# part} other {# parts}}',
        description: 'How many parts a group of the parts library has'
    },
    groupAdd: {
        id: 'gui.wiring.libraryGroupAdd',
        defaultMessage: 'Add all',
        description: 'Button: put every part of a group on the parts list'
    },
    groupListed: {
        id: 'gui.wiring.libraryGroupListed',
        defaultMessage: 'All on the list',
        description: 'Shown instead of the button when every part of a group is on the parts list'
    },
    partAdd: {
        id: 'gui.wiring.libraryPartAdd',
        defaultMessage: 'Add to list',
        description: 'Button: put a part on the parts list'
    },
    partListed: {
        id: 'gui.wiring.libraryPartListed',
        defaultMessage: 'On the list',
        description: 'Button of a part that is on the parts list; pressing it takes the part off the list'
    },
    partToggle: {
        id: 'gui.wiring.libraryPartToggle',
        defaultMessage: '{name}: {state}',
        description: 'Accessibility label of the button that puts a part on the parts list or takes it off'
    },
    search: {
        id: 'gui.wiring.librarySearch',
        defaultMessage: 'Search the parts',
        description: 'Label and placeholder of the search box of the parts library'
    },
    noMatch: {
        id: 'gui.wiring.libraryNoMatch',
        defaultMessage: 'No part matches "{query}".',
        description: 'Shown in the parts library when the search finds nothing'
    },
    updates: {
        id: 'gui.wiring.libraryUpdates',
        defaultMessage: 'Other versions of parts in this project',
        description: 'Heading in the parts library: parts the project carries its own copy of, for which a ' +
            'catalogue has a different description'
    },
    updatesNote: {
        id: 'gui.wiring.libraryUpdatesNote',
        defaultMessage: 'The project goes on using the copy it was saved with until you change it here.',
        description: 'Note under the heading of the parts a catalogue has another version of'
    },
    updateVersions: {
        id: 'gui.wiring.libraryUpdateVersions',
        defaultMessage: '{name}: this project has version {saved}, {catalogue} has version {offered}.',
        description: 'A part the project carries in one version and a parts catalogue offers in another'
    },
    updateChanged: {
        id: 'gui.wiring.libraryUpdateChanged',
        defaultMessage: '{name}: {catalogue} has changed this part without giving it a new version.',
        description: 'A part the project carries whose description in a parts catalogue differs, with the same ' +
            'version number'
    },
    updateUse: {
        id: 'gui.wiring.libraryUpdateUse',
        defaultMessage: 'Use the catalogue\'s',
        description: 'Button: make the project use the version of a part that the parts catalogue has'
    },
    close: {id: 'gui.wiring.libraryClose', defaultMessage: 'Done', description: 'Button: close the parts library'}
});

const WiringLibrary = ({catalogues, library, onChangeCatalogues, onClose, onUpdatePart}) => {
    const intl = useIntl();
    const [hidden, setHidden] = usePreference(HIDDEN_KEY, []);
    const [address, setAddress] = useState('');
    const [status, setStatus] = useState(null);
    const [query, setQuery] = useState('');
    const {catalogue, categories, collections, updates} = library;

    const show = ids => setHidden(hidden.filter(id => !ids.includes(id)));
    const toggle = id => setHidden(hidden.includes(id) ? hidden.filter(other => other !== id) : [...hidden, id]);

    const add = async from => {
        setStatus({state: 'fetching'});
        try {
            const bundled = collections.filter(collection => collection.kind === 'bundled');
            const fetched = await fetchCatalogue(from, bundled.flatMap(collection => collection.parts));
            onChangeCatalogues([...catalogues.filter(other => other.url !== fetched.url), fetched]);
            show(fetched.parts.map(part => part.id));
            setStatus({state: 'fetched', name: fetched.name, count: fetched.parts.length});
            setAddress('');
        } catch (error) {
            setStatus({state: 'failed', reason: error.message});
        }
    };

    const categoryName = id => {
        if (CATEGORY_MESSAGES[id]) return intl.formatMessage(CATEGORY_MESSAGES[id]);
        return categories[id] || id;
    };

    const search = query.trim();
    const found = id => Boolean(catalogue[id]) &&
        partMatches(catalogue[id], categoryName(catalogue[id].category || 'other'), search);
    const shown = collections
        .map(collection => Object.assign({}, collection, {parts: collection.parts.filter(found)}))
        // While searching, a collection without a match is left out; its problems are not what was asked for.
        .filter(collection => !search || collection.parts.length);

    return (
        <Modal
            className={styles.libraryModal}
            contentLabel={intl.formatMessage(messages.title)}
            id="wiringLibrary"
            onRequestClose={onClose}
        >
            <div
                className={styles.libraryBody}
                data-testid="wiring-library"
            >
                <form
                    className={styles.libraryAddress}
                    onSubmit={event => {
                        event.preventDefault();
                        if (address.trim() && !(status && status.state === 'fetching')) add(address);
                    }}
                >
                    <label
                        className={styles.fieldLabel}
                        htmlFor="wiring-library-address"
                    >
                        {intl.formatMessage(messages.addressLabel)}
                    </label>
                    <div className={styles.libraryAddressRow}>
                        <input
                            id="wiring-library-address"
                            className={styles.textInput}
                            type="text"
                            inputMode="url"
                            autoComplete="off"
                            spellCheck={false}
                            placeholder="https://example.com/parts/index.yaml"
                            value={address}
                            onChange={event => setAddress(event.target.value)}
                        />
                        <button
                            type="submit"
                            className={styles.primaryButton}
                            disabled={!address.trim() || Boolean(status && status.state === 'fetching')}
                        >
                            {intl.formatMessage(messages.addressAdd)}
                        </button>
                    </div>
                    {status ? (
                        <p
                            className={classNames(styles.libraryStatus, {
                                [styles.libraryStatusFailed]: status.state === 'failed'
                            })}
                            role="status"
                        >
                            {status.state === 'fetching' ? intl.formatMessage(messages.fetching) : null}
                            {status.state === 'fetched' ? intl.formatMessage(messages.fetched, status) : null}
                            {status.state === 'failed' ? (
                                <React.Fragment>
                                    <strong>{intl.formatMessage(messages.failed)}</strong>
                                    <span>{status.reason}</span>
                                </React.Fragment>
                            ) : null}
                        </p>
                    ) : null}
                </form>
                <input
                    className={styles.textInput}
                    type="search"
                    aria-label={intl.formatMessage(messages.search)}
                    placeholder={intl.formatMessage(messages.search)}
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                />
                {updates.length && !search ? (
                    <section
                        className={styles.libraryUpdates}
                        data-testid="wiring-library-updates"
                    >
                        <h3 className={styles.libraryName}>{intl.formatMessage(messages.updates)}</h3>
                        <span className={styles.muted}>{intl.formatMessage(messages.updatesNote)}</span>
                        {updates.map(update => (
                            <div
                                key={update.id}
                                className={styles.libraryUpdate}
                            >
                                <span>
                                    {intl.formatMessage(
                                        update.saved === update.offered ?
                                            messages.updateChanged : messages.updateVersions,
                                        {
                                            name: update.name,
                                            catalogue: update.from,
                                            saved: update.saved,
                                            offered: update.offered
                                        }
                                    )}
                                </span>
                                <button
                                    type="button"
                                    className={styles.paneButton}
                                    onClick={() => onUpdatePart(update)}
                                >
                                    {intl.formatMessage(messages.updateUse)}
                                </button>
                            </div>
                        ))}
                    </section>
                ) : null}
                {search && !shown.length ? (
                    <p
                        className={styles.libraryStatus}
                        role="status"
                    >
                        {intl.formatMessage(messages.noMatch, {query: search})}
                    </p>
                ) : null}
                {shown.map(collection => (
                    <section
                        key={`${collection.kind}:${collection.url || collection.id}`}
                        className={styles.librarySection}
                    >
                        <header className={styles.libraryHeader}>
                            <div className={styles.libraryHeading}>
                                <h3 className={styles.libraryName}>
                                    {collection.kind === 'project' ?
                                        intl.formatMessage(messages.project) : collection.name}
                                </h3>
                                <span className={styles.muted}>
                                    {collection.kind === 'bundled' ? intl.formatMessage(messages.bundled) : null}
                                    {collection.kind === 'project' ? intl.formatMessage(messages.projectNote) : null}
                                    {collection.kind === 'added' ? collection.url : null}
                                </span>
                            </div>
                            {collection.kind === 'added' ? (
                                <div className={styles.buttonRow}>
                                    <button
                                        type="button"
                                        className={styles.paneButton}
                                        onClick={() => add(collection.url)}
                                    >
                                        {intl.formatMessage(messages.update)}
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.paneButton}
                                        onClick={() => onChangeCatalogues(
                                            catalogues.filter(other => other.url !== collection.url)
                                        )}
                                    >
                                        {intl.formatMessage(messages.forget)}
                                    </button>
                                </div>
                            ) : null}
                        </header>
                        {collection.problems.length && !search ? (
                            <details className={styles.libraryProblems}>
                                <summary>
                                    {intl.formatMessage(messages.leftOut, {count: collection.problems.length})}
                                </summary>
                                <ul>
                                    {collection.problems.map(problem => <li key={problem}>{problem}</li>)}
                                </ul>
                            </details>
                        ) : null}
                        {collection.groups.length && !search ? (
                            <div className={styles.libraryGroups}>
                                {collection.groups.map(group => {
                                    const missing = group.parts.filter(id => hidden.includes(id));
                                    return (
                                        <div
                                            key={group.id}
                                            className={styles.libraryGroup}
                                        >
                                            <strong>{group.name}</strong>
                                            {group.description ? <span>{group.description}</span> : null}
                                            <span className={styles.muted}>
                                                {intl.formatMessage(messages.groupCount, {count: group.parts.length})}
                                            </span>
                                            <button
                                                type="button"
                                                className={styles.paneButton}
                                                disabled={!missing.length}
                                                onClick={() => show(group.parts)}
                                            >
                                                {intl.formatMessage(
                                                    missing.length ? messages.groupAdd : messages.groupListed
                                                )}
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : null}
                        <div className={styles.libraryParts}>
                            {collection.parts.map(id => {
                                const part = catalogue[id];
                                const listed = !hidden.includes(id);
                                const state = intl.formatMessage(listed ? messages.partListed : messages.partAdd);
                                return (
                                    <div
                                        key={id}
                                        className={classNames(styles.libraryPart, {[styles.libraryPartListed]: listed})}
                                    >
                                        <Thumbnail part={part} />
                                        <span className={styles.catalogueText}>
                                            <span className={styles.catalogueName}>{part.name}</span>
                                            <span className={styles.muted}>
                                                {categoryName(part.category || 'other')}
                                            </span>
                                            <span className={styles.catalogueDescription}>{part.description}</span>
                                        </span>
                                        <button
                                            type="button"
                                            className={classNames(styles.paneButton, {[styles.presetOn]: listed})}
                                            aria-pressed={listed}
                                            aria-label={intl.formatMessage(
                                                messages.partToggle,
                                                {name: part.name, state}
                                            )}
                                            onClick={() => toggle(id)}
                                        >
                                            {listed ? (
                                                <WiringIcon
                                                    name="check"
                                                    size={14}
                                                />
                                            ) : (
                                                <WiringIcon
                                                    name="plus"
                                                    size={14}
                                                />
                                            )}
                                            {state}
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                ))}
                <div className={styles.libraryFooter}>
                    <button
                        type="button"
                        className={styles.primaryButton}
                        onClick={onClose}
                    >
                        {intl.formatMessage(messages.close)}
                    </button>
                </div>
            </div>
        </Modal>
    );
};

WiringLibrary.propTypes = {
    catalogues: PropTypes.arrayOf(PropTypes.object).isRequired,
    library: PropTypes.shape({
        catalogue: PropTypes.objectOf(PropTypes.object),
        categories: PropTypes.objectOf(PropTypes.string),
        collections: PropTypes.arrayOf(PropTypes.object),
        updates: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    onChangeCatalogues: PropTypes.func.isRequired,
    onClose: PropTypes.func.isRequired,
    onUpdatePart: PropTypes.func.isRequired
};

export default WiringLibrary;
