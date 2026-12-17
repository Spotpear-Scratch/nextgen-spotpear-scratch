// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear connect flow (docs/design-connect-flow.md, TODO 79) over device-link's fake board: what
 * the board answers to `spotpear_board.info()` / `spotpear_board.api()` decides the step the connection dialog
 * shows (unknown software, unknown board, switch board, the version dialog), its buttons, the connected step's
 * board information and, after Go to Editor, the banner and the Upload button.
 *
 * `useFakeSerialPort(options)` takes the FakeBoard options: `boardInfo` (the info() dict; absent = a bare
 * MicroPython with only os.uname()), `boardApi` (the api.json; absent = no api()), `probe` (the bus table).
 * `bundledBoardApi(id)` hands the spec the real frozen api.json of a bundled board. `deaf` makes the fake
 * board answer nothing until the recovery ladder pulses it, which keeps the identify step up for seconds.
 */

// The image version is whatever the bundled manifest carries today (it changes whenever the firmware is
// restaged), so the "compatible" cases must not hardcode it: `openWithFakeBoard` fills it in.
const BUNDLED_VERSION = '__bundled__';
const BUNDLED_API = '__bundled_api__';

const INFO = {
    board: 'spotpear-c3-minitv-144',
    machine: `Spotpear C3-1.44 MiniTV (version ${BUNDLED_VERSION})`,
    version: BUNDLED_VERSION,
    micropython: '1.24.1',
    api: BUNDLED_API,
    features: ['display-128x128', 'buttons-2', 'led', 'pins-4', 'pwm', 'adc', 'i2c', 'onewire', 'wifi', 'espnow', 'ble']
};

/**
 * Open the editor, arm the fake port and select the C3 (offline mode).
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {object} fake - `{boardInfo?, boardApi?, apiVersion?, apiBoard?, machine?, expectedApiVersion?}`
 * @returns {Promise<Array<string>>} page errors collected so far
 */
const openWithFakeBoard = async (page, fake) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
    await page.evaluate(options => {
        const hooks = window.__spotpearTestHooks;
        const boardOptions = {};
        const apiBoard = options.apiBoard || 'spotpear-c3-minitv-144';
        const manifestOf = id => {
            const entry = hooks.vm.runtime.boards.list().find(board => board.id === id);
            return entry ? entry.manifest : hooks.vm.runtime.boards.get('spotpear').manifest;
        };
        if (options.boardInfo) {
            // `__bundled__` means "the image this editor ships", so restaging firmware does not break the specs.
            const manifest = manifestOf(options.boardInfo.board);
            const text = JSON.stringify(options.boardInfo)
                .split('__bundled_api__')
                .join(manifest.firmware.apiVersion)
                .split('__bundled__')
                .join(manifest.firmware.version);
            boardOptions.boardInfo = JSON.parse(text);
        }
        if (options.machine) boardOptions.machine = options.machine;
        if (options.apiVersion) {
            const api = JSON.parse(JSON.stringify(hooks.bundledBoardApi(apiBoard)));
            api.apiVersion = options.apiVersion === '__bundled_api__' ?
                manifestOf(apiBoard).firmware.apiVersion :
                options.apiVersion;
            boardOptions.boardApi = api;
        }
        if (options.probe) boardOptions.probe = options.probe;
        if (options.deaf) boardOptions.deaf = true; // answers nothing until the ladder's reset pulse
        if (options.romDownload) boardOptions.romDownload = options.romDownload; // the ROM's download mode (BOOT0 low)
        hooks.useFakeSerialPort(boardOptions);
    }, fake);
    await page.getByText('No device selected').click();
    const card = page.locator('button#spotpear').first();
    await expect(card).toBeVisible();
    await card.click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    return pageErrors;
};

/**
 * Press the menu bar's Connect button and wait for the dialog's outcome step.
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {string} outcome - `unknownSoftware` | `unknownBoard` | `switchBoard` | `version`
 * @returns {Promise<import('@playwright/test').Locator>} the outcome element
 */
const connectAndExpect = async (page, outcome) => {
    await page.getByTestId('connection-status').click();
    const step = page.getByTestId('connect-outcome');
    await expect(step).toHaveAttribute('data-outcome', outcome, {timeout: 20000});
    return step;
};

const banner = page => page.getByTestId('board-banner');
const editorApi = page => page.evaluate(() =>
    window.__spotpearTestHooks.vm.runtime.boards.get('spotpear').manifest.firmware.apiVersion);
const editorImage = page => page.evaluate(() =>
    window.__spotpearTestHooks.vm.runtime.boards.get('spotpear').manifest.firmware.version);
const uploadButton = page => page.getByTestId('upload-button');
/**
 * The dialog closed by itself, the toast says connected (decisions 14, 20).
 * @param page
 * @param toastText
 */
const expectConnected = async (page, toastText) => {
    await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true', {timeout: 20000});
    await expect(page.locator('.ReactModal__Content')).toHaveCount(0);
    const toast = page.getByTestId('connected-toast');
    await expect(toast).toBeVisible();
    if (toastText) await expect(toast).toContainText(toastText);
    return toast;
};
/**
 * The flasher's events, played in the link's order (log lines, the re-identification's verdict, the success).
 * @param page
 * @param root0
 * @param root0.verdictAfterMs
 * @param root0.successAfterMs
 * @param root0.verdict
 * @param root0.lines
 */
const stubFlash = (page, {verdictAfterMs = 3000, successAfterMs = 3300, verdict = true, lines = true} = {}) =>
    page.evaluate(options => {
        const {vm} = window.__spotpearTestHooks;
        vm.uploadFirmwareToPeripheral = () => {
            const manifest = vm.runtime.boards.get('spotpear').manifest;
            const say = (message, ms) => setTimeout(() => vm.emit('PERIPHERAL_UPLOAD_STDOUT', {message}), ms);
            if (options.lines) {
                say('Downloading firmware images...\n', 50);
                say('Connected to ESP32-C3\n', 100);
                say('Writing app: 40%\n', 400);
                say('Writing app: 100%\n', 800);
                say('Finished writing the firmware, the device is restarting.\n', 900);
            }
            const report = () => {
                if (!options.verdict) return;
                vm.runtime.reportBoardCompatibility({
                    deviceId: 'spotpear',
                    peripheralId: 1,
                    state: 'compatible',
                    reason: 'Your board is compatible.',
                    boardId: 'spotpear-c3-minitv-144',
                    boardName: 'Spotpear C3-1.44 MiniTV',
                    boardApi: manifest.firmware.apiVersion,
                    manifestApi: manifest.firmware.apiVersion,
                    firmwareVersion: manifest.firmware.version,
                    expectedVersion: manifest.firmware.version,
                    features: [],
                    api: null,
                    updateAvailable: false,
                    boardNewer: false,
                    uploadBlocked: false
                });
            };
            if (options.verdictAfterMs === options.successAfterMs) {
                // the real link: the verdict and the success in the same tick (TODO 106)
                setTimeout(() => {
                    report();
                    vm.emit('PERIPHERAL_UPLOAD_SUCCESS', {aborted: false});
                }, options.successAfterMs);
                return;
            }
            setTimeout(report, options.verdictAfterMs);
            setTimeout(() => vm.emit('PERIPHERAL_UPLOAD_SUCCESS', {aborted: false}), options.successAfterMs);
        };
    }, {verdictAfterMs, successAfterMs, verdict, lines});

test.describe('Offline mode', () => {
    test('picking a board lands in the editor with nothing verified and no connection', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {});
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'false');
        await expect(page.getByTestId('connection-status')).toContainText('Offline');
        await expect(uploadButton(page)).toBeDisabled();
        await expect(uploadButton(page)).toHaveAttribute('title', 'Connect a board to upload');
        await expect(page.getByTestId('console-status')).toContainText('Offline');
        await expect(banner(page)).toHaveCount(0);
        // the badges show nothing as verified: the category badges are all "?"
        const states = await page.evaluate(() => Array.from(document.querySelectorAll('.spotpear-category-badge'))
            .map(el => el.dataset.state));
        expect(states.length).toBeGreaterThan(0);
        expect(new Set(states)).toEqual(new Set(['unknown']));
        expect(pageErrors).toEqual([]);
    });
});

test.describe('Connect dialog (docs/design-connect-flow.md decisions 9-22)', () => {
    test('other software (MicroPython without spotpear_board.api()): install our firmware, Stay offline stays offline', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {machine: 'Generic ESP32C3 module with ESP32C3'});
        const step = await connectAndExpect(page, 'unknownSoftware');
        await expect(step).toHaveText('This board has other software');
        await expect(step).toHaveAttribute('data-tone', 'update');
        const dialog = page.locator('.ReactModal__Content');
        await expect(dialog).not.toContainText('Scratch MicroPython');
        await expect(page.getByTestId('versions-line')).toContainText(await editorImage(page));
        await expect(page.getByTestId('connect-flash')).toHaveText('Install SpotPear Blocks firmware');
        await expect(page.getByTestId('connect-ok')).toHaveCount(0);
        await expect(page.getByTestId('connect-back')).toHaveText('Stay offline');
        await page.getByTestId('connect-back').click();
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'false');
        await expect(uploadButton(page)).toBeDisabled();
        await expect(banner(page)).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });

    test('a board on the 2025 SpotPear firmware is named, and told its saved programs are not kept', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {machine: 'Spotpear C3-1.44 MiniTV (version c35f6024f2) with ESP32C3'});
        const step = await connectAndExpect(page, 'unknownSoftware');
        await expect(step).toHaveText('This MiniTV runs the 2025 SpotPear firmware');
        await expect(page.getByTestId('version-verdict')).toContainText('not kept');
        await expect(page.getByTestId('connect-flash')).toHaveText('Install SpotPear Blocks firmware');
        expect(pageErrors).toEqual([]);
    });

    test('older API (minor behind): update recommended; Use as it is connects, the banner suggests a reflash', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '1.0.0'});
        const step = await connectAndExpect(page, 'version');
        await expect(step).toHaveAttribute('data-state', 'older');
        await expect(step).toHaveAttribute('data-tone', 'update');
        await expect(step).toHaveText('Update recommended');
        await expect(page.getByTestId('versions-line')).toContainText('1.0.0');
        await expect(page.getByTestId('versions-line')).toContainText(await editorApi(page));
        // the full table is folded under Details (decision 11)
        await expect(page.getByTestId('version-table')).toHaveCount(0);
        await page.getByTestId('connect-details').click();
        await expect(page.getByTestId('version-board-api')).toHaveText('1.0.0');
        await expect(page.getByTestId('version-editor-api')).toHaveText(await editorApi(page));
        await expect(page.getByTestId('connect-flash')).toHaveText('Update board');
        await expect(page.getByTestId('connect-flash')).toHaveAttribute('data-primary', 'true');
        await expect(page.getByTestId('connect-ok')).toHaveText('Use as it is');
        await expect(page.getByTestId('connect-back')).toHaveText('Stay offline');
        await page.getByTestId('connect-ok').click();
        await expectConnected(page, 'SpotPear C3-1.44');
        await expect(banner(page)).toHaveAttribute('data-board-state', 'older');
        await expect(page.getByTestId('board-banner-action')).toHaveText('Reflash suggested');
        await expect(uploadButton(page)).toBeEnabled();
        expect(pageErrors).toEqual([]);
    });

    test('the banner\'s Reflash suggested installs the firmware in a window that says so, and the board is checked again', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '1.0.0'});
        await connectAndExpect(page, 'version');
        await page.getByTestId('connect-ok').click();
        await expectConnected(page);
        await expect(page.getByTestId('board-banner-action')).toHaveText('Reflash suggested');
        // the flasher stood in for: its lines, then the new verdict and the success, each when the test says so
        const asked = await page.evaluate(() => {
            const {vm} = window.__spotpearTestHooks;
            window.__flashCalls = [];
            vm.uploadFirmwareToPeripheral = (...args) => {
                window.__flashCalls.push(args.map(arg => (typeof arg === 'undefined' ? null : arg)));
                const manifest = vm.runtime.boards.get('spotpear').manifest;
                window.__flashLines = () => ['Downloading firmware images...', 'Connected to ESP32-C3',
                    'Writing app: 40%', 'Writing app: 100%', 'Finished writing the firmware, the device is restarting.']
                    .forEach(line => vm.emit('PERIPHERAL_UPLOAD_STDOUT', {message: `${line}\n`}));
                window.__finishFlash = () => {
                    vm.runtime.reportBoardCompatibility(Object.assign({}, vm.runtime.capabilities.compatibility, {
                        deviceId: 'spotpear',
                        state: 'compatible',
                        reason: 'Your board is compatible.',
                        boardApi: manifest.firmware.apiVersion,
                        firmwareVersion: manifest.firmware.version,
                        updateAvailable: false
                    }));
                    vm.emit('PERIPHERAL_UPLOAD_SUCCESS', {aborted: false});
                };
            };
            return true;
        });
        expect(asked).toBe(true);
        await page.getByTestId('board-banner-action').click();

        // a firmware install, not a program upload: what is written, and that the board's files stay
        const dialog = page.getByTestId('upload-progress');
        await expect(dialog).toHaveAttribute('data-mode', 'firmware');
        const verdict = dialog.getByTestId('connect-outcome');
        await expect(verdict).toHaveAttribute('data-outcome', 'installing');
        await expect(verdict).toHaveText(`Installing SpotPear Blocks firmware ${await editorImage(page)}`);
        await expect(dialog.getByTestId('version-verdict')).toContainText('the files saved on the board stay');
        await expect(dialog).not.toContainText('Uploading your program');
        await expect(dialog.getByTestId('upload-stages').locator('li')).toHaveText(['Download', 'Connect', 'Write', 'Restart']);
        await expect(dialog.getByTestId('upload-stages').locator('li')
            .first()).toHaveAttribute('data-stage-state', 'current');
        // the flasher's lines move the stages and the bar
        await page.evaluate(() => window.__flashLines());
        await expect(dialog.getByTestId('upload-percent')).toHaveAttribute('data-percent', '100');
        await expect(dialog.getByTestId('upload-stages').locator('li')
            .nth(3)).toHaveAttribute('data-stage-state', 'current');

        // the board's own firmware: the VM's descriptor, no other
        const calls = await page.evaluate(() => window.__flashCalls);
        expect(calls).toHaveLength(1);
        expect(calls[0][0]).toBe('spotpear');
        expect(calls[0][2] || null).toBeNull();
        await page.evaluate(() => window.__finishFlash());
        await expect(verdict).toHaveAttribute('data-outcome', 'installed');
        await expect(verdict).toHaveText(`Firmware ${await editorImage(page)} installed`);
        await expect(dialog.getByTestId('version-verdict')).toHaveText(
            'The board restarted with the new firmware. The files saved on it are still there.');
        await expect(dialog).not.toContainText('Program uploaded');
        await dialog.getByTestId('upload-close').click();
        await expect(dialog).toHaveCount(0);
        // the board was checked again: no banner, and Board information shows the image it runs now
        await expect(banner(page)).toHaveCount(0);
        await page.getByTestId('board-info-button').click();
        await expect(page.getByTestId('board-info-popover').getByTestId('version-board-image'))
            .toHaveText(await editorImage(page));
        expect(pageErrors).toEqual([]);
    });

    test('incompatible (major behind): the board needs an update; no Use as it is', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '0.9.0'});
        const step = await connectAndExpect(page, 'version');
        await expect(step).toHaveAttribute('data-state', 'incompatible');
        await expect(step).toHaveAttribute('data-tone', 'blocked');
        await expect(step).toHaveText('This board needs an update');
        await expect(page.getByTestId('connect-ok')).toHaveCount(0);
        await expect(page.getByTestId('connect-flash')).toHaveText('Update board');
        await page.getByTestId('connect-back').click();
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'false');
        expect(pageErrors).toEqual([]);
    });

    test('up to date: no dialog to answer, it connects and a toast says so (decision 14)', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '__bundled_api__'});
        await page.getByTestId('connection-status').click();
        const toast = await expectConnected(page, 'up to date');
        await expect(toast).toContainText(await editorImage(page));
        await expect(toast).toHaveAttribute('data-tone', 'ok');
        await expect(uploadButton(page)).toBeEnabled();
        await expect(banner(page)).toHaveCount(0);
        // the details stay one click away: the connection button opens the connected step
        await page.getByTestId('connection-status').click();
        await expect(page.getByTestId('connected-board-info').getByTestId('version-board-name')).toHaveText('Spotpear C3-1.44 MiniTV');
        await expect(page.getByTestId('connected-board-features')).toContainText('display-128x128');
        await page.getByRole('button', {name: 'Go to Editor'}).click();
        // and from the hardware header's board-information button
        await page.getByTestId('board-info-button').click();
        await expect(page.getByTestId('board-info-popover').getByTestId('version-board-name')).toHaveText('Spotpear C3-1.44 MiniTV');
        await expect(page.getByTestId('board-info-features')).toContainText('display-128x128');
        await page.getByTestId('board-info-button').click();
        await expect(page.getByTestId('board-info-popover')).toHaveCount(0);
        const report = await page.evaluate(() => window.__spotpearTestHooks.vm.runtime.capabilities.report);
        expect(report.api).toMatchObject({state: 'compatible', boardVersion: await editorApi(page), source: 'live'});
        // The report also names every other board's blocks, as blocks that cannot run here (a project that changed
        // board may keep some); the board's own blocks are all verified.
        const own = Object.values(report.blocks).filter(block => !block.reasons.some(reason => reason.kind === 'board'));
        expect(own.length).toBeGreaterThan(0);
        expect(new Set(own.map(block => block.state))).toEqual(new Set(['ok']));
        // the toast closes by itself
        await expect(page.getByTestId('connected-toast')).toHaveCount(0, {timeout: 8000});
        expect(pageErrors).toEqual([]);
    });

    test('another image of the same API: update recommended, Use as it is still connects', async ({page}) => {
        const info = Object.assign({}, INFO, {machine: 'Spotpear C3-1.44 MiniTV (version 51c793e3bd)', version: '51c793e3bd'});
        const pageErrors = await openWithFakeBoard(page, {boardInfo: info, apiVersion: '__bundled_api__'});
        const step = await connectAndExpect(page, 'version');
        await expect(step).toHaveAttribute('data-tone', 'update');
        await expect(page.getByTestId('versions-line')).toContainText('51c793e3bd');
        await expect(page.getByTestId('connect-flash')).toHaveText('Update board');
        await page.getByTestId('connect-ok').click();
        await expectConnected(page);
        await expect(page.getByTestId('board-banner-action')).toHaveText('Update available');
        expect(pageErrors).toEqual([]);
    });

    test('a board newer than the editor: information; Use as it is is the recommended button', async ({page}) => {
        const info = Object.assign({}, INFO, {
            machine: 'Spotpear C3-1.44 MiniTV (version fedcba9876)', version: 'fedcba9876', built: '2099-01-01'
        });
        const pageErrors = await openWithFakeBoard(page, {boardInfo: info, apiVersion: '__bundled_api__'});
        const step = await connectAndExpect(page, 'version');
        await expect(step).toHaveAttribute('data-tone', 'newer');
        await expect(step).toHaveText('Your board is newer than this editor');
        await expect(page.getByTestId('connect-ok')).toHaveText('Use as it is');
        await expect(page.getByTestId('connect-ok')).toHaveAttribute('data-primary', 'true');
        // the same API on both sides: the button installs the editor's older build
        await expect(page.getByTestId('connect-flash')).toHaveText('Install older');
        expect(pageErrors).toEqual([]);
    });

    test('installing: four stages and one bar, the log folded; then it connects by itself (decisions 19-20)', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {});
        await connectAndExpect(page, 'unknownSoftware');
        await stubFlash(page);
        await page.getByTestId('connect-flash').click();
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'flashing');
        const stages = page.getByTestId('flash-stages').locator('li');
        await expect(stages).toHaveCount(4);
        await expect(stages.nth(2)).toHaveAttribute('data-stage-state', 'current', {timeout: 5000});
        await expect(page.getByTestId('flash-percent')).toHaveAttribute('data-percent', '100', {timeout: 5000});
        await expect(page.getByTestId('flash-log')).toHaveCount(0);
        await page.getByTestId('flash-log-toggle').click();
        await expect(page.getByTestId('flash-log')).toContainText('Writing app: 40%');
        await expectConnected(page, 'up to date');
        expect(pageErrors).toEqual([]);
    });

    test('the verdict and the success in the same tick, as the real link sends them: it connects (TODO 106)', async ({page}) => {
        // On the bench (2026-12-13) the link reconnected and identified the board after a flash, then sent its verdict
        // and the success back to back; the success handler read a phase React had not applied yet, put the dialog
        // back to "Looking for the board" and 30 s later reported "The board did not answer after the flash".
        const pageErrors = await openWithFakeBoard(page, {});
        await connectAndExpect(page, 'unknownSoftware');
        await stubFlash(page, {verdictAfterMs: 500, successAfterMs: 500, lines: false});
        await page.getByTestId('connect-flash').click();
        await expectConnected(page, 'up to date');
        await page.waitForTimeout(1500);
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true');
        await expect(page.locator('.ReactModal__Content')).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });

    test('a board that does not come back: installed and verified, what to do, Try again (decision 21)', async ({page}) => {
        // The dialog waits 20 s for the board (REIDENTIFY_TIMEOUT_MS) before it says it has not come back: with the
        // editor's start and the scans around it, that is close to the default 30 s a test may take.
        test.setTimeout(60000);
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '1.0.0'});
        await connectAndExpect(page, 'version');
        await stubFlash(page, {verdict: false, successAfterMs: 1000});
        await page.getByTestId('connect-flash').click();
        const step = page.getByTestId('connect-outcome');
        await expect(step).toHaveAttribute('data-outcome', 'reconnecting', {timeout: 5000});
        await expect(step).toContainText('installed');
        await expect(page.getByTestId('connect-back')).toHaveText('Stay offline');
        await expect(step).toHaveAttribute('data-outcome', 'notBack', {timeout: 25000});
        await expect(step).toHaveText('The board has not come back yet');
        await expect(page.locator('.ReactModal__Content')).toContainText('installed and verified');
        // Try again scans the port again (the fake board still answers, with its older API)
        await page.getByTestId('connect-retry').click();
        await expect(step).toHaveAttribute('data-outcome', 'version', {timeout: 20000});
        expect(pageErrors).toEqual([]);
    });

    test('closing the dialog while it identifies releases the port, and connecting again works', async ({page}) => {
        // docs/design-board-recovery.md decisions 14-16: the cancel aborts the scan, the port ends closed, and the
        // next scan waits for it instead of failing with "The port is already open".
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '__bundled_api__', deaf: true});
        await page.getByTestId('connection-status').click();
        await expect(page.getByText('Looking for the board and checking it')).toBeVisible();
        await expect(page.getByTestId('connect-back')).toHaveText('Stay offline');
        await page.getByTestId('connect-back').click();
        await expect(page.locator('.ReactModal__Content')).toHaveCount(0);
        await page.waitForFunction(() => window.__spotpearTestHooks.fakePort.readable === null, null, {timeout: 10000});
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'false');
        const resets = () => page.evaluate(() => window.__spotpearTestHooks.fakePort.board.resets);
        expect(await resets()).toBe(0); // nothing pulsed the board behind the closed dialog
        // The second scan runs the ladder (the pulse revives the deaf board): up to date, it connects by itself.
        await page.getByTestId('connection-status').click();
        await expectConnected(page);
        expect(await resets()).toBe(1);
        expect(pageErrors).toEqual([]);
    });

    test('a board in the ROM download mode (BOOT0 held): the step names it; released, Try again boots it', async ({page}) => {
        // docs/design-board-recovery.md decisions 17-18: one pulse on the assumption the key was released, then the
        // verdict; the same board with the key released identifies on Try again.
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '__bundled_api__', romDownload: 'stuck'});
        const step = await connectAndExpect(page, 'inBootloader');
        await expect(step).toHaveText('Board in BOOT0 reflash mode');
        await expect(step).toHaveAttribute('data-tone', 'update');
        const dialog = page.locator('.ReactModal__Content');
        await expect(dialog.getByText(/BOOT0 key is held down or GPIO0 is tied low/)).toBeVisible();
        await expect(dialog.getByText(/Release the key and try again to boot normally, or flash/)).toBeVisible();
        await expect(page.getByTestId('connect-flash')).toBeEnabled();
        await expect(page.getByTestId('connect-ok')).toHaveCount(0);
        const resets = () => page.evaluate(() => window.__spotpearTestHooks.fakePort.board.resets);
        expect(await resets()).toBe(1);
        await page.evaluate(() => {
            window.__spotpearTestHooks.fakePort.board.romDownload = 'until-reset'; // the user released the key
        });
        await page.getByTestId('connect-retry').click();
        await expectConnected(page);
        expect(await resets()).toBe(2);
        expect(pageErrors).toEqual([]);
    });

    test('our firmware with an id this editor has no profile for: the info and the URL hint, Stay offline only', async ({page}) => {
        const info = Object.assign({}, INFO, {board: 'vendor-x-round', machine: 'Vendor X Round (version 0123456789)', version: '0123456789'});
        const pageErrors = await openWithFakeBoard(page, {boardInfo: info, apiVersion: '__bundled_api__'});
        const step = await connectAndExpect(page, 'unknownBoard');
        await expect(step).toHaveText('Unknown board');
        await expect(page.getByText(/calls itself vendor-x-round/)).toBeVisible();
        await expect(page.getByText(/added from its URL on the boards page/)).toBeVisible();
        await expect(page.getByTestId('connect-ok')).toHaveCount(0);
        await expect(page.getByTestId('connect-flash')).toHaveCount(0);
        await expect(page.getByTestId('connect-back')).toHaveText('Stay offline');
        await page.getByTestId('connect-back').click();
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'false');
        expect(pageErrors).toEqual([]);
    });

    test('our firmware of another known board: switch the profile, the dialog starts over for it', async ({page}) => {
        const amoled = {
            board: 'spotpear-s3-amoled-143',
            machine: `Spotpear S3-1.43 AMOLED (version ${BUNDLED_VERSION})`,
            version: BUNDLED_VERSION,
            micropython: '1.24.1',
            api: BUNDLED_API,
            features: ['display-466x466', 'touch', 'audio-out']
        };
        const pageErrors = await openWithFakeBoard(page, {boardInfo: amoled, apiVersion: '__bundled_api__', apiBoard: 'spotpear-s3-amoled-143'});
        const step = await connectAndExpect(page, 'switchBoard');
        await expect(step).toContainText('The board you connected to identifies as a SpotPear S3-1.43 AMOLED, but the project is set up for SpotPear C3-1.44');
        await expect(step).toHaveAttribute('data-stage', 'ask');
        // decision 8: the three ways out, each with its button; the C3 has an image, so Reflash is enabled
        const options = page.getByTestId('switch-options').locator('li');
        await expect(options).toHaveCount(3);
        await expect(options.nth(0)).toContainText('Keep the editor\'s board, SpotPear C3-1.44');
        await expect(options.nth(1)).toContainText('Switch the editor to SpotPear S3-1.43 AMOLED. A fresh project opens');
        await expect(options.nth(2)).toContainText('Reflash the connected board to match the editor\'s board, SpotPear C3-1.44');
        await expect(options.nth(2)).toContainText('permanent hardware damage');
        await expect(page.getByTestId('connect-keep')).toHaveText('1. Return to editor');
        await expect(page.getByTestId('connect-switch')).toHaveText('2. Switch');
        await expect(page.getByTestId('connect-reflash')).toHaveText('3. Reflash');
        await expect(page.getByTestId('connect-reflash')).toBeEnabled();
        // a new, unchanged project: the switch needs no save and no replace warning
        await page.getByTestId('connect-switch').click();
        // the dialog starts over for the AMOLED and identifies the same board: up to date, it connects by itself
        await expectConnected(page, 'SpotPear S3-1.43 AMOLED');
        await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Touch'}).first()).toBeVisible();
        expect(pageErrors).toEqual([]);
    });

    test('reflash from the switch step: the editor\'s board software goes onto the connected board', async ({page}) => {
        // The user flashed one S3 board's image onto the other: the switch step's third option puts the editor's
        // board software back (decision 8); the re-identification then matches the selected profile.
        const amoled = {
            board: 'spotpear-s3-amoled-143',
            machine: `Spotpear S3-1.43 AMOLED (version ${BUNDLED_VERSION})`,
            version: BUNDLED_VERSION,
            micropython: '1.24.1',
            api: BUNDLED_API,
            features: []
        };
        const pageErrors = await openWithFakeBoard(page, {boardInfo: amoled, apiVersion: '__bundled_api__', apiBoard: 'spotpear-s3-amoled-143'});
        await connectAndExpect(page, 'switchBoard');
        await stubFlash(page, {verdictAfterMs: 800, successAfterMs: 1000});
        await page.getByTestId('connect-reflash').click();
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'flashing');
        await expectConnected(page, 'SpotPear C3-1.44');
        expect(pageErrors).toEqual([]);
    });

    test('a switch with blocks on the workspace warns before replacing the project', async ({page}) => {
        const amoled = Object.assign({}, INFO, {
            board: 'spotpear-s3-amoled-143',
            machine: `Spotpear S3-1.43 AMOLED (version ${BUNDLED_VERSION})`
        });
        const pageErrors = await openWithFakeBoard(page, {boardInfo: amoled, apiVersion: '__bundled_api__', apiBoard: 'spotpear-s3-amoled-143'});
        // put a block on the workspace (a hat from the C3's Events category)
        await page.evaluate(() => {
            const SB = window.__spotpearTestHooks.ScratchBlocks;
            const ws = SB.getMainWorkspace();
            SB.Xml.domToWorkspace(SB.utils.xml.textToDom(
                '<xml xmlns="http://www.w3.org/1999/xhtml"><block type="event_whenspotpearbegin" x="40" y="40"></block></xml>'), ws);
        });
        const step = await connectAndExpect(page, 'switchBoard');
        await page.getByTestId('connect-switch').click();
        // the project changed: the save prompt first, then the replace warning
        await expect(step).toHaveAttribute('data-stage', 'save');
        await page.getByTestId('connect-skip-save').click();
        await expect(step).toHaveAttribute('data-stage', 'replace');
        await expect(page.getByText(/replaced with a blank one because the board changed/)).toBeVisible();
        await page.getByTestId('connect-replace').click();
        await expectConnected(page, 'SpotPear S3-1.43 AMOLED');
        // the workspace is blank under the new board
        const blocks = await page.evaluate(() => window.__spotpearTestHooks.ScratchBlocks.getMainWorkspace().getTopBlocks().length);
        expect(blocks).toBe(0);
        expect(pageErrors).toEqual([]);
    });
});
