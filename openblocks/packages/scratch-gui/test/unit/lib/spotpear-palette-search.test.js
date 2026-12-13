/**
 * OpenBlock / SpotPear: the block palette search (docs/design-palette-search.md), pure parts.
 */
import {
    blockText,
    entryMatches,
    matchEntries,
    queryWords,
    searchToolboxXML,
    snapshotPalette,
    toolboxBlockCategories
} from '../../../src/lib/spotpear-palette-search';

const field = text => ({getText: () => text});
const input = (fields, target = null) => ({fieldRow: fields, connection: target ? {targetBlock: () => target} : null});
const block = (type, inputs, shadow = false) => ({type, inputList: inputs, isShadow: () => shadow});

const ENTRIES = [
    {type: 'spotpear_display_drawPixel', text: 'draw pixel x: 10 y: 10 in', category: 'Display', xml: '<block type="spotpear_display_drawPixel"/>'},
    {type: 'spotpear_display_drawLine', text: 'draw line from x: 10 y: 10 to x: 50 y: 50', category: 'Display', xml: '<block type="spotpear_display_drawLine"/>'},
    {type: 'motion_movesteps', text: 'move 10 steps', category: 'Motion', xml: '<block type="motion_movesteps"/>'},
    {type: 'spotpear_sound_playTone', text: 'play tone 440 Hz for 200 ms', category: 'Sound', xml: '<block type="spotpear_sound_playTone"/>'}
];

describe('queryWords and matching', () => {
    test('a query is split into lower-case words; blank queries have none', () => {
        expect(queryWords('  Draw  PIXEL ')).toEqual(['draw', 'pixel']);
        expect(queryWords('')).toEqual([]);
        expect(queryWords(null)).toEqual([]);
    });
    test('every word must occur in the text, the type or the category', () => {
        expect(entryMatches(ENTRIES[0], ['pixel'])).toBe(true);
        expect(entryMatches(ENTRIES[0], ['draw', 'pix'])).toBe(true);
        expect(entryMatches(ENTRIES[0], ['display'])).toBe(true); // the category
        expect(entryMatches(ENTRIES[0], ['drawpixel'])).toBe(true); // the type
        expect(entryMatches(ENTRIES[0], ['pixel', 'line'])).toBe(false);
    });
    test('matchEntries keeps palette order and returns everything for a blank query', () => {
        expect(matchEntries(ENTRIES, 'draw').map(e => e.type)).toEqual(['spotpear_display_drawPixel', 'spotpear_display_drawLine']);
        expect(matchEntries(ENTRIES, '10').map(e => e.type)).toEqual(['spotpear_display_drawPixel', 'spotpear_display_drawLine', 'motion_movesteps']);
        expect(matchEntries(ENTRIES, '   ')).toHaveLength(4);
        expect(matchEntries(ENTRIES, 'nothing here')).toEqual([]);
    });
});

describe('blockText', () => {
    test('joins the fields of the block and of the blocks plugged into its inputs (the shadows)', () => {
        const shadow = block('math_number', [input([field('10')])], true);
        const b = block('spotpear_display_drawPixel', [input([field('draw pixel x:')], shadow), input([field('y:')], shadow), input([field('in')])]);
        expect(blockText(b)).toBe('draw pixel x: 10 y: 10 in');
    });
    test('tolerates blocks without inputs or fields without text', () => {
        expect(blockText({type: 'x'})).toBe('');
        expect(blockText(block('x', [input([{}, field('')])]))).toBe('');
    });
});

describe('searchToolboxXML', () => {
    test('one Search category with the matching blocks, separated, and the count', () => {
        const {xml, count} = searchToolboxXML(ENTRIES, 'draw');
        expect(count).toBe(2);
        expect(xml).toContain('<category name="Search" toolboxitemid="spotpearSearch"');
        expect(xml).toContain('<block type="spotpear_display_drawPixel"/><sep gap="36"/><block type="spotpear_display_drawLine"/>');
        expect(xml).not.toContain('motion_movesteps');
    });
    test('a label instead of blocks when nothing matches, with the query escaped', () => {
        const {xml, count} = searchToolboxXML(ENTRIES, 'a<b', {empty: 'No blocks match "a<b"'});
        expect(count).toBe(0);
        expect(xml).toContain('<label text="No blocks match &quot;a&lt;b&quot;"></label>');
    });
});

describe('the toolbox and the flyout', () => {
    const ScratchBlocks = {
        Xml: {
            textToDom: text => new DOMParser().parseFromString(text, 'text/xml').documentElement,
            blockToDom: b => {
                const el = document.createElementNS('http://www.w3.org/1999/xhtml', 'block');
                el.setAttribute('type', b.type);
                el.setAttribute('id', 'flyout-id');
                el.setAttribute('x', '5');
                return el;
            },
            domToText: el => el.outerHTML
        }
    };
    const toolbox = '<xml><category name="Display"><block type="a"/><sep gap="36"/><block type="b"/></category>' +
        '<category name="Sound"><label text="hi"/><block type="c"/></category></xml>';
    test('toolboxBlockCategories lists the block elements with their category, in order', () => {
        expect(toolboxBlockCategories(ScratchBlocks, toolbox)).toEqual([
            {type: 'a', category: 'Display'}, {type: 'b', category: 'Display'}, {type: 'c', category: 'Sound'}
        ]);
        expect(toolboxBlockCategories(ScratchBlocks, '<nonsense')).toEqual([]);
    });
    test('snapshotPalette reads the flyout blocks, names their categories and drops flyout ids', () => {
        const blocks = [block('a', [input([field('A')])]), block('sh', [], true), block('c', [input([field('C')])])];
        const workspace = {getFlyout: () => ({getWorkspace: () => ({getTopBlocks: () => blocks})})};
        const entries = snapshotPalette(ScratchBlocks, workspace, toolbox);
        expect(entries.map(e => [e.type, e.text, e.category])).toEqual([['a', 'A', 'Display'], ['c', 'C', 'Sound']]);
        expect(entries[0].xml).toBe('<block type="a"></block>');
        expect(snapshotPalette(ScratchBlocks, {}, toolbox)).toEqual([]);
    });
});
