/**
 * OpenBlock / SpotPear: the wiring diagram a project carries (`spotpear.wiring` in project.json): the parts
 * placed on the Wiring tab and the wires between their pins. The VM only keeps and saves it; what it means is
 * worked out by `@spotpear/boards` (docs/design-wiring.md).
 */
const {validateDiagram} = require('@spotpear/boards');
const log = require('../util/log');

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

module.exports = {serializeWiring, recordedWiring};
