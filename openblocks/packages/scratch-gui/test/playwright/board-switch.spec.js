// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: a project follows a change of board (docs/design-board-switch.md). A C3 program with a
 * start hat, a pin block, a wireless block and a print block goes to the micro:bit: the hat and the print move,
 * the pin and wireless blocks (whose Python differs on the micro:bit) stay as C3 blocks marked ✗, the summary
 * says so, the Python is the micro:bit's with a `# ✗` line for each block left behind, and Undo switch puts the
 * C3 and its program back.
 */

const C3_PROGRAM = '<xml xmlns="http://www.w3.org/1999/xhtml">' +
    '<block type="event_whenspotpearbegin" x="40" y="40"><next>' +
    '<block type="spotpear_pin_setDigitalOutput">' +
    '<value name="PIN"><shadow type="spotpear_pin_menu_pins"><field name="pins">2</field></shadow></value>' +
    '<value name="LEVEL"><shadow type="spotpear_pin_menu_level"><field name="level">1</field></shadow></value>' +
    '<next><block type="spotpear_wireless_sendWirelessMessage">' +
    '<value name="TEXT"><shadow type="text"><field name="TEXT">hi</field></shadow></value>' +
    '<next><block type="spotpear_console_consolePrint">' +
    '<value name="TEXT"><shadow type="text"><field name="TEXT">done</field></shadow></value>' +
    '</block></next></block></next></block></next></block></xml>';

const code = page => page.evaluate(() => window.__spotpearTestHooks.codeEditorView.state.doc.toString());
const workspaceTypes = page => page.evaluate(() => window.__spotpearTestHooks.ScratchBlocks.getMainWorkspace()
    .getAllBlocks()
    .filter(block => !block.isShadow())
    .map(block => block.type));

/**
 * Choose a board in the device library, opened from the device button.
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {string} opener - the device button's text
 * @param {string} deviceId - the board's card
 */
const chooseBoard = async (page, opener, deviceId) => {
    await page.getByText(opener).first()
        .click();
    await page.locator(`button#${deviceId}`).first()
        .click();
};

test('a C3 program goes to the micro:bit and back', async ({page}) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await chooseBoard(page, 'No device selected', 'spotpear');
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    await page.evaluate(xml => {
        const {ScratchBlocks} = window.__spotpearTestHooks;
        const workspace = ScratchBlocks.getMainWorkspace();
        workspace.clear();
        ScratchBlocks.Xml.domToWorkspace(ScratchBlocks.utils.xml.textToDom(xml), workspace);
    }, C3_PROGRAM);
    await expect.poll(() => code(page)).toContain("print('done')");
    expect(await code(page)).not.toContain('✗');

    await chooseBoard(page, 'SpotPear C3-1.44', 'bbcmicrobit');
    const summary = page.getByTestId('spotpear-board-switch');
    await expect(summary).toBeVisible({timeout: 15000});
    await expect(summary).toContainText('The project now uses the BBC micro:bit instead of the SpotPear C3-1.44.');
    await expect(summary).toContainText('2 blocks now run on the BBC micro:bit.');
    const notMoved = page.getByTestId('spotpear-board-switch-not-moved');
    await expect(notMoved).toContainText('set digital pin out');
    await expect(notMoved).toContainText('send wireless message');

    expect(await workspaceTypes(page)).toEqual([
        'event_whenbbcmicrobitbegin',
        'spotpear_pin_setDigitalOutput',
        'spotpear_wireless_sendWirelessMessage',
        'bbcmicrobit_console_consolePrint'
    ]);
    await expect.poll(() => code(page)).toContain('from microbit import *');
    const python = await code(page);
    expect(python).toContain('# ✗ spotpear_pin_setDigitalOutput: not on the BBC micro:bit');
    expect(python).toContain('# ✗ spotpear_wireless_sendWirelessMessage: not on the BBC micro:bit');
    expect(python).toContain("print('done')");
    expect(python).not.toContain('spotpear import');
    const gate = await page.evaluate(() => window.__spotpearTestHooks.vm.runtime.capabilities.uploadBlock());
    expect(gate.blocked).toBe(true);

    await page.getByTestId('spotpear-board-switch-undo').click();
    await expect(summary).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.__spotpearTestHooks.vm.runtime.getDevice().deviceId))
        .toBe('spotpear');
    await expect.poll(() => workspaceTypes(page)).toEqual([
        'event_whenspotpearbegin',
        'spotpear_pin_setDigitalOutput',
        'spotpear_wireless_sendWirelessMessage',
        'spotpear_console_consolePrint'
    ]);
    await expect.poll(() => code(page)).not.toContain('✗');
    expect(await code(page)).not.toContain('microbit');
    expect(pageErrors).toEqual([]);
});

test('a kept switch is saved, and the blocks left behind are drawn again when the project opens', async ({page}) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await chooseBoard(page, 'No device selected', 'spotpear');
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    await page.evaluate(xml => {
        const {ScratchBlocks} = window.__spotpearTestHooks;
        const workspace = ScratchBlocks.getMainWorkspace();
        workspace.clear();
        ScratchBlocks.Xml.domToWorkspace(ScratchBlocks.utils.xml.textToDom(xml), workspace);
    }, C3_PROGRAM);
    await expect.poll(() => code(page)).toContain("print('done')");

    await chooseBoard(page, 'SpotPear C3-1.44', 'bbcmicrobit');
    await page.getByTestId('spotpear-board-switch-keep').click();
    await expect(page.getByTestId('spotpear-board-switch')).toBeHidden();

    const reopened = await page.evaluate(async () => {
        const {vm} = window.__spotpearTestHooks;
        const json = vm.toJSON();
        await vm.loadProject(json);
        return {extensions: JSON.parse(json).extensions, device: vm.runtime.getDevice().deviceId};
    });
    expect(reopened.extensions).not.toContain('spotpear');
    expect(reopened.device).toBe('bbcmicrobit');
    await expect.poll(() => workspaceTypes(page)).toContain('spotpear_wireless_sendWirelessMessage');
    await expect.poll(() => code(page)).toContain('# ✗ spotpear_wireless_sendWirelessMessage');
    expect(pageErrors).toEqual([]);
});
