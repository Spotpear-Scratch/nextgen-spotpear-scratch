/**
 * OpenBlock / SpotPear: the Wiring tab's diagram as plain data (docs/design-wiring.md): the parts placed, the
 * wires between their pins, and the edits the tab makes to them. Every function returns a new diagram; nothing
 * here knows about React or the VM. Positions are in pin pitches (one unit = the distance between two pads).
 */
import {flipLayout, formatParam, layoutPart, paramValue, rotateLayout} from '@spotpear/boards';

/** The instance id of the programmable board: the board chosen in the editor, placed without being asked for. */
const BOARD_INSTANCE = 'board';
/** The catalogue's part that joins wires: a dot with one pad. */
const JUNCTION_PART = 'junction';

const GROUND_COLOR = '#2b2b2b';
const POWER_COLOR = '#e0392b';
/** Signal wires take the least used of these. */
const SIGNAL_COLORS = ['#f5b700', '#2f7de1', '#0fa573', '#f08a24', '#8b5cf6', '#e754a8', '#8d6e63', '#f4f4f4'];
const WIRE_COLORS = [POWER_COLOR, GROUND_COLOR, ...SIGNAL_COLORS];

/** Free pitches kept between a new part and what is already placed. */
const GAP = 4;

/**
 * @returns {object} a diagram with nothing in it
 */
const emptyDiagram = () => ({version: 1, parts: [], wires: []});

const layouts = new WeakMap();

/**
 * The body size and pin places of a part as it is placed (cached per part definition).
 * @param {object} part - the part definition
 * @param {?{rotation: ?number, flip: ?boolean}} [placed] - the instance: degrees clockwise, and whether it is
 *   mirrored first
 * @returns {{width: number, height: number, pins: object}} the layout, origin at the top left corner of its box
 */
const layoutOf = (part, placed = null) => {
    const rotation = (placed && placed.rotation) || 0;
    const flip = Boolean(placed && placed.flip);
    let cache = layouts.get(part);
    if (!cache) {
        cache = {};
        layouts.set(part, cache);
    }
    const key = `${rotation}${flip ? 'f' : ''}`;
    if (!cache[key]) {
        const flat = layoutPart(part);
        cache[key] = rotateLayout(flip ? flipLayout(flat) : flat, rotation);
    }
    return cache[key];
};

/**
 * The SVG transform that puts a picture drawn for the unturned part onto the part as it is placed.
 * @param {object} part - the part definition
 * @param {?{rotation: ?number, flip: ?boolean}} placed - the instance
 * @returns {?string} the transform, or null for a part that is neither flipped nor turned
 */
const artPlacement = (part, placed) => {
    const rotation = (placed && placed.rotation) || 0;
    const flip = Boolean(placed && placed.flip);
    if (!rotation && !flip) return null;
    const {width, height} = layoutOf(part);
    const turn = {
        0: '',
        90: `translate(${height} 0) rotate(90)`,
        180: `translate(${width} ${height}) rotate(180)`,
        270: `translate(0 ${width}) rotate(270)`
    }[rotation];
    return `${turn}${flip ? ` translate(${width} 0) scale(-1 1)` : ''}`.trim();
};

/**
 * A placed part's settings in a few words, for the drawing: "4.7 kΩ", "5 V".
 * @param {object} part - the part definition
 * @param {object} instance - the placed part
 * @returns {string} the number settings, or an empty string for a part that has none
 */
const valueText = (part, instance) => Object.values(part.params || {})
    .filter(param => param.type === 'number' && param.units)
    .map(param => formatParam(param, paramValue(param, instance.config)))
    .join(' · ');

/**
 * Where a pin of a placed part is on the canvas.
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {string} ref - `<instance>:<pin>`
 * @returns {?{x: number, y: number, side: string, nx: number, ny: number}} the place and the direction a wire
 *   leaves it in, or null when the part or pin is not there
 */
const pinPlace = (diagram, catalogue, ref) => {
    const split = ref.indexOf(':');
    const instance = diagram.parts.find(p => p.id === ref.slice(0, split));
    const part = instance && catalogue[instance.part];
    if (!part) return null;
    const place = layoutOf(part, instance).pins[ref.slice(split + 1)];
    return place ? Object.assign({}, place, {x: instance.x + place.x, y: instance.y + place.y}) : null;
};

/**
 * The box around everything placed.
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @returns {?{x: number, y: number, width: number, height: number}} the box, or null for an empty diagram
 */
const boundsOf = (diagram, catalogue) => {
    const boxes = diagram.parts
        .filter(p => catalogue[p.part])
        .map(p => {
            const {width, height} = layoutOf(catalogue[p.part], p);
            return {left: p.x, top: p.y, right: p.x + width, bottom: p.y + height};
        });
    if (!boxes.length) return null;
    const left = Math.min(...boxes.map(b => b.left));
    const top = Math.min(...boxes.map(b => b.top));
    return {
        x: left,
        y: top,
        width: Math.max(...boxes.map(b => b.right)) - left,
        height: Math.max(...boxes.map(b => b.bottom)) - top
    };
};

/**
 * Makes the diagram's board the one chosen in the editor: placed when missing, exchanged when another board is
 * there (wires to pads the new board does not have are dropped).
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {?string} boardPartId - the chosen board's part id, or null when it has no part definition
 * @returns {object} the diagram, the same object when nothing had to change
 */
const ensureBoard = (diagram, catalogue, boardPartId) => {
    const boardPart = boardPartId ? catalogue[boardPartId] : null;
    if (!boardPart) return diagram;
    const current = diagram.parts.find(p => p.id === BOARD_INSTANCE);
    if (current && current.part === boardPartId) return diagram;
    if (!current) {
        const board = {id: BOARD_INSTANCE, part: boardPartId, name: boardPart.name, x: 4, y: 3};
        return Object.assign({}, diagram, {parts: [board, ...diagram.parts]});
    }
    const renamed = catalogue[current.part] && current.name !== catalogue[current.part].name;
    // What the pins were kept for belongs to the board that leaves.
    const {functions, ...kept} = current; // eslint-disable-line no-unused-vars
    const board = Object.assign(kept, {part: boardPartId, name: renamed ? current.name : boardPart.name});
    const gone = ref => ref.startsWith(`${BOARD_INSTANCE}:`) && !boardPart.pins[ref.slice(BOARD_INSTANCE.length + 1)];
    return Object.assign({}, diagram, {
        parts: diagram.parts.map(p => (p === current ? board : p)),
        wires: diagram.wires.filter(w => !gone(w.from) && !gone(w.to))
    });
};

const numbered = (taken, make) => {
    for (let n = 1; ; n++) {
        const candidate = make(n);
        if (!taken.has(candidate)) return candidate;
    }
};

/**
 * Places a part.
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {string} partId - the part to place
 * @param {?{x: number, y: number}} [at] - where its centre goes; beside what is already placed when omitted
 * @returns {{diagram: object, id: string}} the new diagram and the new instance's id
 */
const addPart = (diagram, catalogue, partId, at = null) => {
    const part = catalogue[partId];
    if (!part) throw new Error(`addPart: the catalogue has no part "${partId}"`);
    const id = numbered(new Set(diagram.parts.map(p => p.id)), n => `${partId}-${n}`);
    const name = numbered(new Set(diagram.parts.map(p => p.name)), n => `${part.name} ${n}`);
    const {width, height} = layoutOf(part);
    let x;
    let y;
    if (at) {
        x = Math.round(at.x - (width / 2));
        y = Math.round(at.y - (height / 2));
    } else {
        const bounds = boundsOf(diagram, catalogue);
        x = bounds ? bounds.x + bounds.width + GAP : 4;
        y = bounds ? bounds.y : 3;
    }
    const instance = {id, part: partId, name, x, y};
    if (part.version) instance.version = part.version;
    return {diagram: Object.assign({}, diagram, {parts: [...diagram.parts, instance]}), id};
};

const withPart = (diagram, id, change) => Object.assign({}, diagram, {
    parts: diagram.parts.map(p => (p.id === id ? Object.assign({}, p, change(p)) : p))
});

/**
 * @param {object} diagram - the diagram
 * @param {string} id - the instance to move
 * @param {number} x - its new left edge
 * @param {number} y - its new top edge
 * @returns {object} the new diagram
 */
const movePart = (diagram, id, x, y) => withPart(diagram, id, () => ({x: Math.round(x), y: Math.round(y)}));

/**
 * @param {string} ref - `<instance>:<pin>`
 * @returns {string} the instance
 */
const instanceOf = ref => ref.slice(0, ref.indexOf(':'));

/**
 * Moves several parts by the same step. A wire between two of them keeps its shape: its bend points move too.
 * @param {object} diagram - the diagram
 * @param {Array<string>} ids - the instances to move
 * @param {number} dx - pitches to the right
 * @param {number} dy - pitches down
 * @returns {object} the new diagram
 */
const moveParts = (diagram, ids, dx, dy) => {
    const moved = new Set(ids);
    if (!moved.size || (!dx && !dy)) return diagram;
    return Object.assign({}, diagram, {
        parts: diagram.parts.map(p => (moved.has(p.id) ? Object.assign({}, p, {x: p.x + dx, y: p.y + dy}) : p)),
        wires: diagram.wires.map(w => (w.via && moved.has(instanceOf(w.from)) && moved.has(instanceOf(w.to)) ?
            Object.assign({}, w, {via: w.via.map(([x, y]) => [x + dx, y + dy])}) :
            w))
    });
};

/**
 * Removes several wires and parts at once. The board stays.
 * @param {object} diagram - the diagram
 * @param {Array<string>} partIds - the instances to remove
 * @param {Array<string>} wireIds - the wires to remove
 * @param {?object} [catalogue] - part definitions by id (`removePart`)
 * @returns {object} the new diagram
 */
const removeItems = (diagram, partIds, wireIds, catalogue = null) => {
    const gone = new Set(wireIds);
    const withoutWires = gone.size ?
        Object.assign({}, diagram, {wires: diagram.wires.filter(w => !gone.has(w.id))}) :
        diagram;
    return partIds.reduce((next, id) => removePart(next, id, catalogue), withoutWires);
};

/**
 * What a rectangle on the sheet takes in: the parts it touches and the wires whose ends are both on such parts.
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {{x: number, y: number, width: number, height: number}} box - the rectangle, in pitches
 * @returns {{parts: Array<string>, wires: Array<string>}} the ids
 */
const itemsIn = (diagram, catalogue, box) => {
    const parts = diagram.parts.filter(p => {
        const part = catalogue[p.part];
        if (!part) return false;
        const {width, height} = layoutOf(part, p);
        return p.x < box.x + box.width && p.x + width > box.x && p.y < box.y + box.height && p.y + height > box.y;
    }).map(p => p.id);
    const inside = new Set(parts);
    return {
        parts,
        wires: diagram.wires.filter(w => inside.has(instanceOf(w.from)) && inside.has(instanceOf(w.to))).map(w => w.id)
    };
};

/**
 * Turns a part a quarter turn clockwise about its centre.
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {string} id - the instance to turn
 * @returns {object} the new diagram
 */
const rotatePart = (diagram, catalogue, id) => withPart(diagram, id, p => {
    const part = catalogue[p.part];
    if (!part) return {};
    const rotation = ((p.rotation || 0) + 90) % 360;
    const before = layoutOf(part, p);
    const after = layoutOf(part, {rotation, flip: p.flip});
    // Half a pitch is dropped towards zero both ways, so four turns bring the part back where it was.
    return {
        rotation,
        x: p.x + Math.trunc((before.width - after.width) / 2),
        y: p.y + Math.trunc((before.height - after.height) / 2)
    };
});

/**
 * Mirrors a part left to right, as if it were turned over.
 * @param {object} diagram - the diagram
 * @param {string} id - the instance to flip
 * @returns {object} the new diagram
 */
const flipPart = (diagram, id) => Object.assign({}, diagram, {
    parts: diagram.parts.map(p => {
        if (p.id !== id) return p;
        const flipped = Object.assign({}, p);
        if (p.flip) delete flipped.flip;
        else flipped.flip = true;
        return flipped;
    })
});

/**
 * Places a second part like one that is there, with its settings but without its wires.
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {string} id - the instance to copy; the board is never copied
 * @returns {{diagram: object, id: ?string}} the new diagram and the copy's id, or the same diagram and null
 */
const duplicatePart = (diagram, catalogue, id) => {
    const original = diagram.parts.find(p => p.id === id);
    const part = original && catalogue[original.part];
    if (!part || id === BOARD_INSTANCE) return {diagram, id: null};
    const copyId = numbered(new Set(diagram.parts.map(p => p.id)), n => `${original.part}-${n}`);
    const name = numbered(new Set(diagram.parts.map(p => p.name)), n => `${part.name} ${n}`);
    const copy = Object.assign({}, original, {id: copyId, name, x: original.x + 2, y: original.y + 2});
    if (original.config) copy.config = Object.assign({}, original.config);
    return {diagram: Object.assign({}, diagram, {parts: [...diagram.parts, copy]}), id: copyId};
};

/**
 * Changes one setting of a placed part (a resistor's value).
 * @param {object} diagram - the diagram
 * @param {string} id - the instance
 * @param {string} key - the parameter's id
 * @param {number|string|boolean} value - its new value, in the base unit for a number
 * @returns {object} the new diagram
 */
const configurePart = (diagram, id, key, value) => withPart(diagram, id, p => ({
    config: Object.assign({}, p.config, {[key]: value})
}));

/**
 * Keeps a board's pin for one use (I2C, PWM...), or frees it again (decision 35).
 * @param {object} diagram - the diagram
 * @param {string} id - the board's instance
 * @param {string} pin - the pin's id
 * @param {?string} capability - one of the pin's capabilities, or null for any use
 * @returns {object} the new diagram
 */
const setPinFunction = (diagram, id, pin, capability) => Object.assign({}, diagram, {
    parts: diagram.parts.map(p => {
        if (p.id !== id) return p;
        const {functions: before, ...rest} = p;
        const functions = Object.assign({}, before);
        if (capability) functions[pin] = capability;
        else delete functions[pin];
        return Object.keys(functions).length ? Object.assign(rest, {functions}) : rest;
    })
});

/**
 * @param {object} diagram - the diagram
 * @param {string} id - the instance to rename
 * @param {string} name - its new name; an empty name keeps the old one
 * @returns {object} the new diagram
 */
const renamePart = (diagram, id, name) => {
    const trimmed = name.trim();
    return trimmed ? withPart(diagram, id, () => ({name: trimmed})) : diagram;
};

/**
 * Removes a part and its wires. The board stays: it is the editor's board, changed in the board library.
 * A junction with two wires leaves one wire behind, between the pads the two went to.
 * @param {object} diagram - the diagram
 * @param {string} id - the instance to remove
 * @param {?object} [catalogue] - part definitions by id; without them no wires are joined
 * @returns {object} the new diagram
 */
const removePart = (diagram, id, catalogue = null) => {
    if (id === BOARD_INSTANCE) return diagram;
    const mine = ref => ref.startsWith(`${id}:`);
    const instance = diagram.parts.find(p => p.id === id);
    const part = instance && catalogue ? catalogue[instance.part] : null;
    const attached = diagram.wires.filter(w => mine(w.from) || mine(w.to));
    let joined = null;
    if (part && Object.keys(part.pins).length === 1 && attached.length === 2) {
        // Both wires are read away from the junction; the first one is then turned to run towards it.
        const [first, second] = attached.map(w => (mine(w.from) ?
            {end: w.to, via: w.via || []} :
            {end: w.from, via: [...(w.via || [])].reverse()}));
        if (first.end !== second.end) {
            const via = [...[...first.via].reverse(), ...second.via];
            joined = Object.assign({}, attached[0], {from: first.end, to: second.end});
            if (via.length) joined.via = via;
            else delete joined.via;
        }
    }
    return Object.assign({}, diagram, {
        parts: diagram.parts.filter(p => p.id !== id),
        wires: diagram.wires
            .map(w => (joined && w === attached[0] ? joined : w))
            .filter(w => w === joined || (!mine(w.from) && !mine(w.to)))
    });
};

/**
 * The colour a new wire gets: red on a supply, black on ground, otherwise the signal colour used least so far.
 * @param {object} diagram - the diagram
 * @param {Array<?object>} pins - the definitions of the two pins it joins
 * @returns {string} a CSS colour
 */
const wireColorFor = (diagram, pins) => {
    const types = pins.map(pin => pin && pin.type);
    if (types.includes('ground')) return GROUND_COLOR;
    if (types.includes('power-out') || types.includes('power-in')) return POWER_COLOR;
    const uses = color => diagram.wires.filter(w => w.color === color).length;
    return SIGNAL_COLORS.reduce((best, color) => (uses(color) < uses(best) ? color : best));
};

/**
 * @param {object} diagram - the diagram
 * @param {string} from - `<instance>:<pin>`
 * @param {string} to - `<instance>:<pin>`
 * @param {string} color - a CSS colour
 * @returns {{diagram: object, id: string}} the new diagram and the wire's id
 */
const addWire = (diagram, from, to, color) => {
    const id = numbered(new Set(diagram.wires.map(w => w.id)), n => `w${n}`);
    return {diagram: Object.assign({}, diagram, {wires: [...diagram.wires, {id, from, to, color}]}), id};
};

/**
 * @param {object} diagram - the diagram
 * @param {string} id - the wire to remove
 * @returns {object} the new diagram
 */
const removeWire = (diagram, id) => Object.assign({}, diagram, {wires: diagram.wires.filter(w => w.id !== id)});

/**
 * Pins a wire to the points it must pass through, in order; none lets the router choose again.
 * @param {object} diagram - the diagram
 * @param {string} id - the wire
 * @param {Array<Array<number>>} via - the points, in pin pitches
 * @returns {object} the new diagram
 */
const bendWire = (diagram, id, via) => Object.assign({}, diagram, {
    wires: diagram.wires.map(w => {
        if (w.id !== id) return w;
        const bent = Object.assign({}, w, {via});
        if (!via.length) delete bent.via;
        return bent;
    })
});

/**
 * Puts a junction on a wire: the wire then ends at the junction and a second one goes on from it.
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {string} wireId - the wire to cut
 * @param {{x: number, y: number}} at - where on the sheet the junction's dot goes
 * @param {number} [viaIndex] - how many of the wire's bend points lie before the junction
 * @param {string} [junctionPart] - the id of the junction in the catalogue
 * @returns {?{diagram: object, id: string, pin: string}} the new diagram, the junction and its pad, or null
 *   when the wire or the junction part is missing
 */
const splitWire = (diagram, catalogue, wireId, at, viaIndex = 0, junctionPart = JUNCTION_PART) => {
    const wire = diagram.wires.find(w => w.id === wireId);
    const part = catalogue[junctionPart];
    if (!wire || !part) return null;
    const pinId = Object.keys(part.pins)[0];
    const dot = layoutOf(part).pins[pinId];
    const added = addPart(diagram, catalogue, junctionPart);
    const placed = movePart(added.diagram, added.id, at.x - dot.x, at.y - dot.y);
    const pin = `${added.id}:${pinId}`;
    const via = wire.via || [];
    const piece = (base, points) => {
        const out = Object.assign({}, wire, base);
        if (points.length) out.via = points;
        else delete out.via;
        return out;
    };
    const second = piece({
        id: numbered(new Set(diagram.wires.map(w => w.id)), n => `w${n}`),
        from: pin
    }, via.slice(viaIndex));
    return {
        diagram: Object.assign({}, placed, {
            wires: placed.wires.flatMap(w => (w === wire ? [piece({to: pin}, via.slice(0, viaIndex)), second] : [w]))
        }),
        id: added.id,
        pin
    };
};

/**
 * @param {object} diagram - the diagram
 * @param {string} id - the wire to recolour
 * @param {string} color - a CSS colour
 * @returns {object} the new diagram
 */
const colorWire = (diagram, id, color) => Object.assign({}, diagram, {
    wires: diagram.wires.map(w => (w.id === id ? Object.assign({}, w, {color}) : w))
});

/**
 * What the project file keeps: nothing while the tab was never used (only the board, no wires).
 * @param {object} diagram - the diagram
 * @returns {?object} the diagram to save, or null
 */
const diagramToSave = diagram => (
    diagram.wires.length || diagram.parts.some(p => p.id !== BOARD_INSTANCE || p.functions) ? diagram : null
);

export {
    BOARD_INSTANCE,
    JUNCTION_PART,
    WIRE_COLORS,
    addPart,
    addWire,
    artPlacement,
    bendWire,
    boundsOf,
    colorWire,
    configurePart,
    setPinFunction,
    diagramToSave,
    duplicatePart,
    emptyDiagram,
    ensureBoard,
    flipPart,
    instanceOf,
    itemsIn,
    layoutOf,
    movePart,
    moveParts,
    pinPlace,
    removeItems,
    removePart,
    removeWire,
    renamePart,
    rotatePart,
    splitWire,
    valueText,
    wireColorFor
};
