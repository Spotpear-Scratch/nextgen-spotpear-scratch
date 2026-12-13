/**
 * OpenBlock / SpotPear: a board named in the editor's address (`?boardurl=<manifest url>`) or in a QR code
 * (design-packs-and-capabilities.md "Boards from a URL" decisions 3 and 4). Pure helpers plus the startup step
 * that adds the board the way the dialog does.
 */
import log from '../log.js';
import {fetchBoardFromUrl, registerBoardInVM} from './board-loader';
import {putCachedBoard} from './board-store';

const PARAM = 'boardurl';

/**
 * @param {string} search - `location.search` (with or without the leading `?`)
 * @returns {?string} the manifest URL the address names, null when there is none
 */
const boardUrlFromSearch = search => {
    try {
        const params = new URLSearchParams(search || '');
        const value = (params.get(PARAM) || '').trim();
        return value || null;
    } catch (e) {
        return null;
    }
};

/**
 * What a scanned QR code means: a manifest URL as is, or an editor link carrying `?boardurl=`.
 * @param {string} text - the decoded QR text
 * @returns {?string} the manifest URL, null when the text is not a URL
 */
const boardUrlFromText = text => {
    const value = (text || '').trim();
    if (!/^https?:\/\//i.test(value)) return null;
    try {
        const url = new URL(value);
        const named = boardUrlFromSearch(url.search);
        return named || value;
    } catch (e) {
        return null;
    }
};

/**
 * Take `?boardurl=` out of the address bar without a navigation.
 * @param {Location} location - `window.location`
 * @param {History} history - `window.history`
 */
const stripBoardUrlParam = (location, history) => {
    try {
        const url = new URL(location.href);
        if (!url.searchParams.has(PARAM)) return;
        url.searchParams.delete(PARAM);
        history.replaceState(history.state, '', url.href);
    } catch (e) {
        // an unusual location: leave the address alone
    }
};

/**
 * Add the board the address names: fetched, validated, cached and registered exactly as the dialog does.
 * A board whose device id is already in the library is returned as is (selected, not re-added).
 * @param {object} vm - the VM
 * @param {string} manifestUrl - the manifest URL
 * @param {object} [deps] - test hooks: `fetch`, `register`, `cache`
 * @returns {Promise<string>} the board's device id
 */
const addBoardFromUrl = (vm, manifestUrl, deps = {}) => {
    const fetchBoard = deps.fetch || fetchBoardFromUrl;
    const register = deps.register || registerBoardInVM;
    const cache = deps.cache || putCachedBoard;
    return fetchBoard(manifestUrl).then(record => {
        if (vm.runtime.boards.has(record.deviceId)) return record.deviceId;
        register(vm, record);
        return cache(record).then(() => record.deviceId);
    });
};

/**
 * The startup step: when the address names a board, add it and clear the parameter.
 * @param {object} vm - the VM
 * @param {object} [deps] - `location`, `history` (window's by default) and the `addBoardFromUrl` hooks
 * @returns {Promise<?string>} the added (or already present) board's device id, null when the address names none
 */
const addBoardFromStartupUrl = (vm, deps = {}) => {
    const location = deps.location || (typeof window === 'undefined' ? null : window.location);
    const history = deps.history || (typeof window === 'undefined' ? null : window.history);
    const manifestUrl = location ? boardUrlFromSearch(location.search) : null;
    if (!manifestUrl) return Promise.resolve(null);
    if (history) stripBoardUrlParam(location, history);
    return addBoardFromUrl(vm, manifestUrl, deps).catch(err => {
        log.warn(`The board named in the address (${manifestUrl}) could not be added:`, err);
        throw err;
    });
};

export {PARAM, addBoardFromStartupUrl, addBoardFromUrl, boardUrlFromSearch, boardUrlFromText, stripBoardUrlParam};
