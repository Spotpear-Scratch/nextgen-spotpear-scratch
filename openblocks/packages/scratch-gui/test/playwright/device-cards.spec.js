// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the device library draws every board card's icon in the same 300:186 box, whatever the
 * icon's own shape (the 1.28 BOX's product photo is taller than the other two: session 14).
 */
test('the board cards of the device library are the same size', async ({page}) => {
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.getByText('No device selected').click();
    const ids = ['spotpear', 'spotpears3amoled', 'spotpears3box'];
    const sizes = {};
    for (const id of ids) {
        const img = page.locator(`button#${id} img`).first();
        await expect(img).toBeVisible();
        const box = await img.boundingBox();
        sizes[id] = {w: Math.round(box.width), h: Math.round(box.height)};
    }
    const heights = new Set(Object.values(sizes).map(s => s.h));
    const widths = new Set(Object.values(sizes).map(s => s.w));
    expect(heights.size, JSON.stringify(sizes)).toBe(1);
    expect(widths.size, JSON.stringify(sizes)).toBe(1);
    const {w, h} = sizes.spotpear;
    expect(Math.abs((w / h) - (300 / 186)), JSON.stringify(sizes)).toBeLessThan(0.05);
});
