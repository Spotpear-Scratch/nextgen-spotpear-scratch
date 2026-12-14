/**
 * OpenBlock / SpotPear: the pin plan of the workspace (docs/design-engines-and-packs.md decision 5). Every block
 * that claims a header pin or refers to an engine ("enable I2C #1 SDA [IO6] SCL [IO7]", "set digital pin [IO6]",
 * "BMP280 on I2C [#2]", "play tone") is read from the Blockly workspace; `computePinPlan` (@spotpear/boards) says
 * which blocks conflict (a pin owned by two engines, an engine nobody enabled, a sound block without an output).
 * The result feeds the badge machinery (a conflicting block shows ✗ with the reason as its tooltip) and the upload
 * gate (`pinPlanReasons`).
 *
 * The project's wiring diagram is part of the plan (docs/design-wiring.md decision 36, `computeWiredPinPlan`): a
 * block that names a placed part claims the pin the part is wired to, and a bus the wires imply is an engine
 * without an enable block. `wiringForGenerator` hands the same reading to the Python generator.
 */
import {computeWiredPinPlan, planMeta} from '@spotpear/boards';

let currentPlan = null;
let currentMeta = null;
let metaSource = null;

/**
 * The board the VM has loaded, from its registry.
 * @param {object} vm - the VM
 * @returns {?object} the board registry entry
 */
const boardOf = vm => {
    const checker = vm && vm.runtime && vm.runtime.capabilities;
    return checker && typeof checker.board === 'function' ? checker.board() : null;
};

/**
 * The plan metadata of the board's blocks and of its packs' blocks, cached per (board, packs) combination.
 * @param {object} vm - the VM
 * @param {object} board - the board registry entry
 * @returns {object} opcode -> PlanBlockMeta
 */
const metaFor = (vm, board) => {
    const packs = vm.runtime.packs ? vm.runtime.packs.forBoard(board.id) : [];
    const deviceId = board.deviceId || board.manifest.deviceId;
    const key = [deviceId, board.blocks, ...packs.map(p => p.blocks)];
    if (metaSource && metaSource.length === key.length && metaSource.every((v, i) => v === key[i])) return currentMeta;
    const meta = planMeta(board.blocks, deviceId);
    packs.forEach(pack => Object.assign(meta, planMeta(pack.blocks, deviceId)));
    currentMeta = meta;
    metaSource = key;
    return meta;
};

/**
 * The text of an argument of a block instance: a field of the block, the field of the shadow block in its input,
 * or null when a non-shadow reporter feeds the input.
 * @param {object} block - a Blockly block
 * @param {string} name - the argument name
 * @returns {?string} the text
 */
const argumentText = (block, name) => {
    const field = block.getField(name);
    if (field) return String(field.getValue());
    const input = block.getInput(name);
    if (!input || !input.connection) return null;
    const target = input.connection.targetBlock();
    if (!target) return null;
    if (!target.isShadow()) return null;
    const fields = [];
    target.inputList.forEach(inp => inp.fieldRow.forEach(f => {
        if (f.name) fields.push(f);
    }));
    return fields.length ? String(fields[0].getValue()) : null;
};

/**
 * The workspace's blocks as the plan reads them.
 * @param {object} workspace - the main workspace
 * @param {object} meta - opcode -> PlanBlockMeta
 * @returns {Array<object>} PlanBlock entries for the blocks the plan knows
 */
const planBlocksOf = (workspace, meta) => {
    const out = [];
    workspace.getAllBlocks(false).forEach(block => {
        if (block.isShadow()) return;
        const m = meta[block.type];
        if (!m) return;
        const fields = {};
        const names = new Set([...Object.keys(m.pins), ...Object.keys(m.engines)]);
        if (m.provides) names.add(m.provides.number);
        names.forEach(name => {
            fields[name] = argumentText(block, name);
        });
        out.push({id: block.id, type: block.type, fields});
    });
    return out;
};

/**
 * Recompute the plan of a workspace.
 * @param {object} workspace - the main workspace
 * @param {object} vm - the VM
 * @returns {?object} the plan, or null without a board
 */
const computeWorkspacePlan = (workspace, vm) => {
    const board = boardOf(vm);
    if (!board || !workspace || typeof workspace.getAllBlocks !== 'function') {
        currentPlan = null;
        return null;
    }
    const meta = metaFor(vm, board);
    currentPlan = computeWiredPinPlan(planBlocksOf(workspace, meta), meta, board.manifest, vm.wiringCode());
    return currentPlan;
};

/**
 * What the wiring contributes to the program of a workspace, for the generator (`generator.wiring`): the board
 * pin behind every part a pin menu can name, and the enable blocks the wiring stands in for.
 * @param {object} workspace - the workspace being generated
 * @param {object} vm - the VM
 * @returns {?{pins: object, engines: Array<object>}} the reading, or null without a board
 */
const wiringForGenerator = (workspace, vm) => {
    const board = boardOf(vm);
    if (!board || !workspace || typeof workspace.getAllBlocks !== 'function') return null;
    const code = vm.wiringCode();
    const meta = metaFor(vm, board);
    const plan = computeWiredPinPlan(planBlocksOf(workspace, meta), meta, board.manifest, code);
    const pins = {};
    code.pins.forEach(pin => {
        pins[pin.ref] = pin.boardPin;
    });
    const engines = plan.wired
        .filter(engine => engine.block)
        .map(engine => ({type: engine.block.type, fields: engine.block.fields}));
    return {pins, engines};
};

/**
 * Show what the dropdowns of a workspace hold as the menus name it now: a block that names a placed part reads
 * "Servo 1" once the diagram is there, and the part's new name after it was renamed. A dropdown keeps the list
 * it was built with until it is opened, so the lists are made again here. Another version of the board
 * (micro:bit V1 or V2) says other things about its pins, so then every dropdown is read again.
 * @param {object} workspace - the main workspace
 * @param {boolean} [every] - read every dropdown again, not only those that hold a placed part
 */
const refreshDropdownTexts = (workspace, every = false) => {
    workspace.getAllBlocks(false).forEach(block => {
        block.inputList.forEach(input => input.fieldRow.forEach(field => {
            if (typeof field.isOptionListDynamic !== 'function' || !field.isOptionListDynamic()) return;
            if (!every && !String(field.getValue()).startsWith('@')) return;
            field.getOptions(false);
            field.doValueUpdate_(field.getValue());
            field.forceRerender();
        }));
    });
};

/**
 * The problems of a block in the current plan.
 * @param {string} blockId - a block id
 * @returns {Array<string>} problems (empty when none)
 */
const pinPlanIssues = blockId => (currentPlan && currentPlan.issues[blockId]) || [];

/**
 * Why the upload cannot start because of the pin plan: one line per conflicting block.
 * @returns {Array<string>} reasons (empty when the plan is clean)
 */
const pinPlanReasons = () => {
    if (!currentPlan) return [];
    const texts = [];
    Object.values(currentPlan.issues).forEach(list => list.forEach(text => {
        if (!texts.includes(text)) texts.push(text);
    }));
    return texts;
};

/** The current plan (tests and diagnostics). */
const currentPinPlan = () => currentPlan;

/**
 * Forget the plan (a new workspace, a board change).
 */
const resetPinPlan = () => {
    currentPlan = null;
    currentMeta = null;
    metaSource = null;
};

const originalTooltips = new WeakMap();

/**
 * Show a block's plan problems as its tooltip, or restore its own tooltip when it has none.
 * @param {object} block - a Blockly block
 * @param {Array<string>} issues - its problems
 * @param {function(string): string} say - a text in the app's language (the VM's language pack)
 */
const applyIssueTooltip = (block, issues, say) => {
    if (typeof block.setTooltip !== 'function') return;
    if (issues.length) {
        if (!originalTooltips.has(block)) originalTooltips.set(block, block.tooltip);
        block.setTooltip(`${say('✗ Cannot upload:')}\n${issues.map(say).join('\n')}`);
    } else if (originalTooltips.has(block)) {
        block.setTooltip(originalTooltips.get(block));
        originalTooltips.delete(block);
    }
};

/**
 * Keep the plan of a workspace current: recomputed (debounced) after every change of the main workspace and on
 * every capability event, then `onPlan` is told so the badges can refresh.
 * @param {object} ScratchBlocks - scratch-blocks module
 * @param {object} workspace - the main workspace
 * @param {object} vm - the VM
 * @param {function} onPlan - called with the plan after every recomputation
 * @returns {function} detach
 */
const installPinPlan = (ScratchBlocks, workspace, vm, onPlan) => {
    if (!workspace || !vm || !vm.runtime) return () => {};
    let scheduled = null;
    const recompute = () => {
        scheduled = null;
        const plan = computeWorkspacePlan(workspace, vm);
        if (plan) {
            const say = vm.runtime.sayText || (text => text);
            workspace.getAllBlocks(false).forEach(block => applyIssueTooltip(block, pinPlanIssues(block.id), say));
        }
        onPlan(plan);
    };
    const schedule = () => {
        if (scheduled) return;
        scheduled = setTimeout(recompute, 0);
    };
    const listener = event => {
        if (event.type === ScratchBlocks.Events.UI) return;
        schedule();
    };
    workspace.addChangeListener(listener);
    const events = ['CAPABILITY_UPDATE', 'PACK_ADDED', 'PACK_REMOVED', 'PERIPHERAL_CONNECTED', 'WIRING_CHANGED'];
    events.forEach(name => vm.on(name, schedule));
    const onWiring = () => refreshDropdownTexts(workspace);
    vm.on('WIRING_CHANGED', onWiring);
    const onVariant = () => refreshDropdownTexts(workspace, true);
    vm.on('BOARD_VARIANT_CHANGED', onVariant);
    schedule();
    return () => {
        workspace.removeChangeListener(listener);
        events.forEach(name => vm.removeListener(name, schedule));
        vm.removeListener('WIRING_CHANGED', onWiring);
        vm.removeListener('BOARD_VARIANT_CHANGED', onVariant);
        if (scheduled) clearTimeout(scheduled);
        resetPinPlan();
    };
};

export {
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
};
