/**
 * OpenBlock / SpotPear: block packs (TODO 39). A pack is a `pack.json` plus a `blocks.json` category set that
 * attaches to one or more boards (`pack.boards`, `*` for any). The registry holds the packs of this session:
 * bundled ones the user added, packs fetched from a URL, packs a project recorded, and placeholders for recorded
 * packs that could not be resolved (their blocks render grey with the ✗ state so the project still opens).
 *
 * A pack's categories are appended to the selected board's device categories, so its opcodes are
 * `<deviceId>_<categoryId>_<opcode>` like the board's own.
 */
const {
    assertPack, assertBlocks, clashingCategoryIds, driverModuleName, fetchedModuleNames, makeTranslator, toDeviceInfo
} = require('@spotpear/boards');

/**
 * The fetched files of a pack (`pack.fetch`) in the order it lists them, each with its text.
 * @param {object} pack - the validated pack
 * @param {Array.<{as: string, text: string}>} libraries - the texts the editor fetched and checked
 * @returns {Array.<{as: string, text: string}>} one per listed file
 * @throws {Error} when a listed file has no text: a pack whose driver was not fetched cannot run
 */
const fetchedLibraries = (pack, libraries) => {
    if (!pack.fetch) return [];
    const byPath = new Map((libraries || []).map(library => [library.as, library.text]));
    return pack.fetch.sources.flatMap(source => source.files).map(file => {
        const text = byPath.get(file.as);
        if (typeof text !== 'string') {
            throw new Error(`Block pack "${pack.id}": ${file.as} was not fetched (${file.url})`);
        }
        return {as: file.as, text};
    });
};
const log = require('../util/log');

const SAY_AS_IS = text => text;

/** Colours of placeholder categories and blocks. */
const PLACEHOLDER_COLORS = {color1: '#8C8C8C', color2: '#747474', color3: '#5C5C5C'};

/**
 * Pack registry of one runtime.
 */
class PackRegistry {
    constructor () {
        /** @type {Map<string, object>} pack id -> entry, in registration order */
        this._packs = new Map();
    }

    /**
     * Register a pack. The pack and its blocks are validated; a pack whose id is already registered is rejected.
     * @param {object} pack - the pack.json (parsed)
     * @param {object} blocks - the pack's blocks.json (parsed; includes allowed)
     * @param {object} [options] - `baseUrl` (the pack.json's location or folder), `url` (where it was added from),
     * `hash` (content hash computed by the loader), `source` (`bundled`, `url`, `project`), `icon` (svg text or
     * data URL), `driver` (the driver's Python text), `natives` (native modules the driver imports, built from a
     * MakeCode extension's C++: `[{module, abi, mpy}]`), `nativeBlocks` (the opcodes that reach them),
     * `unbuiltBlocks` (those of them that reach a module whose C++ did not compile while others did),
     * `translations` (the pack's own texts in other languages, by lower-case language: `{zh-cn: {texts}}`),
     * `targetDrivers` (the drivers `pack.targets` names, by file: `{'esp32/mc_x.py': text}`), `libraries` (the
     * texts of the files `pack.fetch` lists, fetched and checked by the editor: `[{as, text}]`; required for every
     * listed file)
     * @returns {object} the registry entry
     */
    add (pack, blocks, options = {}) {
        const validPack = assertPack(pack);
        const validBlocks = assertBlocks(blocks);
        if (this._packs.has(validPack.id)) {
            throw new Error(`A block pack with id "${validPack.id}" is already added`);
        }
        const entry = {
            id: validPack.id,
            pack: validPack,
            blocks: validBlocks,
            baseUrl: options.baseUrl || null,
            url: options.url || null,
            hash: options.hash || null,
            source: options.source || 'session',
            icon: options.icon || null,
            driver: options.driver || null,
            driverModule: validPack.driver ? driverModuleName(validPack.driver) : null,
            natives: options.natives || [],
            nativeBlocks: options.nativeBlocks || [],
            unbuiltBlocks: options.unbuiltBlocks || [],
            translations: options.translations || {},
            targetDrivers: options.targetDrivers || {},
            libraries: fetchedLibraries(validPack, options.libraries),
            fetchModules: fetchedModuleNames(validPack),
            placeholder: null,
            recorded: null,
            categoryIds: validBlocks.categories.map(category => category.id),
            /** Capability state per opcode; the capability check (TODO 40) fills real states here. */
            capability: {}
        };
        this._packs.set(entry.id, entry);
        return entry;
    }

    /**
     * Register a placeholder for a recorded pack that could not be resolved: grey ✗ blocks for every opcode the
     * record (or the project) mentions, so a project that uses the pack still opens.
     * @param {object} record - the project's record `{id, name, url, hash, boards, categories, hats}`
     * @param {string} reason - why the pack could not be loaded
     * @param {object} blocks - the placeholder catalogue (see pack-serialization.js `placeholderBlocks`)
     * @returns {object} the registry entry
     */
    addPlaceholder (record, reason, blocks) {
        if (this._packs.has(record.id)) {
            throw new Error(`A block pack with id "${record.id}" is already added`);
        }
        const validBlocks = assertBlocks(blocks);
        const capability = {};
        const tooltip = [
            `${record.name || record.id}: this pack is not available`,
            record.url ? `URL: ${record.url}` : 'no URL recorded',
            record.hash ? `hash: ${record.hash}` : 'no hash recorded',
            reason
        ].join('\n');
        validBlocks.categories.forEach(category => category.blocks.forEach(block => {
            if (block !== '---') capability[block.opcode] = {state: 'missing', reason, tooltip};
        }));
        (validBlocks.hats || []).forEach(hat => {
            capability[hat.opcode] = {state: 'missing', reason, tooltip};
        });
        const entry = {
            id: record.id,
            pack: {
                packVersion: 1,
                id: record.id,
                name: record.name || record.id,
                boards: record.boards && record.boards.length ? record.boards.slice() : ['*'],
                blocks: 'blocks.json'
            },
            blocks: validBlocks,
            baseUrl: null,
            url: record.url || null,
            hash: record.hash || null,
            source: 'placeholder',
            icon: null,
            driver: null,
            driverModule: null,
            natives: [],
            nativeBlocks: [],
            translations: {},
            targetDrivers: {},
            libraries: [],
            fetchModules: [],
            placeholder: {reason, tooltip},
            recorded: record,
            categoryIds: validBlocks.categories.map(category => category.id),
            capability
        };
        this._packs.set(entry.id, entry);
        return entry;
    }

    /**
     * The function that says a pack's texts in a language: the pack's own translations first (an imported
     * MakeCode extension brings its blocks' texts), then the app's.
     * @param {object} entry - a registry entry
     * @param {?string} locale - the app's language (`zh-cn`)
     * @param {?function(string): string} say - the app's translator (`runtime.sayText`)
     * @returns {function(string): string} text -> text, the same function while the language does not change
     */
    sayFor (entry, locale, say) {
        const language = String(locale || '').toLowerCase();
        const own = entry.translations[language] || entry.translations[language.split('-')[0]];
        const fallback = say || SAY_AS_IS;
        if (!own) return fallback;
        const cached = entry.sayCache;
        if (cached && cached.own === own && cached.fallback === fallback) return cached.say;
        const translate = makeTranslator(own);
        const composed = text => {
            const translated = translate(text);
            return translated === text ? fallback(text) : translated;
        };
        entry.sayCache = {own, fallback, say: composed};
        return composed;
    }

    /**
     * A pack's driver on a board: the one its `targets` names for the board, else its own.
     * @param {object} entry - a registry entry
     * @param {string} boardId - the board
     * @returns {?string} the driver's Python text, or null when the pack has none
     */
    driverFor (entry, boardId) {
        const target = entry.pack.targets && entry.pack.targets[boardId];
        if (!target || !target.driver) return entry.driver;
        const text = entry.targetDrivers[target.driver];
        if (typeof text !== 'string') {
            log.warn(`pack ${entry.id}: no text for ${target.driver}, the driver of board ${boardId}`);
            return null;
        }
        return text;
    }

    /**
     * Remove a pack.
     * @param {string} id - the pack id
     * @returns {?object} the removed entry, or null
     */
    remove (id) {
        const entry = this._packs.get(id) || null;
        this._packs.delete(id);
        return entry;
    }

    /**
     * @param {string} id - a pack id
     * @returns {boolean} whether a pack with that id is registered
     */
    has (id) {
        return this._packs.has(id);
    }

    /**
     * @param {string} id - a pack id
     * @returns {?object} the entry, or null
     */
    get (id) {
        return this._packs.get(id) || null;
    }

    /**
     * @returns {Array.<object>} every registered pack, in registration order
     */
    list () {
        return Array.from(this._packs.values());
    }

    /**
     * @param {string} boardId - a board id (`spotpear-c3-minitv-144`)
     * @returns {Array.<object>} the packs that apply to that board, in registration order
     */
    forBoard (boardId) {
        return this.list().filter(entry => entry.pack.boards.includes('*') || entry.pack.boards.includes(boardId));
    }

    /**
     * The category ids a pack would add that a board, or another pack applying to that board, already has.
     * @param {object} pack - the validated pack
     * @param {object} blocks - the pack's resolved blocks
     * @param {Array.<object>} boards - registry entries of every board (only the ones the pack applies to count)
     * @returns {Array.<string>} `"<boardId>:<categoryId>"` per clash
     */
    clashes (pack, blocks, boards) {
        const out = [];
        boards.forEach(board => {
            if (!(pack.boards.includes('*') || pack.boards.includes(board.id))) return;
            clashingCategoryIds(blocks, board.blocks).forEach(id => out.push(`${board.id}:${id}`));
            this.forBoard(board.id).forEach(other => {
                if (other.id === pack.id) return;
                clashingCategoryIds(blocks, other.blocks)
                    .forEach(id => out.push(`${board.id}:${id} (pack ${other.id})`));
            });
        });
        return out;
    }
}

/**
 * The device categories a pack contributes to a board: `toDeviceInfo` over the pack's blocks against the board
 * manifest (pin menus list the board's pins), each block carrying its capability slot and, for placeholders, the
 * tooltip that explains why the block cannot run.
 * @param {object} manifest - the board manifest
 * @param {object} entry - a registry entry
 * @returns {Array.<object>} category metadata entries
 */
const packDeviceInfo = function (manifest, entry) {
    const categories = toDeviceInfo(manifest, entry.blocks);
    categories.forEach(category => {
        if (entry.placeholder) Object.assign(category, PLACEHOLDER_COLORS);
        category.pack = entry.id;
        category.blocks.forEach(block => {
            if (block === '---') return;
            block.pack = entry.id;
            const requirements = (entry.pack.requires && entry.pack.requires.features) || [];
            block.capability = Object.assign({requirements}, entry.capability[block.opcode] || {state: 'unknown'});
            if (block.capability.tooltip) block.tooltip = block.capability.tooltip;
        });
    });
    return categories;
};

module.exports = PackRegistry;
module.exports.packDeviceInfo = packDeviceInfo;
module.exports.PLACEHOLDER_COLORS = PLACEHOLDER_COLORS;
