// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear capability badges and the live probe (TODO 40 / 41): a pack with an I2C peripheral on a
 * fake board that has it shows ✓ after Refresh, ✗ once the device is gone from the bus, ? before any probe; the
 * badge sits on the flyout blocks (the leading image field), on the toolbox category label and on the pack
 * card; a ✗ block in the program blocks the upload with the block named in the Upload button's tooltip.
 */

const INFO = {
    board: 'spotpear-c3-minitv-144',
    machine: 'Spotpear C3-1.44 MiniTV (version 0399752360)',
    version: '0399752360',
    micropython: '1.24.1',
    api: '1.0.0',
    features: ['display-128x128', 'buttons-2', 'led', 'pins-4', 'pwm', 'adc', 'i2c', 'onewire', 'wifi', 'espnow', 'ble']
};

const BMP_PRESENT = {i2c: {0: {addrs: [0x76], regs: {0x76: {0xd0: [0x58]}}}}, onewire: {}};
const BMP_ABSENT = {i2c: {0: {addrs: []}}, onewire: {}};

const TEST_PACK = {
    pack: {
        packVersion: 1,
        id: 'test-bmp',
        name: 'Test BMP280',
        boards: ['spotpear-c3-minitv-144'],
        requires: {api: '>=1.0', features: ['i2c']},
        peripherals: [{id: 'bmp280',
            name: 'BMP280',
            bus: 'i2c',
            addresses: ['0x76', '0x77'],
            idRegister: {reg: '0xD0', len: 1, expect: ['0x58']}}],
        driver: 'testbmp.py',
        blocks: 'blocks.json'
    },
    blocks: {
        categories: [{
            id: 'testbmp',
            name: 'Test BMP280',
            color1: '#0fbd8c',
            color2: '#0da57a',
            color3: '#0b8e69',
            blocks: [
                {opcode: 'temperature', blockType: 'reporter', text: 'BMP temperature', python: {code: 'testbmp.temperature()', order: 'ATOMIC', imports: ['import testbmp']}},
                {opcode: 'wait', blockType: 'command', text: 'BMP wait', python: {code: 'testbmp.wait()\n', imports: ['import testbmp']}}
            ]
        }]
    },
    driver: 'def temperature():\n    return 21.5\n\ndef wait():\n    pass\n'
};

const flyoutBadges = page => page.evaluate(() => {
    const {ScratchBlocks, boardsBadgeStateOf} = window.__spotpearTestHooks;
    const flyout = ScratchBlocks.getMainWorkspace().getFlyout();
    return flyout.getWorkspace()
        .getTopBlocks(false)
        .filter(block => block.type.startsWith('spotpear_testbmp_'))
        .map(block => [block.type, boardsBadgeStateOf(block.getField('SPOTPEAR_BADGE').getValue()), String(block.getTooltip())]);
});

const categoryBadge = (page, name) =>
    page.locator('.blocklyToolboxCategory', {hasText: name}).locator('.spotpear-category-badge');

test.describe('Capability badges and the live probe', () => {
    // The menu bar wraps over the hardware header at the default 1280 px width; a real desktop is wider.
    test.use({viewport: {width: 1600, height: 900}});

    test('a pack with an I2C peripheral: ? before the probe, ✓ when present, ✗ once absent; upload gate', async ({page}) => {
        test.setTimeout(120000);
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
        await page.goto('index.html');
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
        await page.evaluate(([info, probe]) => {
            const hooks = window.__spotpearTestHooks;
            hooks.useFakeSerialPort({boardInfo: info, boardApi: hooks.bundledBoardApi('spotpear-c3-minitv-144'), probe});
        }, [INFO, BMP_PRESENT]);

        await page.getByText('No device selected').click();
        await page.locator('button#spotpear').first()
            .click();
        // picking a board lands in the editor offline; the menu bar's Connect button opens the dialog
        await page.getByTestId('connection-status').click();
        // the fake board runs another image of the same API: "Update recommended", and Use as it is connects
        await page.getByTestId('connect-ok').click({timeout: 15000});
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true', {timeout: 15000});
        await expect(page.getByTestId('connected-toast')).toBeVisible();
        await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
        await expect(page.getByTestId('upload-button')).toBeEnabled();

        // Board blocks are ✓ against the live API; the category label carries the badge.
        await expect(categoryBadge(page, 'Pins')).toHaveAttribute('data-state', 'ok');
        await expect(categoryBadge(page, 'Motion')).toHaveCount(0);

        // Add a pack with an I2C peripheral: not probed yet, so ? everywhere, with the i2c glyph.
        await page.evaluate(pack => {
            const {vm} = window.__spotpearTestHooks;
            vm.addBlockPack(pack.pack, pack.blocks, {source: 'url', url: 'https://packs.test/bmp/pack.json', hash: 'h', driver: pack.driver});
        }, TEST_PACK);
        await expect(categoryBadge(page, 'Test BMP280')).toHaveAttribute('data-state', 'unknown');
        // The feature glyphs live in the badge's tooltip; the badge itself sits on the category's colour bubble.
        await expect(categoryBadge(page, 'Test BMP280')).toHaveAttribute('title', /Requires i2c/);
        await expect(categoryBadge(page, 'Test BMP280')).toHaveClass(/spotpear-category-badge--corner/);
        await page.locator('.blocklyToolboxCategory', {hasText: 'Test BMP280'}).click();
        await expect.poll(() => flyoutBadges(page)).toEqual(expect.arrayContaining([
            ['spotpear_testbmp_temperature', 'unknown', expect.stringContaining('has not been probed')]
        ]));
        const beforeTip = (await flyoutBadges(page)).find(([type]) => type === 'spotpear_testbmp_temperature');
        expect(beforeTip[2]).toContain('From pack Test BMP280');
        expect(beforeTip[2]).toContain('https://packs.test/bmp/pack.json');
        expect(beforeTip[2]).toContain('✓ testbmp.temperature()');

        // Refresh: the fake board has a BMP280 at 0x76 with id 0x58 -> ✓.
        const refresh = page.getByTestId('refresh-capabilities');
        await refresh.click();
        await expect(refresh).toHaveAttribute('data-checking', 'false', {timeout: 15000});
        await expect(categoryBadge(page, 'Test BMP280')).toHaveAttribute('data-state', 'ok');
        await expect.poll(() => flyoutBadges(page)).toEqual(expect.arrayContaining([
            ['spotpear_testbmp_temperature', 'ok', expect.stringContaining('BMP280 found at 0x76 on I2C bus 0 (id 0x58)')]
        ]));
        const requests = await page.evaluate(() => window.__spotpearTestHooks.fakePort.board.probeRequests);
        expect(requests).toEqual([{
            i2c: [{bus: 0, sda: 6, scl: 7, freq: 100000, ids: [{addr: 0x76, reg: 0xd0, len: 1}, {addr: 0x77, reg: 0xd0, len: 1}]}]
        }]);
        await page.getByTitle('Add Extension').click();
        const card = page.locator('button[data-pack-id="test-bmp"]');
        await expect(card.locator('[data-pack-badge]')).toHaveText('✓');
        await expect(card.locator('[data-pack-glyphs]')).toHaveAttribute('data-pack-glyphs', 'i2c');
        await page.getByRole('dialog', {name: 'Block packs'}).getByRole('button', {name: 'Back'})
            .click();

        // The device is unplugged from the bus: Refresh -> ✗, and a program using the block cannot upload.
        await page.evaluate(probe => {
            window.__spotpearTestHooks.fakePort.board.probe = probe;
        }, BMP_ABSENT);
        await refresh.click();
        await expect(refresh).toHaveAttribute('data-checking', 'false', {timeout: 15000});
        await expect(categoryBadge(page, 'Test BMP280')).toHaveAttribute('data-state', 'missing');
        await expect.poll(() => flyoutBadges(page)).toEqual(expect.arrayContaining([
            ['spotpear_testbmp_wait', 'missing', expect.stringContaining('BMP280 not found: nothing answers at 0x76 / 0x77')]
        ]));
        await expect(categoryBadge(page, 'Pins')).toHaveAttribute('data-state', 'ok');

        await expect(page.getByTestId('upload-button')).toHaveAttribute('data-upload-blocked', 'false');
        await page.evaluate(() => {
            const {ScratchBlocks} = window.__spotpearTestHooks;
            const ws = ScratchBlocks.getMainWorkspace();
            ws.clear();
            const xml = '<xml xmlns="http://www.w3.org/1999/xhtml"><block type="event_whenspotpearbegin" x="40" y="40"><next>' +
                '<block type="spotpear_testbmp_wait"></block></next></block></xml>';
            ScratchBlocks.Xml.domToWorkspace(ScratchBlocks.utils.xml.textToDom(xml), ws);
        });
        await expect(page.getByTestId('upload-button')).toHaveAttribute('data-upload-blocked', 'true', {timeout: 10000});
        await expect(page.getByTestId('upload-button')).toHaveAttribute('title', /testbmp: wait/);
        await expect(page.getByTestId('upload-button')).toBeEnabled();
        const workspaceBadge = await page.evaluate(() => {
            const {ScratchBlocks, boardsBadgeStateOf} = window.__spotpearTestHooks;
            const block = ScratchBlocks.getMainWorkspace().getBlocksByType('spotpear_testbmp_wait', false)[0];
            return boardsBadgeStateOf(block.getField('SPOTPEAR_BADGE').getValue());
        });
        expect(workspaceBadge).toBe('missing');
        await page.getByTestId('upload-button').click();
        await expect(page.getByText(/Upload blocked/)).toBeVisible();

        // The device library card of the connected board shows its features and the connect-policy badge.
        // (the device selector by its role: the Connected toast also names the board)
        await page.getByRole('button', {name: 'SpotPear C3-1.44', exact: true}).click();
        const boardCard = page.locator('button#spotpear').first();
        await expect(boardCard.locator('[data-board-badge]')).toHaveText('✓');
        await expect(boardCard.locator('[data-board-glyphs]')).toHaveAttribute('data-board-glyphs', 'gpio pwm adc i2c spi uart onewire wifi ble');
        await page.keyboard.press('Escape');

        expect(pageErrors, 'uncaught exceptions').toEqual([]);
    });
});
