/**
 * OpenBlock / SpotPear: the flash dialog's fallback (docs/design-repo-migration.md decision 7, mock-up approved on
 * 2026-12-13): where the user downloads a release's files, and the check of the files they chose against the board's
 * manifest before anything is written.
 */
import {createHash} from 'crypto';
import {checkChosenFiles, imageName, releaseUrl, universalFile} from '../../../src/lib/firmware-fallback';

const sha = bytes => createHash('sha256').update(Buffer.from(bytes))
    .digest('hex');
const digest = bytes => Promise.resolve(sha(bytes));

const BOOT = new Uint8Array([1, 2, 3]);
const APP = new Uint8Array([9, 9, 9, 9]);
const FIRMWARE = {
    release: 'fw-spotpear-c3-minitv-144-1.9.0-0510ba1bcb',
    images: [
        {url: 'static/boards/c3/firmware/0510ba1bcb/bootloader.bin', addr: 0, size: 3, sha256: sha(BOOT)},
        {url: 'static/boards/c3/firmware/0510ba1bcb/micropython.bin', addr: 65536, size: 4, sha256: sha(APP)}
    ]
};
const file = (name, bytes) => ({name, arrayBuffer: () => Promise.resolve(bytes.buffer.slice(0))});

describe('firmware fallback', () => {
    test('the release page of the board\'s image', () => {
        expect(releaseUrl(FIRMWARE)).toBe('https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/releases/tag/' +
            'fw-spotpear-c3-minitv-144-1.9.0-0510ba1bcb');
        expect(releaseUrl({images: []})).toBe('https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/releases');
        expect(releaseUrl(null)).toBe(null);
    });

    test('the file to copy onto a board\'s drive, where this site has it', () => {
        const firmware = {universal: {url: 'firmware/1.1.1_2.1.2/universal.hex'}};
        expect(universalFile(firmware, 'static/boards/bbc-microbit/')).toEqual({
            name: 'universal.hex',
            href: 'static/boards/bbc-microbit/firmware/1.1.1_2.1.2/universal.hex'
        });
        expect(universalFile({universal: {url: 'https://b.test/u.hex'}}, 'static/x/').href).toBe('https://b.test/u.hex');
        expect(universalFile(FIRMWARE, 'static/x/')).toBe(null);
        expect(universalFile(null, null)).toBe(null);
    });

    test('an image is named by its URL\'s file name', () => {
        expect(imageName('https://x.test/a/micropython.bin?v=2')).toBe('micropython.bin');
        expect(imageName(null)).toBe(null);
    });

    test('files that match every image are ready, by file name', async () => {
        const check = await checkChosenFiles(FIRMWARE, [file('micropython.bin', APP), file('bootloader.bin', BOOT)],
            digest);
        expect(check.ready).toBe(true);
        expect(check.rows).toEqual([
            {name: 'bootloader.bin', status: 'ok'},
            {name: 'micropython.bin', status: 'ok'}
        ]);
        expect(Object.keys(check.files).sort()).toEqual(['bootloader.bin', 'micropython.bin']);
        expect(Array.from(check.files['micropython.bin'])).toEqual([9, 9, 9, 9]);
    });

    test('a missing file, a wrong one and an extra one are named; the files are not ready', async () => {
        const check = await checkChosenFiles(FIRMWARE, [file('micropython.bin', BOOT), file('notes.txt', BOOT)],
            digest);
        expect(check.ready).toBe(false);
        expect(check.rows).toEqual([
            {name: 'bootloader.bin', status: 'missing'},
            {name: 'micropython.bin', status: 'mismatch'},
            {name: 'notes.txt', status: 'extra'}
        ]);
    });

    test('an image without a recorded sha256 is checked by size only', async () => {
        const firmware = {images: [{url: 'a/app.bin', addr: 0, size: 4}]};
        expect((await checkChosenFiles(firmware, [file('app.bin', APP)], digest)).ready).toBe(true);
        expect((await checkChosenFiles(firmware, [file('app.bin', BOOT)], digest)).rows[0].status).toBe('mismatch');
    });
});
