'use strict';
/**
 * Mirrors openblock-gui/src/containers/blocks.jsx `handleExtensionAdded` -> `defineBlocks`:
 * for every category, define custom field types, then menus, then blocks with
 * ScratchBlocks.defineBlocksWithJsonArray(json[]), which installs
 * Blockly.Blocks[type] = { init () { this.jsonInit(json); } }.
 * Dynamic blocks (isDynamic) are not used by the spotpear device and are skipped.
 */
function defineDeviceBlocks (Blockly, categories) {
    const defined = [];
    const define = entries => {
        const jsonArray = [];
        for (const entry of entries || []) {
            if (!entry || entry === '---' || !entry.json) continue;
            if (entry.info && entry.info.isDynamic) continue;
            jsonArray.push(entry.json);
            defined.push(entry.json.type);
        }
        if (jsonArray.length) Blockly.defineBlocksWithJsonArray(jsonArray);
    };
    for (const cat of categories) {
        define(Object.keys(cat.customFieldTypes || {}).map(name => cat.customFieldTypes[name]));
        define(cat.menus);
        define(cat.blocks);
    }
    return defined;
}

module.exports = {defineDeviceBlocks};
