/**
 * OpenBlock / SpotPear: where the Wiring tab's parts come from (docs/design-wiring.md, decision 34): the parts
 * bundled with the editor, the catalogues the person added from a web address (kept in the browser, with their
 * files, so they work without the site) and the definitions a project carries for the parts it uses. A part
 * that comes with the editor is never replaced by one from elsewhere.
 */
import {
    CATALOGUE_LIMITS,
    assertCatalogueIndex,
    localizeIndex,
    localizePart,
    parseYaml,
    partFromSource
} from '@spotpear/boards';

/** The preference (`lib/wiring/preferences`) the added catalogues are kept under. */
const CATALOGUES_KEY = 'catalogues';
/** The preference that lists the parts taken off the parts list. */
const HIDDEN_KEY = 'hidden';
/** How long a site gets to answer, in milliseconds. */
const FETCH_TIMEOUT = 15000;
const ART_NAME = /^[a-z0-9-]+\.svg$/;

/**
 * The address of a catalogue's index for what a person typed: a site or folder gets `index.yaml` added.
 * @param {string} address - what was typed
 * @returns {string} the address of the index
 * @throws {Error} with `code` `address` when it is no web address
 */
const indexAddress = address => {
    const text = address.trim();
    let url;
    try {
        url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    } catch (error) {
        url = null;
    }
    if (!text || !url || !['https:', 'http:'].includes(url.protocol)) {
        throw Object.assign(new Error(`"${address}" is not a web address`), {code: 'address'});
    }
    url.hash = '';
    if (!/\.ya?ml$/i.test(url.pathname)) url.pathname = `${url.pathname.replace(/\/$/, '')}/index.yaml`;
    return url.href;
};

/**
 * Reads a text file from a site. Nothing about the person goes with the request: no cookies, no referrer.
 * @param {string} url - the file
 * @param {number} limit - the largest size accepted, in characters
 * @param {Function} fetchFn - `fetch`
 * @returns {Promise<string>} the text
 * @throws {Error} with `code` `fetch` when the file cannot be had
 */
const fetchText = async (url, limit, fetchFn) => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT);
    try {
        const response = await fetchFn(url, {
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            redirect: 'follow',
            signal: abort.signal
        });
        if (!response.ok) throw new Error(`the site answered ${response.status}`);
        const text = await response.text();
        if (text.length > limit) throw new Error(`the file is larger than ${Math.round(limit / 1024)} KiB`);
        return text;
    } catch (error) {
        throw Object.assign(new Error(`${url}: ${error.message}`), {code: 'fetch'});
    } finally {
        clearTimeout(timer);
    }
};

/**
 * Fetches a catalogue: its index, then every part it lists and the part's picture. A part that cannot be read
 * or is not valid is left out and named in `problems`; the rest of the catalogue is still used.
 * @param {string} address - the address of the index, or of the site or folder it is in
 * @param {Array<string>} [taken] - the ids of the parts that come with the editor: a catalogue's part of the
 *   same name is left out
 * @param {Function} [fetchFn] - `fetch`
 * @returns {Promise<object>} the catalogue as it is kept: `{url, id, name, description, categories, groups,
 *   parts: [{id, yaml, art}], problems, fetchedAt}`
 * @throws {Error} when the address is none, or the index cannot be had or is not valid
 */
const fetchCatalogue = async (address, taken = [], fetchFn = (...args) => window.fetch(...args)) => {
    const url = indexAddress(address);
    const index = assertCatalogueIndex(
        parseYaml(await fetchText(url, CATALOGUE_LIMITS.yamlBytes, fetchFn), 'index.yaml'),
        'index.yaml'
    );
    const problems = [];
    const parts = [];
    await Promise.all(index.parts.map(async entry => {
        try {
            if (taken.includes(entry.id)) {
                throw new Error(`${entry.id}: the part of that name that comes with the editor is used`);
            }
            const partUrl = new URL(entry.path, url).href;
            const yaml = await fetchText(partUrl, CATALOGUE_LIMITS.yamlBytes, fetchFn);
            const named = parseYaml(yaml, entry.path);
            const source = {yaml, source: url};
            if (named && typeof named.art === 'string' && ART_NAME.test(named.art)) {
                source.art = await fetchText(new URL(named.art, partUrl).href, CATALOGUE_LIMITS.artBytes, fetchFn);
            }
            const part = partFromSource(source, entry.path);
            if (part.id !== entry.id) {
                throw new Error(`${entry.path}: its id is "${part.id}", the index says "${entry.id}"`);
            }
            parts.push(Object.assign({id: entry.id}, source));
        } catch (error) {
            problems.push(error.message);
        }
    }));
    const order = index.parts.map(entry => entry.id);
    parts.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const catalogue = {
        url,
        id: index.id,
        name: index.name,
        categories: index.categories,
        groups: index.groups,
        parts,
        problems: problems.sort(),
        fetchedAt: new Date().toISOString()
    };
    if (index.description) catalogue.description = index.description;
    if (index.i18n) catalogue.i18n = index.i18n;
    return catalogue;
};

/** Parts already read from their text: the same text gives the same part (or the same error). */
const parsed = new Map();

const readPart = (source, what) => {
    const key = `${source.yaml}\u0000${source.art || ''}`;
    if (!parsed.has(key)) {
        try {
            parsed.set(key, {part: partFromSource(source, what)});
        } catch (error) {
            parsed.set(key, {problem: error.message});
        }
    }
    return parsed.get(key);
};

/**
 * Everything the tab can place, and where each part came from.
 * @param {object} bundled - the bundled parts by id
 * @param {object} bundledIndex - the bundled parts as a catalogue (`loadBundledIndex`)
 * @param {Array<object>} catalogues - the catalogues the person added, as `fetchCatalogue` returns them
 * @param {?object} definitions - the definitions the open project carries, by part id
 * @param {string} [locale] - the app's language: names and descriptions are given in it where a part or a
 *   catalogue has them (`i18n`)
 * @returns {{catalogue: object, sources: object, categories: object, collections: Array<object>,
 *   updates: Array<object>}} the parts by id; the text of every part that is not bundled; display names of
 *   categories; the parts by where they came from: `{id, name, description, url, kind, groups, parts,
 *   problems}` with `kind` `bundled`, `added` or `project`; and, for a part the project carries in another
 *   text than a catalogue has it, what the catalogue offers: `{id, name, from, saved, offered, source}` (the
 *   two versions, and the files to take)
 */
const buildLibrary = (bundled, bundledIndex, catalogues, definitions, locale = 'en') => {
    const catalogue = Object.assign({}, bundled);
    const sources = {};
    const categories = {};
    const updates = [];
    const take = (id, source, what, problems, from = null) => {
        if (bundled[id]) {
            problems.push(`${id}: the part of that name that comes with the editor is used`);
            return false;
        }
        if (catalogue[id]) {
            if (sources[id].yaml === source.yaml) return true;
            // The project goes on using its own copy; the catalogue's is offered, not taken.
            const other = from && projectParts.includes(id) && !updates.some(update => update.id === id) ?
                readPart(source, what) : null;
            if (other && other.part && other.part.id === id) {
                const offer = {yaml: source.yaml};
                if (source.art) offer.art = source.art;
                if (source.source) offer.source = source.source;
                updates.push({
                    id,
                    name: other.part.name,
                    from,
                    saved: catalogue[id].version,
                    offered: other.part.version,
                    source: offer
                });
            }
            return false;
        }
        const read = readPart(source, what);
        if (read.problem || read.part.id !== id) {
            problems.push(read.problem || `${what}: its id is "${read.part.id}"`);
            return false;
        }
        catalogue[id] = read.part;
        // Exactly what a project may carry for a part: the text of its files and where they came from.
        sources[id] = {yaml: source.yaml};
        if (source.art) sources[id].art = source.art;
        if (source.source) sources[id].source = source.source;
        return true;
    };

    // What the project carries is used as saved, before what a site offers today.
    const projectProblems = [];
    const projectParts = [];
    Object.keys(definitions || {}).forEach(id => {
        if (take(id, definitions[id], `${id} (saved in the project)`, projectProblems)) projectParts.push(id);
    });

    const ownIndex = localizeIndex(bundledIndex, locale);
    const collections = [{
        id: ownIndex.id,
        name: ownIndex.name,
        description: ownIndex.description,
        kind: 'bundled',
        groups: ownIndex.groups,
        parts: ownIndex.parts.map(entry => entry.id),
        problems: []
    }];
    const offered = new Set();
    for (const stored of catalogues) {
        // What was kept of a site's index has the fields `localizeIndex` reads.
        const added = localizeIndex(stored, locale);
        const problems = [...(added.problems || [])];
        const parts = added.parts
            .filter(entry => take(entry.id, entry, `${entry.id} (${added.name})`, problems, added.name))
            .map(entry => entry.id);
        parts.forEach(id => offered.add(id));
        Object.assign(categories, added.categories);
        collections.push({
            id: added.id,
            name: added.name,
            description: added.description,
            url: added.url,
            kind: 'added',
            groups: added.groups
                .map(group => Object.assign({}, group, {parts: group.parts.filter(id => parts.includes(id))}))
                .filter(group => group.parts.length),
            parts,
            problems
        });
    }
    const onlyInProject = projectParts.filter(id => !offered.has(id));
    if (onlyInProject.length || projectProblems.length) {
        collections.push({
            id: 'project',
            kind: 'project',
            groups: [],
            parts: onlyInProject,
            problems: projectProblems
        });
    }
    Object.keys(catalogue).forEach(id => {
        catalogue[id] = localizePart(catalogue[id], locale);
    });
    return {catalogue, sources, categories, collections, updates};
};

/**
 * Makes a project use the text a catalogue offers for a part it carries. Every placed part of that kind follows:
 * a wire to a pin the new text no longer has is left for the checker to report.
 * @param {object} diagram - the diagram
 * @param {{id: string, offered: string, source: object}} update - one of `buildLibrary`'s `updates`
 * @returns {object} the diagram with the part's definition exchanged
 */
const applyUpdate = (diagram, update) => Object.assign({}, diagram, {
    definitions: Object.assign({}, diagram.definitions, {[update.id]: update.source}),
    parts: diagram.parts.map(instance => (
        instance.part === update.id ? Object.assign({}, instance, {version: update.offered}) : instance
    ))
});

/**
 * Whether a part answers a search: every word typed is in its name, its description, its id or its category.
 * @param {object} part - a part definition
 * @param {string} categoryName - the name of its category as shown
 * @param {string} query - what was typed
 * @returns {boolean} true when it does, and for an empty search
 */
const partMatches = (part, categoryName, query) => {
    const text = [part.name, part.description, part.id, categoryName].join(' ').toLocaleLowerCase();
    return query.toLocaleLowerCase().split(/\s+/)
        .every(word => text.includes(word));
};

/**
 * Keeps a diagram's `definitions` to the parts it has placed that do not come with the editor.
 * @param {object} diagram - the diagram
 * @param {object} sources - the text of every part that is not bundled, by part id (`buildLibrary`)
 * @returns {object} the diagram, the same object when nothing had to change
 */
const syncDefinitions = (diagram, sources) => {
    const current = diagram.definitions || {};
    const wanted = {};
    for (const instance of diagram.parts) {
        const source = current[instance.part] || sources[instance.part];
        if (source) wanted[instance.part] = source;
    }
    const same = Object.keys(wanted).length === Object.keys(current).length &&
        Object.keys(wanted).every(id => wanted[id] === current[id]);
    if (same) return diagram;
    const synced = Object.assign({}, diagram, {definitions: wanted});
    if (!Object.keys(wanted).length) delete synced.definitions;
    return synced;
};

export {
    CATALOGUES_KEY, HIDDEN_KEY, applyUpdate, buildLibrary, fetchCatalogue, indexAddress, partMatches, syncDefinitions
};
