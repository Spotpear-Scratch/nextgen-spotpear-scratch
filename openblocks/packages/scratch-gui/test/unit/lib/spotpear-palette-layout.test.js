const {
    COLUMN,
    CSS_VARS,
    categoryColumnWidth,
    fitCategoryColumn,
    followPaletteWidth,
    installPaletteOffset,
    measureLabels,
    paletteBarHeight,
    paletteBarWidth
} = require('../../../src/lib/spotpear-palette-layout');

describe('the category column', () => {
    test('fits the widest name with padding, never under 60 px nor over the ceiling', () => {
        expect(categoryColumnWidth([30, 42.4, 38])).toBe(COLUMN.min); // 42.4 + 10 = 53, under the floor
        expect(categoryColumnWidth([64.2])).toBe(75);
        expect(categoryColumnWidth([300])).toBe(COLUMN.max);
        expect(categoryColumnWidth([])).toBe(COLUMN.min);
    });
    test('measureLabels uses the label text without the badge and the label font', () => {
        const label = document.createElement('div');
        label.className = 'blocklyToolboxCategoryLabel';
        label.textContent = 'Sound files';
        const badge = document.createElement('span');
        badge.className = 'spotpear-category-badge';
        badge.textContent = '?';
        label.appendChild(badge);
        const fonts = [];
        const context = {
            measureText: text => ({width: text.length * 5}),
            set font (value) {
                fonts.push(value);
            }
        };
        expect(measureLabels([label], context)).toEqual([55]);
        expect(fonts).toHaveLength(1);
        expect(measureLabels([], context)).toEqual([]);
    });
    test('fitCategoryColumn sets the custom property and the width on the toolbox div and resizes once', () => {
        const div = document.createElement('div');
        div.innerHTML = '<div class="blocklyToolboxCategoryLabel">Events</div><div class="blocklyToolboxCategoryLabel">Microphone</div>';
        const resizes = [];
        const workspace = {getToolbox: () => ({HtmlDiv: div})};
        const ScratchBlocks = {svgResize: ws => resizes.push(ws)};
        const panel = document.createElement('div');
        const wrapper = panel.appendChild(document.createElement('div'));
        const width = fitCategoryColumn(ScratchBlocks, workspace, wrapper);
        expect(width).toBeGreaterThanOrEqual(COLUMN.min);
        expect(div.style.width).toBe(`${width}px`);
        expect(div.style.getPropertyValue(CSS_VARS.categoryWidth)).toBe(`${width}px`);
        expect(wrapper.style.getPropertyValue(CSS_VARS.categoryWidth)).toBe(`${width}px`);
        expect(panel.style.getPropertyValue(CSS_VARS.categoryWidth)).toBe(`${width}px`);
        expect(resizes).toEqual([workspace]);
        fitCategoryColumn(ScratchBlocks, workspace);
        expect(resizes).toHaveLength(1); // unchanged: no second resize
        expect(fitCategoryColumn(ScratchBlocks, {getToolbox: () => null})).toBeNull();
    });
});

describe('the bar', () => {
    test('paletteBarWidth and paletteBarHeight', () => {
        expect(paletteBarWidth(84, 250.4)).toBe(334);
        expect(paletteBarWidth(-1, 0)).toBe(0);
        expect(paletteBarHeight(16)).toBe(36);
        expect(paletteBarHeight(20, 2)).toBe(40);
    });
    test('installPaletteOffset pushes the flyout down after Blockly positions it, once per flyout', () => {
        const calls = [];
        const flyout = {
            height_: 900,
            isVisible: () => true,
            getWidth: () => 250,
            getX: () => 84,
            getY: () => 0,
            position () {
                calls.push('blockly');
            },
            positionAt_ (width, height, x, y) {
                calls.push(['at', width, height, x, y]);
            }
        };
        expect(installPaletteOffset(flyout, 36)).toBe(true);
        expect(installPaletteOffset(flyout, 36)).toBe(false);
        flyout.position();
        expect(calls).toEqual(['blockly', ['at', 250, 864, 84, 36]]);
        expect(flyout.height_).toBe(864);
        expect(installPaletteOffset(null, 36)).toBe(false);
    });
    test('followPaletteWidth writes the palette width onto the container', () => {
        const container = document.createElement('div');
        const workspace = {
            getToolbox: () => ({getWidth: () => 84, HtmlDiv: document.createElement('div')}),
            getFlyout: () => ({getWidth: () => 250}),
            getInjectionDiv: () => document.createElement('div')
        };
        const stop = followPaletteWidth(workspace, container);
        expect(container.style.getPropertyValue(CSS_VARS.paletteWidth)).toBe('334px');
        stop();
    });
});
