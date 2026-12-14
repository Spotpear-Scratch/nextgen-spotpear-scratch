const {
    loadBundledBoards, assertManifest, assertBlocks, assertUpgrades, boardVariant, withVariant, withVariantApi
} = require('@spotpear/boards');

const createManifestDeviceClass = require('./manifest-device');

/**
 * Folder the GUI serves a bundled board from (see scratch-gui's webpack copy of `boards/`).
 * @param {string} boardId - the board's folder id
 * @returns {string} the folder, relative to the page
 */
const bundledBaseUrl = boardId => `static/boards/${boardId}/`;

/**
 * The boards a runtime can load as devices: the ones bundled with `@spotpear/boards` plus any registered at
 * runtime (from a manifest the user added by URL). Keyed by device id, which is also the opcode prefix, so two
 * boards with the same device id cannot coexist.
 */
class BoardRegistry {
    constructor () {
        /** @type {Map<string, object>} device id -> board entry */
        this._boards = new Map();
        loadBundledBoards().forEach(board => {
            this.register(board.manifest, board.blocks, bundledBaseUrl(board.id), {
                bundled: true,
                icon: board.icon,
                connectionIcon: board.connectionIcon,
                api: board.api,
                upgrades: board.upgrades
            });
        });
    }

    /**
     * Register a board. The manifest and blocks are validated; a board whose device id or board id is already
     * registered is rejected.
     * @param {object} manifest - the board manifest (parsed JSON)
     * @param {object} blocks - the board's block catalogue (parsed JSON)
     * @param {?string} baseUrl - the manifest's location or folder, for the firmware image URLs
     * @param {object} [options] - `bundled` marks boards that ship with the editor; `icon` is the icon file's
     * text for bundled boards; `api` the parsed `api.json` when known; `upgrades` the parsed `upgrades.json`
     * (steps upgrading saved projects, docs/design-project-upgrades.md), checked against `blocksVersion`
     * @returns {object} the registry entry: `{id, deviceId, manifest, written, variant, blocks, baseUrl, bundled,
     * icon, api, upgrades, DeviceClass}`
     */
    register (manifest, blocks, baseUrl = null, options = {}) {
        const validManifest = assertManifest(manifest);
        const validBlocks = assertBlocks(blocks);
        const {deviceId, id} = validManifest;
        const upgrades = options.upgrades ?
            assertUpgrades(options.upgrades, validManifest.blocksVersion || 1, `${id} upgrades`) :
            null;
        if (this._boards.has(deviceId)) {
            const existing = this._boards.get(deviceId).id;
            throw new Error(`A board with device id "${deviceId}" is already registered (${existing})`);
        }
        for (const entry of this._boards.values()) {
            if (entry.id === id) {
                throw new Error(`A board with id "${id}" is already registered (device id ${entry.deviceId})`);
            }
        }
        const variant = boardVariant(validManifest, null);
        const manifestInForce = withVariant(validManifest, null);
        const entry = {
            id,
            deviceId,
            /**
             * The manifest in force: of a board with variants (the micro:bit V1 and V2), the chosen variant's
             * (`setVariant`); `written` is the manifest as its file has it.
             */
            manifest: manifestInForce,
            written: validManifest,
            /** The id of the variant in force; null for a board with one version. */
            variant: variant ? variant.id : null,
            blocks: validBlocks,
            baseUrl,
            bundled: Boolean(options.bundled),
            icon: options.icon || null,
            connectionIcon: options.connectionIcon || null,
            /**
             * The frozen `api.json` of the board's firmware (bundled boards), as the variant in force has it; null
             * when unknown. `writtenApi` is the file's.
             */
            api: withVariantApi(options.api || null, validManifest, null),
            writtenApi: options.api || null,
            /** The steps upgrading saved projects to this block set; null when the board has none. */
            upgrades,
            DeviceClass: createManifestDeviceClass(manifestInForce, validBlocks, baseUrl)
        };
        this._boards.set(deviceId, entry);
        return entry;
    }

    /**
     * Choose the variant of a board: its pins, features and API become that version's. The entry stays the same
     * object, and so does its device class.
     * @param {string} deviceId - the board's device id
     * @param {string} variantId - a variant of the board's manifest
     * @returns {boolean} true when the variant in force changed
     */
    setVariant (deviceId, variantId) {
        const entry = this._boards.get(deviceId);
        if (!entry) throw new Error(`No board with device id "${deviceId}"`);
        const variant = boardVariant(entry.written, variantId);
        if (!variant || variant.id !== variantId) {
            throw new Error(`Board "${entry.id}" has no variant "${variantId}"`);
        }
        if (entry.variant === variantId) return false;
        entry.variant = variantId;
        entry.manifest = withVariant(entry.written, variantId);
        entry.api = withVariantApi(entry.writtenApi, entry.written, variantId);
        entry.DeviceClass.useManifest(entry.manifest);
        return true;
    }

    /**
     * Remove a runtime-registered board. Bundled boards cannot be removed.
     * @param {string} deviceId - the board's device id
     * @returns {boolean} true when a board was removed
     */
    unregister (deviceId) {
        const entry = this._boards.get(deviceId);
        if (!entry) return false;
        if (entry.bundled) {
            throw new Error(`Board "${deviceId}" is bundled with the editor and cannot be removed`);
        }
        this._boards.delete(deviceId);
        return true;
    }

    /**
     * @param {string} deviceId - a device id
     * @returns {boolean} whether a board with that device id is registered
     */
    has (deviceId) {
        return this._boards.has(deviceId);
    }

    /**
     * @param {string} deviceId - a device id
     * @returns {?object} the registry entry, or null
     */
    get (deviceId) {
        return this._boards.get(deviceId) || null;
    }

    /**
     * @returns {Array.<object>} every registered board, bundled ones first, in registration order
     */
    list () {
        return Array.from(this._boards.values());
    }
}

module.exports = BoardRegistry;
