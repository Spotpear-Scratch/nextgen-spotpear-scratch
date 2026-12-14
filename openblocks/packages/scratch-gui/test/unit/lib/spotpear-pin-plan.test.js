/**
 * OpenBlock / SpotPear pin plan (docs/design-engines-and-packs.md decision 5): reading a Blockly workspace into
 * plan blocks, the plan of the C3 board, the badge override and the upload reasons.
 */
import EventEmitter from 'events';
import {
    BADGE_FIELD, badgeDataUrl, badgeStateOf, bundledRules, codeWiring, getBundledBoard, getBundledPack,
    loadBundledParts
} from '@spotpear/boards';
import {
    argumentText,
    computeWorkspacePlan,
    currentPinPlan,
    installPinPlan,
    pinPlanIssues,
    pinPlanReasons,
    planBlocksOf,
    refreshDropdownTexts,
    resetPinPlan,
    wiringForGenerator
} from '../../../src/lib/spotpear-pin-plan';
import {updateBlockBadge} from '../../../src/lib/spotpear-badges';

const c3 = getBundledBoard('spotpear-c3-minitv-144');
const DEVICE = c3.manifest.deviceId;
const op = (category, opcode) => `${DEVICE}_${category}_${opcode}`;

const field = (name, value) => ({name, getValue: () => value});
/**
 * A Blockly-like block: fields on the block itself, inputs holding a shadow (with a field) or a reporter.
 * @param {string} id - block id
 * @param {string} type - opcode
 * @param {object} fields - field name -> value
 * @param {object} inputs - input name -> {shadow: value} | {reporter: true}
 * @returns {object} the fake block
 */
const fakeBlock = (id, type, fields = {}, inputs = {}) => ({
    id,
    type,
    isShadow: () => false,
    getField: name => (Object.prototype.hasOwnProperty.call(fields, name) ? field(name, fields[name]) : null),
    getInput: name => {
        const spec = inputs[name];
        if (!spec) return null;
        const target = spec.reporter ?
            {isShadow: () => false, inputList: []} :
            {isShadow: () => true, inputList: [{fieldRow: [field('pins', spec.shadow)]}]};
        return {connection: {targetBlock: () => target}};
    },
    setTooltip (text) {
        this.tooltip = text;
    },
    tooltip: 'original'
});
const fakeWorkspace = blocks => {
    const listeners = [];
    return {
        blocks,
        getAllBlocks: () => blocks,
        addChangeListener: fn => listeners.push(fn),
        removeChangeListener: fn => listeners.splice(listeners.indexOf(fn), 1),
        fire: event => listeners.forEach(fn => fn(event))
    };
};
const fakeVm = (board, diagram = null, packs = []) => {
    const vm = new EventEmitter();
    vm.runtime = {
        capabilities: {board: () => board},
        packs: {forBoard: () => packs}
    };
    vm.wiringCode = () => codeWiring(diagram, loadBundledParts(), bundledRules());
    return vm;
};

afterEach(() => resetPinPlan());

describe('argumentText', () => {
    test('a field, a shadow in an input, a reporter in an input, no such argument', () => {
        const block = fakeBlock('b', op('pin', 'setDigitalOutput'), {LEVEL: '1'}, {PIN: {shadow: '2'}, X: {reporter: true}});
        expect(argumentText(block, 'LEVEL')).toBe('1');
        expect(argumentText(block, 'PIN')).toBe('2');
        expect(argumentText(block, 'X')).toBeNull();
        expect(argumentText(block, 'NOPE')).toBeNull();
    });
});

describe('computeWorkspacePlan', () => {
    test('reads the blocks the plan knows, flags conflicts, feeds the badge and the upload reasons', () => {
        const enable = fakeBlock('e', op('engines', 'enableI2c'), {N: '1', SDA: '2', SCL: '5'});
        const pinBlock = fakeBlock('p', op('pin', 'setDigitalOutput'), {}, {PIN: {shadow: '2'}, LEVEL: {shadow: '1'}});
        const other = fakeBlock('c', op('console', 'consolePrint'));
        const workspace = fakeWorkspace([enable, pinBlock, other]);
        const vm = fakeVm(c3);
        const plan = computeWorkspacePlan(workspace, vm);
        expect(plan).toBe(currentPinPlan());
        expect(plan.issues).toEqual({e: ['IO6 is also used by a Pins block'], p: ['IO6 is also used by I2C #1 SDA']});
        expect(pinPlanIssues('p')).toEqual(['IO6 is also used by I2C #1 SDA']);
        expect(pinPlanIssues('c')).toEqual([]);
        expect(pinPlanReasons()).toEqual(['IO6 is also used by a Pins block', 'IO6 is also used by I2C #1 SDA']);
        // The badge of a flagged block is ✗ whatever the capability report says.
        const badge = {value: badgeDataUrl('ok'),
            getValue () {
                return this.value;
            },
            setValue (v) {
                this.value = v;
            }};
        pinBlock.getField = name => (name === BADGE_FIELD ? badge : null);
        updateBlockBadge(pinBlock, {blocks: {[pinBlock.type]: {state: 'ok'}}});
        expect(badgeStateOf(badge.value)).toBe('missing');
        other.getField = name => (name === BADGE_FIELD ? badge : null);
        updateBlockBadge(other, {blocks: {[other.type]: {state: 'ok'}}});
        expect(badgeStateOf(badge.value)).toBe('ok');
    });

    test('no board: no plan, no reasons', () => {
        expect(computeWorkspacePlan(fakeWorkspace([]), fakeVm(null))).toBeNull();
        expect(pinPlanReasons()).toEqual([]);
        expect(planBlocksOf(fakeWorkspace([]), {})).toEqual([]);
    });
});

describe('a wired project', () => {
    const diagram = wires => ({
        version: 1,
        parts: [
            {id: 'board', part: 'spotpear-c3-minitv-144', name: 'Board', x: 0, y: 0},
            {id: 'servo-1', part: 'servo', name: 'Servo 1', x: 30, y: 0},
            {id: 'env-1', part: 'bmp280-aht20', name: 'BMP280 1', x: 30, y: 10}
        ],
        wires: wires.map(([from, to], i) => ({id: `w${i}`, from, to}))
    });
    const packs = [getBundledPack('c3-header-servo'), getBundledPack('c3-header-bmp280-aht20')];
    const angle = fakeBlock('a', op('servo', 'angle'), {}, {PIN: {shadow: '@servo-1:SIG'}});

    test('a block that names a part claims the pin the part is wired to; the generator gets the same', () => {
        const wired = diagram([['servo-1:SIG', 'board:IO6'], ['env-1:SDA', 'board:IO1'], ['env-1:SCL', 'board:IO20']]);
        const vm = fakeVm(c3, wired, packs);
        const workspace = fakeWorkspace([angle]);
        const plan = computeWorkspacePlan(workspace, vm);
        expect(plan.issues.a).toEqual([]);
        expect(plan.claims).toContainEqual({pin: '2', blockId: 'a', owner: 'a Pins block', exclusive: false});
        expect(wiringForGenerator(workspace, vm)).toEqual({
            pins: {'@servo-1:SIG': '2'},
            engines: [{type: op('engines', 'enableI2c'), fields: {N: '1', SDA: '1', SCL: '4'}}]
        });
    });

    test('a part that is not wired stops the upload and is None for the generator', () => {
        const vm = fakeVm(c3, diagram([]), packs);
        const workspace = fakeWorkspace([angle]);
        computeWorkspacePlan(workspace, vm);
        expect(pinPlanReasons()).toEqual(['Servo 1 is not wired to a pin of the board: connect it on the Wiring tab']);
        expect(wiringForGenerator(workspace, vm)).toEqual({pins: {'@servo-1:SIG': null}, engines: []});
        expect(wiringForGenerator(workspace, fakeVm(null))).toBeNull();
    });

    test('a dropdown that holds a part is shown by the part\'s name again after the diagram changed', () => {
        const calls = [];
        const dropdown = value => ({
            isOptionListDynamic: () => true,
            getValue: () => value,
            getOptions: useCache => calls.push(`options ${value} ${useCache}`),
            doValueUpdate_: v => calls.push(`update ${v}`),
            forceRerender: () => calls.push(`render ${value}`)
        });
        const block = {inputList: [{fieldRow: [dropdown('@servo-1:SIG'), dropdown('2'), {getValue: () => 'text'}]}]};
        refreshDropdownTexts({getAllBlocks: () => [block]});
        expect(calls).toEqual(['options @servo-1:SIG false', 'update @servo-1:SIG', 'render @servo-1:SIG']);

        // another version of the board names its pins differently: every dropdown is read again
        calls.length = 0;
        refreshDropdownTexts({getAllBlocks: () => [block]}, true);
        expect(calls).toEqual([
            'options @servo-1:SIG false', 'update @servo-1:SIG', 'render @servo-1:SIG',
            'options 2 false', 'update 2', 'render 2'
        ]);
    });
});

describe('installPinPlan', () => {
    test('recomputes after a workspace change (debounced), sets tooltips, detaches cleanly', async () => {
        const enable = fakeBlock('e', op('engines', 'enableUart'), {N: '3', TX: '1', RX: '5'});
        const workspace = fakeWorkspace([enable]);
        const vm = fakeVm(c3);
        const plans = [];
        const detach = installPinPlan({Events: {UI: 'ui'}}, workspace, vm, plan => plans.push(plan));
        await new Promise(resolve => setTimeout(resolve, 5));
        expect(plans).toHaveLength(1);
        expect(enable.tooltip).toBe('✗ Cannot upload:\nthis board only has UART #1..2');
        enable.getField = name => (name === 'N' ? field('N', '1') : name === 'TX' ? field('TX', '1') : field('RX', '5'));
        workspace.fire({type: 'change'});
        workspace.fire({type: 'ui'});
        await new Promise(resolve => setTimeout(resolve, 5));
        expect(plans).toHaveLength(2);
        expect(enable.tooltip).toBe('original');
        detach();
        expect(currentPinPlan()).toBeNull();
    });
});
