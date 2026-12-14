/**
 * OpenBlock / SpotPear: copy and paste on the Wiring tab. What is copied is a piece of a diagram: parts as they
 * were placed and set, and the wires that run between them. It is kept in the browser's local storage, so it
 * can be pasted into another project or another window of the editor; where that is not available it lasts
 * until the page is closed.
 */
import {BOARD_INSTANCE, instanceOf, layoutOf} from './diagram';

const KEY = 'spotpear.wiring.clipboard';
/** How far a pasted piece lands from where it was copied when no place is given, in pitches. */
const STEP = 2;

let held = null;

/**
 * The piece of a diagram that copying takes: the chosen parts (never the board) and every wire between two of
 * them.
 * @param {object} diagram - the diagram
 * @param {Array<string>} partIds - the chosen instances
 * @returns {?{parts: Array<object>, wires: Array<object>}} the piece, or null when there is nothing to copy
 */
const copyItems = (diagram, partIds) => {
    const chosen = new Set(partIds.filter(id => id !== BOARD_INSTANCE));
    const parts = diagram.parts.filter(p => chosen.has(p.id));
    if (!parts.length) return null;
    const wires = diagram.wires.filter(w => chosen.has(instanceOf(w.from)) && chosen.has(instanceOf(w.to)));
    return JSON.parse(JSON.stringify({parts, wires}));
};

const numbered = (taken, make) => {
    for (let n = 1; ; n++) {
        const candidate = make(n);
        if (!taken.has(candidate)) {
            taken.add(candidate);
            return candidate;
        }
    }
};

/**
 * Puts a copied piece into a diagram. Every part gets a new id and a new name; a part the catalogue does not
 * have is left out, with its wires.
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {{parts: Array<object>, wires: Array<object>}} piece - what `copyItems` took
 * @param {?{x: number, y: number}} [at] - where the middle of the piece goes; a step beside where it was
 *   copied (and a further step for each copy already lying there) when omitted
 * @returns {{diagram: object, parts: Array<string>, wires: Array<string>}} the new diagram and what was added
 */
const pasteItems = (diagram, catalogue, piece, at = null) => {
    const known = piece.parts.filter(p => catalogue[p.part]);
    if (!known.length) return {diagram, parts: [], wires: []};
    let dx = STEP;
    let dy = STEP;
    if (at) {
        const boxes = known.map(p => Object.assign({x: p.x, y: p.y}, layoutOf(catalogue[p.part], p)));
        const left = Math.min(...boxes.map(b => b.x));
        const top = Math.min(...boxes.map(b => b.y));
        const right = Math.max(...boxes.map(b => b.x + b.width));
        const bottom = Math.max(...boxes.map(b => b.y + b.height));
        dx = Math.round(at.x - ((left + right) / 2));
        dy = Math.round(at.y - ((top + bottom) / 2));
    } else {
        const taken = (x, y) => diagram.parts.some(p => p.part === known[0].part && p.x === x && p.y === y);
        while (taken(known[0].x + dx, known[0].y + dy)) {
            dx += STEP;
            dy += STEP;
        }
    }
    const ids = new Set(diagram.parts.map(p => p.id));
    const names = new Set(diagram.parts.map(p => p.name));
    const wireIds = new Set(diagram.wires.map(w => w.id));
    const renamed = new Map();
    const parts = known.map(p => {
        const id = numbered(ids, n => `${p.part}-${n}`);
        renamed.set(p.id, id);
        const copy = Object.assign({}, p, {
            id,
            name: numbered(names, n => `${catalogue[p.part].name} ${n}`),
            x: p.x + dx,
            y: p.y + dy
        });
        // What a pin is kept for belongs to the board, which is never copied.
        delete copy.functions;
        return copy;
    });
    const moved = ref => `${renamed.get(instanceOf(ref))}${ref.slice(ref.indexOf(':'))}`;
    const wires = piece.wires
        .filter(w => renamed.has(instanceOf(w.from)) && renamed.has(instanceOf(w.to)))
        .map(w => {
            const copy = Object.assign({}, w, {
                id: numbered(wireIds, n => `w${n}`),
                from: moved(w.from),
                to: moved(w.to)
            });
            if (w.via) copy.via = w.via.map(([x, y]) => [x + dx, y + dy]);
            return copy;
        });
    return {
        diagram: Object.assign({}, diagram, {parts: [...diagram.parts, ...parts], wires: [...diagram.wires, ...wires]}),
        parts: parts.map(p => p.id),
        wires: wires.map(w => w.id)
    };
};

/**
 * @param {{parts: Array<object>, wires: Array<object>}} piece - what was copied
 */
const writeClipboard = piece => {
    held = piece;
    try {
        window.localStorage.setItem(KEY, JSON.stringify(piece));
    } catch (error) {
        // Kept for this page only.
    }
};

/**
 * @returns {?{parts: Array<object>, wires: Array<object>}} what was copied last, here or in another window
 */
const readClipboard = () => {
    try {
        const stored = JSON.parse(window.localStorage.getItem(KEY));
        if (stored && Array.isArray(stored.parts) && Array.isArray(stored.wires)) return stored;
    } catch (error) {
        // Nothing readable is stored: what this page copied, if anything.
    }
    return held;
};

export {copyItems, pasteItems, readClipboard, writeClipboard};
