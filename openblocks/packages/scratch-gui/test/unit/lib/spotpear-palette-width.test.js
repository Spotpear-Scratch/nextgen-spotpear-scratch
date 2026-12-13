import {
    LIMITS, STORAGE_KEY, getPaletteMinWidth, installPaletteMinWidth, loadPaletteWidth, reflowPalette,
    resizePalette, savePaletteWidth, setPaletteMinWidth
} from '../../../src/lib/spotpear-palette-width';

describe('palette width maths and storage', () => {
    test('dragging the right edge right widens the palette, within limits', () => {
        expect(resizePalette(250, 100, 1200)).toBe(350);
        expect(resizePalette(250, -100, 1200)).toBe(150);
        expect(resizePalette(250, -5000, 1200)).toBe(LIMITS.minPaletteWidth);
        expect(resizePalette(250, 5000, 1200)).toBe(1200 - LIMITS.minWorkspaceWidth);
    });
    test('the minimum width is a positive rounded number or null', () => {
        setPaletteMinWidth(310.4);
        expect(getPaletteMinWidth()).toBe(310);
        setPaletteMinWidth(null);
        expect(getPaletteMinWidth()).toBeNull();
        setPaletteMinWidth(-5);
        expect(getPaletteMinWidth()).toBeNull();
    });
    test('storage round trip tolerates garbage, absence and throwing', () => {
        const store = new Map();
        const storage = {
            getItem: k => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, v),
            removeItem: k => store.delete(k)
        };
        expect(loadPaletteWidth(storage)).toBeNull();
        savePaletteWidth(storage, 333.7);
        expect(store.get(STORAGE_KEY)).toBe('334');
        expect(loadPaletteWidth(storage)).toBe(334);
        savePaletteWidth(storage, null);
        expect(loadPaletteWidth(storage)).toBeNull();
        store.set(STORAGE_KEY, 'wide');
        expect(loadPaletteWidth(storage)).toBeNull();
        expect(loadPaletteWidth(null)).toBeNull();
        const throwing = {
            setItem: () => {
                throw new Error('quota');
            }
        };
        expect(() => savePaletteWidth(throwing, 300)).not.toThrow();
    });
});

describe('installPaletteMinWidth', () => {
    const fakeBlocks = () => {
        const calls = [];
        class VerticalFlyout {
            constructor () {
                this.width_ = 0;
                this.targetWorkspace = {};
            }
            reflowInternal_ () {
                this.width_ = 250; // Blockly fitted the widest block
                calls.push('reflow');
            }
            position () {
                calls.push('position');
            }
            getWidth () {
                return this.width_;
            }
        }
        return {ScratchBlocks: {VerticalFlyout, svgResize: () => calls.push('svgResize')}, calls};
    };
    test('wraps the reflow once and raises the width to the minimum', () => {
        const {ScratchBlocks, calls} = fakeBlocks();
        expect(installPaletteMinWidth(ScratchBlocks)).toBe(true);
        expect(installPaletteMinWidth(ScratchBlocks)).toBe(false);
        const flyout = new ScratchBlocks.VerticalFlyout();
        setPaletteMinWidth(null);
        flyout.reflowInternal_();
        expect(flyout.width_).toBe(250);
        expect(calls).toEqual(['reflow']);
        setPaletteMinWidth(400);
        flyout.reflowInternal_();
        expect(flyout.width_).toBe(400);
        expect(calls).toEqual(['reflow', 'reflow', 'position', 'svgResize']);
        setPaletteMinWidth(200); // narrower than the widest block: Blockly's width stands
        flyout.reflowInternal_();
        expect(flyout.width_).toBe(250);
        setPaletteMinWidth(null);
    });
    test('a flyout instance with its own reflow is wrapped on the instance', () => {
        const {ScratchBlocks} = fakeBlocks();
        const flyout = new ScratchBlocks.VerticalFlyout();
        flyout.reflowInternal_ = function () {
            this.width_ = 260; // a continuous flyout's own reflow
        };
        expect(installPaletteMinWidth(ScratchBlocks)).toBe(true); // a prototype install first...
        expect(installPaletteMinWidth(ScratchBlocks, flyout)).toBe(true); // ...does not stop the instance one
        expect(installPaletteMinWidth(ScratchBlocks, flyout)).toBe(false);
        setPaletteMinWidth(390);
        flyout.reflowInternal_();
        expect(flyout.width_).toBe(390);
        flyout.width_ = 260; // a class that reports a width of its own still answers the minimum
        expect(flyout.getWidth()).toBe(390);
        setPaletteMinWidth(null);
        flyout.reflowInternal_();
        expect(flyout.width_).toBe(260);
    });
    test('reflowPalette runs the flyout reflow and resizes the workspace; no flyout is fine', () => {
        const calls = [];
        const workspace = {getFlyout: () => ({reflow: () => calls.push('reflow')})};
        reflowPalette({svgResize: () => calls.push('svgResize')}, workspace);
        expect(calls).toEqual(['reflow', 'svgResize']);
        expect(() => reflowPalette({}, {getFlyout: () => null})).not.toThrow();
        expect(() => reflowPalette({}, null)).not.toThrow();
        expect(installPaletteMinWidth({})).toBe(false);
    });
});
