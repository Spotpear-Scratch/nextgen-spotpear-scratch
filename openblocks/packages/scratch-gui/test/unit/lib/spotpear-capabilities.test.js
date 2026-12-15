/**
 * OpenBlock / SpotPear: the board banner text derived from the connect-policy result, and why an upload is
 * refused.
 */
import {bannerFor, firmwareNoteCleared, uploadBlockedReason} from '../../../src/lib/spotpear-capabilities';

const compatible = overrides => Object.assign({
    state: 'compatible',
    reason: "Your board's API 1.5.0 is compatible with the editor's API 1.5.0.",
    action: null,
    actionLabel: null,
    boardApi: '1.5.0',
    manifestApi: '1.5.0',
    firmwareVersion: '78cb3d5bdb',
    expectedVersion: '78cb3d5bdb',
    updateAvailable: false,
    boardNewer: false,
    uploadBlocked: false
}, overrides);

describe('bannerFor', () => {
    test('a compatible board with the editor\'s image shows no banner', () => {
        expect(bannerFor(compatible())).toBeNull();
        expect(bannerFor(null)).toBeNull();
    });

    test('a different image is an info note naming both images', () => {
        const banner = bannerFor(compatible({
            reason: "Your board's API 1.5.0 is compatible with the editor's API 1.5.0, but a newer Spotpear C3-1.44 " +
                'MiniTV firmware is available (your image 51c793e3bd built 2026-09-08, new image 78cb3d5bdb built 2026-09-10).',
            expectedVersion: '78cb3d5bdb',
            firmwareVersion: '51c793e3bd',
            updateAvailable: true,
            action: 'update',
            actionLabel: 'Update available'
        }));
        expect(banner.level).toBe('info');
        expect(banner.message).toContain('a newer Spotpear C3-1.44 MiniTV firmware is available');
        expect(banner.detail).toBe('Board API 1.5.0, editor API 1.5.0; your image 51c793e3bd, new image 78cb3d5bdb');
        expect(banner.actionLabel).toBe('Update available');
    });

    test('a board newer than the editor keeps its image: the detail says whose image is whose', () => {
        const banner = bannerFor(compatible({
            reason: 'newer board',
            expectedVersion: 'ba950810a4',
            updateAvailable: true,
            boardNewer: true
        }));
        expect(banner.detail).toBe("Board API 1.5.0, editor API 1.5.0; your image 78cb3d5bdb, editor's image ba950810a4");
    });

    test('an older API is a warning with the reflash action', () => {
        const banner = bannerFor(compatible({state: 'older', reason: 'older', action: 'reflash', actionLabel: 'Reflash suggested'}));
        expect(banner.level).toBe('warn');
        expect(banner.actionLabel).toBe('Reflash suggested');
    });
});

describe('firmwareNoteCleared', () => {
    test('the board runs the editor\'s image: the "out of date" note is withdrawn', () => {
        expect(firmwareNoteCleared(compatible())).toBe(true);
    });

    test('a different image, an unknown one or no classification keeps the note', () => {
        expect(firmwareNoteCleared(compatible({firmwareVersion: '51c793e3bd'}))).toBe(false);
        expect(firmwareNoteCleared(compatible({firmwareVersion: null}))).toBe(false);
        expect(firmwareNoteCleared(compatible({expectedVersion: ''}))).toBe(false);
        expect(firmwareNoteCleared(null)).toBe(false);
    });
});

describe('uploadBlockedReason', () => {
    const vmWith = (reasons, wiring) => ({
        runtime: {capabilities: {uploadBlock: () => ({blocked: reasons.length > 0, reasons, opcodes: []})}},
        wiringBlockingFindings: () => wiring.map(message => ({message, level: 'error'}))
    });

    test('nothing in the way: the upload may start', () => {
        expect(uploadBlockedReason(vmWith([], []))).toBeNull();
    });

    test('a wiring finding of level error stops the upload, named as coming from the wiring', () => {
        expect(uploadBlockedReason(vmWith([], ['Servo 1 has no power.']))).toBe('Wiring: Servo 1 has no power.');
        expect(uploadBlockedReason(vmWith(['the board lacks pwm'], ['Servo 1 has no power.'])))
            .toBe('the board lacks pwm\nWiring: Servo 1 has no power.');
    });
});
