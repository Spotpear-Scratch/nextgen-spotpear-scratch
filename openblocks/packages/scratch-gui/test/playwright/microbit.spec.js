// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the BBC micro:bit (docs/design-microbit.md) over device-link's fake board in its `flat`
 * mode, which answers as a micro:bit's own MicroPython does: no `spotpear_board`, no `binascii`, a filesystem
 * without folders or rename. The board is known by its `os.uname()` banner alone; the banner also says whether it
 * is a V1 or a V2, and the program is written straight into main.py. MicroPython itself is installed through the
 * board's USB interface (DAPLink), stood in for by device-link's `fakeDaplink`.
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

    test('no MicroPython on the board: Install writes the V2 file through the USB interface, then it connects', async ({page}) => {
        const pageErrors = await openWithMicrobit(page, Object.assign({}, V2, {micropython: false}));
        await page.getByTestId('connection-status').click();
        const step = page.getByTestId('connect-outcome');
        await expect(step).toHaveAttribute('data-outcome', 'unknownSoftware', {timeout: 30000});
        await expect(step).toHaveText('This board does not run MicroPython');
        await expect(page.getByTestId('connect-flash')).toHaveText('Install MicroPython');
        await expect(page.getByTestId('connect-usb-hint')).toContainText('list of USB devices');

        // The page cannot fetch the .hex here (file://, and the images are not in the repository): the download is
        // stood in for, and the checksum of the real file is not asked of the stand-in.
        await page.evaluate(() => {
            const {vm, useFakeDaplink} = window.__spotpearTestHooks;
            useFakeDaplink();
            const firmware = vm.runtime.peripheralExtensions.bbcmicrobit.firmware;
            firmware.images.forEach(image => delete image.sha256);
            window.__fetched = [];
            window.fetch = url => {
                window.__fetched.push(String(url));
                const name = String(url).split('/')
                    .pop();
                return Promise.resolve(new Response(`:hex of ${name}\n`));
            };
        });
        await page.getByTestId('connect-flash').click();
        // installed: the board answers as a micro:bit V2 and the editor connects by itself (decision 20)
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true', {timeout: 30000});
        await expect(page.getByTestId('connection-status')).toContainText('micro:bit with nRF52833');
        await expect(chosenVersion(page)).toHaveText('V2');
        const written = await page.evaluate(() => ({
            fetched: window.__fetched,
            flashed: window.__spotpearTestHooks.fakeDaplink.flashed.map(bytes => new TextDecoder().decode(bytes)),
            choosers: window.__spotpearTestHooks.fakeDaplink.choosers
        }));
        expect(written.fetched).toHaveLength(1);
        expect(written.fetched[0]).toMatch(/static\/boards\/bbc-microbit\/firmware\/[^/]+\/micropython-microbit-v2[^/]*\.hex$/);
        expect(written.flashed).toEqual([':hex of micropython-microbit-v2.1.2.hex\n']);
        expect(written.choosers).toBe(1);
        await expect(page.getByTestId('upload-button')).toBeEnabled();
        expect(pageErrors).toEqual([]);
    });

    test('the USB interface does not answer: the board is untouched and the file to copy by hand is offered', async ({page}) => {
        const pageErrors = await openWithMicrobit(page, Object.assign({}, V2, {micropython: false}));
        await page.getByTestId('connection-status').click();
        const step = page.getByTestId('connect-outcome');
        await expect(step).toHaveAttribute('data-outcome', 'unknownSoftware', {timeout: 30000});
        const universal = await page.evaluate(() => {
            const {vm, useFakeDaplink} = window.__spotpearTestHooks;
            useFakeDaplink({failAt: 'connect'});
            vm.runtime.peripheralExtensions.bbcmicrobit.firmware.images.forEach(image => delete image.sha256);
            window.fetch = () => Promise.resolve(new Response(':hex\n'));
            return vm.runtime.boards.get('bbcmicrobit').manifest.firmware.universal.url;
        });
        await page.getByTestId('connect-flash').click();
        await expect(step).toHaveAttribute('data-outcome', 'flashUsb', {timeout: 20000});
        await expect(page.getByTestId('flash-failed-text'))
            .toHaveText('The board\'s USB interface did not answer (Unable to claim interface). ' +
                'Your board was not touched: it still runs its current software.');
        const file = page.getByTestId('flash-universal-link');
        await expect(file).toHaveAttribute('href', `static/boards/bbc-microbit/${universal}`);
        await expect(file).toHaveText(universal.split('/').pop());
        await expect(page.getByTestId('flash-release-link')).toHaveText(/^fw-bbc-microbit-/);
        await expect(page.locator('.ReactModal__Content')).toContainText('a micro:bit is called MICROBIT');
        await expect(page.getByTestId('flash-choose-files')).toHaveCount(0);
        expect(await page.evaluate(() => window.__spotpearTestHooks.fakeDaplink.flashed.length)).toBe(0);
        expect(pageErrors).toEqual([]);
    });

    test('the file cannot be downloaded: the same way out, and the board is untouched', async ({page}) => {
        const pageErrors = await openWithMicrobit(page, Object.assign({}, V2, {micropython: false}));
        await page.getByTestId('connection-status').click();
        const step = page.getByTestId('connect-outcome');
        await expect(step).toHaveAttribute('data-outcome', 'unknownSoftware', {timeout: 30000});
        // from file:// the browser cannot fetch the image: the real download path fails before the board is touched
        await page.evaluate(() => window.__spotpearTestHooks.useFakeDaplink());
        await page.getByTestId('connect-flash').click();
        await expect(step).toHaveAttribute('data-outcome', 'flashDownload', {timeout: 20000});
        await expect(page.getByTestId('flash-failed-text')).toContainText('micropython-microbit-v2.1.2.hex could not be downloaded');
        await expect(page.getByTestId('flash-universal-link')).toBeVisible();
        expect(await page.evaluate(() => window.__spotpearTestHooks.fakeDaplink.flashed.length)).toBe(0);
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

    test('an LED wired to a pad through a resistor is a choice of the pin blocks, and the code is that pin', async ({page}) => {
        const pageErrors = await openWithMicrobit(page, V2);
        const choices = await page.evaluate(() => {
            const {ScratchBlocks, vm} = window.__spotpearTestHooks;
            vm.setWiring({
                version: 1,
                parts: [
                    {id: 'board', part: 'bbc-microbit', name: 'BBC micro:bit', x: 0, y: 0},
                    {id: 'led-1', part: 'led', name: 'LED 1', x: 30, y: 0},
                    {id: 'r-1', part: 'resistor', name: 'Resistor 1', x: 30, y: 6}
                ],
                wires: [
                    {id: 'w1', from: 'board:P1', to: 'r-1:A'},
                    {id: 'w2', from: 'r-1:B', to: 'led-1:A'},
                    {id: 'w3', from: 'led-1:K', to: 'board:GND'}
                ]
            });
            const ws = ScratchBlocks.getMainWorkspace();
            ws.clear();
            const xml = '<xml xmlns="http://www.w3.org/1999/xhtml">' +
                '<block type="event_whenbbcmicrobitbegin" x="40" y="40"><next>' +
                '<block type="bbcmicrobit_pin_setDigitalOutput" id="led"><value name="PIN">' +
                '<shadow type="bbcmicrobit_pin_menu_pins"><field name="pins">@led-1:A</field></shadow>' +
                '</value></block></next></block></xml>';
            ScratchBlocks.Xml.domToWorkspace(ScratchBlocks.utils.xml.textToDom(xml), ws);
            const menu = ws.getBlockById('led').getInput('PIN').connection.targetBlock();
            return menu.getField('pins').getOptions(false)
                .map(option => option.join('='));
        });
        expect(choices.slice(0, 3)).toEqual(['LED 1=@led-1:A', 'P0=0', 'P1=1']);
        await expect(page.locator('.cm-content').first()).toContainText('_pin(1).write_digital(');
        expect(pageErrors).toEqual([]);
    });

    test('a part on a pad the board uses itself: a warning, and the details pane says what the board uses it for', async ({page}) => {
        const pageErrors = await openWithMicrobit(page, V2);
        // the diagram arrives as a loaded project's does
        await page.evaluate(() => {
            const {runtime} = window.__spotpearTestHooks.vm;
            runtime.wiring = {
                version: 1,
                parts: [
                    {id: 'board', part: 'bbc-microbit', name: 'BBC micro:bit', x: 0, y: 0},
                    {id: 'led-1', part: 'led', name: 'LED 1', x: 30, y: 2},
                    {id: 'r-1', part: 'resistor', name: 'Resistor 1', x: 30, y: 8}
                ],
                wires: [
                    {id: 'w1', from: 'board:P3', to: 'led-1:A'},
                    {id: 'w2', from: 'led-1:K', to: 'r-1:A'},
                    {id: 'w3', from: 'r-1:B', to: 'board:GND'}
                ]
            };
            runtime.emit('WIRING_LOADED', runtime.wiring);
            runtime.emit('WIRING_CHANGED', runtime.wiring);
        });
        await page.getByText('Wiring', {exact: true}).first()
            .click();
        // P3 is a column of the V2's LED display
        await expect(page.getByText(
            'BBC micro:bit P3 is already used by the board itself, for LED Col 3. ' +
            'A part connected to it shares the pin: each can disturb the other.'
        ).first()).toBeVisible();

        // the board's pins say what the board has on them; a free pin says nothing
        await page.locator('[data-part="board"]').first()
            .click({position: {x: 30, y: 30}});
        await expect(page.locator('[data-pin-use="P3"]')).toHaveText('Used by the board: LED Col 3');
        await expect(page.locator('[data-pin-use="P5"]')).toHaveText('Used by the board: BUTTON A');
        await expect(page.locator('[data-pin-use="P13"]')).toHaveText('SPI SCK');
        await expect(page.locator('[data-pin-use="P0"]')).toHaveCount(0);
        await expect(page.locator('[data-pin-use="P9"]')).toHaveCount(0);
        // on a V1, P9 is a column too and P3 is another one
        await page.getByTestId('board-variant-switch').first()
            .getByRole('button', {name: 'V1'})
            .click();
        await expect(page.locator('[data-pin-use="P9"]')).toHaveText('Used by the board: LED Col 7');
        await expect(page.locator('[data-pin-use="P3"]')).toHaveText('Used by the board: LED Col 1');

        // the LED's own pins name the pad with what the board uses it for
        await page.locator('[data-part="led-1"]').first()
            .click();
        await expect(page.getByText('BBC micro:bit P3 (LED Col 1)').first()).toBeVisible();
        await page.screenshot({path: '/tmp/claude-1000/s/825593366590/scratchpad/mbart/board-use.png'});
        expect(pageErrors).toEqual([]);
    });

    test('the Wiring tab draws the board as its version looks, and names the pads P0 to P20', async ({page}) => {
        const pageErrors = await openWithMicrobit(page, V2);
        await page.getByText('Wiring', {exact: true}).first()
            .click();
        const board = page.locator('[data-part]').first();
        const picture = () => board.locator('image').first()
            .getAttribute('href');
        // the body and the pads of a part are drawn in layers of their own
        const padTexts = async () => (await page.locator('[data-part] text').allTextContents())
            .map(text => text.trim());
        const versions = page.getByTestId('board-variant-switch').first();
        // the outline is the board's: the V2 has a dimple at both ends of each of the five wide pads
        const corners = () => board.locator('polygon').first()
            .evaluate(shape => shape.points.length);

        await expect(board.locator('image')).toHaveCount(1);
        const v2 = await picture();
        expect(decodeURIComponent(v2)).toContain('clipPath');
        expect(await corners()).toBe(70);
        // as printed: the wide pads say 0, 1 and 2
        expect(await padTexts()).toEqual(expect.arrayContaining(['0', '1', '2', '20', '3V', 'GND']));
        expect(await padTexts()).not.toContain('P0');

        await page.locator('select').filter({hasText: 'GPIO number'})
            .selectOption('gpio');
        expect(await padTexts()).toEqual(expect.arrayContaining(['P0', 'P1', 'P2', 'P20', '3V', 'GND']));
        expect(await padTexts()).not.toContain('0');

        await versions.getByRole('button', {name: 'V1'}).click();
        await expect.poll(picture).not.toBe(v2);
        expect(await corners()).toBe(20);
        expect(pageErrors).toEqual([]);
    });
});
