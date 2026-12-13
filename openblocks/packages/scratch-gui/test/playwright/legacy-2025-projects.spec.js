// @ts-check
const fs = require('fs');
const path = require('path');
const {execFileSync} = require('child_process');
const {test, expect} = require('@playwright/test');

/**
 * OpenBlock / SpotPear: projects saved by the 2025 editor (the OpenBlock-based spotpear-scratch.github.io) open
 * in SpotPear Blocks (docs/design-repo-migration.md, TODO 89). Each `.ob` of test/fixtures/legacy-2025 is
 * loaded the way a user does it, File > Load from your computer, and must come up on the C3 board in upload
 * mode with every block known, generating the reviewed Python next to it (`NN.expected.py`), which must parse.
 * The VM upgrades each file version by version on load (docs/design-project-upgrades.md).
 * UPDATE_LEGACY_2025=1 rewrites the expected files from the current editor (review the diff by eye).
 */

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'legacy-2025');
const projects = fs.readdirSync(FIXTURES).filter(f => f.endsWith('.ob'))
    .sort();

const readCodeEditor = page => page.evaluate(() => {
    const hooks = window.__spotpearTestHooks;
    return hooks && hooks.codeEditorView ? hooks.codeEditorView.state.doc.toString() : null;
});

/**
 * Python syntax check with the host's CPython (MicroPython is a subset of its grammar).
 * @param {string} code - the generated program
 * @returns {string} 'ok', or the last lines of the SyntaxError
 */
const pythonParses = code => {
    try {
        execFileSync('python3', ['-c', 'import ast, sys; ast.parse(sys.stdin.read())'], {input: code, stdio: 'pipe'});
        return 'ok';
    } catch (e) {
        return String(e.stderr || e.message).trim()
            .split('\n')
            .slice(-2)
            .join(' ');
    }
};

test.describe('projects saved by the 2025 editor', () => {
    test('there are fixtures', () => {
        expect(projects.length).toBeGreaterThanOrEqual(10);
    });

    for (const file of projects) {
        test(file, async ({page}) => {
            const pageErrors = [];
            page.on('pageerror', err => pageErrors.push(err.message || String(err)));
            page.on('dialog', dialog => dialog.accept());
            await page.goto('index.html');
            await expect(page.getByText('Backpack', {exact: true})).toBeVisible();

            await page.getByText('File', {exact: true}).first()
                .click();
            const [chooser] = await Promise.all([
                page.waitForEvent('filechooser'),
                page.getByText('Load from your computer').click()
            ]);
            expect(await chooser.element().getAttribute('accept')).toContain('.ob');
            await chooser.setFiles(path.join(FIXTURES, file));

            await expect.poll(() => page.evaluate(() => {
                const {vm} = window.__spotpearTestHooks;
                return vm.runtime.getDevice().deviceId;
            }), {timeout: 20000}).toBe('spotpear');
            const state = await page.evaluate(() => {
                const {vm, ScratchBlocks} = window.__spotpearTestHooks;
                const unknown = [];
                vm.runtime.targets.forEach(target => {
                    Object.values(target.blocks._blocks).forEach(block => {
                        if (!ScratchBlocks.Blocks[block.opcode]) unknown.push(`${target.getName()}: ${block.opcode}`);
                    });
                });
                return {
                    realtime: vm.runtime.isRealtimeMode(),
                    editing: vm.editingTarget && vm.editingTarget.getName(),
                    unknown
                };
            });
            expect(state.realtime).toBe(false);
            expect(state.editing).toBe('Sprite1');
            expect(state.unknown).toEqual([]);

            await expect.poll(() => readCodeEditor(page), {timeout: 15000}).toContain('from spotpear import');
            // the generator runs after the workspace settles; take the text once it stops changing
            let code = await readCodeEditor(page);
            for (let i = 0; i < 10; i++) {
                await page.waitForTimeout(300);
                const next = await readCodeEditor(page);
                if (next === code) break;
                code = next;
            }
            const title = await page.evaluate(() => document.querySelector('input[class*=title-field]')?.value ?? null);
            const expectedFile = path.join(FIXTURES, file.replace(/\.ob$/, '.expected.py'));
            if (process.env.UPDATE_LEGACY_2025) fs.writeFileSync(expectedFile, code);
            expect(code).toBe(fs.readFileSync(expectedFile, 'utf8'));
            expect(pythonParses(code)).toBe('ok');
            if (title !== null) expect(title).toBe(file.replace(/\.ob$/, ''));
            // The 2025 P0 has no C3 pin: the block is marked (the pin plan's ✗ tooltip, which also blocks the upload
            // once a board is connected; docs/design-project-upgrades.md decision 9). No other 2025 project trips it.
            const flagged = () => page.evaluate(() => {
                const {ScratchBlocks} = window.__spotpearTestHooks;
                return ScratchBlocks.getMainWorkspace().getAllBlocks(false)
                    .map(block => (typeof block.tooltip === 'function' ? block.tooltip() : block.tooltip))
                    .filter(text => typeof text === 'string' && text.startsWith('✗ Cannot upload'));
            });
            if (file.startsWith('10_')) {
                await expect.poll(flagged, {timeout: 10000})
                    .toEqual([expect.stringContaining('pin 0 does not exist on this board: choose one of IO1')]);
            } else {
                expect(await flagged()).toEqual([]);
            }
            expect(pageErrors).toEqual([]);
        });
    }
});
