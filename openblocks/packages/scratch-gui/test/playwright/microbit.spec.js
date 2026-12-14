// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the BBC micro:bit (docs/design-microbit.md) over device-link's fake board in its `flat`
 * mode, which answers as a micro:bit's own MicroPython does: no `spotpear_board`, no `binascii`, a filesystem
 * without folders or rename. The board is known by its `os.uname()` banner alone; the banner also says whether it
 * is a V1 or a V2, and the program is written straight into main.py.
 */

const V1 = {
    flat: true,
    rawPaste: false,
    machine: 'micro:bit with nRF51822',
    release: '1.1.1',
    version: 'micro:bit v1.1.1+b0bf4a9 on 2022-11-10; MicroPython v1.9.2-34-gd64154c73 on 2017-09-01',
    files: {'/main.py': 'print("old")\n'}
};
const V2 = {
    flat: true,
    machine: 'micro:bit with nRF52833',
    release: '2.1.2',
    version: 'micro:bit v2.1.2+0697c6d on 2023-10-30; MicroPython v1.18 on 2023-10-30',
    files: {'/main.py': 'print("old")\n'}
};

/**
 * Open the editor, arm the fake port and select the micro:bit (offline).
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {object} board - FakeBoard options
 * @returns {Promise<Array<string>>} page errors collected so far
 */
const openWithMicrobit = async (page, board) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
    await page.evaluate(options => window.__spotpearTestHooks.useFakeSerialPort(options), board);
    await page.getByText('No device selected').click();
    await page.locator('button#bbcmicrobit').first()
        .click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    return pageErrors;
};

const chosenVersion = page => page.getByTestId('board-variant-switch').first()
    .locator('button[aria-pressed=true]');
const badgeOf = (page, opcode) => page.evaluate(type => {
    const {vm} = window.__spotpearTestHooks;
    return vm.runtime.capabilities.report.blocks[type].state;
}, opcode);
const onBoard = (page, path) => page.evaluate(file => window.__spotpearTestHooks.fakePort.board.readText(file), path);

const loadProgram = page => page.evaluate(() => {
    const {ScratchBlocks} = window.__spotpearTestHooks;
    const ws = ScratchBlocks.getMainWorkspace();
    ws.clear();
    const xml = '<xml xmlns="http://www.w3.org/1999/xhtml"><block type="event_whenbbcmicrobitbegin" x="40" y="40">' +
        '<next><block type="bbcmicrobit_display_showIcon"><field name="ICON">Image.HEART</field><next>' +
        '<block type="bbcmicrobit_console_consolePrint"><value name="TEXT"><shadow type="text">' +
        '<field name="TEXT">hello</field></shadow></value></block></next></block></next></block></xml>';
    ScratchBlocks.Xml.domToWorkspace(ScratchBlocks.utils.xml.textToDom(xml), ws);
});

test.describe('BBC micro:bit', () => {
    test('a V1 on the port: it connects, the switch follows it, the upload lands in main.py', async ({page}) => {
        const pageErrors = await openWithMicrobit(page, V1);
        await expect(chosenVersion(page)).toHaveText('V2');
        await expect(page.getByTestId('upload-button')).toBeDisabled();

        await page.getByTestId('connection-status').click();
        // known by its banner: nothing to compare and nothing to ask, it connects by itself
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true', {timeout: 20000});
        await expect(page.locator('.ReactModal__Content')).toHaveCount(0);
        await expect(page.getByTestId('connection-status')).toContainText('micro:bit with nRF51822');
        await expect(page.getByTestId('board-banner')).toHaveCount(0);

        // the board said it is a V1: its pinout is in force and remembered
        await expect(chosenVersion(page)).toHaveText('V1');
        expect(await page.evaluate(() => window.localStorage.getItem('spotpear.boardVariants')))
            .toBe('{"bbc-microbit":"v1"}');
        expect(await badgeOf(page, 'bbcmicrobit_sensor_soundLevel')).toBe('missing');
        expect(await badgeOf(page, 'bbcmicrobit_display_showIcon')).toBe('ok');

        await loadProgram(page);
        await page.waitForFunction(() =>
            window.__spotpearTestHooks.codeEditorView.state.doc.toString().includes('Image.HEART'));
        const code = await page.evaluate(() => window.__spotpearTestHooks.codeEditorView.state.doc.toString());
        expect(code).toContain('from microbit import *');
        await expect(page.getByTestId('upload-button')).toBeEnabled();
        await page.getByTestId('upload-button').click();
        await expect.poll(() => onBoard(page, '/main.py'), {timeout: 20000}).toBe(code);
        await expect.poll(() => page.evaluate(() => window.__spotpearTestHooks.fakePort.board.mainRuns)).toBe(1);
        expect(await page.evaluate(() => window.__spotpearTestHooks.fakePort.board.exists('/main.py.tmp'))).toBe(false);
        expect(pageErrors).toEqual([]);
    });

    test('a V2 on the port keeps the V2 pinout and every block', async ({page}) => {
        const pageErrors = await openWithMicrobit(page, V2);
        await page.getByTestId('connection-status').click();
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true', {timeout: 20000});
        await expect(chosenVersion(page)).toHaveText('V2');
        expect(await badgeOf(page, 'bbcmicrobit_sensor_soundLevel')).toBe('ok');
        expect(pageErrors).toEqual([]);
    });

    test('another MicroPython board on the port is not a micro:bit: no upload, nothing to install', async ({page}) => {
        const pageErrors = await openWithMicrobit(page, {machine: 'ESP32C3 module with ESP32C3'});
        await page.getByTestId('connection-status').click();
        const step = page.getByTestId('connect-outcome');
        await expect(step).toHaveAttribute('data-outcome', 'unknownSoftware', {timeout: 20000});
        await expect(page.locator('.ReactModal__Content'))
            .toContainText('This board says it is "ESP32C3 module with ESP32C3", which is not a BBC micro:bit.');
        await expect(page.getByTestId('connect-flash')).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });
});
