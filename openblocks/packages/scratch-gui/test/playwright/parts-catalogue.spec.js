// @ts-check
const fs = require('fs');
const path = require('path');
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the parts catalogue in the Wiring tab's parts library (docs/design-parts-catalogue.md, "In
 * the editor"). The search goes over the bundled parts and the parts listing; filters by status and target narrow
 * it; every result and every card of the parts list has an ⓘ with the part's details; "Import this extension" (on any
 * result with a MakeCode route for the board) imports the extension at once in the import window: where it comes
 * from, the stages, the drafts added. GitHub is served from the importer's test fixtures by `page.route`, at the
 * commit the listing names: no network. The details' Translate button is tried with a stand-in for the browser's
 * on-device Translator API (`window.Translator`), in German.
 *
 * The listing is the unit tests' fixture, put in place before the page loads (`window.__spotpearPartsListing`,
 * development builds), so the spec does not depend on the generated listing. One test runs without it: the
 * library then loads its listing chunk when it opens, and not before.
 *
 * The selectors are data attributes (`data-result`, `data-filter`, `data-action`, `data-part-info`), apart from the
 * texts the other wiring specs use to open the editor.
 */

const FIXTURE = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/parts-listing.json'), 'utf8'));
const PYBIT = path.resolve(__dirname, '../../../spotpear-makecode-import/test/fixtures/siyeenove_pxt_pybit');
const PYBIT_COMMIT = '4f6c1d2b9a8e7f6051423e3d2c1b0a9f8e7d6c5b';

/** The texts the helpers look for, by the app's language. */
const TEXTS = {
    en: {noDevice: 'No device selected', addParts: 'Add parts', known: 'We know of'},
    de: {noDevice: 'Kein Gerät ausgewählt', addParts: 'Bauteile hinzufügen', known: 'Wir kennen'}
};

/**
 * GitHub as the importer sees it: Siyeenove's pxt_pybit at the commit the listing names; anything else is not
 * there. The C++ toolchain answers 404 (a site without it), so nothing is downloaded.
 * @param {import('@playwright/test').Page} page - the editor page
 * @returns {Promise<Array<string>>} the GitHub URLs asked for, in order
 */
const serveGitHub = async page => {
    const asked = [];
    await page.route(/^https:\/\/([a-z.]*github\.com|raw\.githubusercontent\.com)\//, route => {
        const url = route.request().url();
        asked.push(url);
        const raw = new RegExp(`^https://raw\\.githubusercontent\\.com/siyeenove/pxt_pybit/${PYBIT_COMMIT}/(.+)$`)
            .exec(url);
        const file = raw ? path.join(PYBIT, decodeURIComponent(raw[1])) : null;
        const headers = {'access-control-allow-origin': '*'};
        if (file && file.startsWith(PYBIT) && fs.existsSync(file)) {
            return route.fulfill({status: 200, headers, body: fs.readFileSync(file)});
        }
        return route.fulfill({status: 404, headers, body: 'not found'});
    });
    return asked;
};

/**
 * Open the editor with the C3 chosen and the Wiring tab shown.
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {?object} listing - the parts listing to use instead of the bundled one, null for the bundled one
 * @param {string} [locale] - the app's language (TEXTS)
 * @returns {Promise<Array<string>>} page errors collected so far
 */
const openWiringOnC3 = async (page, listing, locale = 'en') => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    if (listing) {
        await page.addInitScript(data => {
            window.__spotpearPartsListing = data;
        }, listing);
    }
    await page.goto(locale === 'en' ? 'index.html' : `index.html?locale=${locale}`);
    await page.getByText(TEXTS[locale].noDevice).click();
    await page.locator('button#spotpear').first()
        .click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    await page.getByRole('tablist').getByRole('tab')
        .last()
        .click();
    await expect(page.locator('[data-part="board"]').first()).toBeVisible();
    return pageErrors;
};

const openLibrary = async (page, locale = 'en') => {
    await page.getByRole('button', {name: TEXTS[locale].addParts}).click();
    const library = page.getByTestId('wiring-library');
    await expect(library.getByTestId('wiring-library-count')).toContainText(TEXTS[locale].known);
    return library;
};

const resultKeys = library => library.locator('[data-result]').evaluateAll(rows => rows
    .map(row => row.getAttribute('data-result')));

test.describe('The parts catalogue', () => {
    test('search, filters, details and the MakeCode routes', async ({page}) => {
        const pageErrors = await openWiringOnC3(page, FIXTURE);
        const library = await openLibrary(page);

        // Every word of the query must match; results show their status and where they work, ESP32 (this board) first.
        // The bundled parts (the BME280, the DHT and the SHT3x fetch their driver) come before the listing's entries.
        await library.getByRole('searchbox').fill('humidity temp');
        await expect.poll(() => resultKeys(library)).toEqual([
            'part:bme280', 'part:bmp280-aht20', 'part:dht', 'part:sht3x', 'listing:bme680', 'listing:sht31d',
            'listing:dht11'
        ]);
        const bme = library.locator('[data-result="listing:bme680"]');
        await expect(bme.locator('[data-status]')).toHaveText('Driver');
        await expect(bme.locator('[data-target]').first()).toHaveAttribute('data-target', 'esp32');

        // The details: chips, addresses, support per target, sources with links that open elsewhere.
        await bme.locator('[data-part-info]').click();
        const details = page.getByTestId('wiring-part-details');
        await expect(details).toContainText('I2C addresses0x76, 0x77');
        await expect(details).toContainText('ESP32 (this board): works');
        const link = details.locator('a', {hasText: 'adafruit_bme680'});
        await expect(link).toHaveAttribute('href', 'https://github.com/adafruit/Adafruit_CircuitPython_BME680');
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

        // An extension with MakeCode routes: the SSD1306 is a driver entry, and its details let one choose.
        await library.locator('[data-filter="status:makecode"]').click();
        await library.locator('[data-filter="target:esp32"]').click();
        await library.getByRole('searchbox').fill('ssd1306');
        const ssd = library.locator('[data-result="listing:ssd1306"]');
        await expect(ssd.locator('[data-status]')).toHaveText('Driver');
        await expect(ssd.locator('[data-action="import"]')).toBeEnabled();
        await ssd.locator('[data-part-info]').click();
        const choices = page.getByTestId('wiring-part-details').locator('[data-import-choice]');
        await expect(choices).toHaveCount(2);
        await expect(choices.first()).toHaveAttribute('data-import-choice', 'Tinkertanker/pxt-oled-ssd1306');
        await expect(choices.first().locator('input')).toBeChecked();
        await page.keyboard.press('Escape');
        expect(pageErrors).toEqual([]);
    });

    test('"Import this extension" imports at once, says where from, and adds the blocks', async ({page}) => {
        const pageErrors = await openWiringOnC3(page, FIXTURE);
        const github = await serveGitHub(page);
        const library = await openLibrary(page);
        await library.getByRole('searchbox').fill('pybit car');
        await library.locator('[data-result="listing:pxt-pybit"] [data-action="import"]').click();
        await expect(page.getByTestId('wiring-library')).toHaveCount(0);

        // No address to fill in, no second button: the window shows the source and the stages.
        const win = page.getByTestId('makecode-import');
        await expect(win).toBeVisible();
        await expect(page.locator('#addPackUrl')).toHaveCount(0);
        const source = win.getByTestId('makecode-import-source');
        await expect(source.locator('[data-source-field="repo"] a'))
            .toHaveAttribute('href', 'https://github.com/siyeenove/pxt_pybit');
        await expect(source.locator('[data-source-field="version"] a'))
            .toHaveAttribute('href', `https://github.com/siyeenove/pxt_pybit/tree/${PYBIT_COMMIT}`);
        await expect(source.locator('[data-source-field="licence"]')).toHaveText('MIT');
        await expect(win.getByTestId('makecode-import-stages').locator('li')).toHaveText([
            'Fetch', 'Translate', 'C++', 'Add'
        ]);

        await expect(win).toHaveAttribute('data-phase', 'done', {timeout: 60000});
        await expect(win).toContainText('Pybit added as a draft');
        await expect(source.locator('[data-source-field="version"]')).toContainText('pxt-pybit 1.0.2');
        await expect(win.getByTestId('makecode-import-progress')).toHaveText('26 blocks added');
        await win.getByTestId('makecode-import-report-toggle').click();
        await expect(win.locator('#makecodeReport')).toBeVisible();
        // Every file came from the commit the listing checked.
        expect(github.length).toBeGreaterThan(0);
        expect(github.every(url => url.includes(`/siyeenove/pxt_pybit/${PYBIT_COMMIT}/`))).toBe(true);
        await win.getByTestId('makecode-import-close').click();
        await expect(win).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });

    test('a failed import says why in place; Cancel stops one under way', async ({page}) => {
        const pageErrors = await openWiringOnC3(page, FIXTURE);
        // GitHub has nothing: the import stops at Fetch.
        await page.route(/^https:\/\/([a-z.]*github\.com|raw\.githubusercontent\.com)\//, route => route.fulfill(
            {status: 404, headers: {'access-control-allow-origin': '*'}, body: 'not found'}));
        let library = await openLibrary(page);
        await library.getByRole('searchbox').fill('wukong');
        await library.locator('[data-result="listing:wukong"] [data-action="import"]').click();
        const win = page.getByTestId('makecode-import');
        await expect(win).toHaveAttribute('data-phase', 'failed', {timeout: 60000});
        await expect(win.getByTestId('makecode-import-error')).toContainText('No pxt.json in elecfreaks/pxt-wukong');
        const fetchStage = win.getByTestId('makecode-import-stages').locator('li')
            .first();
        await expect(fetchStage).toHaveAttribute('data-stage-state', 'failed');
        await win.getByTestId('makecode-import-close').click();
        await expect(win).toHaveCount(0);

        // An answer that never comes: Cancel closes the window.
        await page.unrouteAll();
        await page.route(/^https:\/\/([a-z.]*github\.com|raw\.githubusercontent\.com)\//, () => {});
        await page.getByRole('tablist').getByRole('tab')
            .last()
            .click();
        library = await openLibrary(page);
        await library.getByRole('searchbox').fill('wukong');
        await library.locator('[data-result="listing:wukong"] [data-action="import"]').click();
        await expect(win.getByTestId('makecode-import-progress')).toHaveText('Asking GitHub for elecfreaks/pxt-wukong…');
        await win.getByTestId('makecode-import-cancel').click();
        await expect(win).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });

    test('the details translate the listing\'s English on this computer, where the browser can', async ({page}) => {
        // A stand-in for Chrome's on-device Translator API: a model to download, then "translations".
        await page.addInitScript(() => {
            window.__translatorCalls = [];
            window.Translator = {
                availability: () => Promise.resolve('downloadable'),
                create: options => {
                    window.__translatorCalls.push(`create ${options.sourceLanguage}->${options.targetLanguage}`);
                    const monitor = new EventTarget();
                    options.monitor(monitor);
                    return new Promise(resolve => {
                        window.__finishDownload = () => {
                            const progress = new Event('downloadprogress');
                            progress.loaded = 1;
                            monitor.dispatchEvent(progress);
                            resolve({translate: text => Promise.resolve(`DE: ${text}`)});
                        };
                        const progress = new Event('downloadprogress');
                        progress.loaded = 0.3;
                        setTimeout(() => monitor.dispatchEvent(progress), 0);
                    });
                }
            };
        });
        const pageErrors = await openWiringOnC3(page, FIXTURE, 'de');
        const library = await openLibrary(page, 'de');
        await library.getByRole('searchbox').fill('ssd1306');
        await library.locator('[data-result="listing:ssd1306"] [data-part-info]').click();
        const details = page.getByTestId('wiring-part-details');
        const translate = details.locator('[data-action="translate"]');
        await expect(translate).toHaveText('Übersetzen');
        await translate.click();
        await expect(details.getByRole('status')).toContainText('30');
        await page.evaluate(() => window.__finishDownload());
        await expect(details).toContainText('DE: Small OLED display, 128 by 64 pixels');
        await expect(details.locator('[data-translation="machine"]')).toBeVisible();
        expect(await page.evaluate(() => window.__translatorCalls)).toEqual(['create en->de']);
        expect(pageErrors).toEqual([]);
    });

    test('no Translate button in English', async ({page}) => {
        await page.addInitScript(() => {
            window.Translator = {availability: () => Promise.resolve('available')};
        });
        const pageErrors = await openWiringOnC3(page, FIXTURE);
        const library = await openLibrary(page);
        await library.getByRole('searchbox').fill('ssd1306');
        await library.locator('[data-result="listing:ssd1306"] [data-part-info]').click();
        const details = page.getByTestId('wiring-part-details');
        await expect(details).toContainText('Small OLED display');
        await expect(details.locator('[data-action="translate"]')).toHaveCount(0);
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
