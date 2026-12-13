/**
 * OpenBlock / SpotPear: saved projects and sprites are upgraded version by version when they are loaded, and
 * stamped when they are saved (docs/design-project-upgrades.md). The steps and the engine live in
 * `@spotpear/boards` (`upgradeProject`, `upgradeSprite`); this module finds the board a file is for in the
 * runtime's registry.
 */
const {upgradeProject, upgradeSprite, stampProject, stampSprite} = require('@spotpear/boards');

/**
 * What the upgrade engine needs of a registered board.
 * @param {Runtime} runtime - the runtime whose board registry to read
 * @param {?string} deviceId - a device id as saved (possibly `<prefix>_<id>`)
 * @returns {?{deviceId: string, blocksVersion: number, upgrades: ?object}} null when no such board is registered
 */
const upgradeBoardFor = function (runtime, deviceId) {
    if (!deviceId) return null;
    const entry = runtime.boards.get(runtime.analysisRealDeviceId(deviceId));
    if (!entry) return null;
    return {deviceId: entry.deviceId, blocksVersion: entry.manifest.blocksVersion || 1, upgrades: entry.upgrades};
};

/**
 * The device id a saved project names (an object in current files, a bare id in old ones).
 * @param {object} projectJSON - the saved project
 * @returns {?string} the device id, null without a device
 */
const savedDeviceId = function (projectJSON) {
    const device = projectJSON.device;
    if (!device || device === 'null') return null;
    return typeof device === 'string' ? device : device.deviceId || null;
};

/**
 * Upgrade a saved Scratch 3 project to the latest editor format and blocks version of its board.
 * @param {Runtime} runtime - the runtime (its board registry)
 * @param {object} projectJSON - the validated project JSON (not modified)
 * @returns {{project: object, report: object}} the upgraded project and the engine's report
 */
const upgradeProjectJSON = function (runtime, projectJSON) {
    const report = upgradeProject(projectJSON, upgradeBoardFor(runtime, savedDeviceId(projectJSON)));
    return {project: report.project, report};
};

/**
 * Upgrade a sprite file's JSON for the device loaded in the editor.
 * @param {Runtime} runtime - the runtime (the loaded device and the registry)
 * @param {object} spriteJSON - the sprite's JSON (not modified)
 * @returns {{project: object, report: object}} the upgraded sprite and the engine's report
 */
const upgradeSpriteJSON = function (runtime, spriteJSON) {
    const report = upgradeSprite(spriteJSON, upgradeBoardFor(runtime, runtime.getDevice().deviceId));
    return {project: report.project, report};
};

/**
 * Stamp a project being saved (a project with a device: editor format and blocks version).
 * @param {Runtime} runtime - the runtime (its board registry)
 * @param {object} projectJSON - the serialized project, modified
 * @returns {object} the same object
 */
const stampProjectJSON = function (runtime, projectJSON) {
    return stampProject(projectJSON, upgradeBoardFor(runtime, savedDeviceId(projectJSON)));
};

/**
 * Stamp a sprite being exported, for the device loaded in the editor.
 * @param {Runtime} runtime - the runtime (the loaded device and the registry)
 * @param {object} spriteJSON - the serialized sprite, modified
 * @returns {object} the same object
 */
const stampSpriteJSON = function (runtime, spriteJSON) {
    const deviceId = runtime.getDevice().deviceId || null;
    return stampSprite(spriteJSON, deviceId, upgradeBoardFor(runtime, deviceId));
};

module.exports = {upgradeBoardFor, upgradeProjectJSON, upgradeSpriteJSON, stampProjectJSON, stampSpriteJSON};
