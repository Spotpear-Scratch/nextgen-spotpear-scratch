// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the search field above the block palette (docs/design-palette-search.md). Typing filters
 * the palette to the matching blocks of every category; clearing brings the categories back.
 */
test('the palette search filters the flyout and the clear button restores it', async ({page}) => {
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.getByText('No device selected').click();
    const card = page.locator('button#spotpear').first();
    await card.click();
    await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Display'})).toBeVisible();
    const flyoutTypes = () => page.evaluate(() => {
        const ws = window.__spotpearTestHooks.ScratchBlocks.getMainWorkspace();
        const flyoutWorkspace = ws.getFlyout().getWorkspace();
        return flyoutWorkspace.getTopBlocks(true).map(b => b.type);
    });
    const before = await flyoutTypes();
    expect(before.length).toBeGreaterThan(20);

    const search = page.getByTestId('palette-search');
    await search.fill('pixel');
    await expect(page.getByTestId('palette-search-count')).toBeVisible();
    await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Search'})).toBeVisible();
    await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Display'})).toHaveCount(0);
    const found = await flyoutTypes();
    expect(found.length).toBeGreaterThan(0);
    expect(found.every(t => t.toLowerCase().includes('pixel') || t.includes('draw'))).toBe(true);
    expect(found).toContain('spotpear_display_drawPixel');
    expect(found).not.toContain('spotpear_display_drawLine');

    await search.fill('draw line');
    await expect(page.getByTestId('palette-search-count')).toContainText(/\d+ blocks?/);
    const lines = await flyoutTypes();
    expect(lines).toContain('spotpear_display_drawLine');
    expect(lines).not.toContain('spotpear_display_drawPixel');
    expect(lines.length).toBeLessThan(before.length);

    await search.fill('zzzz nothing');
    await expect(page.getByTestId('palette-search-count')).toContainText('no blocks');
    expect(await flyoutTypes()).toEqual([]);

    await page.getByTestId('palette-search-clear').click();
    await expect(search).toHaveValue('');
    await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Display'})).toBeVisible();
    expect((await flyoutTypes()).length).toBe(before.length);

    // Escape clears too
    await search.fill('tone');
    await expect(page.getByTestId('palette-search-count')).toBeVisible();
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Sound'})).toBeVisible();
});
