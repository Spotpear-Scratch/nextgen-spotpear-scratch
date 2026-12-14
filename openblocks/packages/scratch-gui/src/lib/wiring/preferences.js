/**
 * OpenBlock / SpotPear: what the Wiring tab remembers for the person using it, not for the project: how pads
 * are labelled, how wires are drawn, which categories are folded, which parts are off the list. Kept in the
 * browser's local storage; where that is not available (private windows, some embeddings) the choices last
 * until the page is closed.
 */
import {useEffect, useState} from 'react';

const PREFIX = 'spotpear.wiring.';

const session = {};
const listeners = new Set();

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
    listeners.forEach(listener => listener(key));
};

/**
 * A preference as component state: every component that uses the same key sees a change at once (the Settings
 * menu sets what the Wiring tab draws).
 * @param {string} key - the preference's name
 * @param {*} fallback - its value while nothing is stored
 * @returns {Array} the value and a function that stores a new one
 */
const usePreference = (key, fallback) => {
    const [value, setValue] = useState(() => readPreference(key, fallback));
    useEffect(() => {
        const listener = changed => {
            if (changed === key) setValue(readPreference(key, fallback));
        };
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, [key]);
    return [value, next => writePreference(key, next)];
};

export {readPreference, usePreference, writePreference};
