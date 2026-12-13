/**
 * OpenBlock / SpotPear: sizes of the hardware panel (code editor + console) that the user can drag.
 *
 * The panel replaces the stage in upload mode. Its width and the console's height are remembered in
 * localStorage; everything here is pure so the drag maths is unit-testable.
 */

const STORAGE_KEY = 'spotpear.hardwareLayout';

/** Smallest widths/heights that still leave the editor and console usable. */
const LIMITS = {
    minPanelWidth: 280,
    minWorkspaceWidth: 420, // blocks workspace to the left of the panel
    minConsoleHeight: 60,
    minEditorHeight: 120
};

/**
 * @param {number} value - a size in px
 * @param {number} min - lower bound
 * @param {number} max - upper bound
 * @returns {number} value clamped to [min, max]
 */
const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * The panel width after dragging its left edge.
 * @param {number} startWidth - width when the drag started
 * @param {number} deltaX - pointer movement since the drag started (positive = to the right)
 * @param {number} windowWidth - available width (the browser window)
 * @returns {number} the new width, clamped so both the panel and the workspace stay usable
 */
const resizePanel = (startWidth, deltaX, windowWidth) =>
    // Dragging the left edge to the right makes the panel narrower.
    clamp(startWidth - deltaX, LIMITS.minPanelWidth, windowWidth - LIMITS.minWorkspaceWidth);

/**
 * The console height after dragging the divider above it.
 * @param {number} startHeight - height when the drag started
 * @param {number} deltaY - pointer movement since the drag started (positive = down)
 * @param {number} panelHeight - the hardware panel's height
 * @returns {number} the new height, clamped so both the editor and the console stay usable
 */
const resizeConsole = (startHeight, deltaY, panelHeight) =>
    // Dragging the divider down makes the console shorter.
    clamp(startHeight - deltaY, LIMITS.minConsoleHeight, panelHeight - LIMITS.minEditorHeight);

/**
 * @param {Storage} [storage] - localStorage (omitted or throwing → defaults)
 * @returns {{panelWidth: ?number, consoleHeight: ?number}} the saved sizes, null where nothing is saved
 */
const loadLayout = storage => {
    try {
        const raw = storage && storage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return {
            panelWidth: Number.isFinite(parsed.panelWidth) ? parsed.panelWidth : null,
            consoleHeight: Number.isFinite(parsed.consoleHeight) ? parsed.consoleHeight : null
        };
    } catch (e) {
        return {panelWidth: null, consoleHeight: null};
    }
};

/**
 * @param {Storage} [storage] - localStorage
 * @param {{panelWidth: ?number, consoleHeight: ?number}} layout - the sizes to remember
 */
const saveLayout = (storage, layout) => {
    try {
        if (storage) storage.setItem(STORAGE_KEY, JSON.stringify(layout));
    } catch (e) {
        // Private mode or quota: the layout just does not persist.
    }
};

export {
    STORAGE_KEY,
    LIMITS,
    clamp,
    resizePanel,
    resizeConsole,
    loadLayout,
    saveLayout
};
