/**
 * OpenBlock / SpotPear: the palette's layout around the search bar (docs/design-palette-search.md, decisions
 * 6-8): the category column fits its widest name, the column and the flyout start below the search bar while the
 * workspace keeps the whole height (the bar covers the palette only, the watermark keeps its corner), and the
 * bar follows the palette's width. Everything here is pure except the `install…` and `fit…` functions, which
 * touch Blockly's DOM.
 */

/** The category column: Scratch's 60 px floor, a ceiling so a long pack name cannot eat the palette. */
const COLUMN = {
    min: 60,
    max: 96,
    /** Room either side of the widest name (the label has 3 px padding a side). */
    padding: 10
};

/** Blockly's flyout SVG and the toolbox column, as CSS custom properties read by blocks.css and the bar. */
const CSS_VARS = {
    categoryWidth: '--spotpear-category-width',
    paletteWidth: '--spotpear-palette-width'
};

/**
 * The column width for a set of category name widths.
 * @param {Array<number>} widths - the measured width of every category name, in px
 * @param {{min: number, max: number, padding: number}} [limits] - COLUMN by default
 * @returns {number} the column width in whole px, never under `min` nor over `max`
 */
const categoryColumnWidth = (widths, limits = COLUMN) => {
    const widest = widths.reduce((max, width) => (width > max ? width : max), 0);
    return Math.max(limits.min, Math.min(limits.max, Math.ceil(widest + limits.padding)));
};

/**
 * The search bar's width: the column plus the flyout.
 * @param {number} columnWidth - the category column, px
 * @param {number} flyoutWidth - the flyout, px
 * @returns {number} px
 */
const paletteBarWidth = (columnWidth, flyoutWidth) => Math.max(0, Math.round(columnWidth + flyoutWidth));

/**
 * The bar's height in px from its CSS height in rem (2.25rem in spotpear-palette-search.css).
 * @param {number} rootFontSize - the document's font size in px
 * @param {number} [rem] - the bar's height in rem
 * @returns {number} px
 */
const paletteBarHeight = (rootFontSize, rem = 2.25) => Math.round(rootFontSize * rem);

/**
 * Measure category names with the label's own font (a canvas, so nothing reflows).
 * @param {Array<HTMLElement>} labels - the `.blocklyToolboxCategoryLabel` elements
 * @param {CanvasRenderingContext2D} [context] - test hook; a canvas context otherwise
 * @returns {Array<number>} widths in px
 */
const measureLabels = (labels, context = null) => {
    const ctx = context || (typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d'));
    if (!ctx) return [];
    return labels.map(label => {
        // The badge lives in the category bubble now; the label's own text nodes are the name.
        const name = Array.from(label.childNodes)
            .filter(node => node.nodeType === 3)
            .map(node => node.textContent)
            .join('')
            .trim();
        const style = typeof window === 'undefined' ? null : window.getComputedStyle(label);
        ctx.font = style && style.font ? style.font : '0.65rem "Helvetica Neue", Helvetica, sans-serif';
        return ctx.measureText(name).width;
    });
};

/**
 * Fit the category column to its widest name and let Blockly lay the flyout and workspace out again.
 * @param {object} ScratchBlocks - the scratch-blocks module (`svgResize`)
 * @param {object} workspace - the main workspace
 * @param {?HTMLElement} [container] - the blocks wrapper; the custom property goes there and on its parent (the
 * tab panel), where the extension button below the column lives
 * @returns {?number} the width set, null without a toolbox
 */
const fitCategoryColumn = (ScratchBlocks, workspace, container = null) => {
    const toolbox = workspace && typeof workspace.getToolbox === 'function' ? workspace.getToolbox() : null;
    const div = toolbox && (toolbox.HtmlDiv || (toolbox.getContainer && toolbox.getContainer()));
    if (!div) return null;
    const labels = Array.from(div.querySelectorAll('.blocklyToolboxCategoryLabel'));
    const width = categoryColumnWidth(measureLabels(labels));
    if (div.style.getPropertyValue(CSS_VARS.categoryWidth) !== `${width}px`) {
        div.style.setProperty(CSS_VARS.categoryWidth, `${width}px`);
        div.style.width = `${width}px`;
        [container, container && container.parentElement].forEach(element => {
            if (element) element.style.setProperty(CSS_VARS.categoryWidth, `${width}px`);
        });
        if (ScratchBlocks && ScratchBlocks.svgResize) ScratchBlocks.svgResize(workspace);
    }
    return width;
};

/**
 * Push a flyout down by the bar's height and shorten it as much, after Blockly's own positioning. Idempotent
 * per flyout; the wrap is on the instance because scratch-blocks' continuous flyout overrides `position`.
 * @param {object} flyout - `workspace.getFlyout()`
 * @param {number} offset - px
 * @returns {boolean} true when installed now
 */
const installPaletteOffset = (flyout, offset) => {
    if (!flyout || typeof flyout.position !== 'function' || typeof flyout.positionAt_ !== 'function' ||
        Object.prototype.hasOwnProperty.call(flyout, 'spotpearPaletteOffset')) return false;
    const original = flyout.position;
    flyout.position = function () {
        original.call(this);
        this.height_ -= offset;
        this.positionAt_(this.getWidth(), this.height_, this.getX(), this.getY() + offset);
    };
    flyout.spotpearPaletteOffset = offset;
    return true;
};

/**
 * Keep the search bar as wide as the palette: the column plus the flyout, as a CSS custom property on the
 * blocks container (the bar's parent), refreshed whenever the flyout or the column changes size.
 * @param {object} workspace - the main workspace
 * @param {HTMLElement} container - the element carrying the bar and the injection div
 * @returns {function} stop following
 */
const followPaletteWidth = (workspace, container) => {
    const toolbox = workspace && typeof workspace.getToolbox === 'function' ? workspace.getToolbox() : null;
    const flyout = workspace && typeof workspace.getFlyout === 'function' ? workspace.getFlyout() : null;
    const apply = () => {
        const column = toolbox && toolbox.getWidth ? toolbox.getWidth() : COLUMN.min;
        const width = paletteBarWidth(column, flyout && flyout.getWidth ? flyout.getWidth() : 0);
        if (container && width > 0) container.style.setProperty(CSS_VARS.paletteWidth, `${width}px`);
    };
    apply();
    const div = workspace && workspace.getInjectionDiv && workspace.getInjectionDiv();
    const svg = div && div.querySelector('.blocklyFlyout');
    const toolboxDiv = toolbox && (toolbox.HtmlDiv || (toolbox.getContainer && toolbox.getContainer()));
    if (typeof ResizeObserver !== 'function' || !svg) return () => {};
    const observer = new ResizeObserver(apply);
    observer.observe(svg);
    if (toolboxDiv) observer.observe(toolboxDiv);
    return () => observer.disconnect();
};

export {
    COLUMN,
    CSS_VARS,
    categoryColumnWidth,
    fitCategoryColumn,
    followPaletteWidth,
    installPaletteOffset,
    measureLabels,
    paletteBarHeight,
    paletteBarWidth
};
