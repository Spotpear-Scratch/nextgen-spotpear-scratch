// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the About box (docs/design-repo-migration.md decision 12) and a browser that cannot reach
 * boards (TODO 24), both from the mock-ups approved on 2026-12-13.
 */

test.describe('About SpotPear Blocks', () => {
    test('the Settings menu opens the About box with the version, the boards and the links', async ({page}) => {
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
        await page.goto('index.html');
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        await page.getByText('Settings', {exact: true}).click();
        await page.getByTestId('spotpear-about-item').click();
        const about = page.getByTestId('spotpear-about');
        await expect(about).toBeVisible();
        await expect(about).toContainText('SpotPear Blocks');
        await expect(about).toContainText(/Version \d+\.\d+\.\d+/);
        await expect(about).toContainText(/not affiliated/i);
        await expect(about.locator('a[href^="https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch"]').first())
            .toBeVisible();
        expect(pageErrors).toEqual([]);
    });
});

test.describe('A browser without Web Serial, WebUSB or Web Bluetooth', () => {
    test('the connect dialog says so; the header keeps a reminder', async ({page}) => {
        // Firefox and Safari, played in Chromium by removing the three APIs before the editor loads.
        await page.addInitScript(() => {
            for (const api of ['serial', 'usb', 'bluetooth']) {
                delete Navigator.prototype[api];
                delete navigator[api];
            }
        });
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
        await page.goto('index.html');
        await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
        expect(await page.evaluate(() => 'serial' in navigator)).toBe(false);
        await page.getByText('No device selected').click();
        await page.locator('button#spotpear').first()
            .click();
        await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});

        await expect(page.getByTestId('browser-reminder')).toHaveText('Upload needs Chrome, Edge or Opera');
        await expect(page.getByTestId('upload-button')).toBeDisabled();
        await expect(page.getByTestId('upload-button')).toHaveAttribute('title', 'Upload needs Chrome, Edge or Opera');

        await page.getByTestId('connection-status').click();
        await expect(page.getByTestId('connect-outcome')).toHaveAttribute('data-outcome', 'noBrowser');
        await expect(page.getByText('This browser cannot reach boards')).toBeVisible();
        await page.getByText('Keep working without a board').click();
        await expect(page.getByTestId('connect-outcome')).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });
});
