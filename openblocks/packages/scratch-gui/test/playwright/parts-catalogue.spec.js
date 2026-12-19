// @ts-check
const fs = require('fs');
const path = require('path');
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the parts catalogue in the Wiring tab's parts library (docs/design-parts-catalogue.md, "In
 * the editor"). The search goes over the bundled parts and the parts listing; filters by status and target narrow
 * it; every result and every card of the parts list has an ⓘ with the part's details; a MakeCode result opens the
 * pack library's importer with its repository filled in.
 *
 * The listing is the unit tests' fixture, put in place before the page loads (`window.__spotpearPartsListing`,
 * development builds), so the spec does not depend on the generated listing. One test runs without it: the
 * library then loads its listing chunk when it opens, and not before.
 *
 * The selectors are data attributes (`data-result`, `data-filter`, `data-action`, `data-part-info`), apart from the
 * texts the other wiring specs use to open the editor.
 */

const FIXTURE = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/parts-listing.json'), 'utf8'));

/**
 * Open the editor with the C3 chosen and the Wiring tab shown.
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {?object} listing - the parts listing to use instead of the bundled one, null for the bundled one
 * @returns {Promise<Array<string>>} page errors collected so far
 */
const openWiringOnC3 = async (page, listing) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    if (listing) {
        await page.addInitScript(data => {
            window.__spotpearPartsListing = data;
        }, listing);
    }
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.getByText('No device selected').click();
    await page.locator('button#spotpear').first()
        .click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    await page.getByRole('tablist').getByRole('tab')
        .last()
        .click();
    await expect(page.locator('[data-part="board"]').first()).toBeVisible();
    return pageErrors;
};

const openLibrary = async page => {
    await page.getByRole('button', {name: 'Add parts'}).click();
    const library = page.getByTestId('wiring-library');
    await expect(library.getByTestId('wiring-library-count')).toContainText('We know of');
    return library;
};

const resultKeys = library => library.locator('[data-result]').evaluateAll(rows => rows
    .map(row => row.getAttribute('data-result')));

test.describe('The parts catalogue', () => {
    test('search, filters, details and the MakeCode import', async ({page}) => {
        const pageErrors = await openWiringOnC3(page, FIXTURE);
        const library = await openLibrary(page);

        // Every word of the query must match; results show their status and where they work, ESP32 (this board) first.
        await library.getByRole('searchbox').fill('humidity temp');
        await expect.poll(() => resultKeys(library)).toEqual([
            'part:bmp280-aht20', 'listing:bme280', 'listing:sht31d', 'listing:dht11'
        ]);
        const bme = library.locator('[data-result="listing:bme280"]');
        await expect(bme.locator('[data-status]')).toHaveText('Driver');
        await expect(bme.locator('[data-target]').first()).toHaveAttribute('data-target', 'esp32');

        // The details: chips, addresses, support per target, sources with links that open elsewhere.
        await bme.locator('[data-part-info]').click();
        const details = page.getByTestId('wiring-part-details');
        await expect(details).toContainText('I2C addresses0x76, 0x77');
        await expect(details).toContainText('ESP32 (this board): works');
        const link = details.locator('a', {hasText: 'adafruit_bme280'});
        await expect(link).toHaveAttribute('href', 'https://github.com/adafruit/Adafruit_CircuitPython_BME280');
        await expect(link).toHaveAttribute('target', '_blank');
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        await page.keyboard.press('Escape');
        await expect(details).toHaveCount(0);
        // Escape closed the details, not the library.
        await expect(library).toBeVisible();

        // Filters: MakeCode on ESP32, with counts.
        await library.getByRole('searchbox').fill('');
        const makecode = library.locator('[data-filter="status:makecode"]');
        await expect(makecode).toHaveText('MakeCode (5)');
        await makecode.click();
        await library.locator('[data-filter="target:esp32"]').click();
        await expect.poll(() => resultKeys(library)).toEqual([
            'listing:dht11', 'listing:pxt-pybit', 'listing:tm1637', 'listing:wukong'
        ]);

        // "Import this extension" closes the library and opens the importer with the repository filled in.
        await library.locator('[data-result="listing:pxt-pybit"] [data-action="import"]').click();
        await expect(page.getByTestId('wiring-library')).toHaveCount(0);
        await expect(page.locator('#addPackUrl')).toHaveValue('https://github.com/siyeenove/pxt_pybit');
        await expect(page.getByRole('button', {name: 'Import from MakeCode'})).toBeVisible();
        expect(pageErrors).toEqual([]);
    });

    test('the ⓘ of a card on the parts list', async ({page}) => {
        const pageErrors = await openWiringOnC3(page, FIXTURE);
        const card = page.locator('[data-catalogue-part="neopixel"]').locator('xpath=..');
        await card.locator('[data-part-info]').click();
        const details = page.getByTestId('wiring-part-details');
        await expect(details).toContainText('Addressable RGB LED strip');
        await expect(details).toContainText('Comes with the editor');
        await details.getByRole('button', {name: 'Close'}).click();
        await expect(details).toHaveCount(0);
        // The ⓘ does not place the part.
        await expect(page.locator('[data-part^="neopixel"]')).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });

    test('the listing is a chunk of its own, loaded when the library opens', async ({page}) => {
        // Chromium reports the chunk's request; Firefox does not for a file:// page, so the chunks webpack has
        // loaded (named in a development build) are asked too.
        const requested = [];
        page.on('request', request => {
            if (/parts-listing/.test(request.url())) requested.push(request.url());
        });
        const loaded = async () => requested.length > 0 || await page.evaluate(() => (self.webpackChunkGUI || [])
            .some(chunk => chunk[0].includes('parts-listing')));
        const pageErrors = await openWiringOnC3(page, null);
        expect(await loaded()).toBe(false);
        const library = await openLibrary(page);
        expect(await loaded()).toBe(true);
        // Whatever the listing holds, the bundled parts are found.
        await library.getByRole('searchbox').fill('servo');
        await expect(library.locator('[data-result="part:servo"]')).toBeVisible();
        expect(pageErrors).toEqual([]);
    });
});
