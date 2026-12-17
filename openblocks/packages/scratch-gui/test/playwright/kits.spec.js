// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: kits and part versions (docs/design-kits.md). The micro:bit Pybit robot car is a tile of
 * its own after the BBC micro:bit in the device library. Choosing it selects the micro:bit, adds the Pybit pack,
 * lays the car out on the Wiring tab with the micro:bit plugged into its socket, records the kit in the project
 * and asks which micro:bit the person has: the kit's recommended V2 is in force, and the table compares V1 and V2
 * for what the car uses (`compareVariants`): its IR receiver is on P9, which a V1's LED display uses, and the
 * Pybit's blocks need a V2. The choice is the board's version everywhere: the V1 | V2 switch, the pads the board
 * uses itself on the Wiring tab, and what the checker warns about.
 */

const KIT_TILE = 'button#bbcmicrobit-kit-microbit-pybit';

/**
 * Open the editor and choose the Pybit kit in the device library.
 * @param {import('@playwright/test').Page} page - the editor page
 * @returns {Promise<Array<string>>} page errors collected so far
 */
const chooseKit = async page => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.getByText('No device selected').click();
    // the kit follows its board in the library
    const tiles = await page.locator('button[id^="bbcmicrobit"]').evaluateAll(buttons => buttons.map(b => b.id));
    expect(tiles.slice(0, 2)).toEqual(['bbcmicrobit', 'bbcmicrobit-kit-microbit-pybit']);
    await expect(page.locator(KIT_TILE)).toHaveAttribute('data-kit', 'microbit-pybit');
    await page.locator(KIT_TILE).click();
    return pageErrors;
};

const question = page => page.getByTestId('spotpear-variant-compare');
const row = (page, kind) => question(page).locator(`tr[data-kind="${kind}"]`);
// The table's columns follow the kit's list of versions: V2, then V1.
const cell = (page, kind, column) => row(page, kind).locator('td')
    .nth(column);
const versionSwitch = page => page.getByTestId('board-variant-switch').first();
const verdict = (page, code) => page.locator(`[data-verdict="${code}"]`);

test.describe('Kits and part versions', () => {
    test('the Pybit kit: the micro:bit, the pack, the car on the Wiring tab and the version question', async ({page}) => {
        const pageErrors = await chooseKit(page);
        await expect(question(page)).toBeVisible({timeout: 15000});
        await expect.poll(() => page.evaluate(() => window.__spotpearTestHooks.vm.runtime.getDevice().deviceId))
            .toBe('bbcmicrobit');

        // The kit's recommendation is in force; both versions are offered, with how to tell them apart.
        await expect(page.getByTestId('spotpear-variant-v2')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByTestId('spotpear-variant-v1')).toHaveAttribute('aria-pressed', 'false');
        await expect(versionSwitch(page).locator('button[aria-pressed=true]')).toHaveAttribute('data-variant', 'v2');
        expect(await page.evaluate(() => window.localStorage.getItem('spotpear.boardVariants')))
            .toBe('{"bbc-microbit":"v2"}');

        // What differs with this kit: P9 is free on a V2, the V1's LED display uses it (with the way around it);
        // the facts side by side; the kit's note that the Pybit's blocks need a V2.
        await expect(question(page).locator('thead th')).toHaveText([/.+/, 'V2', 'V1']);
        await expect(row(page, 'pin')).toHaveCount(1);
        await expect(row(page, 'pin').locator('th')).toContainText('P9');
        await expect(cell(page, 'pin', 0)).toContainText('✓');
        await expect(cell(page, 'pin', 1)).toContainText('!');
        await expect(cell(page, 'pin', 1)).toContainText('LED Col 7');
        await expect(cell(page, 'pin', 1)).toContainText('display.off()');
        await expect(cell(page, 'pin', 0)).not.toContainText('display.off()');
        await expect(row(page, 'fact')).toHaveCount(2);
        await expect(cell(page, 'note', 0)).toHaveText('');
        await expect(cell(page, 'note', 1)).toContainText('V2');

        // The kit's pack is in the toolbox and the project records the kit.
        expect(await page.evaluate(() => window.__spotpearTestHooks.vm.runtime.packs.has('pybit'))).toBe(true);
        expect(await page.evaluate(() => JSON.parse(window.__spotpearTestHooks.vm.toJSON()).spotpear.kit))
            .toEqual({id: 'microbit-pybit'});

        // "I have a V1": the switch, the board's pinout and the remembered choice follow.
        await page.getByTestId('spotpear-variant-v1').click();
        await expect(page.getByTestId('spotpear-variant-v1')).toHaveAttribute('aria-pressed', 'true');
        await expect(versionSwitch(page).locator('button[aria-pressed=true]')).toHaveAttribute('data-variant', 'v1');
        expect(await page.evaluate(() => window.localStorage.getItem('spotpear.boardVariants')))
            .toBe('{"bbc-microbit":"v1"}');
        await page.getByTestId('spotpear-variant-close').click();
        await expect(question(page)).toHaveCount(0);

        // The Wiring tab: the micro:bit plugged into the car's socket, no wire drawn for the join.
        await page.getByRole('tablist').getByRole('tab')
            .last()
            .click();
        await expect(page.locator('[data-part="pybit"]').first()).toBeVisible();
        await expect(page.locator('[data-part="board"]').first()).toBeVisible();
        await expect(page.locator('[data-wire]')).toHaveCount(0);
        const saved = await page.evaluate(() => window.__spotpearTestHooks.vm.runtime.wiring);
        expect(saved.parts.map(part => part.part)).toEqual(['bbc-microbit', 'siyeenove-pybit']);
        expect(saved.plugs).toEqual([{part: 'board', header: 'edge', into: {part: 'pybit', header: 'socket'}}]);

        // On a V1 the car's IR receiver shares P9 with the LED display: a warning, gone on a V2.
        await expect(verdict(page, 'BOARD-USES-PIN')).toHaveCount(1);
        await expect(verdict(page, 'BOARD-USES-PIN')).toHaveAttribute('data-level', 'warning');
        await expect(verdict(page, 'BOARD-USES-PIN')).toContainText('P9');
        await versionSwitch(page).locator('button[data-variant="v2"]')
            .click();
        await expect(verdict(page, 'BOARD-USES-PIN')).toHaveCount(0);
        // the version's own facts are unchanged by the car: P12 is reserved on both
        await expect(verdict(page, 'CAUTION-PIN')).toHaveCount(1);
        expect(pageErrors).toEqual([]);
    });

    test('"Find out when I connect" keeps the recommended V2; the ⓘ shows the same table later', async ({page}) => {
        const pageErrors = await chooseKit(page);
        await expect(question(page)).toBeVisible({timeout: 15000});
        await page.getByTestId('spotpear-variant-later').click();
        await expect(question(page)).toHaveCount(0);
        await expect(versionSwitch(page).locator('button[aria-pressed=true]')).toHaveAttribute('data-variant', 'v2');

        // The ⓘ next to the switch: the kit's comparison, to read, not a question.
        await page.getByTestId('board-variant-compare').first()
            .click();
        await expect(question(page)).toBeVisible();
        await expect(page.getByTestId('spotpear-variant-v1')).toHaveCount(0);
        await expect(page.getByTestId('spotpear-variant-later')).toHaveCount(0);
        await expect(cell(page, 'pin', 1)).toContainText('!');
        await expect(cell(page, 'note', 1)).toContainText('V2');
        await page.getByTestId('spotpear-variant-close').click();
        await expect(question(page)).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });
});
