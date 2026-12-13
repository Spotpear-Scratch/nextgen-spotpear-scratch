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
const goToEditor = async page => {
    await expect(page.getByText('Connected', {exact: true})).toBeVisible({timeout: 15000});
    await page.getByRole('button', {name: 'Go to Editor'}).click();
};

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

test.describe('Connect dialog', () => {
    test('unknown board software (MicroPython without spotpear_board.api()): the flash offer, Back to editor stays offline', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {});
        const step = await connectAndExpect(page, 'unknownSoftware');
        await expect(step).toHaveText('Unknown board software');
        const dialog = page.locator('.ReactModal__Content');
        await expect(dialog.getByText(/You may flash it with the Scratch MicroPython software for SpotPear C3-1.44/)).toBeVisible();
        await expect(dialog.getByText(new RegExp(`image ${await editorImage(page)}`)).first()).toBeVisible();
        await expect(page.getByTestId('connect-flash')).toBeEnabled();
        await expect(page.getByTestId('connect-ok')).toHaveCount(0);
        await page.getByTestId('connect-back').click();
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'false');
        await expect(uploadButton(page)).toBeDisabled();
        await expect(banner(page)).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });

    test('older API (minor behind): the version dialog warns, OK connects, the banner suggests a reflash', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '1.0.0'});
        const step = await connectAndExpect(page, 'version');
        await expect(step).toHaveAttribute('data-state', 'older');
        await expect(page.getByTestId('version-board-api')).toHaveText('1.0.0');
        await expect(page.getByTestId('version-editor-api')).toHaveText(await editorApi(page));
        await expect(page.getByTestId('version-verdict')).toContainText('possible incompatibilities');
        await expect(page.getByTestId('connect-flash')).toHaveText('Reflash');
        await page.getByTestId('connect-ok').click();
        await goToEditor(page);
        await expect(banner(page)).toHaveAttribute('data-board-state', 'older');
        await expect(page.getByTestId('board-banner-action')).toHaveText('Reflash suggested');
        await expect(uploadButton(page)).toBeEnabled();
        expect(pageErrors).toEqual([]);
    });

    test('incompatible (major behind): no OK, only a reflash or Back to editor', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '0.9.0'});
        const step = await connectAndExpect(page, 'version');
        await expect(step).toHaveAttribute('data-state', 'incompatible');
        await expect(page.getByTestId('connect-ok')).toHaveCount(0);
        await expect(page.getByTestId('connect-flash')).toBeEnabled();
        await page.getByTestId('connect-back').click();
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'false');
        expect(pageErrors).toEqual([]);
    });

    test('compatible: OK, the connected step shows the board, no banner in the editor', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '__bundled_api__'});
        const step = await connectAndExpect(page, 'version');
        await expect(step).toHaveAttribute('data-state', 'compatible');
        await expect(page.getByTestId('version-board-image')).toHaveText(await editorImage(page));
        await expect(page.getByTestId('connect-flash')).toHaveText('Reflash');
        await page.getByTestId('connect-ok').click();
        await expect(page.getByText('Connected', {exact: true})).toBeVisible({timeout: 15000});
        await expect(page.getByTestId('connected-board-info')).toBeVisible();
        await expect(page.getByTestId('connected-board-info').getByTestId('version-board-name')).toHaveText('Spotpear C3-1.44 MiniTV');
        await expect(page.getByTestId('connected-board-features')).toContainText('display-128x128');
        await page.getByRole('button', {name: 'Go to Editor'}).click();
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true');
        await expect(uploadButton(page)).toBeEnabled();
        await expect(banner(page)).toHaveCount(0);
        // the same information later, from the hardware header's board-information button
        await page.getByTestId('board-info-button').click();
        await expect(page.getByTestId('board-info-popover').getByTestId('version-board-name')).toHaveText('Spotpear C3-1.44 MiniTV');
        await expect(page.getByTestId('board-info-features')).toContainText('display-128x128');
        await page.getByTestId('board-info-button').click();
        await expect(page.getByTestId('board-info-popover')).toHaveCount(0);
        const report = await page.evaluate(() => window.__spotpearTestHooks.vm.runtime.capabilities.report);
        expect(report.api).toMatchObject({state: 'compatible', boardVersion: await editorApi(page), source: 'live'});
        expect(new Set(Object.values(report.blocks).map(block => block.state))).toEqual(new Set(['ok']));
        expect(pageErrors).toEqual([]);
    });

    test('compatible with another image: "Flash to latest" is offered, OK still connects', async ({page}) => {
        const info = Object.assign({}, INFO, {machine: 'Spotpear C3-1.44 MiniTV (version 51c793e3bd)', version: '51c793e3bd'});
        const pageErrors = await openWithFakeBoard(page, {boardInfo: info, apiVersion: '__bundled_api__'});
        await connectAndExpect(page, 'version');
        await expect(page.getByTestId('version-board-image')).toHaveText('51c793e3bd');
        await expect(page.getByTestId('connect-flash')).toHaveText('Flash to latest');
        await page.getByTestId('connect-ok').click();
        await goToEditor(page);
        await expect(page.getByTestId('board-banner-action')).toHaveText('Update available');
        expect(pageErrors).toEqual([]);
    });

    test('flashing from the dialog: progress, then the board is identified again', async ({page}) => {
        const pageErrors = await openWithFakeBoard(page, {});
        await connectAndExpect(page, 'unknownSoftware');
        // The flasher needs a real ESP32; the VM's entry point is replaced by a script that plays its events
        // in the link's order: log lines, the verdict of the re-identification, then the success.
        await page.evaluate(() => {
            const hooks = window.__spotpearTestHooks;
            const {vm} = hooks;
            vm.uploadFirmwareToPeripheral = () => {
                const manifest = vm.runtime.boards.get('spotpear').manifest;
                setTimeout(() => vm.emit('PERIPHERAL_UPLOAD_STDOUT', {message: 'Connected to ESP32-C3\n'}), 100);
                setTimeout(() => vm.emit('PERIPHERAL_UPLOAD_STDOUT', {message: 'Writing app: 40%\n'}), 400);
                setTimeout(() => vm.emit('PERIPHERAL_UPLOAD_STDOUT', {message: 'Writing app: 100%\n'}), 800);
                setTimeout(() => vm.runtime.reportBoardCompatibility({
                    deviceId: 'spotpear', peripheralId: 1, state: 'compatible', reason: 'Your board is compatible.',
                    boardId: 'spotpear-c3-minitv-144', boardName: 'Spotpear C3-1.44 MiniTV',
                    boardApi: manifest.firmware.apiVersion, manifestApi: manifest.firmware.apiVersion,
                    firmwareVersion: manifest.firmware.version, expectedVersion: manifest.firmware.version,
                    features: [], api: null, updateAvailable: false, boardNewer: false, uploadBlocked: false
                }), 3000);
                setTimeout(() => vm.emit('PERIPHERAL_UPLOAD_SUCCESS', {aborted: false}), 3300);
            };
        });
        await page.getByTestId('connect-flash').click();
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'flashing');
        // the progress bar follows the flasher's "Writing …: N%" lines (an intermediate value may fall between polls)
        await expect(page.getByTestId('flash-log')).toContainText('Writing app: 40%', {timeout: 5000});
        await expect(page.getByTestId('flash-percent')).toHaveAttribute('data-percent', '100', {timeout: 5000});
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'version', {timeout: 10000});
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-state', 'compatible');
        expect(pageErrors).toEqual([]);
    });

    test('the verdict and the success in the same tick, as the real link sends them: the version step stays (TODO 106)', async ({page}) => {
        // On the bench (2026-12-13) the link reconnected and identified the board after a flash, then sent its verdict
        // and the success back to back; the success handler read a phase React had not applied yet, put the dialog
        // back to "Looking for the board" and 30 s later reported "The board did not answer after the flash".
        const pageErrors = await openWithFakeBoard(page, {});
        await connectAndExpect(page, 'unknownSoftware');
        await page.evaluate(() => {
            const {vm} = window.__spotpearTestHooks;
            vm.uploadFirmwareToPeripheral = () => {
                const manifest = vm.runtime.boards.get('spotpear').manifest;
                setTimeout(() => {
                    vm.emit('PERIPHERAL_UPLOAD_STDOUT', {message: '[link] reconnected: serial, USB 303a:1001\n'});
                    vm.runtime.reportBoardCompatibility({
                        deviceId: 'spotpear', peripheralId: 1, state: 'compatible', reason: 'Your board is compatible.',
                        boardId: 'spotpear-c3-minitv-144', boardName: 'Spotpear C3-1.44 MiniTV',
                        boardApi: manifest.firmware.apiVersion, manifestApi: manifest.firmware.apiVersion,
                        firmwareVersion: manifest.firmware.version, expectedVersion: manifest.firmware.version,
                        features: [], api: null, updateAvailable: false, boardNewer: false, uploadBlocked: false
                    });
                    vm.emit('PERIPHERAL_UPLOAD_SUCCESS', {aborted: false});
                }, 500);
            };
        });
        await page.getByTestId('connect-flash').click();
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'version', {timeout: 5000});
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-state', 'compatible');
        // and it stays there: no fall-back to "Looking for the board"
        await page.waitForTimeout(1500);
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'version');
        expect(pageErrors).toEqual([]);
    });

    test('closing the dialog while it identifies releases the port, and connecting again works', async ({page}) => {
        // docs/design-board-recovery.md decisions 14-16: the cancel aborts the scan, the port ends closed, and the
        // next scan waits for it instead of failing with "The port is already open".
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '__bundled_api__', deaf: true});
        await page.getByTestId('connection-status').click();
        await expect(page.getByText('Looking for the board and checking it')).toBeVisible();
        await page.getByTestId('connect-back').click();
        await expect(page.locator('.ReactModal__Content')).toHaveCount(0);
        await page.waitForFunction(() => window.__spotpearTestHooks.fakePort.readable === null, null, {timeout: 10000});
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'false');
        const resets = () => page.evaluate(() => window.__spotpearTestHooks.fakePort.board.resets);
        expect(await resets()).toBe(0); // nothing pulsed the board behind the closed dialog
        // The second scan runs the ladder (the pulse revives the deaf board) and reaches the version dialog.
        const step = await connectAndExpect(page, 'version');
        await expect(step).toHaveAttribute('data-state', 'compatible');
        expect(await resets()).toBe(1);
        await page.getByTestId('connect-ok').click();
        await goToEditor(page);
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true');
        expect(pageErrors).toEqual([]);
    });

    test('a board in the ROM download mode (BOOT0 held): the step names it; released, Try again boots it', async ({page}) => {
        // docs/design-board-recovery.md decisions 17-18: one pulse on the assumption the key was released, then the
        // verdict; the same board with the key released identifies on Try again.
        const pageErrors = await openWithFakeBoard(page, {boardInfo: INFO, apiVersion: '__bundled_api__', romDownload: 'stuck'});
        const step = await connectAndExpect(page, 'inBootloader');
        await expect(step).toHaveText('Board in BOOT0 reflash mode');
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
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'version', {timeout: 30000});
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-state', 'compatible');
        expect(await resets()).toBe(2);
        expect(pageErrors).toEqual([]);
    });

    test('our firmware with an id this editor has no profile for: the info and the URL hint, back to the editor only', async ({page}) => {
        const info = Object.assign({}, INFO, {board: 'vendor-x-round', machine: 'Vendor X Round (version 0123456789)', version: '0123456789'});
        const pageErrors = await openWithFakeBoard(page, {boardInfo: info, apiVersion: '__bundled_api__'});
        const step = await connectAndExpect(page, 'unknownBoard');
        await expect(step).toHaveText('Unknown board');
        await expect(page.getByText(/calls itself vendor-x-round/)).toBeVisible();
        await expect(page.getByText(/added from its URL on the boards page/)).toBeVisible();
        await expect(page.getByTestId('connect-ok')).toHaveCount(0);
        await expect(page.getByTestId('connect-flash')).toHaveCount(0);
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
        // the dialog reopens for the AMOLED and identifies the same board: now it matches
        const reopened = page.getByTestId('connect-outcome');
        await expect(reopened).toHaveAttribute('data-outcome', 'version', {timeout: 30000});
        await expect(page.getByTestId('version-board-name')).toHaveText('Spotpear S3-1.43 AMOLED');
        await expect(page.getByText('SpotPear S3-1.43 AMOLED').first()).toBeVisible();
        await page.getByTestId('connect-ok').click();
        await goToEditor(page);
        await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Touch'}).first()).toBeVisible();
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true');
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
        await page.evaluate(() => {
            const hooks = window.__spotpearTestHooks;
            const {vm} = hooks;
            vm.uploadFirmwareToPeripheral = () => {
                const manifest = vm.runtime.boards.get('spotpear').manifest;
                setTimeout(() => vm.emit('PERIPHERAL_UPLOAD_STDOUT', {message: 'Writing app: 100%\n'}), 200);
                setTimeout(() => vm.runtime.reportBoardCompatibility({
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
                }), 800);
                setTimeout(() => vm.emit('PERIPHERAL_UPLOAD_SUCCESS', {aborted: false}), 1000);
            };
        });
        await page.getByTestId('connect-reflash').click();
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'flashing');
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'version', {timeout: 10000});
        await expect(page.getByTestId('version-board-name')).toHaveText('Spotpear C3-1.44 MiniTV');
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'false');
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
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'version', {timeout: 30000});
        await expect(page.getByTestId('version-board-name')).toHaveText('Spotpear S3-1.43 AMOLED');
        // the workspace is blank under the new board
        const blocks = await page.evaluate(() => window.__spotpearTestHooks.ScratchBlocks.getMainWorkspace().getTopBlocks().length);
        expect(blocks).toBe(0);
        expect(pageErrors).toEqual([]);
    });
});
