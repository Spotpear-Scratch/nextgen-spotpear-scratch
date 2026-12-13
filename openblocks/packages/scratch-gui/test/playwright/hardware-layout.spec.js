const {test, expect} = require('@playwright/test');

test.describe('hardware panel layout', () => {
    test('the block palette has a drag handle: dragging widens the flyout, it persists, double-click resets', async ({page}) => {
        await page.goto('index.html');
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        const flyout = page.locator('.blocklyFlyout').first();
        await expect(flyout).toBeVisible();
        const handle = page.getByTestId('palette-splitter');
        await expect(handle).toBeVisible({timeout: 10000});
        const before = await flyout.boundingBox();
        const hb = await handle.boundingBox();
        expect(Math.abs((hb.x + (hb.width / 2)) - (before.x + before.width))).toBeLessThan(4);
        const hx = hb.x + (hb.width / 2);
        const hy = hb.y + (hb.height / 2);
        await page.mouse.move(hx, hy);
        await page.mouse.down();
        await page.mouse.move(hx + 80, hy, {steps: 5});
        await page.mouse.move(hx + 150, hy, {steps: 5});
        await page.mouse.up();
        const wider = await flyout.boundingBox();
        expect(Math.round(wider.width)).toBe(Math.round(before.width) + 150);
        // the stored value is the flyout's own width (the box above includes its 1 px border)
        const logicalWidth = await page.evaluate(() =>
            window.__spotpearTestHooks.ScratchBlocks.getMainWorkspace().getFlyout()
                .getWidth());
        expect(logicalWidth).toBe(Math.round(before.width) - 1 + 150);
        expect(await page.evaluate(() => window.localStorage.getItem('spotpear.paletteWidth'))).toBe(String(logicalWidth));
        // the width comes back after a reload
        await page.reload();
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await expect(page.locator('.blocklyFlyout').first()).toBeVisible();
        const flyoutWidth = async () => {
            const box = await page.locator('.blocklyFlyout')
                .first()
                .boundingBox();
            return Math.round(box.width);
        };
        await expect.poll(flyoutWidth, {timeout: 10000}).toBe(Math.round(wider.width));
        // double-click: back to the automatic width
        await page.getByTestId('palette-splitter').dblclick();
        await expect.poll(flyoutWidth, {timeout: 10000}).toBe(Math.round(before.width));
        expect(await page.evaluate(() => window.localStorage.getItem('spotpear.paletteWidth'))).toBeNull();
    });
    test('a long generated line does not widen the panel, and the handles resize it', async ({page}) => {
        await page.goto('index.html');
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await page.getByText('No device selected').click();
        await page.locator('button#spotpear').first()
            .click();
        // dismiss the connection modal that opens on selection
        const closeButton = page
            .locator('#connectionModal [aria-label="Close"], .ReactModal__Content [aria-label="Close"]')
            .first();
        if (await closeButton.count()) await closeButton.click();
        await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});

        const panel = page.getByTestId('hardware-panel');
        const before = await panel.boundingBox();

        // Put a very long line into the code editor (what a 16x16 image block generates) through the test hook.
        await page.evaluate(() => {
            const view = window.__spotpearTestHooks.codeEditorView;
            const line = `img = "${'1010'.repeat(400)}"\n`;
            view.dispatch({changes: {from: 0, to: view.state.doc.length, insert: line}});
        });
        await page.waitForTimeout(300);
        const after = await panel.boundingBox();
        expect(Math.round(after.width)).toBe(Math.round(before.width));
        // and the editor scrolls horizontally instead
        const scrollable = await page
            .locator('.cm-scroller')
            .first()
            .evaluate(el => el.scrollWidth > el.clientWidth);
        expect(scrollable).toBe(true);

        // Drag the panel's left edge 120 px to the left: the panel gets wider.
        const handle = page.getByTestId('hardware-panel-splitter');
        const hb = await handle.boundingBox();
        const hx = hb.x + (hb.width / 2);
        const hy = hb.y + (hb.height / 2);
        await page.mouse.move(hx, hy);
        await page.mouse.down();
        await page.mouse.move(hx - 60, hy, {steps: 5});
        await page.mouse.move(hx - 120, hy, {steps: 5});
        await page.mouse.up();
        const wider = await panel.boundingBox();
        expect(Math.round(wider.width)).toBe(Math.round(before.width) + 120);

        // Drag the console divider 80 px up: the console gets taller.
        const consoleBox = page.getByTestId('hardware-console-panel');
        const cBefore = await consoleBox.boundingBox();
        const ch = await page.getByTestId('hardware-console-splitter').boundingBox();
        const cx = ch.x + (ch.width / 2);
        const cy = ch.y + (ch.height / 2);
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx, cy - 80, {steps: 8});
        await page.mouse.up();
        const cAfter = await consoleBox.boundingBox();
        expect(Math.round(cAfter.height)).toBe(Math.round(cBefore.height) + 80);

        // The sizes survive a reload.
        await page.reload();
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await page.getByText('No device selected').click();
        await page.locator('button#spotpear').first()
            .click();
        if (await closeButton.count()) await closeButton.click();
        await expect(page.getByTestId('hardware-panel')).toBeVisible({timeout: 15000});
        const reloaded = await page.getByTestId('hardware-panel').boundingBox();
        expect(Math.round(reloaded.width)).toBe(Math.round(before.width) + 120);
    });
});
