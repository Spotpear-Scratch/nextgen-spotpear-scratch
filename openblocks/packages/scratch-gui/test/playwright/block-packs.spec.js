// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear block packs (TODO 39): in upload mode the Extensions button opens the pack library; the
 * bundled example pack adds its category to the C3's toolbox and generates Python; "Add from URL" takes an index
 * (served by `page.route`) and adds every pack it lists; a saved project reloads its packs from the browser
 * store; with the store cleared, the same project opens with grey ✗ placeholders that carry the recorded URL.
 */

const PACKS_ORIGIN = 'https://packs.test';
const INDEX_URL = `${PACKS_ORIGIN}/c3/index.json`;

const packJson = (id, name, categoryId) => ({
    packVersion: 1,
    id,
    name,
    description: `${name} served from a URL during the test`,
    boards: ['spotpear-c3-minitv-144'],
    requires: {api: '>=1.0', features: ['i2c']},
    peripherals: [{id: `${id}-chip`, name: `${name} chip`, bus: 'i2c', addresses: ['0x76']}],
    blocks: 'blocks.json'
});

const blocksJson = (categoryId, name, fn) => ({
    categories: [{
        id: categoryId,
        name,
        color1: '#0fbd8c',
        color2: '#0da57a',
        color3: '#0b8e69',
        blocks: [
            {opcode: 'read', blockType: 'reporter', text: `${name} value`, python: {code: `${fn}()`, order: 'ATOMIC'}},
            {
                opcode: 'wait',
                blockType: 'command',
                text: `wait for ${name} [MS] ms`,
                arguments: {MS: {type: 'number', default: '10'}},
                 
                python: {code: `${fn}_wait(\${MS=0})\n`}
            }
        ]
    }]
});

const PACKS = {
    'test-thermo': {pack: packJson('test-thermo', 'Test thermometer', 'thermo'), blocks: blocksJson('thermo', 'Test thermometer', 'thermo')},
    'test-baro': {pack: packJson('test-baro', 'Test barometer', 'baro'), blocks: blocksJson('baro', 'Test barometer', 'baro')}
};

const servePacks = page => page.route(`${PACKS_ORIGIN}/**`, route => {
    const url = route.request().url();
    const headers = {'access-control-allow-origin': '*'};
    const json = body => route.fulfill({headers, contentType: 'application/json', body: JSON.stringify(body)});
    if (url === INDEX_URL) {
        return json({
            packsVersion: 1,
            name: 'C3 test packs',
            packs: Object.keys(PACKS).map(id => ({id, url: `${id}/pack.json`}))
        });
    }
    const match = /\/c3\/([a-z-]+)\/(pack|blocks)\.json$/.exec(url);
    if (match && PACKS[match[1]]) {
        return json(match[2] === 'pack' ? PACKS[match[1]].pack : PACKS[match[1]].blocks);
    }
    return route.fulfill({status: 404, headers, body: 'not found'});
});

/**
 * Close the connection flow the device selection launches (no serial port in headless Chromium) and any other
 * modal still open.
 * @param {import('@playwright/test').Page} page - the editor page
 */
const dismissModals = async page => {
    const overlay = page.locator('.ReactModal__Overlay');
    for (let attempt = 0; attempt < 5 && await overlay.count() > 0; attempt++) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(250);
    }
    await expect(overlay).toHaveCount(0);
};

const selectC3 = async page => {
    await page.getByText('No device selected').click();
    const card = page.locator('button#spotpear').first();
    await expect(card).toBeVisible();
    await card.click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    await dismissModals(page);
    await expect(page.getByText('SpotPear C3-1.44').first()).toBeVisible();
};

const packLibrary = page => page.getByRole('dialog', {name: 'Block packs'});

const openPackLibrary = async page => {
    await page.getByTitle('Add Extension').click();
    await expect(packLibrary(page)).toBeVisible();
};

const closePackLibrary = async page => {
    await packLibrary(page).getByRole('button', {name: 'Back'})
        .click();
    await expect(packLibrary(page)).toHaveCount(0);
};

const categoryLabels = page => page.locator('.blocklyToolboxCategoryLabel').allTextContents();

const flyoutBlocks = page => page.evaluate(() => {
    const {ScratchBlocks} = window.__spotpearTestHooks;
    const flyout = ScratchBlocks.getMainWorkspace().getFlyout();
    return flyout.getWorkspace()
        .getTopBlocks(false)
        .map(block => ({type: block.type, text: block.toString(), tooltip: String(block.getTooltip())}));
});

const readCodeEditor = page => page.evaluate(() => {
    const hooks = window.__spotpearTestHooks;
    return hooks && hooks.codeEditorView ? hooks.codeEditorView.state.doc.toString() : null;
});

const loadWorkspaceXml = (page, xml) => page.evaluate(xmlText => {
    const {ScratchBlocks} = window.__spotpearTestHooks;
    const ws = ScratchBlocks.getMainWorkspace();
    ws.clear();
    ScratchBlocks.Xml.domToWorkspace(ScratchBlocks.utils.xml.textToDom(xmlText), ws);
    return ws.getTopBlocks(false).length;
}, xml);

const PROGRAM_XML = `<xml xmlns="http://www.w3.org/1999/xhtml">
  <block type="event_whenspotpearbegin" x="40" y="40"><next>
    <block type="spotpear_ledstrip_setup">
      <value name="PIN"><shadow type="spotpear_ledstrip_menu_pins"><field name="pins">2</field></shadow></value>
      <value name="COUNT"><shadow type="math_number"><field name="NUM">8</field></shadow></value>
      <next><block type="spotpear_ledstrip_fill">
        <value name="COLOR"><shadow type="colour_picker"><field name="COLOUR">#ff0000</field></shadow></value>
        <next><block type="spotpear_ledstrip_show"></block></next>
      </block></next>
    </block>
  </next></block>
</xml>`;

const EXPECTED_PYTHON = '# generated by OpenBlock\nfrom spotpear import *\nimport ledstrip\n\n' +
    'require_api("1.9")\nimport random\nimport math\nimport machine\nimport st77xx\nimport lvgl as lv\n\ninit_display()\n\n' +
    'ledstrip.strip_init(2, 8)\nledstrip.strip_fill(0xff0000)\nledstrip.strip_show()\n';

test.describe('Block packs', () => {
    test('bundled pack, index from a URL, save/reload, placeholders when the store is gone', async ({page}) => {
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
        const dialogs = [];
        page.on('dialog', dialog => {
            dialogs.push(dialog.message());
            dialog.accept();
        });
        await servePacks(page);

        await page.goto('index.html');
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await selectC3(page);
        await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.codeEditorView);
        expect(await categoryLabels(page)).not.toContain('LED strip');

        // The Extensions button opens the pack library in upload mode; the bundled example pack is a card.
        await openPackLibrary(page);
        const example = page.locator('button[data-pack-id="example-led-strip"]');
        await expect(example).toBeVisible();
        await expect(example.locator('[data-pack-badge]')).toHaveText('✓');
        await expect(page.locator('button[data-pack-id="test-thermo"]')).toHaveCount(0);
        await example.click();
        await expect(packLibrary(page)).toHaveCount(0);

        // Its category comes after the board's, with its blocks; a program generates Python through the driver.
        await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'LED strip'})).toBeVisible();
        const labels = await categoryLabels(page);
        expect(labels.indexOf('LED strip')).toBeGreaterThan(labels.indexOf('Console'));
        await page.locator('.blocklyToolboxCategory', {hasText: 'LED strip'}).click();
        await expect.poll(async () => (await flyoutBlocks(page)).map(b => b.type))
            .toEqual(expect.arrayContaining(['spotpear_ledstrip_setup', 'spotpear_ledstrip_show']));
        expect(await loadWorkspaceXml(page, PROGRAM_XML)).toBe(1);
        await expect.poll(() => readCodeEditor(page), {timeout: 10000}).toBe(EXPECTED_PYTHON);

        // Add from URL: an index with two packs; the new origin is confirmed once.
        await openPackLibrary(page);
        await expect(example.locator('[data-remove-pack="example-led-strip"]')).toBeVisible();
        await page.locator('button#addPackFromUrl').click();
        await page.locator('input#addPackUrl').fill(`${PACKS_ORIGIN}/nowhere/index.json`);
        await page.locator('button#addPackSubmit').click();
        await expect(page.locator('#addPackError')).toContainText('HTTP 404');
        await page.locator('input#addPackUrl').fill(INDEX_URL);
        await page.locator('button#addPackSubmit').click();
        await expect(page.locator('button[data-pack-id="test-thermo"]')).toBeVisible();
        await expect(page.locator('button[data-pack-id="test-baro"]')).toBeVisible();
        await expect(page.locator('#packLibraryNotice')).toContainText('Added 2 packs');
        expect(dialogs).toHaveLength(1);
        expect(dialogs[0]).toContain(PACKS_ORIGIN);
        await closePackLibrary(page);
        await expect.poll(() => categoryLabels(page)).toEqual(expect.arrayContaining(['LED strip', 'Test thermometer', 'Test barometer']));

        // Save the project (the record carries id, url and hash), then load it again: the packs come back from
        // the browser store (the session's registry was cleared first).
        const savedSize = await page.evaluate(async () => {
            const {vm} = window.__spotpearTestHooks;
            const blob = await vm.saveProjectSb3();
            window.__savedProject = await blob.arrayBuffer();
            return window.__savedProject.byteLength;
        });
        expect(savedSize).toBeGreaterThan(0);
        const recorded = await page.evaluate(() => JSON.parse(window.__spotpearTestHooks.vm.toJSON()).spotpear.packs);
        expect(recorded.map(record => record.id)).toEqual(['example-led-strip', 'test-thermo', 'test-baro']);
        expect(recorded[1].url).toBe(`${PACKS_ORIGIN}/c3/test-thermo/pack.json`);
        expect(recorded[1].hash).toMatch(/^[0-9a-f]{64}$/);

        await page.evaluate(async () => {
            const {vm} = window.__spotpearTestHooks;
            ['example-led-strip', 'test-thermo', 'test-baro'].forEach(id => vm.removeBlockPack(id));
            await vm.loadProject(window.__savedProject);
        });
        await dismissModals(page); // loading a project with a device launches the connection flow again
        await expect.poll(() => categoryLabels(page)).toEqual(expect.arrayContaining(['LED strip', 'Test thermometer', 'Test barometer']));
        const restored = await page.evaluate(() => window.__spotpearTestHooks.vm.runtime.packs.list()
            .map(entry => [entry.id, entry.source, !!entry.placeholder]));
        expect(restored).toEqual([['example-led-strip', 'bundled', false], ['test-thermo', 'url', false], ['test-baro', 'url', false]]);

        // Clear the store, load the project again: the URL packs become placeholders (✗, tooltip with the
        // recorded URL), the bundled one still resolves, and the project opens.
        await page.evaluate(async () => {
            const {vm} = window.__spotpearTestHooks;
            ['example-led-strip', 'test-thermo', 'test-baro'].forEach(id => vm.removeBlockPack(id));
            await new Promise((resolve, reject) => {
                const request = indexedDB.deleteDatabase('spotpear-packs');
                request.onsuccess = resolve;
                request.onerror = () => reject(request.error);
                request.onblocked = resolve;
            });
            localStorage.removeItem('spotpear.packs');
            await vm.loadProject(window.__savedProject);
        });
        await dismissModals(page);
        await expect.poll(() => categoryLabels(page)).toEqual(expect.arrayContaining(['LED strip', 'Test thermometer', 'Test barometer']));
        const placeholders = await page.evaluate(() => window.__spotpearTestHooks.vm.runtime.packs.list()
            .map(entry => [entry.id, entry.source]));
        expect(placeholders).toEqual([['example-led-strip', 'bundled'], ['test-thermo', 'placeholder'], ['test-baro', 'placeholder']]);
        await page.locator('.blocklyToolboxCategory', {hasText: 'Test thermometer'}).click();
        await expect.poll(async () => (await flyoutBlocks(page)).map(b => b.type))
            .toEqual(expect.arrayContaining(['spotpear_thermo_read', 'spotpear_thermo_wait']));
        const blocks = await flyoutBlocks(page);
        const wait = blocks.find(block => block.type === 'spotpear_thermo_wait');
        expect(wait.text).toContain('✗ Test thermometer: wait');
        expect(wait.tooltip).toContain(`${PACKS_ORIGIN}/c3/test-thermo/pack.json`);
        expect(wait.tooltip).toContain('hash: ');
        expect(wait.tooltip).toContain('not in this browser');
        await openPackLibrary(page);
        await expect(page.locator('button[data-pack-id="test-thermo"] [data-pack-badge]')).toHaveText('✗');
        await closePackLibrary(page);

        expect(pageErrors, 'uncaught exceptions').toEqual([]);
    });
});
