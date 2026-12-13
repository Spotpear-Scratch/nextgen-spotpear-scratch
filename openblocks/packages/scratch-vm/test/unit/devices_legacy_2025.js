/**
 * OpenBlock / SpotPear: projects and sprites are upgraded version by version when loaded and stamped when saved
 * (docs/design-project-upgrades.md; the steps and the engine are tested in @spotpear/boards). Here: the ten
 * projects saved by the 2025 editor (scratch-gui/test/fixtures/legacy-2025) through `vm.loadProject`, the stamp
 * on save, a project newer than the editor, a plain Scratch project, and a sprite round trip.
 */
const fs = require('fs');
const path = require('path');
const {test} = require('tap');
const JSZip = require('jszip');
const {EDITOR_FORMAT} = require('@spotpear/boards');

const VirtualMachine = require('../../src/virtual-machine');
const makeTestStorage = require('../fixtures/make-test-storage');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;

const defaultProject = path.resolve(__dirname, '../fixtures/default.sb3');
const LEGACY_DIR = path.resolve(__dirname, '../../../scratch-gui/test/fixtures/legacy-2025');

const newVM = () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    return vm;
};

/**
 * The project saved as an .sb3 (with its assets), its project.json passed through `edit` first.
 * @param {VirtualMachine} vm - the VM to save
 * @param {Function} [edit] - changes the parsed project.json in place
 * @returns {Promise<Uint8Array>} the .sb3 file
 */
const saveSb3 = async (vm, edit = () => {}) => {
    const zip = await JSZip.loadAsync(await (await vm.saveProjectSb3()).arrayBuffer());
    const json = JSON.parse(await zip.file('project.json').async('string'));
    edit(json);
    zip.file('project.json', JSON.stringify(json));
    return zip.generateAsync({type: 'uint8array'});
};

const blocksOf = (vm, name) => Object.values(vm.runtime.targets.find(t => t.getName() === name).blocks._blocks);

test('the projects saved by the 2025 editor load upgraded and save stamped', {skip: !fs.existsSync(LEGACY_DIR)},
    async t => {
        const files = fs.readdirSync(LEGACY_DIR).filter(f => f.endsWith('.ob'))
            .sort();
        t.ok(files.length >= 10, 'the ten fixtures are there');
        for (const file of files) {
            const vm = newVM();
            await vm.loadProject(fs.readFileSync(path.join(LEGACY_DIR, file)));
            const report = vm.lastProjectUpgrade;
            t.same(report.from, {format: 0, blocksVersion: 0}, `${file}: a 2025 file`);
            t.same(report.applied.map(a => `${a.scope} ${a.from}->${a.to}`),
                ['editor 0->1', 'board 0->1', 'board 1->2']);
            t.equal(vm.runtime.getDevice().deviceId, 'spotpear', `${file}: the C3 board`);
            t.equal(vm.runtime.isRealtimeMode(), false, `${file}: upload mode`);
            const blocks = blocksOf(vm, 'Sprite1');
            t.ok(blocks.length > 0, `${file}: the blocks are on Sprite1`);
            t.same(blocks.filter(b => b.opcode === 'argument_reporter_number' ||
                b.opcode === 'spotpear_timer_menu_timer' ||
                (b.opcode.startsWith('spotpear_pin_') && b.fields.PIN) ||
                b.fields.SIZE).map(b => b.opcode), [], `${file}: no 2025 shape left`);
            if (file.startsWith('04_')) {
                t.same(blocks.filter(b => b.opcode === 'spotpear_timer_setTimer').map(b => b.fields.TIMER.value)
                    .sort(), ['1', '2'], '04: timers A and B');
            }
            if (file.startsWith('02_')) {
                t.same(blocks.filter(b => b.opcode === 'spotpear_display_show').map(b => b.fields.FONT.value)
                    .sort(), ['Montserrat-16', 'Montserrat-24'], '02: the 2025 text sizes became fonts');
            }
            const saved = JSON.parse(vm.toJSON());
            t.equal(saved.spotpear.format, EDITOR_FORMAT, `${file}: saved with the editor format`);
            t.equal(saved.device.blocksVersion, 2, `${file}: saved with the C3 blocks version`);
            const again = newVM();
            await again.loadProject(await saveSb3(vm));
            t.same(again.lastProjectUpgrade.applied, [], `${file}: a stamped project upgrades no further`);
        }
        t.end();
    });

test('a project newer than the editor loads as it is and is reported', async t => {
    const vm = newVM();
    await vm.loadProject(readFileToBuffer(defaultProject));
    await vm.extensionManager.loadDeviceURL('spotpear');
    const newer = await saveSb3(vm, json => {
        json.spotpear.format = EDITOR_FORMAT + 1;
    });
    const reported = [];
    const other = newVM();
    other.on('PROJECT_NEWER_THAN_EDITOR', report => reported.push(report));
    await other.loadProject(newer);
    t.equal(reported.length, 1);
    t.equal(reported[0].newer, true);
    t.same(reported[0].applied, []);
    t.end();
});

test('a plain Scratch project is saved without a SpotPear stamp', async t => {
    const vm = newVM();
    await vm.loadProject(readFileToBuffer(defaultProject));
    const saved = JSON.parse(vm.toJSON());
    t.notOk('spotpear' in saved);
    t.notOk('device' in saved);
    t.same(vm.lastProjectUpgrade.applied.map(a => a.scope), ['editor'], 'the editor steps ran (they are harmless)');
    t.end();
});

test('a sprite is stamped on export and upgraded on import', async t => {
    const vm = newVM();
    await vm.loadProject(readFileToBuffer(defaultProject));
    await vm.extensionManager.loadDeviceURL('spotpear');
    const sprite = vm.runtime.targets.find(target => !target.isStage);
    const exported = JSON.parse(vm.toJSON(sprite.id));
    t.same(exported.spotpear, {format: EDITOR_FORMAT, deviceId: 'spotpear', blocksVersion: 2});

    // an unstamped (older) sprite with the 2025 timer shape
    delete exported.spotpear;
    exported.name = 'Old timer';
    exported.blocks = {
        t: {opcode: 'spotpear_timer_setTimer',
            next: null,
            parent: null,
            topLevel: true,
            shadow: false,
            x: 0,
            y: 0,
            inputs: {TIMER: [1, 'm'], VALUE: [1, [5, '500']]},
            fields: {}},
        m: {opcode: 'spotpear_timer_menu_timer',
            next: null,
            parent: 't',
            topLevel: false,
            shadow: true,
            inputs: {},
            fields: {timer: ['C', null]}}
    };
    // imported as a sprite3 file: the exported zip (its costume and sound assets) with the old sprite.json
    const zip = await JSZip.loadAsync(await vm.exportSprite(sprite.id, 'uint8array'));
    zip.file('sprite.json', JSON.stringify(exported));
    await vm.addSprite(await zip.generateAsync({type: 'uint8array'}));
    const added = vm.runtime.targets.find(target => target.getName() === 'Old timer');
    const timer = Object.values(added.blocks._blocks).find(b => b.opcode === 'spotpear_timer_setTimer');
    t.equal(timer.fields.TIMER.value, '3', 'the 2025 timer C became the TIMER field 3');
    t.notOk(Object.values(added.blocks._blocks).some(b => b.opcode === 'spotpear_timer_menu_timer'));
    t.end();
});
