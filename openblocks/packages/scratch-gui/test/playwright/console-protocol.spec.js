// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the hardware console shows the program's output and the REPL prompt; the raw REPL
 * traffic of uploads and probes appears only with the "Show protocol" setting (TODO 45).
 */

const BUNDLED_VERSION = '__bundled__';
const INFO = {
    source: 'spotpear_board',
    board: 'spotpear-c3-minitv-144',
    machine: `Spotpear C3-1.44 MiniTV (version ${BUNDLED_VERSION})`,
    version: BUNDLED_VERSION,
    micropython: '1.24.1',
    api: '__bundled_api__',
    features: ['display-128x128', 'buttons-2', 'led', 'pins-4', 'pwm', 'adc', 'i2c', 'onewire', 'wifi', 'espnow', 'ble']
};

/**
 * Open the editor with a compatible fake board on the fake port, select the C3 and connect.
 * @param page
 */
const connectFakeBoard = async page => {
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
    await page.evaluate(info => {
        const hooks = window.__spotpearTestHooks;
        const manifest = hooks.vm.runtime.boards.get('spotpear').manifest;
        const text = JSON.stringify(info)
            .split('__bundled_api__')
            .join(manifest.firmware.apiVersion)
            .split('__bundled__')
            .join(manifest.firmware.version);
        const api = JSON.parse(JSON.stringify(hooks.bundledBoardApi('spotpear-c3-minitv-144')));
        api.apiVersion = manifest.firmware.apiVersion;
        hooks.useFakeSerialPort({boardInfo: JSON.parse(text), boardApi: api});
    }, INFO);
    await page.getByText('No device selected').click();
    await page.locator('button#spotpear').first()
        .click();
    await page.getByTestId('connection-status').click();
    const connectButton = page.getByTestId('connect-ok'); // the version dialog's OK
    await expect(connectButton).toBeVisible({timeout: 15000});
    await connectButton.click();
    await expect(page.getByText('Connected', {exact: true})).toBeVisible({timeout: 15000});
    await page.getByRole('button', {name: 'Go to Editor'}).click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
};

const consoleText = page => page.locator('[class*="console-array"]').first()
    .innerText();

/**
 * A program to upload (the Upload button refuses an empty workspace).
 * @param page
 */
const loadProgram = page => page.evaluate(() => {
    const {ScratchBlocks} = window.__spotpearTestHooks;
    const ws = ScratchBlocks.getMainWorkspace();
    ws.clear();
    const xml = '<xml xmlns="http://www.w3.org/1999/xhtml"><block type="event_whenspotpearbegin" x="40" y="40">' +
        '<next><block type="spotpear_console_consolePrint"><value name="TEXT"><shadow type="text">' +
        '<field name="TEXT">hello</field></shadow></value></block></next></block></xml>';
    ScratchBlocks.Xml.domToWorkspace(ScratchBlocks.utils.xml.textToDom(xml), ws);
});

test.describe('hardware console', () => {
    test('shows the friendly REPL, and the raw REPL traffic only with "Show protocol"', async ({page}) => {
        await connectFakeBoard(page);
        // A command typed into the console: the friendly REPL's echo, the result and the prompt show. The probe
        // that classified the board spoke the raw REPL: none of that in the console.
        const input = page.getByTestId('console-input');
        await input.fill('print(1)');
        await input.press('Enter');
        await expect.poll(() => consoleText(page)).toContain('>>>');
        expect(await consoleText(page)).toContain('print(1)');
        expect(await consoleText(page)).not.toContain('raw REPL');
        expect(await consoleText(page)).not.toContain('spotpear_board');

        // An upload speaks it again: still hidden; the board's restart (the friendly `soft reboot` banner) shows.
        const restarts = async () => ((await consoleText(page)).match(/soft reboot/g) || []).length;
        await loadProgram(page);
        await page.waitForFunction(() => window.__spotpearTestHooks.codeEditorView.state.doc.toString().includes('hello'));
        await page.getByTestId('upload-button').click();
        await expect.poll(restarts, {timeout: 15000}).toBe(1);
        expect(await consoleText(page)).not.toContain('raw REPL');

        // "Show protocol" on: the next upload's traffic is in the console.
        await page.getByAltText('Setting').click();
        await page.getByText('Show protocol').click();
        await page.keyboard.press('Escape');
        // (The protocol view carries the raw-mode soft reset of the upload too, so the banner shows twice more.)
        await page.getByTestId('upload-button').click();
        await expect.poll(restarts, {timeout: 15000}).toBe(3);
        await expect.poll(() => consoleText(page)).toContain('raw REPL');
    });
});

// OpenBlock / SpotPear: the console input remembers what was sent (TODO 76): Up/Down walk the history, the
// magnifier searches it.
test.describe('hardware console history', () => {
    test('Up brings back the last command; the search lists matches and Enter picks one', async ({page}) => {
        await connectFakeBoard(page);
        const input = page.getByTestId('console-input');
        await input.click();
        await input.fill('print(1)');
        await input.press('Enter');
        await expect(input).toHaveValue('', {timeout: 5000});
        await input.fill('help()');
        await input.press('Enter');
        await input.fill('print(2)');
        await input.press('Enter');
        await expect.poll(() => consoleText(page)).toContain('print(2)');

        // Up/Down: newest first, only the entries starting with what was typed; past the newest the draft returns.
        await input.press('ArrowUp');
        await expect(input).toHaveValue('print(2)');
        await input.press('ArrowUp');
        await expect(input).toHaveValue('help()');
        await input.press('ArrowDown');
        await expect(input).toHaveValue('print(2)');
        await input.press('ArrowDown');
        await expect(input).toHaveValue('');
        await input.fill('pr');
        await input.press('ArrowUp');
        await expect(input).toHaveValue('print(2)');
        await input.press('ArrowUp');
        await expect(input).toHaveValue('print(1)');
        await input.press('ArrowDown');
        await input.press('ArrowDown');
        await expect(input).toHaveValue('pr');

        // The magnifier: up to five matches, arrows move, Enter fills the input.
        await page.getByTestId('console-history-button').click();
        const search = page.getByTestId('console-history-search');
        await expect(search).toBeVisible();
        await expect(search.locator('li')).toHaveText(['print(2)', 'help()', 'print(1)']);
        await search.locator('input').fill('print');
        await expect(search.locator('li')).toHaveText(['print(2)', 'print(1)']);
        await search.locator('input').press('ArrowDown');
        await search.locator('input').press('Enter');
        await expect(search).toHaveCount(0);
        await expect(input).toHaveValue('print(1)');
        // A click picks too.
        await page.getByTestId('console-history-button').click();
        await search.locator('li', {hasText: 'help()'}).click();
        await expect(input).toHaveValue('help()');
    });
});
