/**
 * OpenBlock / SpotPear: the block palette search (docs/design-palette-search.md).
 *
 * The flyout renders every category's blocks in one list, so with the full toolbox shown a snapshot of its top
 * blocks is the whole palette: each entry keeps the block's type, its text (fields and the defaults of its
 * shadows), its category name and its XML (defaults included). A query is matched word by word against text,
 * type and category; the matches become a toolbox with a single "Search" category that the workspace shows in
 * place of the full one until the query is cleared. Pure functions except `snapshotPalette`, which reads the
 * live flyout.
 */

const SEARCH_CATEGORY_ID = 'spotpearSearch';
const SEARCH_COLOUR = '#4C97FF';
const SEARCH_SECONDARY_COLOUR = '#3373CC';

/**
 * @param {string} text - anything
 * @returns {string} the text XML-escaped for an attribute
 */
const xmlEscape = text => String(text).replace(/[<>&'"]/g, c => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '\'': '&apos;', '"': '&quot;'
}[c]));

/**
 * The words of a query.
 * @param {string} query - what the user typed
 * @returns {Array<string>} lower-case words, empty for a blank query
 */
const queryWords = query => String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(word => word.length > 0);

/**
 * The text a block shows: its fields in order, and the fields of the blocks plugged into its inputs (the
 * shadows carry the palette defaults).
 * @param {object} block - a Blockly block
 * @returns {string} the words, space-separated
 */
const blockText = block => {
    const parts = [];
    const visit = (b, depth) => {
        if (!b || depth > 4 || !Array.isArray(b.inputList)) return;
        b.inputList.forEach(input => {
            (input.fieldRow || []).forEach(field => {
                const text = typeof field.getText === 'function' ? field.getText() : '';
                if (text) parts.push(String(text));
            });
            const target = input.connection && typeof input.connection.targetBlock === 'function' ?
                input.connection.targetBlock() : null;
            if (target) visit(target, depth + 1);
        });
    };
    visit(block, 0);
    return parts.join(' ')
        .replace(/\s+/g, ' ')
        .trim();
};

/**
 * The category name of every block of a toolbox, in flyout order (labels, buttons and separators skipped).
 * @param {object} ScratchBlocks - scratch-blocks
 * @param {string} toolboxXML - the full toolbox
 * @returns {Array<{type: string, category: string}>} one entry per block element, in order
 */
const toolboxBlockCategories = (ScratchBlocks, toolboxXML) => {
    const out = [];
    let dom;
    try {
        dom = ScratchBlocks.Xml.textToDom(toolboxXML);
    } catch (e) {
        return out;
    }
    Array.from(dom.children).forEach(category => {
        if (category.tagName.toLowerCase() !== 'category') return;
        const name = category.getAttribute('name') || '';
        Array.from(category.children).forEach(child => {
            if (child.tagName.toLowerCase() === 'block') {
                out.push({type: child.getAttribute('type') || '', category: name});
            }
        });
    });
    return out;
};

/**
 * Strips the attributes a flyout block carries that a toolbox entry must not (ids, positions).
 * @param {Element} dom - a block element
 * @returns {Element} the same element
 */
const cleanBlockDom = dom => {
    dom.removeAttribute('id');
    dom.removeAttribute('x');
    dom.removeAttribute('y');
    Array.from(dom.getElementsByTagName('*')).forEach(el => el.removeAttribute('id'));
    return dom;
};

/**
 * A snapshot of the palette from the live flyout, which must be showing the full toolbox.
 * @param {object} ScratchBlocks - scratch-blocks
 * @param {object} workspace - the main workspace (its flyout holds the palette)
 * @param {string} toolboxXML - the full toolbox, for the category names
 * @returns {Array<{type: string, text: string, category: string, xml: string}>} the palette entries
 */
const snapshotPalette = (ScratchBlocks, workspace, toolboxXML) => {
    const flyout = workspace && typeof workspace.getFlyout === 'function' ? workspace.getFlyout() : null;
    const flyoutWorkspace = flyout && typeof flyout.getWorkspace === 'function' ? flyout.getWorkspace() : null;
    if (!flyoutWorkspace) return [];
    const blocks = flyoutWorkspace.getTopBlocks(true).filter(block => !block.isShadow());
    const categories = toolboxBlockCategories(ScratchBlocks, toolboxXML);
    let cursor = 0;
    return blocks.map(block => {
        // The toolbox's block elements and the flyout's blocks come in the same order; walk both by type.
        let category = '';
        for (let i = cursor; i < categories.length; i++) {
            if (categories[i].type === block.type) {
                category = categories[i].category;
                cursor = i + 1;
                break;
            }
        }
        const dom = cleanBlockDom(ScratchBlocks.Xml.blockToDom(block));
        return {type: block.type, text: blockText(block), category, xml: ScratchBlocks.Xml.domToText(dom)};
    });
};

/**
 * Whether a palette entry matches every word of a query.
 * @param {{type: string, text: string, category: string}} entry - a palette entry
 * @param {Array<string>} words - from `queryWords`
 * @returns {boolean} true when every word occurs in the text, the type or the category
 */
const entryMatches = (entry, words) => {
    const haystack = `${entry.text} ${entry.type} ${entry.category}`.toLowerCase();
    return words.every(word => haystack.includes(word));
};

/**
 * The entries matching a query, in palette order.
 * @param {Array<object>} entries - from `snapshotPalette`
 * @param {string} query - what the user typed
 * @returns {Array<object>} the matches (every entry for a blank query)
 */
const matchEntries = (entries, query) => {
    const words = queryWords(query);
    if (!words.length) return entries.slice();
    return entries.filter(entry => entryMatches(entry, words));
};

/**
 * The toolbox shown while a query is set: one category with the matching blocks, or a label when none match.
 * @param {Array<object>} entries - from `snapshotPalette`
 * @param {string} query - what the user typed
 * @param {object} [texts] - `title` (the category name) and `empty` (the label when nothing matches)
 * @returns {{xml: string, count: number}} the toolbox XML and how many blocks it holds
 */
const searchToolboxXML = (entries, query, texts = {}) => {
    const matches = matchEntries(entries, query);
    const title = texts.title || 'Search';
    const empty = texts.empty || `No blocks match "${query}"`;
    const body = matches.length ?
        matches.map(entry => entry.xml).join('<sep gap="36"/>') :
        `<label text="${xmlEscape(empty)}"></label>`;
    const xml = `<xml style="display: none">` +
        `<category name="${xmlEscape(title)}" toolboxitemid="${SEARCH_CATEGORY_ID}" ` +
        `colour="${SEARCH_COLOUR}" secondaryColour="${SEARCH_SECONDARY_COLOUR}">${body}</category></xml>`;
    return {xml, count: matches.length};
};

export {
    SEARCH_CATEGORY_ID,
    blockText,
    cleanBlockDom,
    entryMatches,
    matchEntries,
    queryWords,
    searchToolboxXML,
    snapshotPalette,
    toolboxBlockCategories
};
