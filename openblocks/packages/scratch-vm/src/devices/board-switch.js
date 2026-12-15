/**
 * OpenBlock / SpotPear: changing the board of a project (docs/design-board-switch.md). The blocks that exist,
 * exactly, on the new board take its opcodes; the wiring diagram's board is exchanged and its wires moved to pads
 * that fit; pin values follow their wires. What could not move is reported and kept as it was, and everything
 * changed is recorded so the switch can be undone.
 */
const {
    boardOfOpcode, bundledPartsFor, bundledRules, diagramCatalogue, fitBoardWires, matchingBlocks, movePinValue,
    parsePartReference
} = require('@spotpear/boards');

const sideOf = entry => ({deviceId: entry.deviceId, blocks: entry.blocks, manifest: entry.manifest});

/**
 * The text of a block as the summary names it, `[ARGUMENT]`s included (the text a language pack translates).
 * @param {object} entry - the board's registry entry
 * @param {string} opcode - the block's full opcode (or a hat's)
 * @returns {string} the block's text, or the opcode when the board does not have it
 */
const blockText = (entry, opcode) => {
    const hat = (entry.blocks.hats || []).find(h => h.opcode === opcode);
    let text = hat ? hat.text : null;
    if (!text) {
        entry.blocks.categories.some(category => {
            const prefix = `${entry.deviceId}_${category.id}_`;
            if (!opcode.startsWith(prefix)) return false;
            const block = category.blocks.find(b => typeof b === 'object' && b.opcode === opcode.slice(prefix.length));
            if (block) text = block.text;
            return Boolean(block);
        });
    }
    return text || opcode;
};

/**
 * Exchange the diagram's board (decisions 4 and 5).
 * @param {?object} diagram - the project's wiring diagram
 * @param {object} to - the new board's registry entry
 * @returns {?object} `fitBoardWires`' result and the catalogue it used, or null when there is nothing to fit
 */
const fitWiring = (diagram, to) => {
    if (!diagram || !diagram.parts.length) return null;
    const catalogue = diagramCatalogue(diagram, bundledPartsFor(to.manifest, to.variant));
    if (!catalogue[to.id]) return null;
    const profiles = [];
    diagram.parts.forEach(instance => {
        const part = catalogue[instance.part];
        (part && part.profiles ? part.profiles : []).forEach(id => {
            if (!profiles.includes(id)) profiles.push(id);
        });
    });
    return {fit: fitBoardWires(diagram, catalogue, bundledRules(profiles), to.id), catalogue};
};

/**
 * What moved where on the diagram, for the summary: each wire of a part's pin that now ends on another pad, and
 * each pin left unattached.
 * @param {object} diagram - the diagram before the switch
 * @param {object} fit - `fitBoardWires`' result
 * @param {object} catalogue - the part definitions it used
 * @returns {{moved: Array.<object>, unattached: Array.<object>}} `{part, pin, from, to}` and `{part, pin, was}`
 */
const wiringChanges = (diagram, fit, catalogue) => {
    const named = ref => {
        const colon = ref.indexOf(':');
        const instance = diagram.parts.find(p => p.id === ref.slice(0, colon));
        const pinId = ref.slice(colon + 1);
        const part = instance && catalogue[instance.part];
        const pin = part && part.pins[pinId];
        return {part: instance ? instance.name : ref.slice(0, colon), pin: pin && pin.label ? pin.label : pinId};
    };
    const moved = [];
    diagram.wires.forEach(wire => {
        [[wire.from, wire.to], [wire.to, wire.from]].forEach(([end, other]) => {
            if (!end.startsWith('board:') || other.startsWith('board:')) return;
            const pad = end.slice('board:'.length);
            if (fit.pads.has(pad)) moved.push(Object.assign(named(other), {from: pad, to: fit.pads.get(pad)}));
        });
    });
    const unattached = fit.unattached.map(entry => Object.assign(named(entry.pin), {was: entry.was}));
    return {moved, unattached};
};

/**
 * Change the project's board from one to another: the blocks, the pin values, the wiring diagram. The device
 * itself is loaded by the caller.
 * @param {Runtime} runtime - the runtime whose targets and diagram change
 * @param {object} from - the old board's registry entry
 * @param {object} to - the new board's registry entry
 * @returns {{summary: ?object, record: object}} what happened (null when the project had nothing of the old
 * board), and what undoes it (`restoreProject`)
 */
const switchProject = function (runtime, from, to) {
    const match = matchingBlocks(sideOf(from), sideOf(to));
    const diagram = runtime.wiring;
    const wiring = fitWiring(diagram, to);
    const pads = wiring ? wiring.fit.pads : new Map();
    const wired = wiring ? wiring.fit.wired : new Set();
    const changes = [];
    let moved = 0;
    const notMoved = new Map();
    const pinsNotMoved = [];

    const movePin = (field, opcode) => {
        if (!field || parsePartReference(String(field.value))) return;
        const result = movePinValue(String(field.value), from.manifest, to.manifest, pads, wired);
        field.value = result.value;
        if (!result.moved) pinsNotMoved.push({block: blockText(from, opcode), pin: result.value});
    };

    runtime.targets.filter(target => target.isOriginal).forEach(target => {
        const blocks = target.blocks._blocks;
        /** Block id -> its opcode on the old board, for the blocks that moved. */
        const changed = new Map();
        const record = block => changes.push({
            targetId: target.id,
            blockId: block.id,
            opcode: block.opcode,
            fields: JSON.parse(JSON.stringify(block.fields || {}))
        });
        // The blocks first, then the menu shadows of those that moved: a shadow belongs to its block.
        Object.values(blocks).forEach(block => {
            if (block.shadow || boardOfOpcode(block.opcode, [from.deviceId]) !== from.deviceId) return;
            const next = match.opcodes.get(block.opcode);
            if (!next) {
                const text = blockText(from, block.opcode);
                notMoved.set(text, (notMoved.get(text) || 0) + 1);
                return;
            }
            record(block);
            const opcode = block.opcode;
            block.opcode = next;
            changed.set(block.id, opcode);
            moved++;
            (match.pinArguments.get(opcode) || []).forEach(name => movePin(block.fields && block.fields[name], opcode));
        });
        Object.values(blocks).forEach(block => {
            if (!block.shadow || !changed.has(block.parent)) return;
            const next = match.opcodes.get(block.opcode);
            if (!next) return;
            record(block);
            const opcode = block.opcode;
            block.opcode = next;
            if (match.pinShadows.has(opcode)) {
                movePin(block.fields && block.fields[match.pinShadows.get(opcode)], changed.get(block.parent));
            }
        });
        if (changed.size) target.blocks.resetCache();
    });

    const diagramChanges = wiring && wiring.fit.diagram !== diagram ?
        wiringChanges(diagram, wiring.fit, wiring.catalogue) : {moved: [], unattached: []};
    if (wiring) runtime.wiring = wiring.fit.diagram;
    const anything = moved || notMoved.size || diagramChanges.moved.length || diagramChanges.unattached.length;
    const summary = anything ? {
        from: {id: from.id, name: from.manifest.name},
        to: {id: to.id, name: to.manifest.name},
        blocks: {
            moved,
            notMoved: Array.from(notMoved, ([text, count]) => ({text, count}))
        },
        pins: pinsNotMoved,
        wires: diagramChanges
    } : null;
    return {summary, record: {changes, wiring: diagram}};
};

/**
 * Undo `switchProject`: every block's opcode and fields as they were, and the diagram.
 * @param {Runtime} runtime - the runtime
 * @param {object} record - what `switchProject` returned as `record`
 */
const restoreProject = function (runtime, record) {
    const touched = new Set();
    record.changes.forEach(change => {
        const target = runtime.getTargetById(change.targetId);
        const block = target && target.blocks._blocks[change.blockId];
        if (!block) return;
        block.opcode = change.opcode;
        block.fields = change.fields;
        touched.add(target);
    });
    touched.forEach(target => target.blocks.resetCache());
    runtime.wiring = record.wiring;
};

module.exports = {
    restoreProject,
    switchProject
};
