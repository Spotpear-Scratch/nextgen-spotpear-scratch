/**
 * OpenBlock / SpotPear: the kit a project was made from (`spotpear.kit` in project.json, docs/design-kits.md
 * decision 8): `{id}`, the id of a kit of `@spotpear/boards` (`microbit-pybit`). The kit's board, packs and
 * wiring are saved with the project as usual; the record only lets the editor say which kit it is, for the
 * comparison of the board's versions.
 */
const log = require('../util/log');

/**
 * The kit record to save with the project.
 * @param {Runtime} runtime - the runtime
 * @returns {?object} `{id}`, or null when the project is not from a kit
 */
const serializeKit = function (runtime) {
    return runtime.kit ? {id: runtime.kit.id} : null;
};

/**
 * The kit a project records.
 * @param {object} projectJSON - the project
 * @returns {?object} `{id}`, or null when there is none or it cannot be read
 */
const recordedKit = function (projectJSON) {
    const section = projectJSON && projectJSON.spotpear;
    if (!section || typeof section.kit === 'undefined') return null;
    const kit = section.kit;
    if (kit && typeof kit.id === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(kit.id)) return {id: kit.id};
    log.warn(`recordedKit: the project's kit record is ignored: ${JSON.stringify(kit)}`);
    return null;
};

module.exports = {recordedKit, serializeKit};
