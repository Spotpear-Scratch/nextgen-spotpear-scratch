/**
 * OpenBlock / SpotPear: TODO 24, a browser that cannot reach boards.
 */
import {canReachBoards, copyEditorAddress} from '../../../src/lib/spotpear-browser';

describe('canReachBoards', () => {
    test('any of Web Serial, WebUSB or Web Bluetooth is enough', () => {
        expect(canReachBoards({serial: {}})).toBe(true);
        expect(canReachBoards({usb: {}})).toBe(true);
        expect(canReachBoards({bluetooth: {}})).toBe(true);
    });
    test('Firefox and Safari have none; no navigator at all is no browser', () => {
        expect(canReachBoards({userAgent: 'Firefox'})).toBe(false);
        expect(canReachBoards(null)).toBe(false);
    });
});

describe('copyEditorAddress', () => {
    test('writes the address to the clipboard', async () => {
        const writeText = jest.fn(() => Promise.resolve());
        expect(await copyEditorAddress({clipboard: {writeText}}, 'https://x.test/')).toBe(true);
        expect(writeText).toHaveBeenCalledWith('https://x.test/');
    });
    test('no clipboard, or a refusal, is false', async () => {
        expect(await copyEditorAddress({}, 'a')).toBe(false);
        expect(await copyEditorAddress({clipboard: {writeText: () => Promise.reject(new Error('no'))}}, 'a')).toBe(false);
    });
});
