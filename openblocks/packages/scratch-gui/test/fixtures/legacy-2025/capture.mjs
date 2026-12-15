/* eslint-disable no-console -- a command-line script: what it did is printed to the terminal */
// Make example projects with the 2025 editor (https://spotpear-scratch.github.io/) and save them with its
// own File > "Save to your computer". Usage: node old_site_capture.mjs <fixtures-dir> <out-dir>
import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const [FIX, OUT] = process.argv.slice(2);
fs.mkdirSync(OUT, {recursive: true});
const browser = await chromium.launch();
const context = await browser.newContext({viewport: {width: 1400, height: 900}, acceptDownloads: true});
const page = await context.newPage();
page.on('pageerror', e => console.log('pageerror', String(e).slice(0, 200)));
page.on('dialog', d => {
    console.log('dialog', d.message().slice(0, 100)); d.accept();
});
await page.goto('https://spotpear-scratch.github.io/', {waitUntil: 'load', timeout: 120000});
await page.waitForTimeout(6000);

const hook = () => page.evaluate(() => {
    for (const el of document.querySelectorAll('[class*=blocks_blocks], [class*=gui_body], [class*=menu-bar]')) {
        const key = Object.keys(el).find(k => k.startsWith('__reactInternalInstance') || k.startsWith('__reactFiber'));
        for (let f = key && el[key]; f; f = f.return) {
            const props = f.memoizedProps || {}; const sn = f.stateNode;
            if (props.vm) window.__vm = props.vm;
            if (sn && sn.context && sn.context.store) window.__store = sn.context.store;
            if (sn && sn.workspace && sn.ScratchBlocks) window.__blocks = sn;
        }
    }
    return !!(window.__vm && window.__store && window.__blocks);
});
console.log('hooked', await hook());

// Select the device the way a user does: the device menu, then the card.
await page.getByText('No device selected').click();
await page.waitForTimeout(2000);
await page.screenshot({path: `${OUT}/_device-library.png`});
await page.locator('[class*=library-item]').filter({hasText: 'SpotPear C3-1.44'})
    .locator('img')
    .first()
    .click();
await page.waitForTimeout(6000);
// selecting the device opens the connection dialog by itself; close it
await hook();
console.log('modals before', await page.evaluate(() => JSON.stringify(window.__store.getState().scratchGui.modals)));
await page.evaluate(() => window.__store.dispatch({type: 'scratch-gui/modals/CLOSE_MODAL', modal: 'connectionModal'}));
await page.waitForTimeout(1500);
console.log('modals after', await page.evaluate(() => JSON.stringify(window.__store.getState().scratchGui.modals)));
console.log('device', await page.evaluate(() => JSON.stringify(window.__store.getState().scratchGui.device)));
console.log('mode', await page.evaluate(() => JSON.stringify(window.__store.getState().scratchGui.programMode)));
await page.screenshot({path: `${OUT}/_device-selected.png`});

for (const f of fs.readdirSync(FIX).filter(n => n.endsWith('.xml'))
    .sort()) {
    const name = f.replace(/\.xml$/, '');
    const xml = fs.readFileSync(path.join(FIX, f), 'utf8');
    const missing = await page.evaluate(x => {
        const types = [...new Set([...x.matchAll(/type="([^"]+)"/g)].map(m => m[1]))];
        return types.filter(t => !window.__blocks.ScratchBlocks.Blocks[t]);
    }, xml);
    if (missing.length) {
        console.log(`${name}: SKIPPED, the 2025 site has no block type ${missing.join(', ')}`); continue;
    }
    const count = await page.evaluate(async x => {
        const {workspace, ScratchBlocks} = window.__blocks;
        workspace.clear();
        ScratchBlocks.Xml.domToWorkspace(ScratchBlocks.Xml.textToDom(x), workspace);
        await new Promise(r => setTimeout(r, 1500));
        return Object.keys(window.__vm.editingTarget.blocks._blocks).length;
    }, xml);
    await page.screenshot({path: `${OUT}/${name}.png`});
    const code = await page.evaluate(() => {
        const c = window.__store.getState().scratchGui.code;
        return typeof c === 'string' ? c : (c && (c.codeEditorValue ?? c.value ?? JSON.stringify(c)));
    });
    fs.writeFileSync(path.join(OUT, `${name}.deployed.py`), code);
    // the project title names the downloaded file
    const title = page.locator('input[class*=title-field], [class*=project-title-input] input, input[class*=project-title]').first();
    if (await title.count()) {
        await title.fill(name); await title.press('Enter');
    }
    await page.getByText('File', {exact: true}).first()
        .click();
    await page.waitForTimeout(500);
    const [dl] = await Promise.all([
        page.waitForEvent('download', {timeout: 30000}),
        page.getByText('Save to your computer').first()
            .click()
    ]);
    const suggested = dl.suggestedFilename();
    const ext = path.extname(suggested) || '.sb3';
    await dl.saveAs(path.join(OUT, name + ext));
    console.log(`${name}: ${count} VM blocks, saved as "${suggested}" -> ${name}${ext}`);
}
await browser.close();
