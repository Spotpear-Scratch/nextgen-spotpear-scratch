// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: SpotPear Blocks has no online community, so Scratch's "coming soon" placeholders for it
 * are hidden (the user, 2026-12-13; docs/design-repo-migration.md decision 12): Share, See Project Page, My Stuff
 * and the account menu that reads "scratch-cat". Both pages the site serves are checked.
 */
for (const pagePath of ['index.html', 'standalone.html']) {
    test(`${pagePath}: no Share, project page, My Stuff or Scratch account placeholders`, async ({page}) => {
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
        await page.goto(pagePath);
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        // the menu bar itself is there (the file menu), so an empty result is not a page that failed to render
        await expect(page.getByText('File', {exact: true}).first()).toBeVisible();
        await expect(page.getByText('Share', {exact: true})).toHaveCount(0);
        await expect(page.getByText('See Project Page', {exact: true})).toHaveCount(0);
        await expect(page.getByText('scratch-cat', {exact: true})).toHaveCount(0);
        await expect(page.locator('[class*="mystuff-button"], [class*="account-nav-menu"]')).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });
}
