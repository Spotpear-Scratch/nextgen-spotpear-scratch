/**
 * OpenBlock / SpotPear: the settings of the project's board (`manifest.settings` of `@spotpear/boards`, the
 * micro:bit's Bluetooth security). The runtime keeps what the project saved (`runtime.boardSettings`: setting id ->
 * `{value, source}`, `spotpear.settings` in project.json); the value in force also depends on what the extensions
 * loaded for the board ask for (`targets[board].settings` of their pack.json), so it is worked out when asked for.
 */
const {
    EXTENSION_SOURCE_PREFIX, resolveBoardSettings, settingsToApply, settingsToStore
} = require('@spotpear/boards');
const log = require('../util/log');

const SETTING_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * The values a project saved.
 * @param {object} projectJSON - the project
 * @returns {object} setting id -> `{value, source}`; empty for a project without settings
 */
const recordedBoardSettings = function (projectJSON) {
    const section = projectJSON && projectJSON.spotpear;
    const saved = section && section.settings;
    if (!saved) return {};
    if (typeof saved !== 'object' || Array.isArray(saved)) {
        log.warn(`recordedBoardSettings: the project's settings are ignored: ${JSON.stringify(saved)}`);
        return {};
    }
    const out = {};
    Object.keys(saved).forEach(id => {
        const entry = saved[id];
        if (SETTING_ID.test(id) && entry && typeof entry.value === 'string' && typeof entry.source === 'string') {
            out[id] = {value: entry.value, source: entry.source};
        } else {
            log.warn(`recordedBoardSettings: the setting ${id} is ignored: ${JSON.stringify(entry)}`);
        }
    });
    return out;
};

/**
 * The board registry entry of the loaded device.
 * @param {Runtime} runtime - the runtime
 * @returns {?object} the entry, or null without a device or for a device that is no board of the registry
 */
const currentBoard = function (runtime) {
    const {deviceId} = runtime.getDevice();
    if (!deviceId || !runtime.boards) return null;
    return runtime.boards.get(runtime.analysisRealDeviceId(deviceId)) || null;
};

/**
 * What the extensions loaded for a board ask of its settings, one entry per extension. A placeholder (a pack the
 * project names that is not available) asks nothing here: the value the project saved for it stands in.
 * @param {Runtime} runtime - the runtime
 * @param {string} boardId - the board id
 * @returns {Array.<{source: string, values: object}>} the requests
 */
const extensionRequests = function (runtime, boardId) {
    if (!runtime.packs) return [];
    return runtime.packs.forBoard(boardId)
        .filter(entry => !entry.placeholder)
        .map(entry => {
            const target = entry.pack.targets && entry.pack.targets[boardId];
            return {source: `${EXTENSION_SOURCE_PREFIX}${entry.id}`, values: (target && target.settings) || {}};
        });
};

/**
 * The settings of a board with the value in force of each.
 * @param {Runtime} runtime - the runtime
 * @param {?object} board - a board registry entry
 * @returns {{board: ?object, settings: Array.<object>, notices: Array.<object>}} the board, its settings
 * (`resolveBoardSettings` of @spotpear/boards) and what the editor should say about them
 */
const resolvedSettings = function (runtime, board) {
    if (!board) return {board: null, settings: [], notices: []};
    const declared = board.manifest.settings || [];
    const {settings, notices} = resolveBoardSettings(declared, runtime.boardSettings || {},
        extensionRequests(runtime, board.id));
    return {board, settings, notices};
};

/**
 * The settings of the loaded board.
 * @param {Runtime} runtime - the runtime
 * @returns {{board: ?object, settings: Array.<object>, notices: Array.<object>}} see `resolvedSettings`
 */
const boardSettingsState = runtime => resolvedSettings(runtime, currentBoard(runtime));

/**
 * What a project saves of its board's settings.
 * @param {Runtime} runtime - the runtime
 * @returns {?object} setting id -> `{value, source}`, or null when every setting is at its default
 */
const serializeBoardSettings = function (runtime) {
    const stored = settingsToStore(boardSettingsState(runtime).settings);
    return Object.keys(stored).length ? stored : null;
};

/**
 * What an upload to a board runs on it: every setting with the statements of the option in force.
 * @param {Runtime} runtime - the runtime
 * @param {string} boardId - the board the program goes to
 * @returns {Array.<object>} `settingsToApply` of @spotpear/boards
 */
const settingsForUpload = function (runtime, boardId) {
    const board = runtime.boards && runtime.boards.list().find(entry => entry.id === boardId);
    return settingsToApply(resolvedSettings(runtime, board || null).settings);
};

module.exports = {
    boardSettingsState,
    recordedBoardSettings,
    serializeBoardSettings,
    settingsForUpload
};
