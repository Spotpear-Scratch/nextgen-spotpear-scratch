import {LIMITS, resizePanel, resizeConsole, loadLayout, saveLayout, STORAGE_KEY} from '../../../src/lib/hardware-layout';

describe('hardware panel layout maths', () => {
    test('dragging the panel edge left widens it, right narrows it, within limits', () => {
        expect(resizePanel(482, -100, 1400)).toBe(582);
        expect(resizePanel(482, 100, 1400)).toBe(382);
        expect(resizePanel(482, 5000, 1400)).toBe(LIMITS.minPanelWidth);
        expect(resizePanel(482, -5000, 1400)).toBe(1400 - LIMITS.minWorkspaceWidth);
    });

    test('dragging the console divider up grows the console, within limits', () => {
        expect(resizeConsole(260, -40, 800)).toBe(300);
        expect(resizeConsole(260, 40, 800)).toBe(220);
        expect(resizeConsole(260, 5000, 800)).toBe(LIMITS.minConsoleHeight);
        expect(resizeConsole(260, -5000, 800)).toBe(800 - LIMITS.minEditorHeight);
    });

    test('layout persists through storage and tolerates garbage', () => {
        const store = new Map();
        const storage = {getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v)};
        expect(loadLayout(storage)).toEqual({panelWidth: null, consoleHeight: null});
        saveLayout(storage, {panelWidth: 600, consoleHeight: 200});
        expect(JSON.parse(store.get(STORAGE_KEY))).toEqual({panelWidth: 600, consoleHeight: 200});
        expect(loadLayout(storage)).toEqual({panelWidth: 600, consoleHeight: 200});
        store.set(STORAGE_KEY, '{not json');
        expect(loadLayout(storage)).toEqual({panelWidth: null, consoleHeight: null});
        expect(loadLayout(null)).toEqual({panelWidth: null, consoleHeight: null});
        const throwing = {
            setItem: () => {
                throw new Error('quota');
            }
        };
        expect(() => saveLayout(throwing, {})).not.toThrow();
    });
});
