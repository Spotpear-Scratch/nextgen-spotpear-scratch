// @ts-check
const fs = require('fs');
const path = require('path');
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear hardware mode: functional-equivalence smoke test.
 *
 * Selects the SpotPear device from the device library, checks the editor switches to upload mode
 * (hardware panel instead of the stage), injects the golden-fixture programs from
 * tools/legacy-python-generator into the live workspace and compares the generated Python shown
 * in the code editor with the OLD generator's output (with the intentional changes, e.g. the timer default).
 */

const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

/** Read the code editor's text via the CodeMirror view rather than the DOM. */
const readCodeEditor = page => page.evaluate(() => {
    const hooks = window.__spotpearTestHooks;
    return hooks && hooks.codeEditorView ? hooks.codeEditorView.state.doc.toString() : null;
});

/** Load Blockly XML into the main workspace and return the count of top blocks. */
const loadWorkspaceXml = (page, xml) => page.evaluate(xmlText => {
    const {ScratchBlocks} = window.__spotpearTestHooks;
    const ws = ScratchBlocks.getMainWorkspace();
    ws.clear();
    const dom = ScratchBlocks.utils.xml.textToDom(xmlText);
    ScratchBlocks.Xml.domToWorkspace(dom, ws);
    return ws.getTopBlocks(false).length;
}, xml);

test.describe('SpotPear device (upload mode)', () => {
    test('select the device, get the hardware panel and generate Python from golden fixtures', async ({page}) => {
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));

        await page.goto('index.html');
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        // Realtime mode: no code editor mounted yet
        await expect(page.locator('.cm-editor')).toHaveCount(0);

        // Open the device library from the menu bar and pick the SpotPear board
        await page.getByText('No device selected').click();
        // Library items are <button id={deviceId}>; the name inside is a vendor link
        const spotpearCard = page.locator('button#spotpear').first();
        await expect(spotpearCard).toBeVisible();
        await spotpearCard.click();

        // Device selection launches the connection flow; there is no serial port in headless
        // Chromium, so close the modal whatever step it shows.
        const connectionModal = page.locator('#connectionModal, [aria-label="Connect"], .ReactModal__Content').first();
        if (await connectionModal.isVisible({timeout: 5000}).catch(() => false)) {
            await page.keyboard.press('Escape');
        }

        // Upload mode: the hardware panel with the code editor replaces the stage
        await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
        await expect(page.getByText('SpotPear C3-1.44').first()).toBeVisible();

        // Device categories appear in the toolbox (Display is SpotPear's)
        await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Display'})).toBeVisible();
        // Stock Scratch stage-only categories are gone in upload mode
        await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Motion'})).toHaveCount(0);

        await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.codeEditorView);

        for (const [xmlName, expectedName] of [
            ['spotpear-draw-shapes.xml', 'spotpear-draw-shapes.expected.py'],
            ['spotpear-timer.xml', 'spotpear-timer.expected.py']
        ]) {
            const topBlocks = await loadWorkspaceXml(page, fixture(xmlName));
            expect(topBlocks).toBeGreaterThan(0);
            // The golden file was written for API 1.0; the require_api line follows the bundled manifest.
            const apiMajorMinor = await page.evaluate(() => {
                const version = window.__spotpearTestHooks.vm.runtime.boards.get('spotpear').manifest.firmware.apiVersion;
                const [major, minor] = version.split('.');
                return `${major}.${minor}`;
            });
            const expected = fixture(expectedName).replace(/require_api\("[^"]+"\)/, `require_api("${apiMajorMinor}")`);
            // The generator itself must match the golden file byte-for-byte...
            const direct = await page.evaluate(() => {
                const {ScratchBlocks, pythonGenerator} = window.__spotpearTestHooks;
                return pythonGenerator.workspaceToCode(ScratchBlocks.getMainWorkspace());
            });
            expect(direct).toBe(expected);
            // ...and so must what the code editor shows (LF line endings)
            await expect.poll(() => readCodeEditor(page), {timeout: 10000}).toBe(expected);
        }

        // Sprites run on the board (docs/design-sprites-and-sound.md), so their costumes are editable in upload
        // mode: the Costumes tab is offered, and while it is active the stage and sprite pane replace the
        // hardware panel; the Code tab brings the hardware panel back. Sounds work the same way (decision 18).
        const costumesTab = page.getByRole('tab', {name: 'Costumes'});
        await expect(costumesTab).toBeVisible();
        await expect(page.getByRole('tab', {name: 'Sounds'})).toBeVisible();
        await costumesTab.click();
        await expect(page.locator('[class*="paint-editor_editor-container"]').first()).toBeVisible({timeout: 15000});
        await expect(page.locator('[class*="sprite-selector_sprite-selector"]').first()).toBeVisible();
        await expect(page.locator('[class*="gui_stage-and-target-wrapper"]').first()).toHaveClass(/show-stage/);
        await expect(page.locator('.cm-editor')).toHaveCount(0);
        await page.getByRole('tab', {name: 'Code'}).click();
        await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
        // The stage column stays mounted at zero width on the Code tab (the hide-stage class), so check the class.
        await expect(page.locator('[class*="gui_stage-and-target-wrapper"]').first()).toHaveClass(/hide-stage/);

        expect(pageErrors, 'uncaught exceptions').toEqual([]);
    });
});
