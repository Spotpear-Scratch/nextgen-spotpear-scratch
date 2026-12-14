/**
 * OpenBlock / SpotPear: what the Wiring tab remembers for the person using it, not for the project: how pads
 * are labelled, which categories are folded, which parts are off the list. Kept in the browser's local storage;
 * where that is not available (private windows, some embeddings) the choices last until the page is closed.
 */
const PREFIX = 'spotpear.wiring.';

const session = {};

/**
 * @param {string} key - the preference's name
 * @param {*} fallback - what to return when nothing was stored
 * @returns {*} the stored value
 */
const readPreference = (key, fallback) => {
    if (Object.prototype.hasOwnProperty.call(session, key)) return session[key];
    try {
        const stored = window.localStorage.getItem(PREFIX + key);
        return stored === null ? fallback : JSON.parse(stored);
    } catch (error) {
        return fallback;
    }
};

/**
 * @param {string} key - the preference's name
 * @param {*} value - a value JSON can hold
 */
const writePreference = (key, value) => {
    session[key] = value;
    try {
        window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch (error) {
        // Kept for this page only.
    }
};

export {readPreference, writePreference};
