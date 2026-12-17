// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: the Wiring tab (docs/design-wiring.md) and what a change of board does to the diagram
 * (docs/design-board-switch.md decisions 4 and 5). The tab places the chosen board itself; a part comes from the
 * parts list; a wire is drawn by clicking one pad, then another. While a wire is pending, the rule engine
 * (`connectionTargets` of `@spotpear/boards`) marks every other pad: one that fits, one that fits with a warning, one
 * that is refused. A refused wire is not drawn and a toast names the rule. Choosing another board keeps the
 * diagram: each wire on the old board moves to a pad of the new one that can do the same (`fitBoardWires`), and a
 * wire no pad fits is left off and reported.
 *
 * The selectors are data attributes (`data-part`, `data-pin`, `data-pad-state`, `data-verdict`, the toast's
 * `data-code`), not the English texts, apart from the device button the other specs open the library with.
 */

const SENSOR = 'bmp280-aht20-1';
const SERVO = 'servo-1';

/**
 * Open the editor with the C3 chosen and the Wiring tab shown.
 * @param {import('@playwright/test').Page} page - the editor page
 * @returns {Promise<Array<string>>} page errors collected so far
 */
const openWiringOnC3 = async page => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.getByText('No device selected').click();
    await page.locator('button#spotpear').first()
        .click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    // The Wiring tab is the last of the editor's tabs (Code, Costumes, Sounds, Wiring).
    await page.getByRole('tablist').getByRole('tab')
        .last()
        .click();
    await expect(page.locator('[data-part="board"]').first()).toBeVisible();
    return pageErrors;
};

const pad = (page, ref) => page.locator(`[data-pin="${ref}"]`);
const padState = (page, ref) => pad(page, ref).locator('xpath=..')
    .getAttribute('data-pad-state');
// The saved diagram's wires as `<part pin> - <board pad>`, sorted.
const wireEnds = page => page.evaluate(() => {
    const wiring = window.__spotpearTestHooks.vm.runtime.wiring;
    const ends = wire => (wire.from.startsWith('board:') ? [wire.to, wire.from] : [wire.from, wire.to]);
    return wiring ? wiring.wires.map(wire => ends(wire).join(' - ')).sort() : [];
});
const boardPart = page => page.evaluate(() => {
    const wiring = window.__spotpearTestHooks.vm.runtime.wiring;
    const board = wiring && wiring.parts.find(part => part.id === 'board');
    return board ? board.part : null;
});
const verdicts = page => page.locator('[data-verdict]');

/**
 * Add a part from the parts list and bring everything into view.
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {string} partId - the part's catalogue id
 * @param {string} instanceId - the id the diagram gives it
 */
const addPart = async (page, partId, instanceId) => {
    await page.locator(`[data-catalogue-part="${partId}"]`).click();
    await expect(page.locator(`[data-part="${instanceId}"]`).first()).toBeVisible();
    await page.locator('[data-tool="fit"]').click();
};

/**
 * Draw a wire: click one pad, then the other.
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {string} from - the first pad
 * @param {string} to - the second pad
 */
const wire = async (page, from, to) => {
    await pad(page, from).click();
    await expect.poll(() => padState(page, from)).toBe('source');
    await pad(page, to).click();
};

test.describe('The Wiring tab', () => {
    test('a part from the list; a pending wire marks the pads that fit; a refused wire is not drawn', async ({page}) => {
        const pageErrors = await openWiringOnC3(page);
        expect(await boardPart(page)).toBe(null); // nothing saved until the person edits the diagram

        await addPart(page, 'bmp280-aht20', SENSOR);
        // the sensor is not wired yet: the checker says so
        await expect(page.locator('[data-verdict="NOT-WIRED"]')).toHaveCount(1);

        // The supply pin pending: the 3.3 V pad fits, the 5 V pad would overvolt it, ground would short it.
        await pad(page, `${SENSOR}:VCC`).click();
        await expect.poll(() => padState(page, `${SENSOR}:VCC`)).toBe('source');
        expect(await padState(page, 'board:3V3')).toBe('ok');
        expect(await padState(page, 'board:5V')).toBe('refuse');
        expect(await padState(page, 'board:GND')).toBe('refuse');
        expect(await padState(page, 'board:IO1')).toBe('warning');

        // The 5 V pad: refused, with the rule's code; nothing is drawn and the pending wire is let go.
        await pad(page, 'board:5V').click();
        const toast = page.getByTestId('wiring-toast');
        await expect(toast).toHaveAttribute('data-level', 'refuse');
        await expect(toast).toHaveAttribute('data-code', 'OVER-VOLTAGE');
        await expect(page.locator('[data-wire]')).toHaveCount(0);
        await expect.poll(() => padState(page, 'board:3V3')).toBe(null);

        // The pads that fit: the supply, ground and the I2C pair on IO1 and IO7.
        await wire(page, `${SENSOR}:VCC`, 'board:3V3');
        await wire(page, `${SENSOR}:GND`, 'board:GND');
        await wire(page, `${SENSOR}:SDA`, 'board:IO1');
        await wire(page, `${SENSOR}:SCL`, 'board:IO7');
        await expect(page.locator('[data-wire]')).toHaveCount(4);
        await expect.poll(() => wireEnds(page)).toEqual([
            `${SENSOR}:GND - board:GND`,
            `${SENSOR}:SCL - board:IO7`,
            `${SENSOR}:SDA - board:IO1`,
            `${SENSOR}:VCC - board:3V3`
        ]);
        expect(await boardPart(page)).toBe('spotpear-c3-minitv-144');
        // SDA and SCL do not share a wire: from SDA, the pad SCL is on is refused
        await pad(page, `${SENSOR}:SDA`).click();
        await expect.poll(() => padState(page, 'board:IO7')).toBe('refuse');
        await page.keyboard.press('Escape');
        await expect.poll(() => padState(page, 'board:IO7')).toBe(null);
        await expect(verdicts(page)).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });

    test('another board keeps the diagram: the wires move to pads that can do the same, the rest is reported', async ({page}) => {
        const pageErrors = await openWiringOnC3(page);
        await addPart(page, 'bmp280-aht20', SENSOR);
        await addPart(page, 'servo', SERVO);
        await wire(page, `${SENSOR}:VCC`, 'board:3V3');
        await wire(page, `${SENSOR}:GND`, 'board:GND');
        await wire(page, `${SENSOR}:SDA`, 'board:IO1');
        await wire(page, `${SENSOR}:SCL`, 'board:IO7');
        await wire(page, `${SERVO}:GND`, 'board:GND');
        await wire(page, `${SERVO}:V+`, 'board:5V');
        await wire(page, `${SERVO}:SIG`, 'board:IO6');
        await expect(page.locator('[data-wire]')).toHaveCount(7);
        const onC3 = [
            `${SENSOR}:GND - board:GND`,
            `${SENSOR}:SCL - board:IO7`,
            `${SENSOR}:SDA - board:IO1`,
            `${SENSOR}:VCC - board:3V3`,
            `${SERVO}:GND - board:GND`,
            `${SERVO}:SIG - board:IO6`,
            `${SERVO}:V+ - board:5V`
        ];
        await expect.poll(() => wireEnds(page)).toEqual(onC3);

        // The micro:bit has no 5 V pad, I2C on P19 and P20, PWM on P0: the summary says where each wire went.
        const summary = page.getByTestId('spotpear-board-switch');
        const switchTo = async (opener, deviceId) => {
            await page.getByText(opener).first()
                .click();
            await page.locator(`button#${deviceId}`).first()
                .click();
            await expect(summary).toBeVisible({timeout: 15000});
        };
        await switchTo('SpotPear C3-1.44', 'bbcmicrobit');
        await expect(summary).toContainText('IO1 → P20');
        await expect(summary).toContainText('IO7 → P19');
        await expect(summary).toContainText('IO6 → P0');
        await expect(page.getByTestId('spotpear-board-switch-unattached')).toContainText('Servo 1 V+');

        // Undo switch: the C3 and every wire as it was.
        await page.getByTestId('spotpear-board-switch-undo').click();
        await expect(summary).toBeHidden();
        await expect.poll(() => page.evaluate(() => window.__spotpearTestHooks.vm.runtime.getDevice().deviceId))
            .toBe('spotpear');
        await expect.poll(() => boardPart(page)).toBe('spotpear-c3-minitv-144');
        expect(await wireEnds(page)).toEqual(onC3);

        // Again, and kept: the diagram is the micro:bit's, with the wires on the pads the summary named.
        await switchTo('SpotPear C3-1.44', 'bbcmicrobit');
        await page.getByTestId('spotpear-board-switch-keep').click();
        await expect(summary).toBeHidden();
        await expect.poll(() => boardPart(page)).toBe('bbc-microbit');
        await expect.poll(() => wireEnds(page)).toEqual([
            `${SENSOR}:GND - board:GND`,
            `${SENSOR}:SCL - board:P19`,
            `${SENSOR}:SDA - board:P20`,
            `${SENSOR}:VCC - board:3V`,
            `${SERVO}:GND - board:GND`,
            `${SERVO}:SIG - board:P0`
        ]);
        await page.getByRole('tablist').getByRole('tab')
            .last()
            .click();
        await expect(pad(page, 'board:P20')).toBeVisible();
        await expect(pad(page, 'board:IO1')).toHaveCount(0);
        await expect(page.locator('[data-wire]')).toHaveCount(6);
        // The pin left without its wire is named, as an error, until it is wired again.
        const lost = page.locator('[data-verdict="UNATTACHED"]');
        await expect(lost).toHaveCount(1);
        await expect(lost).toHaveAttribute('data-level', 'error');
        await expect(lost).toContainText('Servo 1 V+');
        await wire(page, `${SERVO}:V+`, 'board:3V');
        await expect(page.locator('[data-wire]')).toHaveCount(7);
        await expect(lost).toHaveCount(0);
        expect(pageErrors).toEqual([]);
    });
});
