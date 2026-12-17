// @ts-check
const fs = require('fs');
const path = require('path');
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: a Microsoft MakeCode extension imported from its GitHub address (README.MakeCode.md,
 * lib/packs/makecode-import.js). Siyeenove's pxt_pybit is served from the importer's test fixtures by
 * `page.route`, as raw.githubusercontent.com serves it: no network. The report says what was translated, what the
 * ESP32 boards leave out and what became of the C++ (IR.cpp, reached by the "on IR receiving" hat); "Add as draft"
 * adds a pack card marked "Imported, not checked". The blocks are ✓ or ✗ by board: on the micro:bit the hat that
 * runs C++ needs the SpotPear firmware; on an ESP32 board the blocks wired to the micro:bit's own pins are left out
 * too. The fixture's zh-cn texts are the blocks' texts in Chinese.
 *
 * The C++ compiler (clang.wasm) is not in the repository. The page is given a site without it (`static/toolchain/`
 * answers 404, as a deploy without the toolchain does), so a board that could run the modules gets "this site does
 * not have the C++ compiler"; a board whose firmware cannot gets why, without a download: the official micro:bit
 * firmware, an ESP32 firmware older than the ESP32 runtime ("SpotPear ESP ABI 1"), a board never connected.
 */

const FIXTURE = path.resolve(__dirname, '../../../spotpear-makecode-import/test/fixtures/siyeenove_pxt_pybit');
const REPO = 'https://github.com/siyeenove/pxt_pybit';
const PACK_ID = 'makecode-pxt-pybit';
const HAT = 'event_mcpybit_irCallBack';
/** The blocks the importer leaves out on the ESP32 boards: they use the micro:bit's pins P14, P13 and P9. */
const NOT_ON_ESP32 = ['trackbitStateValue', 'sonar', HAT];

const MICROBIT_V2 = {
    flat: true,
    machine: 'micro:bit with nRF52833',
    release: '2.1.2',
    version: 'micro:bit v2.1.2+0697c6d on 2023-10-30; MicroPython v1.18 on 2023-10-30',
    files: {'/main.py': 'print("old")\n'}
};
const MICROBIT_V2_SPOTPEAR = Object.assign({}, MICROBIT_V2, {machine: 'micro:bit with nRF52833 (SpotPear ABI 1)'});

/**
 * GitHub as the importer sees it: the fixture's files at HEAD; anything else is not there.
 * @param {import('@playwright/test').Page} page - the editor page
 * @returns {Promise<Array<string>>} the URLs asked for, in order
 */
const serveGitHub = async page => {
    const asked = [];
    await page.route(/^https:\/\/([a-z.]*github\.com|raw\.githubusercontent\.com)\//, route => {
        const url = route.request().url();
        asked.push(url);
        const raw = /^https:\/\/raw\.githubusercontent\.com\/siyeenove\/pxt_pybit\/HEAD\/(.+)$/.exec(url);
        const file = raw ? path.join(FIXTURE, decodeURIComponent(raw[1])) : null;
        const headers = {'access-control-allow-origin': '*'};
        if (file && file.startsWith(FIXTURE) && fs.existsSync(file)) {
            return route.fulfill({status: 200, headers, body: fs.readFileSync(file)});
        }
        return route.fulfill({status: 404, headers, body: 'not found'});
    });
    return asked;
};

/**
 * Open the editor on a site without the C++ toolchain, optionally over a fake board, and choose a device.
 * @param {import('@playwright/test').Page} page - the editor page
 * @param {string} deviceId - the device library card
 * @param {?(object|string)} board - FakeBoard options; for the C3 the `machine` text, `{v}` standing for the
 * firmware version of its manifest; null for no board
 * @returns {Promise<{pageErrors: Array<string>, github: Array<string>}>} page errors and GitHub requests so far
 */
const openWith = async (page, deviceId, board = null) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.stack || err.message || String(err)));
    const github = await serveGitHub(page);
    // The compiler, the firmware's header bundle and description, and the checksum lists next to them.
    await page.addInitScript(() => {
        const realFetch = window.fetch.bind(window);
        window.__toolchainAsked = [];
        window.fetch = (input, init) => {
            const url = String(input && input.url ? input.url : input);
            if (/(^|\/)static\/toolchain\/|\.headers\.tar\.gz$|\/SHA256SUMS$/.test(url)) {
                window.__toolchainAsked.push(url);
                return Promise.resolve(new Response('', {status: 404}));
            }
            return realFetch(input, init);
        };
    });
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    if (board) {
        await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort);
        await page.evaluate(options => {
            const hooks = window.__spotpearTestHooks;
            if (typeof options !== 'string') return hooks.useFakeSerialPort(options);
            const manifest = hooks.vm.runtime.boards.get('spotpear').manifest;
            const machine = options.replace('{v}', manifest.firmware.version);
            const api = JSON.parse(JSON.stringify(hooks.bundledBoardApi('spotpear-c3-minitv-144')));
            api.apiVersion = manifest.firmware.apiVersion;
            hooks.useFakeSerialPort({
                machine,
                boardApi: api,
                boardInfo: {
                    board: 'spotpear-c3-minitv-144',
                    machine,
                    version: manifest.firmware.version,
                    micropython: '1.24.1',
                    api: manifest.firmware.apiVersion,
                    features: manifest.features
                }
            });
        }, board);
    }
    await page.getByText('No device selected').click();
    await page.locator(`button#${deviceId}`).first()
        .click();
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    if (board) {
        await page.getByTestId('connection-status').click();
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-connected', 'true',
            {timeout: 20000});
    }
    return {pageErrors, github};
};

const packLibrary = page => page.getByRole('dialog', {name: 'Block packs'});

/**
 * Import the Pybit from its GitHub address and wait for the report.
 * @param {import('@playwright/test').Page} page - the editor page
 * @returns {Promise<import('@playwright/test').Locator>} the report
 */
const importPybit = async page => {
    await page.getByTitle('Add Extension').click();
    await expect(packLibrary(page)).toBeVisible();
    await page.locator('button#addPackFromUrl').click();
    const submit = page.locator('button#addPackSubmit');
    const before = await submit.textContent();
    await page.locator('input#addPackUrl').fill(REPO);
    // a GitHub address makes the button an import
    await expect(submit).not.toHaveText(before);
    await submit.click();
    const report = page.locator('#makecodeReport');
    await expect(report).toBeVisible({timeout: 60000});
    await expect(page.locator('#addPackError')).toHaveCount(0);
    return report;
};

// "Add as draft", then the pack's card in the library.
const addDraft = async page => {
    await page.locator('button#addPackSubmit').click();
    await expect(page.locator('#makecodeReport')).toHaveCount(0);
    const card = page.locator(`button[data-pack-id="${PACK_ID}"]`);
    await expect(card).toBeVisible();
    return card;
};

const nativeSection = page => page.locator('#makecodeReport [data-section="native"]');
// The toolchain files the import asked this site for, by name.
const toolchainAsked = page => page.evaluate(() => window.__toolchainAsked.map(url => url.split('/').pop()));

/**
 * What the capability check says of the imported blocks on the selected board.
 * @param {import('@playwright/test').Page} page - the editor page
 * @returns {Promise<object>} opcode (without the board and category prefix) -> `state` or `state: reason kind`
 */
const blockStates = page => page.evaluate(() => {
    const report = window.__spotpearTestHooks.vm.runtime.capabilities.report;
    const states = {};
    Object.entries(report.blocks).forEach(([type, block]) => {
        if (!/mcpybit_/.test(type)) return;
        const name = type.startsWith('event_') ? type : type.replace(/^.*_mcpybit_/, '');
        const kinds = (block.reasons || []).map(reason => reason.kind);
        states[name] = block.state === 'ok' ? 'ok' : `${block.state}: ${kinds.join(',')}`;
    });
    return states;
});

/**
 * The imported blocks in the flyout: their text and the badge in front of them.
 * @param {import('@playwright/test').Page} page - the editor page
 * @returns {Promise<object>} block type -> `{text, badge}`
 */
const flyoutBlocks = page => page.evaluate(() => {
    const {ScratchBlocks, boardsBadgeStateOf} = window.__spotpearTestHooks;
    const blocks = {};
    ScratchBlocks.getMainWorkspace().getFlyout()
        .getWorkspace()
        .getTopBlocks(false)
        .filter(block => /mcpybit_/.test(block.type))
        .forEach(block => {
            const badge = block.getField('SPOTPEAR_BADGE');
            blocks[block.type] = {text: block.toString(), badge: badge ? boardsBadgeStateOf(badge.getValue()) : null};
        });
    return blocks;
});

test.describe('MakeCode import', () => {
    test('the micro:bit, never connected: the report, the draft card, the blocks and their Chinese texts', async ({page}) => {
        const {pageErrors, github} = await openWith(page, 'bbcmicrobit');
        const report = await importPybit(page);
        await expect(report).toContainText('pxt-pybit 1.0.2');
        await expect(report.locator('[data-count="blocks"]')).toContainText('26');
        await expect(report.locator('[data-count="flagged"]')).toContainText('0');
        await expect(report.locator('[data-count="languages"]')).toContainText('zh-cn');
        // the ESP32 boards: three blocks use the micro:bit's own pins
        const esp32 = report.locator('[data-section="target-esp32"]');
        await expect(esp32).toContainText('23');
        expect(await esp32.locator('[data-unavailable]').evaluateAll(items =>
            items.map(item => item.getAttribute('data-unavailable')))).toEqual(NOT_ON_ESP32);
        await expect(report.locator(`[data-event-hat="${HAT}"]`)).toHaveCount(1);
        // the C++: not built, because no micro:bit was seen; how to get the firmware
        await expect(nativeSection(page)).toHaveAttribute('data-native-state', 'unknown');
        await expect(nativeSection(page)).toContainText('pybit_infrared');
        await expect(nativeSection(page)).toContainText(HAT);
        expect(await toolchainAsked(page)).toEqual([]);
        // only the files pxt.json lists, from raw.githubusercontent.com (README.md is not needed)
        expect(github.every(url => url.startsWith('https://raw.githubusercontent.com/siyeenove/pxt_pybit/HEAD/')))
            .toBe(true);
        expect(github.map(url => url.split('/HEAD/')[1]).sort()).toEqual([
            'IR.cpp', '_locales/zh-cn/pxt-pybit-strings.json', 'enums.d.ts', 'main.ts', 'pxt.json', 'shims.d.ts'
        ]);

        const card = await addDraft(page);
        await expect(card.locator('[data-pack-draft="makecode"]')).toBeVisible();
        await expect(card.locator('[data-pack-native]')).toHaveAttribute('data-pack-native', 'needs-firmware');
        await expect(card.locator('[data-pack-badge]')).toHaveText('✓');
        await packLibrary(page).getByRole('button', {name: 'Back'})
            .click();
        await expect(packLibrary(page)).toHaveCount(0);

        // On the micro:bit every block is there, apart from the hat that runs the C++ that was not built.
        await expect.poll(() => blockStates(page)).toMatchObject({
            carStop: 'ok',
            sonar: 'ok',
            trackbitStateValue: 'ok',
            irValue: 'ok',
            [HAT]: 'missing: firmware'
        });
        const states = await blockStates(page);
        expect(Object.keys(states)).toHaveLength(27);
        expect(Object.entries(states).filter(([, state]) => state !== 'ok')
            .map(([name]) => name)).toEqual([HAT]);
        // the flyout's badges: ? (no board to ask yet) in front of a block that can work, ✗ in front of the hat
        await expect.poll(async () => {
            const blocks = await flyoutBlocks(page);
            return [blocks.bbcmicrobit_mcpybit_carStop, blocks[HAT]].map(block => block && block.badge);
        }).toEqual(['unknown', 'missing']);
        const english = (await flyoutBlocks(page)).bbcmicrobit_mcpybit_carStop.text;
        expect(english).toContain('car stop');

        // In Chinese (Settings > Language), the blocks take the extension's own zh-cn texts.
        await page.getByText('Settings', {exact: true}).click();
        await page.getByText('Language', {exact: true}).click();
        await page.getByText('简体中文', {exact: true}).click();
        await expect.poll(async () => (await flyoutBlocks(page)).bbcmicrobit_mcpybit_carStop.text).toContain('车停止');
        const chinese = await flyoutBlocks(page);
        expect(chinese.bbcmicrobit_mcpybit_batteryVoltage.text).toContain('读电池电压');
        expect(chinese[HAT].text).toContain('当接收到红外信号');
        // the editor's own texts changed with them
        await expect(page.getByRole('tablist').getByRole('tab')
            .first()).toHaveText('代码');
        expect(pageErrors).toEqual([]);
    });

    test('an ESP32 board: the blocks on the micro:bit\'s own pins are ✗ there, the others work', async ({page}) => {
        const {pageErrors} = await openWith(page, 'spotpear');
        await importPybit(page);
        // the C3 was never connected: whether its firmware has the ESP32 runtime is not known
        await expect(nativeSection(page)).toHaveAttribute('data-native-state', 'esp-unknown');
        await expect(nativeSection(page)).toContainText('Connect it, then import the extension again.');
        expect(await toolchainAsked(page)).toEqual([]);
        const card = await addDraft(page);
        await expect(card.locator('[data-pack-draft="makecode"]')).toBeVisible();
        await packLibrary(page).getByRole('button', {name: 'Back'})
            .click();

        await expect.poll(() => blockStates(page)).toMatchObject({
            carStop: 'ok',
            irValue: 'ok',
            sonar: 'missing: board',
            trackbitStateValue: 'missing: board',
            [HAT]: 'missing: board'
        });
        const states = await blockStates(page);
        expect(Object.entries(states).filter(([, state]) => state !== 'ok')
            .map(([name]) => name)
            .sort()).toEqual([...NOT_ON_ESP32].sort());
        await expect.poll(async () => {
            const blocks = await flyoutBlocks(page);
            return ['spotpear_mcpybit_carStop', 'spotpear_mcpybit_sonar', HAT]
                .map(type => blocks[type] && blocks[type].badge);
        }).toEqual(['unknown', 'missing', 'missing']);
        expect(pageErrors).toEqual([]);
    });

    test('C++ for a micro:bit on the official firmware: not built, and how to install the SpotPear firmware', async ({page}) => {
        const {pageErrors} = await openWith(page, 'bbcmicrobit', MICROBIT_V2);
        await importPybit(page);
        await expect(nativeSection(page)).toHaveAttribute('data-native-state', 'official');
        await expect(nativeSection(page)).toContainText('Install SpotPear micro:bit firmware');
        expect(await toolchainAsked(page)).toEqual([]);
        expect(pageErrors).toEqual([]);
    });

    test('C++ for a micro:bit on the SpotPear firmware: the site has no compiler, the report says so', async ({page}) => {
        const {pageErrors} = await openWith(page, 'bbcmicrobit', MICROBIT_V2_SPOTPEAR);
        await importPybit(page);
        const native = nativeSection(page);
        await expect(native).toHaveAttribute('data-native-state', 'failed');
        await expect(native).toContainText('this site does not have the C++ compiler');
        // what it looked for: the description of the SpotPear micro:bit firmware of ABI 1
        expect(await toolchainAsked(page)).toContain('spotpear-microbit-abi1.json');
        const card = await addDraft(page);
        await expect(card.locator('[data-pack-native]')).toHaveAttribute('data-pack-native', 'needs-firmware');
        await packLibrary(page).getByRole('button', {name: 'Back'})
            .click();
        await expect.poll(() => blockStates(page)).toMatchObject({carStop: 'ok', [HAT]: 'missing: firmware'});
        expect(pageErrors).toEqual([]);
    });

    for (const [name, machine, state, says, asked] of [
        ['with the ESP32 runtime (SpotPear ESP ABI 1): the site has no compiler',
            'Spotpear C3-1.44 MiniTV (version {v}) with ESP32C3 (SpotPear ESP ABI 1)', 'failed',
            'this site does not have the C++ compiler', ['spotpear-esp32c3-abi1.json']],
        ['on an older firmware: not built, update it',
            'Spotpear C3-1.44 MiniTV (version {v}) with ESP32C3', 'esp-runtime',
            'your board runs an older firmware', []]
    ]) {
        test(`C++ for an ESP32 board ${name}`, async ({page}) => {
            const {pageErrors} = await openWith(page, 'spotpear', machine);
            await importPybit(page);
            const native = nativeSection(page);
            await expect(native).toHaveAttribute('data-native-state', state);
            await expect(native).toContainText(says);
            // with the runtime, the ESP32-C3's toolchain was looked for; without, nothing was downloaded
            const toolchain = await toolchainAsked(page);
            expect(toolchain.filter(file => file.endsWith('.json'))).toEqual(asked);
            expect(toolchain.filter(file => /microbit/.test(file))).toEqual([]);
            // nothing was built: the hat stays left out on this board
            await expect(page.locator(`#makecodeReport [data-section="target-esp32"] [data-unavailable="${HAT}"]`))
                .toHaveCount(1);
            await addDraft(page);
            expect(await page.evaluate(id => window.__spotpearTestHooks.vm.runtime.packs.get(id).natives, PACK_ID))
                .toEqual([]);
            expect(pageErrors).toEqual([]);
        });
    }
});
