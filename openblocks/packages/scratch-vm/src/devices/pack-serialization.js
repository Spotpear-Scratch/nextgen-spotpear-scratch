/**
 * OpenBlock / SpotPear: what a project remembers about its block packs (`spotpear.packs` in project.json) and
 * the placeholder catalogue built for a recorded pack that cannot be loaded.
 *
 * A record is `{id, name, url, hash, version, boards, categories: [{id, name, blocks: [{opcode, blockType}]}],
 * hats: [{opcode}]}`: enough to rebuild the shape of every block the project may use when the pack itself is
 * gone, so the project still opens (grey ✗ blocks with a tooltip carrying the URL, hash and reason).
 */
const {PLACEHOLDER_COLORS} = require('./pack-registry');

const PLACEHOLDER_BLOCK_TYPES = ['command', 'reporter', 'boolean', 'hat'];

/**
 * The record of one registered pack (a placeholder re-records what it was built from).
 * @param {object} entry - a pack registry entry
 * @returns {object} the record
 */
const recordOf = function (entry) {
    if (entry.placeholder && entry.recorded) return JSON.parse(JSON.stringify(entry.recorded));
    const record = {
        id: entry.id,
        name: entry.pack.name,
        url: entry.url,
        hash: entry.hash,
        boards: entry.pack.boards.slice(),
        categories: entry.blocks.categories.map(category => ({
            id: category.id,
            name: category.name,
            blocks: category.blocks
                .filter(block => block !== '---')
                .map(block => ({opcode: block.opcode, blockType: block.blockType}))
        })),
        hats: (entry.blocks.hats || []).map(hat => ({opcode: hat.opcode}))
    };
    if (entry.pack.version) record.version = entry.pack.version;
    return record;
};

/**
 * The `spotpear` section of a project: the packs registered for the current board.
 * @param {Runtime} runtime - the runtime
 * @returns {?object} `{packs: [...]}`, or null when the project has no device or no packs
 */
const serializePacks = function (runtime) {
    const {deviceId} = runtime.getDevice();
    if (!deviceId || !runtime.packs) return null;
    const board = runtime.boards.get(runtime.analysisRealDeviceId(deviceId));
    if (!board) return null;
    const packs = runtime.packs.forBoard(board.id).map(recordOf);
    return packs.length ? {packs} : null;
};

/**
 * The pack records a project carries.
 * @param {object} projectJSON - the project
 * @returns {Array.<object>} the records (validated loosely: an id is required)
 */
const recordedPacks = function (projectJSON) {
    const section = projectJSON && projectJSON.spotpear;
    if (!section || !Array.isArray(section.packs)) return [];
    return section.packs.filter(record =>
        record && typeof record.id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(record.id));
};

const sanitizeText = text => String(text).replace(/[[\]]/g, ' ');

/**
 * Opcodes the project uses that belong to no board category: they must come from a pack. Grouped by category id
 * with a block type inferred from their use (a block another block references in an input is a reporter).
 * @param {object} projectJSON - the project
 * @param {string} deviceType - the device type prefixing the opcodes
 * @param {Set<string>} boardCategoryIds - the board's own category ids
 * @returns {Map<string, Map<string, string>>} category id -> (opcode -> blockType)
 */
const unknownDeviceOpcodes = function (projectJSON, deviceType, boardCategoryIds) {
    const byCategory = new Map();
    const prefix = `${deviceType}_`;
    (projectJSON.targets || []).forEach(target => {
        const blocks = target.blocks || {};
        const referenced = new Set();
        Object.values(blocks).forEach(block => {
            if (!block || typeof block !== 'object' || !block.inputs) return;
            Object.values(block.inputs).forEach(input => {
                // sb3 arrays `[shadowState, blockId, shadowId]`, or the deserialized `{block, shadow}` objects
                // (the loader has already turned the project's blocks into that shape when packs are installed).
                if (Array.isArray(input)) {
                    input.slice(1).forEach(ref => {
                        if (typeof ref === 'string') referenced.add(ref);
                    });
                } else if (input && typeof input === 'object') {
                    if (typeof input.block === 'string') referenced.add(input.block);
                }
            });
        });
        Object.entries(blocks).forEach(([id, block]) => {
            if (!block || typeof block !== 'object' || typeof block.opcode !== 'string') return;
            if (!block.opcode.startsWith(prefix)) return;
            const rest = block.opcode.slice(prefix.length);
            const sep = rest.indexOf('_');
            if (sep < 0) return;
            const categoryId = rest.slice(0, sep);
            const opcode = rest.slice(sep + 1);
            if (boardCategoryIds.has(categoryId) || opcode.startsWith('menu_')) return;
            if (!byCategory.has(categoryId)) byCategory.set(categoryId, new Map());
            const opcodes = byCategory.get(categoryId);
            if (!opcodes.has(opcode)) opcodes.set(opcode, referenced.has(id) ? 'reporter' : 'command');
        });
    });
    return byCategory;
};

/**
 * A catalogue of grey ✗ blocks standing in for a recorded pack: every opcode of the record's categories and hats,
 * plus any opcode the project uses under a category the board does not have (recorded or not).
 * @param {object} record - the pack record
 * @param {object} [context] - `projectJSON`, `deviceType` and `boardCategoryIds` to also cover unrecorded opcodes
 * @returns {object} a blocks.json-shaped catalogue (validated by the registry)
 */
const placeholderBlocks = function (record, context = {}) {
    const name = record.name || record.id;
    const categories = new Map();
    const addCategory = (id, categoryName) => {
        if (!categories.has(id)) {
            categories.set(id, {
                id,
                name: sanitizeText(categoryName || name),
                ...PLACEHOLDER_COLORS,
                blocks: [],
                _seen: new Set()
            });
        }
        return categories.get(id);
    };
    const addBlock = (category, opcode, blockType) => {
        if (category._seen.has(opcode) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(opcode)) return;
        category._seen.add(opcode);
        const type = PLACEHOLDER_BLOCK_TYPES.includes(blockType) && blockType !== 'hat' ? blockType : 'command';
        category.blocks.push({
            opcode,
            blockType: type,
            text: `✗ ${sanitizeText(name)}: ${opcode}`,
            python: type === 'command' ?
                {code: `# ${name}: ${opcode} (block pack not available)\n`} :
                {code: '0', order: 'ATOMIC'}
        });
    };
    (record.categories || []).forEach(category => {
        if (!category || typeof category.id !== 'string' || !/^[a-z0-9]+$/i.test(category.id)) return;
        const target = addCategory(category.id, category.name);
        (category.blocks || []).forEach(block => {
            if (block && typeof block.opcode === 'string') addBlock(target, block.opcode, block.blockType);
        });
    });
    if (context.projectJSON && context.deviceType && context.boardCategoryIds) {
        const unknown = unknownDeviceOpcodes(context.projectJSON, context.deviceType, context.boardCategoryIds);
        const recordedIds = new Set((record.categories || []).map(category => category && category.id));
        const claimed = context.claimedCategoryIds || new Set();
        unknown.forEach((opcodes, categoryId) => {
            // Unrecorded categories are attributed to this pack only when no other recorded pack claims them.
            if (!recordedIds.has(categoryId) && claimed.has(categoryId)) return;
            const recordedName = recordedIds.has(categoryId) ? categories.get(categoryId).name : null;
            const target = addCategory(categoryId, recordedName);
            opcodes.forEach((blockType, opcode) => addBlock(target, opcode, blockType));
        });
    }
    const hats = (record.hats || [])
        .filter(hat => hat && typeof hat.opcode === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(hat.opcode))
        .map(hat => ({
            opcode: hat.opcode,
            blockType: 'hat',
            text: `✗ ${sanitizeText(name)}: ${hat.opcode}`,
            python: {hat: {kind: 'function', name: `missing_${hat.opcode}`}}
        }));
    const catalogue = {
        categories: Array.from(categories.values()).map(category => {
            delete category._seen;
            if (category.blocks.length === 0) {
                category.blocks.push({
                    opcode: 'missing',
                    blockType: 'command',
                    text: `✗ ${sanitizeText(name)}: pack not available`,
                    python: {code: `# ${name}: block pack not available\n`}
                });
            }
            return category;
        })
    };
    if (catalogue.categories.length === 0) {
        catalogue.categories.push({
            id: record.id.replace(/[^a-z0-9]/gi, ''),
            name: sanitizeText(name),
            ...PLACEHOLDER_COLORS,
            blocks: [{
                opcode: 'missing',
                blockType: 'command',
                text: `✗ ${sanitizeText(name)}: pack not available`,
                python: {code: `# ${name}: block pack not available\n`}
            }]
        });
    }
    if (hats.length) catalogue.hats = hats;
    return catalogue;
};

module.exports = {
    recordOf,
    serializePacks,
    recordedPacks,
    placeholderBlocks,
    unknownDeviceOpcodes
};
