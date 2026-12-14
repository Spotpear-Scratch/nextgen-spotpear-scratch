/**
 * The `engines:<protocol>:enabled` menus (TODO 66): the `#n` dropdown of a block that uses an engine lists only
 * the instances that exist, from the pin plan of the editing target's blocks (`computePinPlan`,
 * `@spotpear/boards`: the manifest's implicit and built-in instances plus every enable block of the workspace),
 * `engines:audio:enabled` the sound outputs among them. The VM keeps the workspace's blocks on the editing
 * target, so the plan is computed here, without the GUI (`scratch-gui/src/lib/spotpear-pin-plan.js` walks the
 * Blockly workspace for the badges; both feed the same `computePinPlan`).
 */
const {computeWiredPinPlan, engineItems, planMeta} = require('@spotpear/boards');
const {wiringCode} = require('./wiring');

/**
 * The text of an argument of a VM block: its field, the first field of the shadow in its input, or null when a
 * reporter (not a shadow) feeds the input.
 * @param {object} blocks - the target's block store
 * @param {object} block - the block
 * @param {string} name - the argument name
 * @returns {?string} the text
 */
const argumentText = (blocks, block, name) => {
    const field = block.fields && block.fields[name];
    if (field) return String(field.value);
    const input = block.inputs && block.inputs[name];
    if (!input || !input.block) return null;
    if (input.block !== input.shadow) return null;
    const shadow = blocks.getBlock(input.block);
    if (!shadow || !shadow.fields) return null;
    const first = Object.keys(shadow.fields)[0];
    return first ? String(shadow.fields[first].value) : null;
};

/**
 * The blocks of a target as the plan reads them (those with plan metadata; shadows skipped).
 * @param {object} target - a target (its `blocks` store)
 * @param {object} meta - opcode -> PlanBlockMeta (`planMeta` of the board and its packs)
 * @returns {Array.<object>} PlanBlock entries
 */
const planBlocksOfTarget = (target, meta) => {
    const out = [];
    const blocks = target && target.blocks;
    if (!blocks || !blocks._blocks) return out;
    Object.keys(blocks._blocks).forEach(id => {
        const block = blocks._blocks[id];
        if (!block || block.shadow) return;
        const m = meta[block.opcode];
        if (!m) return;
        const fields = {};
        const names = new Set([...Object.keys(m.pins), ...Object.keys(m.engines)]);
        if (m.provides) names.add(m.provides.number);
        names.forEach(name => {
            fields[name] = argumentText(blocks, block, name);
        });
        out.push({id, type: block.opcode, fields});
    });
    return out;
};

/**
 * The plan metadata of a board's blocks and of its packs' blocks.
 * @param {Runtime} runtime - the runtime (`packs` registry)
 * @param {object} manifest - the board manifest
 * @param {object} boardBlocks - the board's catalogue
 * @returns {object} opcode -> PlanBlockMeta
 */
const metaOf = (runtime, manifest, boardBlocks) => {
    const meta = planMeta(boardBlocks, manifest.deviceId);
    const packs = runtime && runtime.packs ? runtime.packs.forBoard(manifest.id) : [];
    packs.forEach(pack => Object.assign(meta, planMeta(pack.blocks, manifest.deviceId)));
    return meta;
};

/**
 * The pin plan of a target's blocks on the board as it is wired (`computeWiredPinPlan`, @spotpear/boards).
 * @param {Runtime} runtime - the runtime
 * @param {object} manifest - the board manifest
 * @param {object} boardBlocks - the board's catalogue
 * @param {?object} target - the target whose blocks are the workspace (null: no blocks)
 * @returns {object} the plan, with the engines that come from the wiring (`wired`)
 */
const planOf = (runtime, manifest, boardBlocks, target) => {
    const meta = metaOf(runtime, manifest, boardBlocks);
    return computeWiredPinPlan(planBlocksOfTarget(target, meta), meta, manifest, wiringCode(runtime, manifest.id));
};

/**
 * The engine instances that exist for a target's blocks: the manifest's implicit and built-in ones, those the
 * enable blocks create and those of the buses the wiring implies.
 * @param {Runtime} runtime - the runtime
 * @param {object} manifest - the board manifest
 * @param {object} boardBlocks - the board's catalogue
 * @param {?object} target - the target whose blocks are the workspace (null: the manifest's only)
 * @returns {Array.<{protocol: string, n: number}>} the instances
 */
const existingEngines = (runtime, manifest, boardBlocks, target) =>
    planOf(runtime, manifest, boardBlocks, target).engines.map(engine => ({protocol: engine.protocol, n: engine.n}));

/**
 * The items of an `engines:<protocol>:enabled` menu for a target's blocks.
 * @param {Runtime} runtime - the runtime
 * @param {object} manifest - the board manifest
 * @param {object} boardBlocks - the board's catalogue
 * @param {string} protocol - the protocol, or `audio` for the sound outputs
 * @param {?object} target - the target whose blocks are the workspace
 * @returns {Array.<{text: string, value: string}>} the items (a placeholder when none exists); an engine that
 * carries parts of the wiring diagram is listed with their names (`#1 (BMP280 1)`)
 */
const enabledEngineItems = (runtime, manifest, boardBlocks, protocol, target) => {
    const plan = planOf(runtime, manifest, boardBlocks, target);
    const existing = plan.engines.map(engine => ({protocol: engine.protocol, n: engine.n}));
    return engineItems(protocol, existing, manifest).map(item => {
        const wired = plan.wired.find(engine => engine.protocol === protocol && String(engine.n) === item.value);
        return wired ? {text: `${item.text} (${wired.names.join(', ')})`, value: item.value} : item;
    });
};

module.exports = {argumentText, planBlocksOfTarget, existingEngines, enabledEngineItems};
