// @ts-check
const {createHash} = require('crypto');
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the flash dialog's fallback (docs/design-repo-migration.md decision 7, mock-up approved on
 * 2026-12-13). The page runs from file://, where the browser cannot fetch the firmware images: the real flash path
 * fails to download, device-link reports a FirmwareDownloadError before touching the board, and the dialog offers
 * the release's files. The chosen files are checked against the board's manifest before the Flash button arms.
 */

const BOOT = Buffer.from([1, 2, 3, 4]);
const APP = Buffer.from('not really micropython');
const sha = bytes => createHash('sha256').update(bytes)
    .digest('hex');

/**
 * Open the editor over a fake bare MicroPython board (no spotpear_board), select the C3 and connect.
 * @param {import('@playwright/test').Page} page - the editor page
 * @returns {Promise<Array<string>>} page errors collected so far
 */
const openUnknownSoftware = async page => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
    await page.evaluate(() => window.__spotpearTestHooks.useFakeSerialPort({}));
    await page.getByText('No device selected').click();
    await page.locator('button#spotpear').first()
        .click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    await page.getByTestId('connection-status').click();
    await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'unknownSoftware',
        {timeout: 20000});
    return pageErrors;
};

test.describe('Flash fallback', () => {
    test('an image that cannot be downloaded: the board is untouched, the release and a file chooser are offered',
        async ({page}) => {
            const pageErrors = await openUnknownSoftware(page);
            const release = await page.evaluate(() =>
                window.__spotpearTestHooks.vm.runtime.boards.get('spotpear').manifest.firmware.release || null);
            await page.getByTestId('connect-flash').click();
            const step = page.getByTestId('connect-outcome');
            await expect(step).toHaveAttribute('data-outcome', 'flashDownload', {timeout: 20000});
            await expect(page.getByText(/could not be downloaded \(/)).toBeVisible();
            const link = page.getByTestId('flash-release-link');
            await expect(link).toHaveAttribute('href', release ?
                `https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/releases/tag/${release}` :
                'https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/releases');

            // Try again runs the same download, and lands here again.
            await page.getByTestId('connect-retry').click();
            await expect(step).toHaveAttribute('data-outcome', 'flashDownload', {timeout: 20000});

            // Wrong files: named, Flash stays off.
            const images = await page.evaluate(() =>
                window.__spotpearTestHooks.vm.runtime.boards.get('spotpear').manifest.firmware.images
                    .map(image => image.url.split('/').pop()));
            await page.getByTestId('flash-choose-files').setInputFiles([
                {name: images[images.length - 1], mimeType: 'application/octet-stream', buffer: APP}
            ]);
            await expect(step).toHaveAttribute('data-outcome', 'filesWrong');
            await expect(page.getByTestId('flash-files')).toBeDisabled();
            expect(pageErrors).toEqual([]);
        });

    test('files that match the manifest are ready; Flash hands them to the flasher by name', async ({page}) => {
        const pageErrors = await openUnknownSoftware(page);
        // A two-image manifest whose checksums are the test's files (the real images are not in the test build).
        await page.evaluate(([boot, app]) => {
            const firmware = window.__spotpearTestHooks.vm.runtime.boards.get('spotpear').manifest.firmware;
            firmware.images = [
                {url: 'static/x/bootloader.bin', addr: 0, size: boot.size, sha256: boot.sha256},
                {url: 'static/x/micropython.bin', addr: 65536, size: app.size, sha256: app.sha256}
            ];
        }, [{size: BOOT.length, sha256: sha(BOOT)}, {size: APP.length, sha256: sha(APP)}]);
        await page.getByTestId('connect-flash').click();
        const step = page.getByTestId('connect-outcome');
        await expect(step).toHaveAttribute('data-outcome', 'flashDownload', {timeout: 20000});

        await page.getByTestId('flash-choose-files').setInputFiles([
            {name: 'micropython.bin', mimeType: 'application/octet-stream', buffer: APP},
            {name: 'bootloader.bin', mimeType: 'application/octet-stream', buffer: BOOT}
        ]);
        await expect(step).toHaveAttribute('data-outcome', 'filesReady');
        await expect(page.getByTestId('flash-file-rows').locator('[data-status="ok"]')).toHaveCount(2);

        // Back returns to the offer; choosing again comes back here.
        await page.getByTestId('flash-files-back').click();
        await expect(step).toHaveAttribute('data-outcome', 'flashDownload');
        await page.getByTestId('flash-choose-files').setInputFiles([
            {name: 'micropython.bin', mimeType: 'application/octet-stream', buffer: APP},
            {name: 'bootloader.bin', mimeType: 'application/octet-stream', buffer: BOOT}
        ]);
        await expect(step).toHaveAttribute('data-outcome', 'filesReady');

        // The flasher needs a real ESP32: record what the dialog hands the VM.
        await page.evaluate(() => {
            const {vm} = window.__spotpearTestHooks;
            window.__flashedFiles = null;
            vm.uploadFirmwareToPeripheral = (id, files) => {
                window.__flashedFiles = Object.keys(files).sort()
                    .map(name => [name, files[name].length]);
            };
        });
        await page.getByTestId('flash-files').click();
        await expect(step).toHaveAttribute('data-outcome', 'flashing');
        expect(await page.evaluate(() => window.__flashedFiles)).toEqual([
            ['bootloader.bin', BOOT.length], ['micropython.bin', APP.length]
        ]);
        expect(pageErrors).toEqual([]);
    });
});
