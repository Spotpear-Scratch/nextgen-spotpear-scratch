// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: choosing "Unselect device" in the device library takes the editor back to plain Scratch
 * (realtime mode: the stage instead of the hardware panel, Scratch's own categories), and a board can be chosen
 * again afterwards (TODO 25; SPOTPEAR-PORT.md "Device selection and modes").
 */

const closeConnectionDialog = async page => {
    const dialog = page.locator('.ReactModal__Content').first();
    if (await dialog.isVisible({timeout: 5000}).catch(() => false)) await page.keyboard.press('Escape');
};

const chooseInLibrary = async (page, opener, cardId) => {
    await page.getByText(opener).first()
        .click();
    const card = page.locator(`button[id="${cardId}"]`).first();
    await expect(card).toBeVisible();
    await card.click();
};

test('unselecting the board returns to realtime Scratch, and a board can be chosen again', async ({page}) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message || String(err)));
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();

    await chooseInLibrary(page, 'No device selected', 'spotpear');
    await closeConnectionDialog(page);
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Motion'})).toHaveCount(0);

    await chooseInLibrary(page, 'SpotPear C3-1.44', 'null'); // the "Unselect device" card (deviceId 'null')
    await expect(page.locator('.cm-editor')).toHaveCount(0, {timeout: 15000});
    await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Motion'})).toBeVisible();
    await expect(page.locator('.blocklyToolboxCategoryLabel', {hasText: 'Display'})).toHaveCount(0);
    expect(await page.evaluate(() => {
        const {vm} = window.__spotpearTestHooks;
        return {device: vm.runtime.getDevice().deviceId, realtime: vm.runtime.isRealtimeMode()};
    })).toEqual({device: null, realtime: true});
    await expect(page.getByText('No device selected').first()).toBeVisible();

    await chooseInLibrary(page, 'No device selected', 'spotpear');
    await closeConnectionDialog(page);
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    expect(pageErrors).toEqual([]);
});
