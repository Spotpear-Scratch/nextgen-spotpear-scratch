// @ts-check
const {test, expect} = require('@playwright/test');
/**
 * OpenBlock / SpotPear, "Boards from a URL" (docs/design-packs-and-capabilities.md): a board's manifest names its
 * own packs (mode replace: only those show in the pack library), the packs come and go with the board, and an
 * editor address carrying ?boardurl= adds and selects the board at startup.
 *
 * The fake board and its packs are served by `page.route` from https://boards.test/test-board-y/.
 */
const BOARD_ORIGIN = 'https://boards.test';
const MANIFEST_URL = `${BOARD_ORIGIN}/test-board-y/manifest.json`;
const manifest = {
    manifestVersion: 1,
    id: 'test-board-y',
    deviceId: 'testboardy',
    name: 'Test Board Y',
    vendor: 'Playwright',
    description: 'A board with its own packs, served from a URL during the test.',
    mcu: 'ESP32-C3',
    icon: 'icon.svg',
    tags: ['microPython', 'test'],
    programMode: ['upload'],
    connection: {transport: 'serial', baudRate: 115200, probe: {bannerPrefix: 'Test'}},
    blocks: 'blocks.json',
    packs: {index: 'packs/index.json', mode: 'replace'},
    python: {module: 'testboard', imports: ['from testboard import *'], setup: 'setup()\n'}
};
const blocks = {
    categories: [{
        id: 'led',
        name: 'Test LED',
        color1: '#e64d00',
        color2: '#cc4400',
        color3: '#b33c00',
        blocks: [{opcode: 'on', blockType: 'command', text: 'test LED on', python: {code: 'led.on()\n'}}]
    }],
    hats: [{opcode: 'event_whentestboardybegin', blockType: 'hat', text: 'when test board starts', python: {hat: {kind: 'begin'}}}]
};
const packJson = {
    packVersion: 1,
    id: 'vendor-servo',
    name: 'Vendor servo',
    version: '1.0.0',
    description: 'The vendor\'s servo pack',
    boards: ['test-board-y'],
    blocks: 'blocks.json'
};
const packBlocks = {
    categories: [{
        id: 'vservo',
        name: 'Vendor servo',
        color1: '#0088cc',
        color2: '#0077b3',
        color3: '#006699',
        blocks: [{opcode: 'sweep', blockType: 'command', text: 'sweep the servo', python: {code: 'servo.sweep()\n'}}]
    }]
};
const icon = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="186"><rect width="300" height="186" fill="#0088cc"/></svg>';
const serveBoard = page => page.route(`${BOARD_ORIGIN}/**`, route => {
    const url = route.request().url();
    const headers = {'access-control-allow-origin': '*'};
    const json = body => route.fulfill({headers, contentType: 'application/json', body: JSON.stringify(body)});
    if (url === MANIFEST_URL) return json(manifest);
    if (url.endsWith('/test-board-y/blocks.json')) return json(blocks);
    if (url.endsWith('/icon.svg')) return route.fulfill({headers, contentType: 'image/svg+xml', body: icon});
    if (url.endsWith('/packs/index.json')) {
        return json({packsVersion: 1, name: 'Vendor packs', packs: [{id: 'vendor-servo', url: 'vendor-servo/pack.json'}]});
    }
    if (url.endsWith('/vendor-servo/pack.json')) return json(packJson);
    if (url.endsWith('/vendor-servo/blocks.json')) return json(packBlocks);
    return route.fulfill({status: 404, headers, body: 'not found'});
});
const dismissModals = async page => {
    const overlay = page.locator('.ReactModal__Overlay');
    for (let attempt = 0; attempt < 5 && await overlay.count() > 0; attempt++) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(250);
    }
    await expect(overlay).toHaveCount(0);
};
const packLibrary = page => page.getByRole('dialog', {name: 'Block packs'});

test.describe('a board from a URL with its own packs', () => {
    test('the packs come with the board (replace mode hides the bundled ones) and leave with it', async ({page}) => {
        await serveBoard(page);
        await page.goto('index.html');
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await page.getByText('No device selected').click();
        await page.locator('button#addBoardFromUrl').click();
        // the QR button is offered next to the field; no camera in headless Chromium, so the dialog says so
        await expect(page.locator('button#addBoardScan')).toBeVisible();
        await page.locator('input#addBoardUrl').fill(MANIFEST_URL);
        await page.locator('button#addBoardSubmit').click();
        await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
        await dismissModals(page);
        await expect(page.getByText('Test Board Y').first()).toBeVisible();
        // the vendor pack applies to the board and is already in the toolbox
        await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Vendor servo'})).toBeVisible();
        // the pack library lists only the board's packs: no bundled example pack, the vendor pack not removable
        await page.getByTitle('Add Extension').click();
        await expect(packLibrary(page)).toBeVisible();
        await expect(page.locator('button[data-pack-id="vendor-servo"]')).toBeVisible();
        await expect(page.locator('button[data-pack-id="example-led-strip"]')).toHaveCount(0);
        await expect(page.locator('[data-remove-pack="vendor-servo"]')).toHaveCount(0);
        await packLibrary(page).getByRole('button', {name: 'Back'})
            .click();
        // after a reload the board and its pack are back from the cache
        await page.reload();
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await page.getByText('No device selected').click();
        const card = page.locator('button#testboardy');
        await expect(card).toBeVisible();
        const packRegistered = () => page.evaluate(() => window.__spotpearTestHooks.vm.runtime.packs.has('vendor-servo'));
        expect(await packRegistered()).toBe(true);
        // removing the board removes its pack
        await card.locator('[data-remove-board="testboardy"]').click();
        await expect(page.locator('button#testboardy')).toHaveCount(0);
        expect(await packRegistered()).toBe(false);
    });

    test('?boardurl= at startup adds and selects the board, then leaves the address clean', async ({page}) => {
        await serveBoard(page);
        await page.goto(`index.html?boardurl=${encodeURIComponent(MANIFEST_URL)}`);
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 20000});
        await dismissModals(page);
        await expect(page.getByText('Test Board Y').first()).toBeVisible();
        expect(page.url()).not.toContain('boardurl');
        await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Test LED'})).toBeVisible();
        await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Vendor servo'})).toBeVisible();
        // a second visit with the parameter selects the cached board without re-adding it
        await page.goto(`index.html?boardurl=${encodeURIComponent(MANIFEST_URL)}`);
        await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 20000});
        await dismissModals(page);
        await expect(page.getByText('Test Board Y').first()).toBeVisible();
    });
});
