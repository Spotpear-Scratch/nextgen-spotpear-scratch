/**
 * OpenBlock / SpotPear: the search of the parts library (docs/design-parts-catalogue.md, "In the editor"): the
 * parts the editor can wire (bundled, from catalogues added from a web address, carried by the project) and the
 * entries of the parts listing (`listing.js`) as one list of results. A bundled part and its listing entry are one
 * result. Every word of a query must be found in a result's name, title, description, chips, keywords, category
 * or sources (module or repository); filters narrow by status, category and target.
 */

/**
 * The statuses of the listing, best first: results are sorted in this order. `pins`: works now with the editor's
 * pin blocks, with no part to place in the Wiring tab yet. A status the editor does not know reads as `unsupported`.
 */
const STATUSES = ['ready', 'pins', 'driver', 'makecode', 'unsupported'];
/** The name of the listing entry's field that marks a part that needs no driver: the pin blocks drive it. */
const PIN_LEVEL_FIELD = 'pinLevel';
/** The targets the listing says support for: the micro:bit V2 and the SpotPear ESP32 boards. */
const TARGETS = ['bbc-microbit', 'esp32'];
/** The categories in the order the filter lists them; a catalogue's own categories follow by name. */
const CATEGORY_ORDER = [
    'basics', 'power', 'sensors', 'motors', 'sound', 'lights', 'displays', 'input', 'communication', 'prototyping',
    'kits', 'expansion', 'other'
];
/** How many results the library shows at first, and how many more each "Show more" adds. */
const PAGE_SIZE = 50;
/** The support levels a listing gives per target; `yes` and `maybe` pass a target filter. */
const SUPPORTED = ['yes', 'maybe'];

const list = value => (Array.isArray(value) ? value : []);

/**
 * The listing's target for a board.
 * @param {?object} manifest - the board's manifest
 * @returns {?string} `bbc-microbit`, `esp32`, or null for a board the listing says nothing of
 */
const targetOfBoard = manifest => {
    if (!manifest) return null;
    const mcu = String(manifest.mcu || (manifest.firmware && manifest.firmware.chip) || '');
    if (manifest.id === 'bbc-microbit' || /^nrf5/i.test(mcu)) return 'bbc-microbit';
    if (/^esp32/i.test(mcu)) return 'esp32';
    return null;
};

/**
 * What names a source in a sentence: its module, repository or part.
 * @param {object} source - a source of a listing entry
 * @returns {string} the name, '' for none
 */
const sourceName = source => source.module || source.repo || source.part || '';

/**
 * What the MakeCode importer is asked to import for a MakeCode source: its extension at the commit the listing
 * checked (the default branch when the listing names none). A repository that keeps its extensions in folders is
 * imported from its root: the listing does not name a folder.
 * @param {object} source - a `makecode` source of a listing entry
 * @param {string} name - the part's name
 * @returns {{url: string, repo: string, commit: ?string, licence: ?string, name: string, approved: boolean,
 *   blocks: number}} the request: `url` the GitHub address imported (`https://github.com/owner/repo[/tree/commit]`)
 */
const importRequestOf = (source, name) => {
    const commit = source.commit || null;
    return {
        url: `https://github.com/${source.repo}${commit ? `/tree/${commit}` : ''}`,
        repo: source.repo,
        commit,
        licence: source.licence || null,
        name,
        approved: Boolean(source.approved),
        blocks: (source.import && source.import.blocks) || 0
    };
};

/**
 * The MakeCode extensions a result can be imported from on a target, whatever its status: its `makecode` routes
 * (each a source whose import is valid, with the targets it should work on). A listing without routes falls back
 * to the status: a `makecode` entry offers its MakeCode sources. Microsoft-approved extensions come first, then
 * those with more blocks.
 * @param {object} result - a result
 * @param {?string} target - the board in use as a target (`targetOfBoard`); null: every route
 * @returns {Array<object>} the requests (`importRequestOf`), best first; empty when there is none
 */
const makecodeImports = (result, target) => {
    let sources;
    if (result.routes) {
        sources = result.routes
            .filter(route => route && route.kind === 'makecode' &&
                (!target || (Array.isArray(route.targets) && route.targets.includes(target))))
            .map(route => result.sources[route.source]);
    } else {
        sources = result.status === 'makecode' ? result.sources : [];
    }
    return sources
        .filter(source => source && source.kind === 'makecode' && source.repo)
        .filter((source, index, all) => all.indexOf(source) === index)
        .map(source => importRequestOf(source, result.name))
        .sort((a, b) => Number(b.approved) - Number(a.approved) || b.blocks - a.blocks);
};

/**
 * The MakeCode extension "Import this extension" imports when nobody chooses: the best of `makecodeImports`.
 * @param {object} result - a result
 * @param {?string} [target] - the board in use as a target; null: any
 * @returns {?object} the request (`importRequestOf`), null when there is none
 */
const makecodeImport = (result, target = null) => makecodeImports(result, target)[0] || null;

/**
 * The parts library as one list of results, sorted by status (best first), then name.
 * @param {object} options - what is known
 * @param {object} options.catalogue - the parts the tab can place, by id (`buildLibrary`)
 * @param {Array<object>} options.collections - where they came from (`buildLibrary`)
 * @param {?object} options.listing - the parts listing (`loadListing`), null without one
 * @param {?string} [options.target] - the current board's target (`targetOfBoard`): a part the tab can place
 *   that the listing does not cover is taken to work on it
 * @param {Function} [options.categoryName] - the name a category is shown with, also searched
 * @returns {Array<object>} the results: `{key, id, name, title, description, category, kind, chips, bus,
 *   i2cAddresses, keywords, status, boards, reason, sources, routes, pinLevel, part, origin, from, url, inListing,
 *   listingTexts, haystack}`; `routes` the listing's ways to use the part (null when the listing has none);
 *   `pinLevel` true when the part needs no driver (the pin blocks drive it);
 *   `listingTexts` names the fields that are the listing's English text (`title`, `description`);
 *   `part` is the id to put on the parts list (null when it cannot be), `origin` where the part came from
 *   (`bundled`, `added`, `project`, null for a listing entry only)
 */
const buildPartsIndex = ({catalogue, collections, listing, target = null, categoryName = id => id}) => {
    const entries = listing ? list(listing.entries) : [];
    const entryOfPart = new Map();
    entries.forEach(entry => {
        if (entry.status === 'ready' && entry.part && !entryOfPart.has(entry.part)) entryOfPart.set(entry.part, entry);
    });
    const results = [];
    const merged = new Set();

    const make = (fields, entry) => {
        const result = Object.assign({
            title: '',
            description: '',
            category: 'other',
            kind: 'part',
            chips: [],
            bus: [],
            i2cAddresses: [],
            keywords: [],
            status: 'ready',
            boards: {},
            reason: '',
            sources: [],
            routes: null,
            pinLevel: false,
            part: null,
            origin: null,
            from: null,
            url: null,
            inListing: Boolean(entry)
        }, entry ? {
            title: entry.title || '',
            description: entry.description || '',
            category: entry.category || 'other',
            kind: entry.kind || 'part',
            chips: list(entry.chips),
            bus: list(entry.bus),
            i2cAddresses: list(entry.i2cAddresses),
            keywords: list(entry.keywords),
            status: STATUSES.includes(entry.status) ? entry.status : 'unsupported',
            boards: Object.assign({}, entry.boards),
            reason: entry.reason || '',
            sources: list(entry.sources),
            routes: Array.isArray(entry.routes) ? entry.routes : null,
            pinLevel: entry[PIN_LEVEL_FIELD] === true
        } : {}, fields);
        // The texts that are the listing's English (a bundled part's own description is in the app's language).
        result.listingTexts = entry ? ['title', 'description'].filter(field => result[field] &&
            result[field] === entry[field]) : [];
        result.haystack = [
            result.id, result.name, result.title, result.description, entry ? entry.name : '',
            entry ? entry.description : '', result.category, categoryName(result.category),
            ...result.chips, ...result.keywords, ...result.sources.map(sourceName)
        ].join('\n').toLocaleLowerCase();
        return result;
    };

    // Every part the tab can place is in a collection; one that is not (a part a board brings) is still found.
    const placeable = collections.concat({kind: null, parts: Object.keys(catalogue)});
    placeable.forEach(collection => {
        collection.parts.forEach(id => {
            const part = catalogue[id];
            if (!part || part.kind === 'board' || merged.has(id)) return;
            merged.add(id);
            const entry = entryOfPart.get(id) || null;
            const fields = {
                key: `part:${id}`,
                id,
                name: part.name,
                category: part.category || (entry && entry.category) || 'other',
                part: id,
                origin: collection.kind,
                from: collection.kind === 'added' ? collection.name : null,
                url: collection.kind === 'added' ? collection.url : null,
                status: 'ready'
            };
            if (part.description) fields.description = part.description;
            if (!entry) {
                fields.kind = part.kind || 'part';
                // The tab offers it for this board: it is wired on the board in use.
                if (target) fields.boards = {[target]: 'yes'};
            }
            results.push(make(fields, entry));
        });
    });
    entries.forEach(entry => {
        if (entry.status === 'ready' && entry.part && merged.has(entry.part) &&
            entryOfPart.get(entry.part) === entry) return;
        results.push(make({key: `listing:${entry.id}`, id: entry.id, name: entry.name || entry.id}, entry));
    });

    const rank = status => STATUSES.indexOf(status);
    return results.sort((a, b) => rank(a.status) - rank(b.status) ||
        a.name.localeCompare(b.name, [], {sensitivity: 'base'}) || a.key.localeCompare(b.key));
};

/**
 * The words of a query, each to be found.
 * @param {string} query - what was typed
 * @returns {Array<string>} the words, lower case
 */
const queryWords = query => String(query || '').toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);

const passes = (result, filter, dimension) => {
    const wanted = filter[dimension];
    if (!wanted) return true;
    if (dimension === 'target') return SUPPORTED.includes(result.boards[wanted]);
    return result[dimension] === wanted;
};

const DIMENSIONS = ['status', 'category', 'target'];

/**
 * Searches the results.
 * @param {Array<object>} index - the results (`buildPartsIndex`)
 * @param {object} [filter] - `{query, status, category, target}`; a filter left out or null does not narrow
 * @returns {{results: Array<object>, counts: object}} the results that match, in the index's order; and, per
 *   filter (`status`, `category`, `target`), how many results each of its values would give with the query and
 *   the other filters as they are
 */
const searchParts = (index, filter = {}) => {
    const words = queryWords(filter.query);
    const counts = {status: {}, category: {}, target: {}};
    const results = [];
    for (const result of index) {
        if (!words.every(word => result.haystack.includes(word))) continue;
        const pass = {};
        DIMENSIONS.forEach(dimension => {
            pass[dimension] = passes(result, filter, dimension);
        });
        const others = dimension => DIMENSIONS.every(other => other === dimension || pass[other]);
        if (others('status')) counts.status[result.status] = (counts.status[result.status] || 0) + 1;
        if (others('category')) counts.category[result.category] = (counts.category[result.category] || 0) + 1;
        if (others('target')) {
            TARGETS.forEach(target => {
                if (SUPPORTED.includes(result.boards[target])) {
                    counts.target[target] = (counts.target[target] || 0) + 1;
                }
            });
        }
        if (DIMENSIONS.every(dimension => pass[dimension])) results.push(result);
    }
    return {results, counts};
};

/**
 * The categories of the results, in the order the filter lists them.
 * @param {Array<object>} index - the results (`buildPartsIndex`)
 * @returns {Array<string>} the category ids
 */
const categoriesOf = index => {
    // A catalogue's own category comes just before "other".
    const rank = id => (CATEGORY_ORDER.includes(id) ?
        CATEGORY_ORDER.indexOf(id) : CATEGORY_ORDER.indexOf('other') - 0.5);
    return [...new Set(index.map(result => result.category))]
        .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
};

export {
    CATEGORY_ORDER,
    PAGE_SIZE,
    STATUSES,
    TARGETS,
    buildPartsIndex,
    categoriesOf,
    makecodeImport,
    makecodeImports,
    queryWords,
    searchParts,
    sourceName,
    targetOfBoard
};
