// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the SpotPear micro:bit firmware (the micro:bit manifest's `firmware.alternatives`, ABI 1):
 * the official MicroPython for the micro:bit V2 that also loads the native modules built from MakeCode extensions'
 * C++ (lib/boards/alternative-firmware.js, firmware-abi.js). Board information (the i next to the connected board)
 * says which a V2 runs: on the official firmware it offers the SpotPear one, with an Install button and the warning
 * that installing erases the board's files; when `os.uname().machine` ends in "(SpotPear ABI 1)" it says so and
 * offers nothing. A V1 cannot run it and is told nothing. The ESP32 boards have no such second firmware: their
 * "(SpotPear ESP ABI 1)" matters to the MakeCode import only (makecode-import.spec.js).
 *
 * The boards are device-link's fake board; the install goes through device-link's `fakeDaplink`.
 */

const V2 = {
    flat: true,
    machine: 'micro:bit with nRF52833',
    release: '2.1.2',
    version: 'micro:bit v2.1.2+0697c6d on 2023-10-30; MicroPython v1.18 on 2023-10-30',
    files: {'/main.py': 'print("old")\n'}
};
const V2_SPOTPEAR = Object.assign({}, V2, {machine: 'micro:bit with nRF52833 (SpotPear ABI 1)'});
const V1 = {
    flat: true,
    rawPaste: false,
    machine: 'micro:bit with nRF51822',
    release: '1.1.1',
    version: 'micro:bit v1.1.1+b0bf4a9 on 2022-11-10; MicroPython v1.9.2-34-gd64154c73 on 2017-09-01',
    files: {'/main.py': 'print("old")\n'}
};

/**
 * Open the editor over a fake board, choose a device and connect.
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {string} deviceId - the device library card
 * @param {object} board - FakeBoard options
 * @returns {Promise<Array<string>>} page errors collected so far
 */
const connectTo = async (page, deviceId, board) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
    await page.evaluate(options => window.__spotpearTestHooks.useFakeSerialPort(options), board);
    await page.getByText('No device selected').click();
    await page.locator(`button#${deviceId}`).first()
        .click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    await page.getByTestId('connection-status').click();
    await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true', {timeout: 20000});
    return pageErrors;
};

const openBoardInfo = async page => {
    await page.getByTestId('board-info-button').click();
    await expect(page.getByTestId('board-info-popover')).toBeVisible();
};
const firmwareLine = page => page.getByTestId('board-info-popover').locator('[data-spotpear-firmware]');

/**
 * Stand in for the SpotPear firmware's download and the board's USB interface chip: the checksum is not asked of
 * the stand-in, the download waits for `window.__releaseDownload()`, and a finished write makes the fake board
 * answer with `machine`, its files gone (an install through the interface chip erases them).
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {{machine: string, failAt: ?string}} options - the banner after the install; a step the chip fails at
 * @returns {Promise<{version: string, file: string}>} the SpotPear firmware's version and image file
 */
const standInForDownload = (page, options) => page.evaluate(({machine, failAt}) => {
    const {vm, useFakeDaplink} = window.__spotpearTestHooks;
    useFakeDaplink(Object.assign({
        onFlashed: () => {
            const board = window.__spotpearTestHooks.fakePort.board;
            board.machine = machine;
            board.files.clear();
            board.installMicropython();
        }
    }, failAt ? {failAt} : {}));
    const spotpear = vm.runtime.boards.get('bbcmicrobit').manifest.firmware.alternatives
        .find(entry => entry.abi === 1);
    spotpear.images.forEach(image => delete image.sha256);
    const released = new Promise(resolve => {
        window.__releaseDownload = resolve;
    });
    window.__fetched = [];
    window.fetch = url => {
        window.__fetched.push(String(url));
        const name = String(url).split('/')
            .pop();
        return released.then(() => new Response(`:hex of ${name}\n`));
    };
    return {version: spotpear.version, file: spotpear.images[0].url.split('/').pop()};
}, {machine: options.machine, failAt: options.failAt || null});

test.describe('The SpotPear micro:bit firmware', () => {
    test('a V2 on the official MicroPython: offered, and Install writes the SpotPear image', async ({page}) => {
        const pageErrors = await connectTo(page, 'bbcmicrobit', V2);
        await openBoardInfo(page);
        await expect(firmwareLine(page)).toHaveAttribute('data-spotpear-firmware', 'offer');
        await expect(firmwareLine(page)).toContainText('2.1.2_spotpear2');
        await expect(page.getByTestId('install-spotpear-firmware-erases')).toBeVisible();
        await expect(page.getByTestId('install-spotpear-firmware')).toBeEnabled();

        // From file:// the image cannot be downloaded: the download is stood in for, its checksum not asked, and
        // held until the test lets it go, so the window can be read while the install is under way. The fake
        // interface chip then makes the board answer as the SpotPear firmware, with its files gone.
        const alternative = await standInForDownload(page, {
            machine: V2_SPOTPEAR.machine
        });
        await page.getByTestId('install-spotpear-firmware').click();
        await expect(page.getByTestId('board-info-popover')).toHaveCount(0);

        // the window says what is installed and that the board's files go; no program-upload wording
        const dialog = page.getByTestId('upload-progress');
        await expect(dialog).toHaveAttribute('data-mode', 'firmware');
        const verdict = dialog.getByTestId('connect-outcome');
        await expect(verdict).toHaveAttribute('data-outcome', 'installing');
        await expect(verdict).toHaveText(`Installing the SpotPear micro:bit firmware ${alternative.version}`);
        await expect(dialog.getByTestId('version-verdict')).toContainText('erases every file on the board');
        await expect(dialog).not.toContainText('program on the board now stays');
        await expect(dialog.getByTestId('upload-stages').locator('li')).toHaveText(['Download', 'Connect', 'Write', 'Restart']);
        await expect(dialog.getByTestId('upload-stages').locator('li')
            .first()).toHaveAttribute('data-stage-state', 'current');

        await page.evaluate(() => window.__releaseDownload());
        await expect(verdict).toHaveAttribute('data-outcome', 'installed', {timeout: 30000});
        await expect(verdict).toHaveText(`SpotPear micro:bit firmware ${alternative.version} installed`);
        await expect(dialog.getByTestId('version-verdict')).toHaveText(
            'The board restarted with the new firmware. Its files were erased: upload your program again.');
        await expect(dialog).not.toContainText('running on the board');
        await expect(dialog.getByTestId('upload-stages').locator('li[data-stage-state="done"]')).toHaveCount(4);
        // it stays until closed: the sentence about the files is to be read
        await expect(dialog.getByTestId('upload-close')).toHaveText('Close');
        const written = await page.evaluate(() => ({
            fetched: window.__fetched,
            flashed: window.__spotpearTestHooks.fakeDaplink.flashed.map(bytes => new TextDecoder().decode(bytes))
        }));
        expect(written.fetched).toHaveLength(1);
        expect(written.fetched[0]).toContain(`/firmware/${alternative.version}/${alternative.file}`);
        expect(written.flashed).toEqual([`:hex of ${alternative.file}\n`]);
        await dialog.getByTestId('upload-close').click();
        await expect(dialog).toHaveCount(0);

        // Board information says what runs now, without a reconnect
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true');
        await openBoardInfo(page);
        await expect(firmwareLine(page)).toHaveAttribute('data-spotpear-firmware', 'installed');
        await expect(page.getByTestId('install-spotpear-firmware')).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });

    test('the interface chip does not answer: the install stopped, nothing written, Install again retries it', async ({page}) => {
        const pageErrors = await connectTo(page, 'bbcmicrobit', V2);
        await openBoardInfo(page);
        const alternative = await standInForDownload(page, {machine: V2_SPOTPEAR.machine, failAt: 'connect'});
        await page.evaluate(() => window.__releaseDownload());
        await page.getByTestId('install-spotpear-firmware').click();
        const dialog = page.getByTestId('upload-progress');
        const verdict = dialog.getByTestId('connect-outcome');
        await expect(verdict).toHaveAttribute('data-outcome', 'installFailed', {timeout: 30000});
        await expect(verdict).toHaveText('The install stopped');
        await expect(dialog.getByTestId('version-verdict')).toContainText('Nothing was written');
        await expect(dialog.getByTestId('upload-retry')).toHaveText('Install again');

        // the chip answers the second time: the same firmware is installed, not the program
        await page.evaluate(machine => window.__spotpearTestHooks.useFakeDaplink({
            onFlashed: () => {
                const board = window.__spotpearTestHooks.fakePort.board;
                board.machine = machine;
                board.installMicropython();
            }
        }), V2_SPOTPEAR.machine);
        await dialog.getByTestId('upload-retry').click();
        await expect(verdict).toHaveAttribute('data-outcome', 'installed', {timeout: 30000});
        await expect(verdict).toHaveText(`SpotPear micro:bit firmware ${alternative.version} installed`);
        expect(await page.evaluate(() => window.__fetched)).toHaveLength(2);
        expect(await page.evaluate(() => window.__spotpearTestHooks.fakeDaplink.flashed.length)).toBe(1);
        expect(pageErrors).toEqual([]);
    });

    test('a V2 whose banner says "(SpotPear ABI 1)": installed, nothing to install', async ({page}) => {
        const pageErrors = await connectTo(page, 'bbcmicrobit', V2_SPOTPEAR);
        await openBoardInfo(page);
        await expect(firmwareLine(page)).toHaveAttribute('data-spotpear-firmware', 'installed');
        await expect(firmwareLine(page)).toContainText('SpotPear ABI 1');
        await expect(page.getByTestId('install-spotpear-firmware')).toHaveCount(0);
        await expect(page.getByTestId('install-spotpear-firmware-erases')).toHaveCount(0);
        // what the board said is remembered for a MakeCode import made later without the board
        const seen = await page.evaluate(() => JSON.parse(window.localStorage.getItem('spotpear.lastFirmware')));
        expect(seen['bbc-microbit']).toMatchObject({machine: V2_SPOTPEAR.machine, abi: 1, version: 'v2'});
        expect(pageErrors).toEqual([]);
    });

    test('a V1 cannot run it: Board information does not offer it', async ({page}) => {
        const pageErrors = await connectTo(page, 'bbcmicrobit', V1);
        await openBoardInfo(page);
        await expect(page.getByTestId('board-info-popover')).toContainText('micro:bit with nRF51822');
        await expect(firmwareLine(page)).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });

    test('a micro:bit without MicroPython: the connect dialog offers both the official and the SpotPear firmware', async ({page}) => {
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
        await page.goto('index.html');
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
        await page.evaluate(options => window.__spotpearTestHooks.useFakeSerialPort(options),
            Object.assign({}, V2, {micropython: false}));
        await page.getByText('No device selected').click();
        await page.locator('button#bbcmicrobit').first()
            .click();
        await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
        await page.getByTestId('connection-status').click();
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'unknownSoftware',
            {timeout: 30000});
        await expect(page.getByTestId('connect-flash')).toBeVisible();
        await expect(page.getByTestId('connect-flash-spotpear')).toBeVisible();
        await expect(page.getByTestId('connect-spotpear-firmware-hint')).toContainText('2.1.2_spotpear2');
        await expect(page.getByTestId('connect-erase-warning')).toBeVisible();
        expect(pageErrors).toEqual([]);
    });

    for (const [name, machine, abi] of [
        ['with', 'Spotpear C3-1.44 MiniTV (version {v}) with ESP32C3 (SpotPear ESP ABI 1)', 1],
        ['without', 'Spotpear C3-1.44 MiniTV (version {v}) with ESP32C3', null]
    ]) {
        test(`an ESP32 board ${name} "(SpotPear ESP ABI 1)": no micro:bit firmware offered, the ABI remembered`, async ({page}) => {
            const pageErrors = [];
            page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
            await page.goto('index.html');
            await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
            await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
            const banner = await page.evaluate(template => {
                const hooks = window.__spotpearTestHooks;
                const manifest = hooks.vm.runtime.boards.get('spotpear').manifest;
                const text = template.replace('{v}', manifest.firmware.version);
                const api = JSON.parse(JSON.stringify(hooks.bundledBoardApi('spotpear-c3-minitv-144')));
                api.apiVersion = manifest.firmware.apiVersion;
                hooks.useFakeSerialPort({
                    machine: text,
                    boardApi: api,
                    boardInfo: {
                        board: 'spotpear-c3-minitv-144',
                        machine: text,
                        version: manifest.firmware.version,
                        micropython: '1.24.1',
                        api: manifest.firmware.apiVersion,
                        features: manifest.features
                    }
                });
                return text;
            }, machine);
            await page.getByText('No device selected').click();
            await page.locator('button#spotpear').first()
                .click();
            await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
            await page.getByTestId('connection-status').click();
            await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true',
                {timeout: 20000});
            await openBoardInfo(page);
            await expect(firmwareLine(page)).toHaveCount(0);
            const seen = await page.evaluate(() => JSON.parse(window.localStorage.getItem('spotpear.lastFirmware')));
            expect(seen['spotpear-c3-minitv-144']).toMatchObject({machine: banner, abi, version: null});
            expect(pageErrors).toEqual([]);
        });
    }
});
