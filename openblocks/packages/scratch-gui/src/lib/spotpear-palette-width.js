/**
 * OpenBlock / SpotPear: a user-set width for the block palette (the flyout next to the categories).
 *
 * The flyout sizes itself to the widest block it holds, but it measures before badges and dropdown
 * shadows have rendered, so long engine blocks ("PDM output #1 on IO1 CLK none") are sometimes clipped.
 * A drag handle on the flyout's right edge sets a minimum width the flyout never goes under; it is
 * remembered in localStorage next to the hardware panel's sizes. Everything here is pure except
 * `installPaletteMinWidth`, which wraps the flyout's reflow once.
 */

const STORAGE_KEY = 'spotpear.paletteWidth';

/** Smallest palette and the workspace room that must remain to its right. */
const LIMITS = {
    minPaletteWidth: 120,
    minWorkspaceWidth: 300
};

let paletteMinWidth = null;

/**
 * @param {number} value - a size in px
 * @param {number} min - lower bound
 * @param {number} max - upper bound
 * @returns {number} value clamped to [min, max]
 */
const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * The palette width after dragging its right edge.
 * @param {number} startWidth - width when the drag started
 * @param {number} deltaX - pointer movement since the drag started (positive = to the right)
 * @param {number} availableWidth - width of the blocks area (toolbox + flyout + workspace)
 * @returns {number} the new width, clamped so the palette and the workspace stay usable
 */
const resizePalette = (startWidth, deltaX, availableWidth) =>
    clamp(startWidth + deltaX, LIMITS.minPaletteWidth, availableWidth - LIMITS.minWorkspaceWidth);

/**
 * @returns {?number} the width the flyout must not go under, null for the automatic width
 */
const getPaletteMinWidth = () => paletteMinWidth;

/**
 * @param {?number} width - the width the flyout must not go under, null for the automatic width
 */
const setPaletteMinWidth = width => {
    paletteMinWidth = Number.isFinite(width) && width > 0 ? Math.round(width) : null;
};

/**
 * @param {Storage} [storage] - localStorage (omitted or throwing → null)
 * @returns {?number} the saved width, null when nothing usable is saved
 */
const loadPaletteWidth = storage => {
    try {
        const raw = storage && storage.getItem(STORAGE_KEY);
        const value = typeof raw === 'string' ? Number(raw) : NaN;
        return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
    } catch (e) {
        return null;
    }
};

/**
 * @param {Storage} [storage] - localStorage (omitted or throwing → ignored)
 * @param {?number} width - the width to remember, null to forget it
 */
const savePaletteWidth = (storage, width) => {
    try {
        if (!storage) return;
        if (width === null) storage.removeItem(STORAGE_KEY);
        else storage.setItem(STORAGE_KEY, String(Math.round(width)));
    } catch (e) {
        // storage full or disabled: the width lives for the session
    }
};

/**
 * Make a flyout respect `getPaletteMinWidth()`: after Blockly's own reflow (which fits the widest block)
 * the width is raised to the minimum and the flyout repositioned. With a flyout instance the wrap goes on
 * that object (scratch-blocks' continuous flyout has its own `reflowInternal_`, so a wrap on the
 * `VerticalFlyout` prototype would be bypassed); without one, on the `VerticalFlyout` prototype. Idempotent.
 * @param {object} ScratchBlocks - the scratch-blocks module (`VerticalFlyout`, `svgResize`)
 * @param {object} [flyout] - the workspace's flyout (`workspace.getFlyout()`)
 * @returns {boolean} true when installed now, false when already installed or there is nothing to wrap
 */
const installPaletteMinWidth = (ScratchBlocks, flyout = null) => {
    const target = flyout || (ScratchBlocks && ScratchBlocks.VerticalFlyout && ScratchBlocks.VerticalFlyout.prototype);
    // An own-property check: a prototype install must not stop an instance install (the instance inherits the flag).
    const installed = target && Object.prototype.hasOwnProperty.call(target, 'spotpearPaletteMinWidth');
    if (!target || installed) return false;
    if (typeof target.reflowInternal_ !== 'function' || typeof target.getWidth !== 'function') return false;
    const original = target.reflowInternal_;
    const originalGetWidth = target.getWidth;
    // scratch-blocks' continuous flyout reports its width through getWidth(), not the width_ field: the
    // SVG, the toolbox metrics and the workspace offset all read it, so the minimum applies there.
    target.getWidth = function () {
        const width = originalGetWidth.call(this);
        const min = getPaletteMinWidth();
        return min && width < min ? min : width;
    };
    target.reflowInternal_ = function () {
        original.call(this);
        const min = getPaletteMinWidth();
        if (min && this.width_ < min) {
            this.width_ = min;
            this.position();
            const resize = ScratchBlocks && ScratchBlocks.svgResize;
            if (this.targetWorkspace && resize) resize(this.targetWorkspace);
        }
    };
    target.spotpearPaletteMinWidth = true;
    return true;
};

/**
 * Re-run the flyout's reflow so a new minimum width takes effect now.
 * @param {object} ScratchBlocks - the scratch-blocks module
 * @param {object} workspace - the main workspace
 */
const reflowPalette = (ScratchBlocks, workspace) => {
    const flyout = workspace && workspace.getFlyout && workspace.getFlyout();
    if (!flyout) return;
    if (flyout.reflow) flyout.reflow();
    else if (flyout.reflowInternal_) flyout.reflowInternal_();
    if (ScratchBlocks && ScratchBlocks.svgResize) ScratchBlocks.svgResize(workspace);
};

export {
    LIMITS,
    STORAGE_KEY,
    getPaletteMinWidth,
    installPaletteMinWidth,
    loadPaletteWidth,
    reflowPalette,
    resizePalette,
    savePaletteWidth,
    setPaletteMinWidth
};
