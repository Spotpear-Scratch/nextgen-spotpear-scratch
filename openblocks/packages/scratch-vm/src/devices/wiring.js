/**
 * OpenBlock / SpotPear: the wiring diagram a project carries (`spotpear.wiring` in project.json): the parts
 * placed on the Wiring tab and the wires between their pins. The VM keeps and saves it; what it means is worked
 * out by `@spotpear/boards` (docs/design-wiring.md), and read here for the Code tab: the pin menus name the
 * placed parts, and a block that names a part follows its wire (decision 36).
 */
const {
    bundledRules, checkDiagram, codeWiring, diagramCatalogue, loadBundledParts, parsePartReference, validateDiagram
} = require('@spotpear/boards');
const log = require('../util/log');

// A diagram is replaced, never changed in place, so what was read from one stays true for it.
const readings = new WeakMap();
let nothing = null;

/**
 * A diagram read once: its part definitions, the rule set in force, what the Code tab needs and the findings.
 * @param {object} diagram - the diagram
 * @returns {{board: ?string, code: object, verdicts: Array.<object>}} the board's part id and the readings
 */
const readingOf = function (diagram) {
    let reading = readings.get(diagram);
    if (!reading) {
        const catalogue = diagramCatalogue(diagram, loadBundledParts());
        const profiles = [];
        diagram.parts.forEach(instance => {
            const part = catalogue[instance.part];
            (part && part.profiles ? part.profiles : []).forEach(id => {
                if (!profiles.includes(id)) profiles.push(id);
            });
        });
        const rules = bundledRules(profiles);
        const board = diagram.parts.find(instance => catalogue[instance.part] &&
            catalogue[instance.part].kind === 'board');
        reading = {
            board: board ? board.part : null,
            code: codeWiring(diagram, catalogue, rules),
            verdicts: checkDiagram(diagram, catalogue, rules)
        };
        readings.set(diagram, reading);
    }
    return reading;
};

/**
 * The diagram as the Code tab reads it (`codeWiring`, @spotpear/boards): the placed parts' pins by name, the
 * buses the wires imply, the pins that are spoken for and the packs the parts ask for. Empty without a diagram
 * and while the diagram is drawn for another board than the one the project uses.
 * @param {Runtime} runtime - the runtime
 * @param {?string} boardId - the id of the board the project uses
 * @returns {object} `{pins, buses, reserved, packs}`
 */
const wiringCode = function (runtime, boardId) {
    const diagram = runtime.wiring;
    if (diagram) {
        const reading = readingOf(diagram);
        if (reading.board === boardId) return reading.code;
    }
    if (!nothing) nothing = codeWiring(null, {}, bundledRules());
    return nothing;
};

/**
 * The findings that stop an upload, as the checker made them (with the sentence and its values, so they can be
 * said in another language).
 * @param {Runtime} runtime - the runtime
 * @param {?string} boardId - the id of the board the project uses
 * @returns {Array.<object>} the findings of level `refuse` and `error` (empty when nothing stops it)
 */
const wiringBlockingFindings = function (runtime, boardId) {
    const diagram = runtime.wiring;
    if (!diagram) return [];
    const reading = readingOf(diagram);
    if (reading.board !== boardId) return [];
    return reading.verdicts.filter(verdict => verdict.level === 'refuse' || verdict.level === 'error');
};

/**
 * Why the wiring stops an upload: the findings of level `refuse` and `error` (a part without power, two parts
 * at one I2C address), one sentence each.
 * @param {Runtime} runtime - the runtime
 * @param {?string} boardId - the id of the board the project uses
 * @returns {Array.<string>} the messages (empty when nothing stops it)
 */
const wiringBlockers = function (runtime, boardId) {
    return wiringBlockingFindings(runtime, boardId).map(verdict => verdict.message);
};

/**
 * Every field of a project's blocks that holds a reference to a placed part.
 * @param {Runtime} runtime - the runtime
 * @param {?string} instance - only references to this part, or null for all
 * @returns {Array.<{target: object, block: object, field: object}>} the fields, with their block and target
 */
const partReferenceFields = function (runtime, instance) {
    const out = [];
    const seen = new Set();
    runtime.targets.forEach(target => {
        // A clone shares its sprite's blocks.
        if (!target.blocks || seen.has(target.blocks)) return;
        seen.add(target.blocks);
        const blocks = target.blocks._blocks;
        Object.keys(blocks || {}).forEach(id => {
            const block = blocks[id];
            Object.keys(block.fields || {}).forEach(name => {
                const field = block.fields[name];
                const reference = parsePartReference(typeof field.value === 'string' ? field.value : null);
                if (reference && (instance === null || reference.instance === instance)) {
                    out.push({target, block, field});
                }
            });
        });
    });
    return out;
};

/**
 * The names of the parts a runtime has seen on its diagrams, by instance: a block may go on naming a part that
 * has left the diagram (an undo on the Wiring tab), and is then shown by the name the part had.
 * @param {Runtime} runtime - the runtime
 * @returns {Map<string, string>} instance id -> name
 */
const partNames = function (runtime) {
    if (!runtime.wiringNames) runtime.wiringNames = new Map();
    (runtime.wiring ? runtime.wiring.parts : []).forEach(instance => {
        runtime.wiringNames.set(instance.id, instance.name);
    });
    return runtime.wiringNames;
};

/**
 * Menu items for the parts that blocks name but the diagram, as the Code tab reads it, does not have: the part
 * was taken off the diagram, or the diagram is drawn for another board. The block keeps its reference (so it
 * names the part again when the part comes back) and the pin plan says what is wrong with it.
 * @param {Runtime} runtime - the runtime
 * @param {?string} boardId - the id of the board the project uses
 * @returns {Array.<{text: string, value: string}>} one item per missing reference
 */
const missingPartItems = function (runtime, boardId) {
    const offered = new Set(wiringCode(runtime, boardId).pins.map(pin => pin.ref));
    const names = partNames(runtime);
    const items = [];
    partReferenceFields(runtime, null).forEach(({field}) => {
        if (offered.has(field.value) || items.some(item => item.value === field.value)) return;
        const {instance} = parsePartReference(field.value);
        items.push({text: `${names.get(instance) || instance} (not on the diagram)`, value: field.value});
    });
    return items;
};

/**
 * The diagram to save with the project.
 * @param {Runtime} runtime - the runtime
 * @returns {?object} the diagram, or null when the project has none
 */
const serializeWiring = function (runtime) {
    const diagram = runtime.wiring;
    return diagram ? JSON.parse(JSON.stringify(diagram)) : null;
};

/**
 * The diagram a project carries.
 * @param {object} projectJSON - the project
 * @returns {?object} the validated diagram, or null when there is none or it cannot be read
 */
const recordedWiring = function (projectJSON) {
    const section = projectJSON && projectJSON.spotpear;
    if (!section || typeof section.wiring === 'undefined') return null;
    const result = validateDiagram(section.wiring);
    if (result.ok) return result.value;
    const problems = result.errors.map(e => `${e.path}: ${e.message}`).join('; ');
    log.warn(`recordedWiring: the project's wiring diagram is ignored: ${problems}`);
    return null;
};

module.exports = {
    missingPartItems,
    partNames,
    partReferenceFields,
    recordedWiring,
    serializeWiring,
    wiringBlockers,
    wiringBlockingFindings,
    wiringCode
};
