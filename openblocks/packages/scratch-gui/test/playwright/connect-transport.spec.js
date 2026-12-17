// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: by USB cable or Bluetooth (docs/design-connect-flow.md decisions 35-39). A board with
 * Bluetooth of its own (the AMOLED) gets the question; the C3 does not, unless the person uses a Bluetooth bridge.
 * The answer reaches the port chooser as the transport, is remembered per board, and a board reached straight
 * over Bluetooth cannot be updated: the dialog says the cable is needed.
 *
 * Headless Chromium on Linux may lack `navigator.bluetooth`: the init script adds a stand-in, so the browser has
 * both routes. The fake port plays a board's own Bluetooth serial service (`getBridgeInfo()` in NUS mode).
 */

const AMOLED = {deviceId: 'spotpears3amoled', boardId: 'spotpear-s3-amoled-143', name: 'SpotPear S3-1.43 AMOLED'};
const C3 = {deviceId: 'spotpear', boardId: 'spotpear-c3-minitv-144'};
const BLUETOOTH_NAME = 'SpotPear-AMOLED-1C07';

/**
 * Open the editor with both routes, arm a fake AMOLED (an older API: the update is recommended) and pick a board.
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {object} options - `deviceId` (the card), `bluetooth` (the port is a board's own Bluetooth service),
 * `storage` (local storage entries to set before the editor loads)
 * @returns {Promise<Array<string>>} page errors collected so far
 */
const openWith = async (page, {deviceId, bluetooth = false, storage = {}}) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    await page.addInitScript(entries => {
        if (!('bluetooth' in navigator)) {
            Object.defineProperty(Navigator.prototype, 'bluetooth', {configurable: true, get: () => ({})});
        }
        // the editor's own page only (a sandboxed frame has no local storage)
        if (window.top !== window) return;
        for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
    }, storage);
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
    await page.evaluate(({boardId, bluetoothName, overBluetooth}) => {
        const hooks = window.__spotpearTestHooks;
        const manifest = hooks.vm.runtime.boards.list().find(board => board.id === boardId).manifest;
        const api = JSON.parse(JSON.stringify(hooks.bundledBoardApi(boardId)));
        api.apiVersion = '1.0.0';
        hooks.useFakeSerialPort({
            boardInfo: {
                board: boardId,
                machine: `${manifest.name} (version ${manifest.firmware.version})`,
                version: manifest.firmware.version,
                micropython: '1.24.1',
                api: '1.0.0',
                features: manifest.features
            },
            boardApi: api,
            bridgeInfo: overBluetooth ? {mode: 'nus', deviceName: bluetoothName, maxPayload: 180, info: null} : null
        });
    }, {boardId: AMOLED.boardId, bluetoothName: BLUETOOTH_NAME, overBluetooth: bluetooth});
    await page.getByText('No device selected').click();
    await page.locator(`button#${deviceId}`).first()
        .click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    return pageErrors;
};

const outcome = page => page.getByTestId('connect-outcome');
const portRequests = page => page.evaluate(() => window.__spotpearTestHooks.portRequests);

test.describe('How is the board connected (decisions 35-39)', () => {
    test('a board with Bluetooth: the person picks Bluetooth; no update over it, the cable is named', async ({page}) => {
        const pageErrors = await openWith(page, {deviceId: AMOLED.deviceId, bluetooth: true});
        await page.getByTestId('connection-status').click();
        await expect(outcome(page)).toHaveAttribute('data-outcome', 'transport');
        await expect(outcome(page)).toHaveText('How is the board connected?');
        // the cable is the default answer; nothing was used before
        await expect(page.getByTestId('connect-transport-cable')).toHaveAttribute('aria-checked', 'true');
        await expect(page.getByTestId('connect-transport-bluetooth')).toContainText('Straight to the board');
        await expect(page.getByTestId('connect-transport-go')).toHaveText('Connect with USB cable');
        await expect(page.getByText('Last used')).toHaveCount(0);

        await page.getByTestId('connect-transport-bluetooth').click();
        await expect(page.getByTestId('connect-transport-go')).toHaveText('Connect with Bluetooth');
        await page.getByTestId('connect-transport-remember').check();
        await page.getByTestId('connect-transport-go').click();

        // the chooser was asked for Bluetooth; the board answers with an older API
        await expect(outcome(page)).toHaveAttribute('data-outcome', 'version', {timeout: 20000});
        expect(await portRequests(page)).toEqual([{transport: 'ble'}]);
        await expect(outcome(page)).toHaveText('Update recommended');
        await expect(page.getByTestId('connect-needs-cable')).toContainText('needs the USB cable');
        await expect(page.getByTestId('connect-flash')).toBeDisabled();
        await expect(page.getByTestId('connect-ok')).toHaveAttribute('data-primary', 'true');
        const connection = await page.evaluate(() => window.__spotpearTestHooks.vm.runtime.capabilities.compatibility
            .connection);
        expect(connection).toEqual({transport: 'ble', bluetooth: {via: 'direct', name: BLUETOOTH_NAME}});

        await page.getByTestId('connect-ok').click();
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true', {timeout: 20000});
        // the connected step says how the board is reached
        await page.getByTestId('connection-status').click();
        await expect(page.getByTestId('connected-via')).toHaveText(`Bluetooth, straight to the board · ${BLUETOOTH_NAME}`);
        await expect(page.getByTestId('connected-via')).toHaveAttribute('data-via', 'direct');
        const remembered = await page.evaluate(id => ({
            last: window.localStorage.getItem(`spotpear.connect.${id}.last`),
            remember: window.localStorage.getItem(`spotpear.connect.${id}.remember`)
        }), AMOLED.boardId);
        expect(remembered).toEqual({last: 'bluetooth', remember: 'true'});
        expect(pageErrors).toEqual([]);
    });

    test('the remembered answer is used without asking; a cancelled list offers the USB cable', async ({page}) => {
        const pageErrors = await openWith(page, {
            deviceId: AMOLED.deviceId,
            storage: {
                [`spotpear.connect.${AMOLED.boardId}.last`]: 'bluetooth',
                [`spotpear.connect.${AMOLED.boardId}.remember`]: 'true'
            }
        });
        // The browser's Bluetooth list is up for a moment, then the person cancels it (Chrome's NotFoundError).
        await page.evaluate(() => {
            const hooks = window.__spotpearTestHooks;
            const port = hooks.fakePort;
            const socket = hooks.vm.runtime.getScratchLinkSocket('WSERIALPORT');
            socket.constructor.setPortProviderForTests(request => {
                hooks.portRequests.push(request || {});
                if (!request || request.transport !== 'ble') return Promise.resolve(port);
                return new Promise((resolve, reject) => setTimeout(() =>
                    reject(new DOMException('No port selected by the user.', 'NotFoundError')), 1500));
            });
        });
        await page.getByTestId('connection-status').click();
        // no question: straight to the list, with what to pick in it
        await expect(page.getByText('Pick the board in the browser\'s list')).toBeVisible();
        await expect(page.getByTestId('bluetooth-tips')).toContainText('Board not in the list?');
        await expect(page.getByTestId('connect-other-way')).toHaveText('Use the USB cable instead');
        await expect(page.getByText('No port selected by the user.')).toBeVisible({timeout: 10000});
        await expect(page.getByTestId('connect-other-way')).toHaveText('Use the USB cable instead');
        await page.getByTestId('connect-other-way').click();
        await expect(outcome(page)).toHaveAttribute('data-outcome', 'version', {timeout: 20000});
        expect(await portRequests(page)).toEqual([{transport: 'ble'}, {transport: 'serial'}]);
        // over the cable the update is offered as usual
        await expect(page.getByTestId('connect-needs-cable')).toHaveCount(0);
        await expect(page.getByTestId('connect-flash')).toBeEnabled();
        expect(await page.evaluate(id => window.localStorage.getItem(`spotpear.connect.${id}.last`), AMOLED.boardId))
            .toBe('cable');
        expect(pageErrors).toEqual([]);
    });

    test('a board without Bluetooth of its own is not asked about, until the person uses a bridge', async ({page}) => {
        const pageErrors = await openWith(page, {deviceId: C3.deviceId});
        await page.getByTestId('connection-status').click();
        // the fake board is an AMOLED: the dialog goes straight to identifying it, and finds another board
        await expect(outcome(page)).toHaveAttribute('data-outcome', 'switchBoard', {timeout: 20000});
        expect((await portRequests(page))[0]).toEqual({transport: null});
        await page.keyboard.press('Escape');
        await expect(page.locator('.ReactModal__Content')).toHaveCount(0);

        // Settings > Bluetooth bridge > I use a Bluetooth bridge
        await page.getByText('Settings', {exact: true}).click();
        await page.getByText('Bluetooth bridge', {exact: true}).click();
        await page.getByText('I use a Bluetooth bridge').click();
        expect(await page.evaluate(() => window.localStorage.getItem('spotpear.connect.bleBridge'))).toBe('true');
        await page.keyboard.press('Escape');

        await page.getByTestId('connection-status').click();
        await expect(outcome(page)).toHaveAttribute('data-outcome', 'transport');
        await expect(page.getByTestId('connect-transport-bluetooth')).toContainText('Through a bridge');
        expect(pageErrors).toEqual([]);
    });
});
