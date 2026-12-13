// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * SpotPear file manager and asset store (goals 5 and 6) over device-link's in-memory board.
 *
 * The development build exposes `window.__spotpearTestHooks.useFakeSerialPort(options)`, which makes the VM's
 * next Web Serial connection use a `FakeSerialPort` (a scripted MicroPython with a filesystem). The test
 * selects the SpotPear device, connects to the fake board through the normal connection modal, opens
 * "Files on device…" and exercises the file list, an upload, the main.py viewer and "Add from project".
 */

const FAKE_FILES = {
    '/main.py': 'print("hello from the fake board")',
    '/lib/util.py': 'x = 1'
};

test.describe('File manager over a fake board', () => {
    test('list, upload, view main.py and add a costume asset', async ({page}) => {
        test.setTimeout(90000);
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));

        await page.goto('index.html');
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
        // A board running our firmware (the dialog only connects to those): the bundled C3 image's info and API.
        await page.evaluate(files => {
            const hooks = window.__spotpearTestHooks;
            const manifest = hooks.vm.runtime.boards.get('spotpear').manifest;
            hooks.useFakeSerialPort({
                files,
                boardInfo: {
                    board: 'spotpear-c3-minitv-144',
                    machine: `Spotpear C3-1.44 MiniTV (version ${manifest.firmware.version})`,
                    version: manifest.firmware.version,
                    micropython: '1.24.1',
                    api: manifest.firmware.apiVersion,
                    features: ['display-128x128', 'buttons-2', 'led']
                },
                boardApi: hooks.bundledBoardApi('spotpear-c3-minitv-144')
            });
        }, FAKE_FILES);

        // Pick the SpotPear board (offline), then connect through the menu bar: the dialog identifies the fake board.
        await page.getByText('No device selected').click();
        const spotpearCard = page.locator('button#spotpear').first();
        await expect(spotpearCard).toBeVisible();
        await spotpearCard.click();
        await page.getByTestId('connection-status').click();

        const connectButton = page.getByTestId('connect-ok'); // the version dialog's OK
        await expect(connectButton).toBeVisible({timeout: 15000});
        await expect(page.getByTestId('version-board-name')).toHaveText(/Spotpear C3-1\.44 MiniTV/);
        await connectButton.click();
        await expect(page.getByText('Connected', {exact: true})).toBeVisible({timeout: 15000});
        await page.getByRole('button', {name: 'Go to Editor'}).click();

        // The menu bar now names the board and the file manager is enabled.
        const filesButton = page.getByRole('button', {name: /Files on device/});
        await expect(filesButton).toBeEnabled();
        await filesButton.click();

        const list = page.getByTestId('file-manager-list');
        await expect(list).toBeVisible({timeout: 15000});
        await expect(list).toContainText('lib');
        await expect(list).toContainText('main.py');
        await expect(page.getByTestId('file-manager-space')).toContainText('free of 2.00 MB');

        // Upload a small file and see it listed.
        await page.getByTestId('file-manager-upload-input').setInputFiles({
            name: 'hello.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('hello board')
        });
        await expect(list).toContainText('hello.txt', {timeout: 15000});
        await expect(list).toContainText('11 B');

        // Walk into /lib and back.
        await page.getByRole('button', {name: 'lib', exact: true}).click();
        await expect(list).toContainText('util.py');
        await page.getByTestId('file-manager-breadcrumbs')
            .getByRole('button')
            .first()
            .click();
        await expect(list).toContainText('main.py');

        // View main.py in the read-only editor.
        await page.getByRole('button', {name: 'View main.py'}).click();
        const viewer = page.getByTestId('file-manager-main-py');
        await expect(viewer).toBeVisible({timeout: 15000});
        await expect(viewer.locator('.cm-editor')).toContainText('hello from the fake board');
        await viewer.getByRole('button', {name: 'Close', exact: true}).click();

        // Assets: nothing stored yet, then add the default costume.
        await page.getByRole('tab', {name: 'Assets'}).click();
        await expect(page.getByText('No images or sounds are stored on the board yet')).toBeVisible({timeout: 15000});
        await page.getByRole('button', {name: 'Add from project'}).click();
        const picker = page.getByTestId('file-manager-picker');
        await expect(picker).toBeVisible();
        await picker.getByRole('button', {name: /pear-a/}).click();
        const preview = page.getByTestId('file-manager-preview');
        await expect(preview).toContainText('RGB565', {timeout: 15000});
        await expect(preview.locator('img')).toBeVisible();
        await page.getByRole('button', {name: 'Add to board'}).click();
        const assets = page.getByTestId('file-manager-assets');
        await expect(assets).toBeVisible({timeout: 30000});
        await expect(assets).toContainText('pear-a');
        await expect(assets).toContainText('rgb565');

        // The fake board holds the converted file (LVGL header) and the index.
        const stored = await page.evaluate(() => {
            const port = window.__spotpearTestHooks.fakePort;
            const index = JSON.parse(port.board.readText('/assets/index.json'));
            const file = port.board.readFile(`/assets/${index.assets[0].file}`);
            return {
                names: index.assets.map(a => a.name),
                magic: file[0],
                cf: file[1],
                hello: port.board.readText('/hello.txt')
            };
        });
        expect(stored.names).toEqual(['pear-a']);
        expect(stored.magic).toBe(0x19);
        expect(stored.cf).toBe(0x12);
        expect(stored.hello).toBe('hello board');

        expect(pageErrors, 'uncaught exceptions').toEqual([]);
    });
});
