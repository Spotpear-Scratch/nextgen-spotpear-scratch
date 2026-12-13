/**
 * OpenBlock / SpotPear: the first pack from a new origin asks once for confirmation, naming the origin.
 */
import {listConfirmedOrigins, putConfirmedOrigin} from './pack-store';

/**
 * @param {string} url - a pack or index URL
 * @returns {?string} its origin (`https://packs.example.org`), or null for a relative / unparsable URL
 */
const originOf = url => {
    try {
        const parsed = new URL(url, typeof document === 'undefined' ? 'http://localhost/' : document.baseURI);
        return parsed.origin === 'null' ? null : parsed.origin;
    } catch (e) {
        return null;
    }
};

/** The confirmation question, as the dialog shows it. */
const confirmationText = (origin, name) =>
    `Add block packs from ${origin}?\n\n"${name}" comes from this address. Packs add blocks to the palette and ` +
    `Python to your programs; only add packs from people you trust. You will not be asked again for ${origin}.`;

/**
 * Make sure an origin is confirmed: already confirmed origins pass, the editor's own origin passes, otherwise
 * the user is asked once (through `ask`, `window.confirm` by default).
 * @param {?string} origin - the pack's origin (null: nothing to confirm)
 * @param {string} name - the pack or index name, for the question
 * @param {function(string): boolean} [ask] - shows the question, returns the answer
 * @returns {Promise<boolean>} true when the origin is (now) confirmed
 */
const ensureOriginConfirmed = (origin, name, ask = null) => {
    if (!origin) return Promise.resolve(true);
    if (typeof location !== 'undefined' && origin === location.origin) return Promise.resolve(true);
    return listConfirmedOrigins().then(origins => {
        if (origins.includes(origin)) return true;
        const question = confirmationText(origin, name);
        // eslint-disable-next-line no-alert -- the one place a pack origin is confirmed
        const answer = ask ? ask(question) : (typeof window !== 'undefined' && window.confirm(question));
        if (!answer) return false;
        return putConfirmedOrigin(origin).then(() => true);
    });
};

export {originOf, confirmationText, ensureOriginConfirmed};
