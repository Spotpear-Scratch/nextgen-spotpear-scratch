'use strict';
/**
 * Obtains the scratch-blocks JSON/XML for the spotpear device blocks by running the
 * OLD openblock-vm for real:
 *
 *   new VirtualMachine()
 *   vm.extensionManager.loadDeviceURL({deviceId: 'spotpear', type: 'spotpear', pnpidList: []})
 *     -> ExtensionManager._registerInternalExtension -> _prepareExtensionInfo -> _prepareBlockInfo
 *     -> Runtime._registerExtensionPrimitives -> _fillExtensionCategory
 *        -> _buildMenuForScratchBlocks / _convertForScratchBlocks / _convertBlockForScratchBlocks
 *     -> emits Runtime.SCRATCH_EXTENSION_ADDED {categoryInfoArray}
 *
 * which is precisely what the old GUI (containers/blocks.jsx handleExtensionAdded) consumed.
 * Nothing about the conversion is re-implemented here.
 *
 * The only VM module that is stubbed is src/util/scratch-link-websocket.js, because it
 * `require()`s binary .firmware files (a syntax error under plain Node) and is irrelevant
 * to block conversion.
 *
 * If the VM checkout is unavailable, a snapshot produced by that same code path
 * (block-json/spotpear.json, written by `gen.mjs --dump-block-json`) is used instead.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

// the old checkout next to the repository (../Web-Polyfill-Serial/openblock-vm); the committed snapshot needs none
const DEFAULT_VM_DIR = path.resolve(__dirname, '../../../../../Web-Polyfill-Serial/openblock-vm');
const SNAPSHOT_PATH = path.resolve(__dirname, '..', 'block-json', 'spotpear.json');

function resolveVmDir () {
    if (process.env.LEGACY_VM_DIR !== undefined) return process.env.LEGACY_VM_DIR; // '' disables the VM
    return DEFAULT_VM_DIR;
}

function vmAvailable (vmDir) {
    return Boolean(vmDir) &&
        fs.existsSync(path.join(vmDir, 'src', 'virtual-machine.js')) &&
        fs.existsSync(path.join(vmDir, 'node_modules'));
}

function installVmRequireStubs () {
    const originalLoad = Module._load;
    Module._load = function (request, parent, ...rest) {
        let resolved = null;
        try { resolved = Module._resolveFilename(request, parent); } catch (e) { /* fallthrough */ }
        if (resolved && /[\\/]util[\\/]scratch-link-websocket\.js$/.test(resolved)) {
            return class ScratchLinkWebSocketStub {};
        }
        return originalLoad.call(this, request, parent, ...rest);
    };
    return () => { Module._load = originalLoad; };
}

/**
 * Turn the runtime's categoryInfoArray into plain JSON (functions dropped).
 */
function serializeCategories (categoryInfoArray) {
    const strip = value => JSON.parse(JSON.stringify(value, (k, v) => (typeof v === 'function' ? undefined : v)));
    return categoryInfoArray.map(cat => ({
        id: cat.id,
        name: cat.name,
        color1: cat.color1,
        color2: cat.color2,
        color3: cat.color3,
        customFieldTypes: strip(Object.keys(cat.customFieldTypes || {}).reduce((acc, name) => {
            acc[name] = cat.customFieldTypes[name].scratchBlocksDefinition;
            return acc;
        }, {})),
        menus: strip(cat.menus.map(m => ({json: m.json}))),
        blocks: cat.blocks.map(b => {
            if (b.info === '---') return '---';
            return strip({
                info: {
                    opcode: b.info.opcode,
                    blockType: b.info.blockType,
                    text: b.info.text,
                    arguments: b.info.arguments,
                    isDynamic: Boolean(b.info.isDynamic),
                    hideFromPalette: Boolean(b.info.hideFromPalette),
                    programMode: b.info.programMode
                },
                json: b.json,
                xml: b.xml
            });
        })
    }));
}

/**
 * Run the real old VM and return {source, categories}.
 */
async function loadFromVm (vmDir, deviceId) {
    const restore = installVmRequireStubs();
    const silencedWarn = console.warn;
    try {
        const formatMessage = require(require.resolve('format-message', {paths: [vmDir]}));
        formatMessage.setup({missingTranslation: 'ignore'});
        // format-message / VM emit console.warn noise while registering; silence during load only.
        console.warn = () => {};
        const VirtualMachine = require(path.join(vmDir, 'src', 'virtual-machine.js'));
        // src/util/log.js calls minilog.enable() at require time and minilog writes to STDOUT,
        // which would corrupt piped generator output; turn it off now that the VM is loaded.
        try {
            require(require.resolve('minilog', {paths: [vmDir]})).disable();
        } catch (e) { /* minilog not resolvable: nothing to silence */ }
        const vm = new VirtualMachine();
        const Runtime = require(path.join(vmDir, 'src', 'engine', 'runtime.js'));

        const added = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Timed out waiting for SCRATCH_EXTENSION_ADDED')), 10000);
            vm.runtime.once(Runtime.SCRATCH_EXTENSION_ADDED, ev => {
                clearTimeout(timer);
                resolve(ev.categoryInfoArray);
            });
        });
        await vm.extensionManager.loadDeviceURL({deviceId, type: deviceId, pnpidList: []});
        const categoryInfoArray = await added;
        return {
            source: `openblock-vm@${vmDir}`,
            categories: serializeCategories(categoryInfoArray)
        };
    } finally {
        console.warn = silencedWarn;
        restore();
    }
}

function loadFromSnapshot () {
    if (!fs.existsSync(SNAPSHOT_PATH)) {
        throw new Error(`Neither the old VM (LEGACY_VM_DIR) nor the snapshot ${SNAPSHOT_PATH} is available`);
    }
    const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
    return {source: `snapshot ${path.relative(process.cwd(), SNAPSHOT_PATH)} (${snap.generatedFrom})`, categories: snap.categories};
}

/**
 * @param {object} [opts]
 * @param {string} [opts.deviceId='spotpear']
 * @param {boolean} [opts.forceSnapshot]
 * @returns {Promise<{source: string, categories: Array}>}
 */
async function loadDeviceCategories (opts = {}) {
    const deviceId = opts.deviceId || 'spotpear';
    const vmDir = resolveVmDir();
    if (!opts.forceSnapshot && vmAvailable(vmDir)) {
        return loadFromVm(vmDir, deviceId);
    }
    const result = loadFromSnapshot();
    if (!opts.quiet && !opts.forceSnapshot) {
        process.stderr.write(`[legacy-python-generator] old VM not found at "${vmDir}", using ${result.source}\n`);
    }
    return result;
}

function writeSnapshot (result) {
    let commit = null;
    try {
        const {execSync} = require('child_process');
        commit = execSync('git log -n1 --format=%H', {cwd: resolveVmDir(), stdio: ['ignore', 'pipe', 'ignore']}).toString().trim();
    } catch (e) { /* not a git checkout */ }
    const snap = {
        generatedFrom: result.source + (commit ? ` commit ${commit}` : ''),
        generatedAt: new Date().toISOString(),
        deviceId: 'spotpear',
        categories: result.categories
    };
    fs.mkdirSync(path.dirname(SNAPSHOT_PATH), {recursive: true});
    fs.writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(snap, null, 2)}\n`);
    return SNAPSHOT_PATH;
}

module.exports = {loadDeviceCategories, writeSnapshot, resolveVmDir, vmAvailable, SNAPSHOT_PATH, DEFAULT_VM_DIR};
