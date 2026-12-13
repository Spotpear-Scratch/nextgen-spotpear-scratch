/**
 * OpenBlock / SpotPear: the hardware console's command history (TODO 76). Pure helpers over the list the
 * reducer keeps (oldest first): Up/Down walk the entries that start with what was typed, newest first; the
 * magnifier's search lists the entries containing the text, newest first, at most `SEARCH_LIMIT`.
 */

const SEARCH_LIMIT = 5;

/**
 * The entries containing `text` (case-insensitive), newest first, unique.
 * @param {Array.<string>} history - the history, oldest first
 * @param {string} text - the search text ('' lists the newest entries)
 * @param {number} limit - at most this many
 * @returns {Array.<string>} the matches
 */
const historyMatches = (history, text, limit = SEARCH_LIMIT) => {
    const needle = (text || '').toLowerCase();
    const out = [];
    for (let i = history.length - 1; i >= 0 && out.length < limit; i--) {
        const entry = history[i];
        if (entry.toLowerCase().includes(needle) && !out.includes(entry)) out.push(entry);
    }
    return out;
};

/**
 * One step through the history with Up (-1, older) or Down (+1, newer), among the entries that start with the
 * draft typed before navigating. Past the newest entry the draft comes back.
 * @param {Array.<string>} history - the history, oldest first
 * @param {{index: number, draft: string}} position - the entry shown (-1: the draft) and the draft
 * @param {number} delta - -1 for Up, +1 for Down
 * @returns {{index: number, draft: string, text: string}} the new position and the text to show
 */
const stepHistory = (history, position, delta) => {
    const draft = position.draft || '';
    const candidates = [];
    history.forEach((entry, i) => {
        if (entry.startsWith(draft)) candidates.push(i);
    });
    if (candidates.length === 0) return {index: -1, draft, text: draft};
    const at = candidates.indexOf(position.index);
    let next;
    if (delta < 0) {
        next = at === -1 ? candidates.length - 1 : Math.max(0, at - 1);
    } else {
        next = at === -1 ? -1 : at + 1;
        if (next >= candidates.length) next = -1;
    }
    if (next === -1) return {index: -1, draft, text: draft};
    return {index: candidates[next], draft, text: history[candidates[next]]};
};

export {historyMatches, stepHistory, SEARCH_LIMIT};
