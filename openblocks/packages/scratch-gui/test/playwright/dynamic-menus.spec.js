// @ts-check
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: menus filled when they open (TODO 27, 66). The sprite, costume and sound names of the
 * Sprites and Sound blocks come from the project; the `#n` dropdown of a block that uses an engine lists only
 * the engines the workspace enabled, with a placeholder until one exists.
 */

const selectC3 = async page => {
    await page.goto('index.html');
    await expect(page.getByText('Backpack', {exact: true})).toBeVisible();
    await page.getByText('No device selected').click();
    const card = page.locator('button#spotpear').first();
    await expect(card).toBeVisible();
    await card.click();
    const connectionModal = page.locator('#connectionModal, [aria-label="Connect"], .ReactModal__Content').first();
    if (await connectionModal.isVisible({timeout: 5000}).catch(() => false)) {
        await page.keyboard.press('Escape');
    }
    await expect(page.locator('.cm-editor').first()).toBeVisible({timeout: 15000});
    await page.waitForFunction(() => window.__spotpearTestHooks && window.__spotpearTestHooks.codeEditorView);
};

/**
 * Load XML into the main workspace.
 * @param page
 * @param xml
 */
const loadXml = (page, xml) => page.evaluate(xmlText => {
    const {ScratchBlocks} = window.__spotpearTestHooks;
    const ws = ScratchBlocks.getMainWorkspace();
    ws.clear();
    ScratchBlocks.Xml.domToWorkspace(ScratchBlocks.utils.xml.textToDom(xmlText), ws);
    return ws.getTopBlocks(false).length;
}, xml);

/**
 * The options a dropdown offers when it opens, and its current value: a field of the block or of its input's shadow.
 * @param page
 * @param blockType
 * @param argument
 */
const dropdown = (page, blockType, argument) => page.evaluate(([type, arg]) => {
    const {ScratchBlocks} = window.__spotpearTestHooks;
    const block = ScratchBlocks.getMainWorkspace().getAllBlocks(false)
        .find(b => b.type === type);
    if (!block) return null;
    let field = block.getField(arg);
    if (!field) {
        const input = block.getInput(arg);
        const shadow = input && input.connection && input.connection.targetBlock();
        field = shadow && shadow.inputList.flatMap(i => i.fieldRow).find(f => f.name);
    }
    if (!field) return null;
    return {options: field.getOptions(false), value: field.getValue()};
}, [blockType, argument]);

const generated = page => page.evaluate(() => {
    const {ScratchBlocks, pythonGenerator} = window.__spotpearTestHooks;
    return pythonGenerator.workspaceToCode(ScratchBlocks.getMainWorkspace());
});

const wrap = inner => `<xml xmlns="http://www.w3.org/1999/xhtml"><block type="event_whenspotpearbegin" x="40" y="40"><next>${inner}</next></block></xml>`;
const menuShadow = (category, menu, value) =>
    `<shadow type="spotpear_${category}_menu_${menu}"><field name="${menu}">${value}</field></shadow>`;

test.describe('menus filled from the project and the workspace', () => {
    test('sprite, costume and sound names come from the project; the generator quotes them', async ({page}) => {
        await selectC3(page);
        // The default project: Sprite1 (the pear) with pear-a / pear-b and the sound Meow.
        await loadXml(page, wrap(
            `<block type="spotpear_sprites_createSprite">` +
            `<value name="NAME">${menuShadow('sprites', 'projectSprites', 'Sprite1')}</value>` +
            `<value name="COSTUME">${menuShadow('sprites', 'projectCostumes', 'pear-b')}</value>` +
            `<next><block type="spotpear_sound_startSound">` +
            `<value name="NAME">${menuShadow('sound', 'projectSounds', 'Meow')}</value></block></next></block>`
        ));
        await expect.poll(() => dropdown(page, 'spotpear_sprites_createSprite', 'NAME'))
            .toEqual({options: [['Sprite1', 'Sprite1']], value: 'Sprite1'});
        await expect.poll(() => dropdown(page, 'spotpear_sprites_createSprite', 'COSTUME'))
            .toEqual({options: [['pear-a', 'pear-a'], ['pear-b', 'pear-b']], value: 'pear-b'});
        // The editing sprite's sounds first, then the stage's ("pop" in the default project).
        await expect.poll(() => dropdown(page, 'spotpear_sound_startSound', 'NAME'))
            .toEqual({options: [['Meow', 'Meow'], ['pop', 'pop']], value: 'Meow'});
        const code = await generated(page);
        expect(code, code).toContain("sprite_create('Sprite1', 'pear-b')\n");
        expect(code).toContain("sound_play('Meow')\n");

        // A project saved with the text input still loads and generates the same call.
        await loadXml(page, wrap(
            `<block type="spotpear_sprites_createSprite">` +
            `<value name="NAME"><shadow type="text"><field name="TEXT">Sprite1</field></shadow></value>` +
            `<value name="COSTUME"><shadow type="text"><field name="TEXT">1</field></shadow></value></block>`
        ));
        expect(await generated(page)).toContain("sprite_create('Sprite1', '1')\n");
    });

    test('the engine number of a block that uses one lists the enabled engines only', async ({page}) => {
        await selectC3(page);
        // No enable block: I2C #1 is implicit on the C3, UART has nothing (the placeholder keeps the block visible;
        // the number a saved project carries is kept, the pin plan flags it).
        await loadXml(page, wrap(
            `<block type="spotpear_engines_uartWrite"><field name="N">1</field>` +
            `<value name="TEXT"><shadow type="text"><field name="TEXT">hi</field></shadow></value></block>`
        ).replace('</xml>', `<block type="spotpear_engines_i2cScan" x="40" y="300"><field name="N">1</field></block></xml>`));
        await expect.poll(() => dropdown(page, 'spotpear_engines_uartWrite', 'N'))
            .toEqual({options: [['enable UART #n first', '']], value: '1'});
        await expect.poll(() => dropdown(page, 'spotpear_engines_i2cScan', 'N'))
            .toEqual({options: [['#1', '1']], value: '1'});

        // With "enable UART #2" in the workspace the menu offers #2 and the saved #2 sticks; the enable block's own
        // dropdown keeps every instance of the manifest.
        await loadXml(page, wrap(
            `<block type="spotpear_engines_enableUart"><field name="N">2</field><field name="TX">2</field>` +
            `<field name="RX">5</field><value name="BAUD"><shadow type="math_number"><field name="NUM">115200</field></shadow></value>` +
            `<next><block type="spotpear_engines_uartWrite"><field name="N">2</field>` +
            `<value name="TEXT"><shadow type="text"><field name="TEXT">hi</field></shadow></value></block></next></block>`
        ));
        await expect.poll(() => dropdown(page, 'spotpear_engines_uartWrite', 'N')).toEqual({options: [['#2', '2']], value: '2'});
        await expect.poll(() => dropdown(page, 'spotpear_engines_enableUart', 'N'))
            .toEqual({options: [['#1', '1'], ['#2', '2']], value: '2'});
        expect(await generated(page)).toContain("uart_write(2, 'hi')\n");
    });
});
