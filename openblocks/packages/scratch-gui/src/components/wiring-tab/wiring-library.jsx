/**
 * OpenBlock / SpotPear: the parts library the "+" under the parts list opens (docs/design-wiring.md, decision
 * 34): every part the editor knows, by where it came from, with its groups; each can be put on the parts list
 * or taken off it. A catalogue of further parts is added from the web address of its `index.yaml`.
 *
 * Its search (docs/design-parts-catalogue.md, "In the editor") goes over those parts and over the parts listing,
 * which is loaded when the library opens: every part we know of, with a status badge, badges for the targets it
 * works on and an ⓘ for its details. Filters narrow by status, category and target; the results come a page at a
 * time. What a result offers depends on its status: a ready part is put on the list, a MakeCode one opens the
 * MakeCode importer with its repository filled in, the others say what is missing.
 */
/* eslint-disable react/jsx-no-bind -- function components: the handlers close over hook state */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useMemo, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';

import Modal from '../../containers/modal.jsx';
import {HIDDEN_KEY, fetchCatalogue} from '../../lib/wiring/library';
import {loadListing} from '../../lib/wiring/listing';
import {
    PAGE_SIZE, STATUSES, TARGETS, buildPartsIndex, categoriesOf, makecodeImports, searchParts
} from '../../lib/wiring/parts-search';
import {usePreference} from '../../lib/wiring/preferences';
import {CATEGORY_MESSAGES, Thumbnail} from './part-catalogue.jsx';
import PartDetails, {
    ImportChoices, InfoButton, STATUS_MESSAGES, StatusBadge, TargetBadges, targetName
} from './part-details.jsx';
import WiringIcon from './wiring-icons.jsx';
import styles from './wiring-tab.css';

/** How long typing has to pause before the search runs, in milliseconds. */
const SEARCH_DELAY = 150;
/** The listing's state while it loads (then the listing, or null when there is none). */
const LOADING = 'loading';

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
    close: {id: 'gui.wiring.libraryClose', defaultMessage: 'Done', description: 'Button: close the parts library'},
    filterStatus: {
        id: 'gui.wiring.libraryFilterStatus',
        defaultMessage: 'Status',
        description: 'Label of the filter buttons of the parts library by status (ready, driver, MakeCode, not yet)'
    },
    filterTarget: {
        id: 'gui.wiring.libraryFilterTarget',
        defaultMessage: 'Works on',
        description: 'Label of the filter buttons of the parts library by board (micro:bit, ESP32)'
    },
    filterCategory: {
        id: 'gui.wiring.libraryFilterCategory',
        defaultMessage: 'Category',
        description: 'Label of the menu that filters the parts library by category'
    },
    filterAll: {
        id: 'gui.wiring.libraryFilterAll',
        defaultMessage: 'All categories',
        description: 'Choice of the category menu of the parts library that does not filter'
    },
    filterCount: {
        id: 'gui.wiring.libraryFilterCount',
        defaultMessage: '{name} ({count})',
        description: 'A filter of the parts library with how many parts it would show, e.g. "Sensors (12)"'
    },
    filterClear: {
        id: 'gui.wiring.libraryFilterClear',
        defaultMessage: 'Clear filters',
        description: 'Button: show the parts library without filters'
    },
    found: {
        id: 'gui.wiring.libraryFound',
        defaultMessage: '{count, plural, one {# part found} other {# parts found}}',
        description: 'How many parts the search and filters of the parts library found'
    },
    known: {
        id: 'gui.wiring.libraryKnown',
        defaultMessage: 'We know of {count, plural, one {# part} other {# parts}}. Search, or choose a filter, ' +
            'to find one.',
        description: 'Under the search box of the parts library while nothing is searched: how many parts the ' +
            'search covers'
    },
    loadingListing: {
        id: 'gui.wiring.libraryLoadingListing',
        defaultMessage: 'Loading the list of known parts…',
        description: 'Shown while the parts listing is loaded'
    },
    showMore: {
        id: 'gui.wiring.libraryShowMore',
        defaultMessage: 'Show more ({shown} of {count})',
        description: 'Button under the results of the parts library: show the next page of results'
    },
    importExtension: {
        id: 'gui.wiring.libraryImportExtension',
        defaultMessage: 'Import this extension',
        description: 'Button of a part that has a MakeCode extension: imports it at once, showing where from and ' +
            'how far'
    },
    notForBoard: {
        id: 'gui.wiring.libraryNotForBoard',
        defaultMessage: 'Not for this board',
        description: 'Shown instead of a button for a part that comes with the editor but not for the board in use'
    },
    needsDriver: {
        id: 'gui.wiring.libraryNeedsDriver',
        defaultMessage: 'Not in the editor yet',
        description: 'Shown instead of a button for a part with a MicroPython driver that cannot be added yet'
    },
    usePins: {
        id: 'gui.wiring.libraryUsePins',
        defaultMessage: 'Use the pin blocks',
        description: 'Shown instead of a button for a part that works with the pin blocks and has no part to place'
    },
    notSupported: {
        id: 'gui.wiring.libraryNotSupported',
        defaultMessage: 'Not supported yet',
        description: 'Shown instead of a button for a part that cannot be used yet'
    }
});

const WiringLibrary = ({
    canImport, catalogues, library, onChangeCatalogues, onClose, onImportExtension, onUpdatePart, target
}) => {
    const intl = useIntl();
    const [hidden, setHidden] = usePreference(HIDDEN_KEY, []);
    const [address, setAddress] = useState('');
    const [status, setStatus] = useState(null);
    const [query, setQuery] = useState('');
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState({status: null, category: null, target: null});
    const [limit, setLimit] = useState(PAGE_SIZE);
    const [listing, setListing] = useState(LOADING);
    const [details, setDetails] = useState(null);
    // the MakeCode extension chosen in the details (an index of `makecodeImports`)
    const [choice, setChoice] = useState(0);
    const {catalogue, categories, collections, updates} = library;

    useEffect(() => {
        let open = true;
        loadListing().then(loaded => {
            if (open) setListing(loaded);
        });
        return () => {
            open = false;
        };
    }, []);
    useEffect(() => {
        const timer = setTimeout(() => setSearch(query.trim()), SEARCH_DELAY);
        return () => clearTimeout(timer);
    }, [query]);
    useEffect(() => setLimit(PAGE_SIZE), [search, filter]);
    useEffect(() => setChoice(0), [details]);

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

    const index = useMemo(
        () => buildPartsIndex({
            catalogue, collections, listing: listing === LOADING ? null : listing, target, categoryName
        }),
        [catalogue, collections, listing, target, categories, intl.locale]
    );
    const byKey = useMemo(() => new Map(index.map(result => [result.key, result])), [index]);
    const found = useMemo(() => searchParts(index, Object.assign({query: search}, filter)), [index, search, filter]);
    const categoryIds = useMemo(() => categoriesOf(index), [index]);
    const searching = Boolean(search) || Object.values(filter).some(Boolean);
    const setOne = (dimension, value) => setFilter(Object.assign({}, filter, {
        [dimension]: filter[dimension] === value ? null : value
    }));

    /**
     * What a result offers: a ready part goes on the parts list; any part with a MakeCode extension for this board
     * can be imported (in the details, the person chooses among several); otherwise what is missing.
     * @param {object} result - a result of the search
     * @param {boolean} [inDetails] - for the details of the result
     * @returns {React.ReactElement} a button, or what is missing
     */
    const actionOf = (result, inDetails = false) => {
        if (result.status === 'ready' && result.part) {
            const listed = !hidden.includes(result.part);
            const state = intl.formatMessage(listed ? messages.partListed : messages.partAdd);
            return (
                <button
                    type="button"
                    className={classNames(styles.paneButton, {[styles.presetOn]: listed})}
                    aria-pressed={listed}
                    aria-label={intl.formatMessage(messages.partToggle, {name: result.name, state})}
                    data-action="toggle"
                    onClick={() => toggle(result.part)}
                >
                    <WiringIcon
                        name={listed ? 'check' : 'plus'}
                        size={14}
                    />
                    {state}
                </button>
            );
        }
        // Any status: a MakeCode extension that should work on this board is the route that works now.
        const imports = makecodeImports(result, target);
        if (imports.length) {
            const chosen = inDetails && imports[choice] ? imports[choice] : imports[0];
            const button = (
                <button
                    type="button"
                    className={styles.paneButton}
                    disabled={!canImport}
                    data-action="import"
                    onClick={() => onImportExtension(chosen)}
                >
                    {intl.formatMessage(messages.importExtension)}
                </button>
            );
            if (!inDetails || imports.length < 2) return button;
            return (
                <div className={styles.importChoices}>
                    <ImportChoices
                        imports={imports}
                        selected={imports.indexOf(chosen)}
                        onSelect={setChoice}
                    />
                    {button}
                </div>
            );
        }
        let missing = messages.notSupported;
        if (result.status === 'ready' || result.status === 'makecode') missing = messages.notForBoard;
        else if (result.status === 'driver') missing = messages.needsDriver;
        else if (result.status === 'pins') missing = messages.usePins;
        return (
            <span
                className={classNames(styles.muted, styles.resultMissing)}
                data-action="none"
            >
                {intl.formatMessage(missing)}
            </span>
        );
    };

    const filterButton = (dimension, value, name) => {
        const count = found.counts[dimension][value] || 0;
        const on = filter[dimension] === value;
        return (
            <button
                key={value}
                type="button"
                className={classNames(styles.filterChip, {[styles.filterChipOn]: on})}
                aria-pressed={on}
                disabled={!count && !on}
                data-filter={`${dimension}:${value}`}
                onClick={() => setOne(dimension, value)}
            >
                {intl.formatMessage(messages.filterCount, {name, count})}
            </button>
        );
    };

    const countText = () => {
        if (listing === LOADING) return intl.formatMessage(messages.loadingListing);
        if (!searching) return intl.formatMessage(messages.known, {count: index.length});
        if (!found.results.length) return intl.formatMessage(messages.noMatch, {query: search || '…'});
        return intl.formatMessage(messages.found, {count: found.results.length});
    };
    const shownResults = found.results.slice(0, limit);
    const detailsResult = details ? byKey.get(details) : null;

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
                <div className={styles.librarySearch}>
                    <input
                        className={styles.textInput}
                        type="search"
                        aria-label={intl.formatMessage(messages.search)}
                        placeholder={intl.formatMessage(messages.search)}
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                    />
                    <div
                        className={styles.libraryFilters}
                        data-testid="wiring-library-filters"
                    >
                        <div
                            className={styles.filterRow}
                            role="group"
                            aria-label={intl.formatMessage(messages.filterStatus)}
                        >
                            <span className={styles.filterLabel}>{intl.formatMessage(messages.filterStatus)}</span>
                            {STATUSES.map(each => filterButton('status', each,
                                intl.formatMessage(STATUS_MESSAGES[each])))}
                        </div>
                        <div
                            className={styles.filterRow}
                            role="group"
                            aria-label={intl.formatMessage(messages.filterTarget)}
                        >
                            <span className={styles.filterLabel}>{intl.formatMessage(messages.filterTarget)}</span>
                            {TARGETS.map(each => filterButton('target', each, targetName(intl, each, target)))}
                            <label className={styles.filterLabel}>
                                {intl.formatMessage(messages.filterCategory)}
                                <select
                                    className={styles.filterSelect}
                                    value={filter.category || ''}
                                    data-filter="category"
                                    onChange={event => setFilter(Object.assign({}, filter, {
                                        category: event.target.value || null
                                    }))}
                                >
                                    <option value="">{intl.formatMessage(messages.filterAll)}</option>
                                    {categoryIds.map(id => (
                                        <option
                                            key={id}
                                            value={id}
                                        >
                                            {intl.formatMessage(messages.filterCount, {
                                                name: categoryName(id),
                                                count: found.counts.category[id] || 0
                                            })}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            {Object.values(filter).some(Boolean) ? (
                                <button
                                    type="button"
                                    className={styles.paneButton}
                                    onClick={() => setFilter({status: null, category: null, target: null})}
                                >
                                    {intl.formatMessage(messages.filterClear)}
                                </button>
                            ) : null}
                        </div>
                    </div>
                    <p
                        className={classNames(styles.libraryStatus, styles.muted)}
                        role="status"
                        data-testid="wiring-library-count"
                    >
                        {countText()}
                    </p>
                </div>
                {searching ? (
                    <section
                        className={styles.libraryResults}
                        data-testid="wiring-library-results"
                    >
                        {shownResults.map(result => (
                            <div
                                key={result.key}
                                className={classNames(styles.libraryPart, {
                                    [styles.libraryPartListed]: result.part && !hidden.includes(result.part)
                                })}
                                data-result={result.key}
                                data-status={result.status}
                            >
                                {result.part && catalogue[result.part] ? <Thumbnail part={catalogue[result.part]} /> : (
                                    <span className={styles.resultIcon}>
                                        <WiringIcon
                                            name="picture"
                                            size={22}
                                        />
                                    </span>
                                )}
                                <span className={styles.catalogueText}>
                                    <span className={styles.resultHeading}>
                                        <span className={styles.catalogueName}>{result.name}</span>
                                        <StatusBadge status={result.status} />
                                        <TargetBadges
                                            boards={result.boards}
                                            target={target}
                                        />
                                    </span>
                                    {result.title ? <span className={styles.muted}>{result.title}</span> : null}
                                    <span className={styles.catalogueDescription}>
                                        {result.status === 'ready' ? result.description :
                                            result.reason || result.description}
                                    </span>
                                </span>
                                <InfoButton
                                    name={result.name}
                                    onClick={() => setDetails(result.key)}
                                />
                                {actionOf(result)}
                            </div>
                        ))}
                        {found.results.length > limit ? (
                            <button
                                type="button"
                                className={classNames(styles.paneButton, styles.showMore)}
                                data-action="more"
                                onClick={() => setLimit(limit + PAGE_SIZE)}
                            >
                                {intl.formatMessage(messages.showMore, {
                                    shown: shownResults.length,
                                    count: found.results.length
                                })}
                            </button>
                        ) : null}
                    </section>
                ) : (
                    <React.Fragment>
                        {updates.length ? (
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
                        {collections.map(collection => (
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
                                            {collection.kind === 'bundled' ?
                                                intl.formatMessage(messages.bundled) : null}
                                            {collection.kind === 'project' ?
                                                intl.formatMessage(messages.projectNote) : null}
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
                                {collection.problems.length ? (
                                    <details className={styles.libraryProblems}>
                                        <summary>
                                            {intl.formatMessage(messages.leftOut, {count: collection.problems.length})}
                                        </summary>
                                        <ul>
                                            {collection.problems.map(problem => <li key={problem}>{problem}</li>)}
                                        </ul>
                                    </details>
                                ) : null}
                                {collection.groups.length ? (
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
                                                        {intl.formatMessage(
                                                            messages.groupCount,
                                                            {count: group.parts.length}
                                                        )}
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
                                    {collection.parts.filter(id => byKey.has(`part:${id}`)).map(id => {
                                        const part = catalogue[id];
                                        const listed = !hidden.includes(id);
                                        return (
                                            <div
                                                key={id}
                                                className={classNames(styles.libraryPart, {
                                                    [styles.libraryPartListed]: listed
                                                })}
                                                data-library-part={id}
                                            >
                                                <Thumbnail part={part} />
                                                <span className={styles.catalogueText}>
                                                    <span className={styles.catalogueName}>{part.name}</span>
                                                    <span className={styles.muted}>
                                                        {categoryName(part.category || 'other')}
                                                    </span>
                                                    <span className={styles.catalogueDescription}>
                                                        {part.description}
                                                    </span>
                                                </span>
                                                <InfoButton
                                                    name={part.name}
                                                    onClick={() => setDetails(`part:${id}`)}
                                                />
                                                {actionOf(byKey.get(`part:${id}`))}
                                            </div>
                                        );
                                    })}
                                </div>
                            </section>
                        ))}
                    </React.Fragment>
                )}
                {detailsResult ? (
                    <PartDetails
                        categoryName={categoryName}
                        result={detailsResult}
                        sources={listing && listing !== LOADING ? listing.sources : {}}
                        target={target}
                        onClose={() => setDetails(null)}
                    >
                        {actionOf(detailsResult, true)}
                    </PartDetails>
                ) : null}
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
    /** Whether "Import this extension" can open the MakeCode importer (the pack library of upload mode) */
    canImport: PropTypes.bool,
    catalogues: PropTypes.arrayOf(PropTypes.object).isRequired,
    library: PropTypes.shape({
        catalogue: PropTypes.objectOf(PropTypes.object),
        categories: PropTypes.objectOf(PropTypes.string),
        collections: PropTypes.arrayOf(PropTypes.object),
        updates: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    onChangeCatalogues: PropTypes.func.isRequired,
    onClose: PropTypes.func.isRequired,
    /** Imports a MakeCode extension: called with the request (`makecodeImport` of parts-search.js) */
    onImportExtension: PropTypes.func,
    onUpdatePart: PropTypes.func.isRequired,
    /** The board in use as a target of the parts listing (`targetOfBoard`): its badges come first */
    target: PropTypes.string
};

WiringLibrary.defaultProps = {
    canImport: true,
    onImportExtension: () => {},
    target: null
};

export default WiringLibrary;
