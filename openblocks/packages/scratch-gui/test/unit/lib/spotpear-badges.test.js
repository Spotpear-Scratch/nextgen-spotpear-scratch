/**
 * OpenBlock / SpotPear badges (TODO 40): the block badge field swap, the category summary and decoration, and the
 * installer's reactions (report, block create, toolbox re-render).
 */
import EventEmitter from 'events';
import {BADGE_FIELD, badgeDataUrl, badgeStateOf} from '@spotpear/boards';
import {
    categorySummary,
    categoryTitle,
    decorateCategory,
    installCapabilityBadges,
    offlineReport,
    updateBlockBadge,
    updateWorkspaceBadges
} from '../../../src/lib/spotpear-badges';

const report = {
    blocks: {
        spotpear_pin_setDigitalOutput: {state: 'ok', reasons: [], requirements: []},
        spotpear_sensors_temperature: {state: 'unknown', reasons: [{kind: 'peripheral', text: 'BMP280 not probed'}], requirements: ['i2c']},
        spotpear_sensors_nope: {state: 'missing', reasons: [{kind: 'call', text: 'no_such_function: missing'}], requirements: ['i2c']}
    },
    packs: {}
};

/**
 * A block with a badge field.
 * @param {string} type - the block type
 * @param {string} initial - the initial badge state
 * @returns {object} `{block, field}`
 */
const fakeBlock = (type, initial = 'unknown') => {
    const field = {value: badgeDataUrl(initial),
        getValue () {
            return this.value;
        },
        setValue (v) {
            this.value = v;
            this.sets = (this.sets || 0) + 1;
        }};
    return {block: {type, getField: name => (name === BADGE_FIELD ? field : null)}, field};
};

describe('block badges', () => {
    test('updateBlockBadge sets the image from the report and leaves other blocks alone', () => {
        const {block, field} = fakeBlock('spotpear_sensors_nope');
        expect(updateBlockBadge(block, report)).toBe(true);
        expect(badgeStateOf(field.getValue())).toBe('missing');
        expect(field.sets).toBe(1);
        updateBlockBadge(block, report);
        expect(field.sets).toBe(1);
        const {block: unknownBlock, field: unknownField} = fakeBlock('operator_add', 'ok');
        updateBlockBadge(unknownBlock, report);
        expect(badgeStateOf(unknownField.getValue())).toBe('unknown');
        expect(updateBlockBadge({type: 'x', getField: () => null}, report)).toBe(false);
    });
    test('updateWorkspaceBadges counts the badged blocks', () => {
        const blocks = [fakeBlock('spotpear_pin_setDigitalOutput'), fakeBlock('spotpear_sensors_temperature')];
        const workspace = {getAllBlocks: () => blocks.map(b => b.block).concat({type: 'control_if', getField: () => null})};
        expect(updateWorkspaceBadges(workspace, report)).toBe(2);
        expect(badgeStateOf(blocks[0].field.getValue())).toBe('ok');
        expect(updateWorkspaceBadges(null, report)).toBe(0);
    });
});

describe('category badges', () => {
    const types = ['spotpear_sensors_temperature', 'spotpear_sensors_nope'];
    test('categorySummary: the worst state, the counts, the glyphs and the reasons', () => {
        expect(categorySummary(report, types)).toEqual({
            state: 'missing',
            counts: {ok: 0, unknown: 1, missing: 1},
            requirements: ['i2c'],
            reasons: ['? temperature: BMP280 not probed', '✗ nope: no_such_function: missing']
        });
        expect(categorySummary(report, ['motion_movesteps'])).toBeNull();
        expect(categorySummary(null, types)).toBeNull();
        expect(categoryTitle(categorySummary(report, types))).toBe(
            '✗ Cannot run on this board: 0 ok, 1 unknown, 1 cannot run\nRequires i2c\n? temperature: BMP280 not probed\n✗ nope: no_such_function: missing');
    });
    test('decorateCategory puts a badge on the category bubble (the label when there is none) and removes it for stock categories', () => {
        const div = document.createElement('div');
        div.innerHTML = '<div class="categoryBubble"></div><div class="blocklyToolboxCategoryLabel">Sensors</div>';
        const item = {getDiv: () => div, getContents: () => types.map(type => ({kind: 'block', type}))};
        decorateCategory(item, report);
        const badge = div.querySelector('.spotpear-category-badge');
        expect(badge.parentNode.className).toBe('categoryBubble');
        expect(badge.className).toBe('spotpear-category-badge spotpear-category-badge--corner');
        expect(badge.dataset.state).toBe('missing');
        expect(badge.querySelectorAll('img').length).toBe(1); // the glyphs live in the tooltip
        expect(badge.title).toContain('1 cannot run');
        expect(badge.title).toContain('Requires i2c');
        expect(div.querySelector('.blocklyToolboxCategoryLabel').title).toBe(badge.title);
        expect(div.querySelector('.blocklyToolboxCategoryLabel').textContent).toBe('Sensors');
        const plain = document.createElement('div');
        plain.innerHTML = '<div class="blocklyToolboxCategoryLabel">Sensors</div>';
        decorateCategory({getDiv: () => plain, getContents: item.getContents}, report);
        expect(plain.querySelector('.spotpear-category-badge').parentNode.className).toBe('blocklyToolboxCategoryLabel');
        expect(plain.querySelector('.spotpear-category-badge').className).toBe('spotpear-category-badge');
        decorateCategory(item, {blocks: {spotpear_sensors_temperature: {state: 'ok', reasons: [], requirements: []}}});
        expect(div.querySelector('.spotpear-category-badge').dataset.state).toBe('ok');
        decorateCategory({getDiv: () => div, getContents: () => [{kind: 'block', type: 'motion_movesteps'}]}, report);
        expect(div.querySelector('.spotpear-category-badge')).toBeNull();
    });
});

describe('installCapabilityBadges', () => {
    test('reacts to the report, to created blocks and detaches cleanly', async () => {
        const vm = new EventEmitter();
        vm.runtime = {capabilities: {report, compatibility: {state: 'compatible'}}}; // a board is connected
        const listeners = [];
        const mainBlocks = [fakeBlock('spotpear_pin_setDigitalOutput')];
        const flyoutBlocks = [fakeBlock('spotpear_sensors_nope')];
        const byId = {b1: mainBlocks[0].block, f1: flyoutBlocks[0].block};
        const flyoutWs = {
            getAllBlocks: () => flyoutBlocks.map(b => b.block),
            getBlockById: id => byId[id],
            addChangeListener: fn => listeners.push(['flyout', fn]),
            removeChangeListener: jest.fn()
        };
        const div = document.createElement('div');
        div.innerHTML = '<div class="blocklyToolboxCategory"><div class="blocklyToolboxCategoryLabel">Pins</div></div>';
        const item = {getDiv: () => div.firstChild, getContents: () => [{kind: 'block', type: 'spotpear_pin_setDigitalOutput'}]};
        const workspace = {
            getAllBlocks: () => mainBlocks.map(b => b.block),
            getBlockById: id => byId[id],
            addChangeListener: fn => listeners.push(['main', fn]),
            removeChangeListener: jest.fn(),
            getFlyout: () => ({getWorkspace: () => flyoutWs}),
            getToolbox: () => ({getToolboxItems: () => [item], HtmlDiv: div})
        };
        const ScratchBlocks = {Events: {BLOCK_CREATE: 'create'}};
        const detach = installCapabilityBadges(ScratchBlocks, workspace, vm);
        await new Promise(resolve => setTimeout(resolve, 5));
        expect(badgeStateOf(mainBlocks[0].field.getValue())).toBe('ok');
        expect(badgeStateOf(flyoutBlocks[0].field.getValue())).toBe('missing');
        expect(div.querySelector('.spotpear-category-badge').dataset.state).toBe('ok');

        // A new report: the category flips.
        vm.runtime.capabilities.report = {blocks: {spotpear_pin_setDigitalOutput: {state: 'missing', reasons: [], requirements: []}}, packs: {}};
        vm.emit('CAPABILITY_UPDATE', vm.runtime.capabilities.report);
        await new Promise(resolve => setTimeout(resolve, 5));
        expect(badgeStateOf(mainBlocks[0].field.getValue())).toBe('missing');
        expect(div.querySelector('.spotpear-category-badge').dataset.state).toBe('missing');

        // A block created in the flyout gets its badge from the current report.
        const fresh = fakeBlock('spotpear_pin_setDigitalOutput', 'ok');
        byId.f2 = fresh.block;
        listeners.find(([where]) => where === 'flyout')[1]({type: 'create', ids: ['f2']});
        expect(badgeStateOf(fresh.field.getValue())).toBe('missing');
        listeners.find(([where]) => where === 'main')[1]({type: 'other'});

        detach();
        expect(workspace.removeChangeListener).toHaveBeenCalled();
        expect(flyoutWs.removeChangeListener).toHaveBeenCalled();
        expect(vm.listenerCount('CAPABILITY_UPDATE')).toBe(0);
        expect(installCapabilityBadges(ScratchBlocks, null, vm)()).toBeUndefined();
    });
});

describe('offline mode', () => {
    test('offlineReport turns every known block into "?" and keeps the static reasons behind the offline one', () => {
        const offline = offlineReport(report);
        expect(Object.values(offline.blocks).map(block => block.state)).toEqual(['unknown', 'unknown', 'unknown']);
        expect(offline.blocks.spotpear_sensors_nope.reasons[0].text).toMatch(/connect a board/);
        expect(offline.blocks.spotpear_sensors_nope.reasons[1].text).toMatch(/no_such_function/);
        expect(offline.blocks.spotpear_sensors_nope.requirements).toEqual(['i2c']);
        // the report itself is untouched
        expect(report.blocks.spotpear_pin_setDigitalOutput.state).toBe('ok');
        expect(offlineReport(null)).toBeNull();
    });
    test('offlineReport leaves a block the chosen board version cannot run as it is', () => {
        const lacking = {
            state: 'missing',
            reasons: [{kind: 'variant', text: 'BBC micro:bit V1 does not have this'}],
            requirements: []
        };
        const offline = offlineReport({blocks: Object.assign({bbcmicrobit_sensor_soundLevel: lacking}, report.blocks)});
        expect(offline.blocks.bbcmicrobit_sensor_soundLevel).toBe(lacking);
        expect(offline.blocks.spotpear_pin_setDigitalOutput.state).toBe('unknown');
    });
    test('offlineReport leaves a block of another board as it is', () => {
        const other = {
            state: 'missing',
            reasons: [{kind: 'board', text: 'Not on the BBC micro:bit: this block is from the SpotPear C3-1.44.'}],
            requirements: []
        };
        const offline = offlineReport({blocks: Object.assign({spotpear_wireless_sendWirelessMessage: other}, report.blocks)});
        expect(offline.blocks.spotpear_wireless_sendWirelessMessage).toBe(other);
    });
    test('the badges show nothing as verified until a connect-policy verdict exists', async () => {
        const blocks = [fakeBlock('spotpear_pin_setDigitalOutput', 'ok')];
        const workspace = {
            getAllBlocks: () => blocks.map(b => b.block),
            getFlyout: () => null,
            getToolbox: () => null,
            addChangeListener: () => {},
            removeChangeListener: () => {}
        };
        const vm = new EventEmitter();
        vm.runtime = {capabilities: {report, compatibility: null}};
        const detach = installCapabilityBadges({Events: {BLOCK_CREATE: 'create'}}, workspace, vm);
        const tick = () => new Promise(resolve => setTimeout(resolve, 5)); // refreshes are scheduled
        vm.emit('CAPABILITY_UPDATE', report);
        await tick();
        expect(badgeStateOf(blocks[0].field.getValue())).toBe('unknown');
        // the connect-policy verdict arrives (a board answered): the report's states show
        vm.runtime.capabilities.compatibility = {state: 'compatible'};
        vm.emit('BOARD_COMPATIBILITY', {state: 'compatible'});
        await tick();
        expect(badgeStateOf(blocks[0].field.getValue())).toBe('ok');
        // and a disconnect takes the verdict away again
        vm.runtime.capabilities.compatibility = null;
        vm.emit('PERIPHERAL_DISCONNECTED');
        await tick();
        expect(badgeStateOf(blocks[0].field.getValue())).toBe('unknown');
        detach();
    });
});
