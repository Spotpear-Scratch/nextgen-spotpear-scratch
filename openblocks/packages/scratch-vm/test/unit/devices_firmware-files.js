/**
 * OpenBlock / SpotPear: the flash dialog's fallback (docs/design-repo-migration.md decision 7, the mock-up approved
 * on 2026-12-13): files the user chose are handed to the flasher by file name, and a failed flash tells the dialog
 * whether an image could not be downloaded or did not match the manifest.
 */
const {test} = require('tap');
const {fetcherForFiles, flashFailure} = require('../../src/devices/firmware-files');

test('chosen files are served by the image URL\'s file name; a file not chosen is a download failure', async t => {
    const files = {'micropython.bin': new Uint8Array([1, 2, 3]), 'bootloader.bin': new Uint8Array([4])};
    const fetch = fetcherForFiles(files);
    t.same(Array.from(await fetch('static/boards/c3/firmware/0510ba1bcb/micropython.bin')), [1, 2, 3]);
    t.same(Array.from(await fetch('https://x.test/a/bootloader.bin?v=1')), [4]);
    await t.rejects(fetch('static/boards/c3/firmware/0510ba1bcb/partition-table.bin'),
        /partition-table\.bin was not chosen/);
    t.equal(fetcherForFiles(null), null, 'no files: the flasher downloads as usual');
    t.end();
});

test('a failure names its kind and the image for the dialog', t => {
    t.same(flashFailure(Object.assign(new Error('does not match'), {name: 'FirmwareIntegrityError', url: 'u/app.bin'})),
        {message: 'does not match', kind: 'integrity', url: 'u/app.bin', touched: false});
    const download = Object.assign(new Error('The firmware image u/app.bin could not be downloaded: HTTP 404'),
        {name: 'FirmwareDownloadError', url: 'u/app.bin', reason: 'HTTP 404'});
    t.same(flashFailure(download), {message: 'HTTP 404', kind: 'download', url: 'u/app.bin', touched: false});
    t.same(flashFailure(new Error('the board went away')),
        {message: 'the board went away', kind: 'other', url: null, touched: false});
    // the board's USB interface (device-link's DaplinkError): `touched` once the write had begun
    const {DaplinkError} = require('@spotpear/device-link');
    t.same(flashFailure(new DaplinkError('connect', 'did not answer')),
        {message: 'did not answer', kind: 'usb', url: null, touched: false});
    t.same(flashFailure(new DaplinkError('write', 'failed part-way')),
        {message: 'failed part-way', kind: 'usb', url: null, touched: true});
    t.end();
});

test('a refused flash names the board and the firmware: another chip, or too little flash', t => {
    const {ChipMismatchError, FlashSizeError} = require('@spotpear/device-link');
    t.same(flashFailure(new ChipMismatchError('ESP32-C3', 'esp32s3')), {
        message: 'This is an ESP32-C3; the selected board needs an ESP32-S3. Select the right board and try again.',
        kind: 'chip',
        url: null,
        touched: false,
        board: 'ESP32-C3',
        firmware: 'ESP32-S3'
    });
    const tooSmall = flashFailure(new FlashSizeError(4 * 1024 * 1024, 16 * 1024 * 1024));
    t.match(tooSmall, {kind: 'flashSize', url: null, touched: false, board: '4 MB', firmware: '16 MB'});
    t.match(tooSmall.message, /4 MB of flash; this firmware needs 16 MB/);
    t.end();
});
