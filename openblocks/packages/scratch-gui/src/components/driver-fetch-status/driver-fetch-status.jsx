/**
 * OpenBlock / SpotPear: shows where a pack's driver is being fetched from while it is fetched
 * (`lib/packs/driver-files.js`): the file, the repository, the pinned version and the licence, with a progress
 * bar. When every file came from this browser's cache nothing stays on screen; after a download the line says the
 * driver is ready for a few seconds; a failed fetch says which pack cannot be used and stays a little longer.
 */
import React, {useEffect, useRef, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {onDriverFetch} from '../../lib/packs/driver-files';
import styles from './driver-fetch-status.css';

const messages = defineMessages({
    fetching: {
        id: 'gui.driverFetch.fetching',
        defaultMessage: 'Fetching {file} for {pack} from {repo} at {version} ({licence}): {index} of {total}',
        description: 'While a block pack\'s driver file is downloaded from its own repository: the file, the ' +
            'pack, the repository, the pinned version, the licence, and how many files of how many'
    },
    ready: {
        id: 'gui.driverFetch.ready',
        defaultMessage: '{pack}: driver ready ({total, plural, one {# file} other {# files}} from {repo})',
        description: 'After a block pack\'s driver files were downloaded from their repository'
    },
    failed: {
        id: 'gui.driverFetch.failed',
        defaultMessage: '{pack} cannot be used until its driver can be fetched from {repo}.',
        description: 'When a block pack\'s driver could not be downloaded or was not the expected file'
    }
});

const READY_MS = 4000;
const FAILED_MS = 10000;

/**
 * A commit as its first seven characters, a tag as it is.
 * @param {string} version - the pinned version
 * @returns {string} what to show
 */
const shortVersion = version => (/^[0-9a-f]{40}$/.test(version) ? version.slice(0, 7) : version);

/**
 * The repository's name for people: `owner/name` of a GitHub URL, else the URL.
 * @param {string} repo - the repository URL
 * @returns {string} what to show
 */
const repoName = repo => {
    const match = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(repo || '');
    return match ? match[1] : repo;
};

const DriverFetchStatus = () => {
    const intl = useIntl();
    // pack id -> {pack, phase, index, total, done, file, source}
    const [fetches, setFetches] = useState({});
    // pack ids whose files were downloaded in this fetch, not all taken from the cache
    const downloaded = useRef(new Set());

    useEffect(() => {
        const timers = new Set();
        const forget = (id, ms) => {
            const timer = setTimeout(() => {
                timers.delete(timer);
                setFetches(current => {
                    const next = Object.assign({}, current);
                    delete next[id];
                    return next;
                });
            }, ms);
            timers.add(timer);
        };
        const stop = onDriverFetch(event => {
            const id = event.pack.id;
            if (event.phase === 'start' && event.index === 1) downloaded.current.delete(id);
            if (event.phase === 'done' && !event.cached) downloaded.current.add(id);
            setFetches(current => {
                const entry = Object.assign({}, current[id], {pack: event.pack, phase: event.phase});
                if (event.phase === 'start' || event.phase === 'done') {
                    Object.assign(entry, {
                        index: event.index,
                        total: event.total,
                        done: event.phase === 'done' ? event.index : event.index - 1,
                        file: event.file,
                        source: event.source
                    });
                }
                if (event.phase === 'finished') entry.total = event.total;
                return Object.assign({}, current, {[id]: entry});
            });
            if (event.phase === 'failed') forget(id, FAILED_MS);
            if (event.phase === 'finished') forget(id, downloaded.current.has(id) ? READY_MS : 0);
        });
        return () => {
            stop();
            timers.forEach(clearTimeout);
        };
    }, []);

    const lines = [];
    Object.values(fetches).forEach(entry => {
        if (!entry.source) return;
        const values = {pack: entry.pack.name, repo: repoName(entry.source.repo)};
        if (entry.phase === 'failed') {
            lines.push(
                <div
                    className={`${styles.line} ${styles.failed}`}
                    key={entry.pack.id}
                >
                    {intl.formatMessage(messages.failed, values)}
                </div>
            );
        } else if (entry.phase === 'finished') {
            lines.push(
                <div
                    className={styles.line}
                    key={entry.pack.id}
                >
                    {intl.formatMessage(messages.ready, Object.assign(values, {total: entry.total}))}
                </div>
            );
        } else {
            lines.push(
                <div
                    className={styles.line}
                    key={entry.pack.id}
                >
                    {intl.formatMessage(messages.fetching, Object.assign(values, {
                        file: entry.file.as,
                        version: shortVersion(entry.source.version),
                        licence: entry.source.licence,
                        index: entry.index,
                        total: entry.total
                    }))}
                    <div className={styles.bar}>
                        <div
                            className={styles.barDone}
                            style={{width: `${Math.round((100 * entry.done) / entry.total)}%`}}
                        />
                    </div>
                </div>
            );
        }
    });
    if (!lines.length) return null;
    return (
        <div
            aria-live="polite"
            className={styles.status}
            role="status"
        >
            {lines}
        </div>
    );
};

export default DriverFetchStatus;
