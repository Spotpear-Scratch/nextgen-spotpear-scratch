'use strict';
/**
 * Loads the OLD openblock-blocks (scratch-blocks fork) bundle and its Python
 * generator into a jsdom window, exactly the way the old openblock-gui did:
 *
 *   import ScratchBlocks from 'openblock-blocks';          // -> dist/vertical.js
 *   import 'openblock-blocks/arduino_compressed';          // Blockly.Arduino
 *   import 'openblock-blocks/python_compressed';           // Blockly.Python (depends on Blockly.Arduino!)
 *
 * dist/vertical.js is a webpack commonjs2 bundle (see openblock-blocks/webpack.config.js +
 * shim/vertical.js) that already contains blockly_compressed_vertical.js,
 * blocks_compressed_vertical.js, msg/messages.js and msg/scratch_msgs.js.
 * The *_compressed generator files are CommonJS modules that `require('openblock-blocks')`,
 * so a require hook maps that bare specifier onto the vendored bundle.
 */
const path = require('path');
const Module = require('module');

const VENDOR_DIR = path.resolve(__dirname, '..', 'vendor');

let cachedBlockly = null;

function installWindow () {
    if (typeof global.window !== 'undefined' && global.window.__legacyHarness) return global.window;
    const {JSDOM} = require('jsdom');
    const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
        pretendToBeVisual: true,
        url: 'http://localhost/'
    });
    const win = dom.window;
    win.__legacyHarness = true;
    const names = [
        'window', 'document', 'navigator', 'location', 'DOMParser', 'XMLSerializer',
        'Node', 'Element', 'HTMLElement', 'SVGElement', 'Text', 'Document', 'NodeList', 'HTMLCollection',
        'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'Image', 'XMLHttpRequest',
        'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'localStorage'
    ];
    for (const name of names) {
        if (!(name in win)) continue;
        const existing = Object.getOwnPropertyDescriptor(global, name);
        if (existing && !existing.configurable) continue;
        try {
            Object.defineProperty(global, name, {value: win[name], configurable: true, writable: true});
        } catch (e) { /* ignore non-overridable globals */ }
    }
    return win;
}

/**
 * @returns {object} the old ScratchBlocks/Blockly namespace with Blockly.Python attached.
 */
function loadScratchBlocks () {
    if (cachedBlockly) return cachedBlockly;
    installWindow();

    const originalResolve = Module._resolveFilename;
    Module._resolveFilename = function (request, ...rest) {
        if (request === 'openblock-blocks') return path.join(VENDOR_DIR, 'vertical.js');
        return originalResolve.call(this, request, ...rest);
    };
    try {
        const Blockly = require(path.join(VENDOR_DIR, 'vertical.js'));
        // Order matters: python_compressed.js references Blockly.Arduino.math_number at load time.
        require(path.join(VENDOR_DIR, 'arduino_compressed.js'));
        require(path.join(VENDOR_DIR, 'python_compressed.js'));
        if (typeof Blockly.Python !== 'object' || typeof Blockly.Python.workspaceToCode !== 'function') {
            throw new Error('Blockly.Python did not load from vendor/python_compressed.js');
        }
        // The old GUI (containers/blocks.jsx setLocale) always calls ScratchMsgs.setLocale(locale)
        // before blocks are instantiated. This matters: e.g. event_whenspotpeartimerexpires uses
        // Blockly.Msg.EVENT_WHENSPOTPEARTIMEREXPIRES, which only exists in the scratch_msgs.js
        // locale table (msg/messages.js misspells it ...EXPIRED). Without it the hat has no field.
        Blockly.ScratchMsgs.setLocale(process.env.LEGACY_LOCALE || 'en');
        // Headless shims: blocks_vertical/procedures.js createArgumentReporter_ unconditionally calls
        // initSvg()/render() on the argument reporters it creates. Those only exist on BlockSvg, so a
        // plain (headless) Blockly.Workspace would throw on any procedure with arguments. No-ops are
        // sufficient: code generation never looks at SVG state.
        if (typeof Blockly.Block.prototype.initSvg !== 'function') Blockly.Block.prototype.initSvg = function () {};
        if (typeof Blockly.Block.prototype.render !== 'function') Blockly.Block.prototype.render = function () {};
        cachedBlockly = Blockly;
        return Blockly;
    } finally {
        Module._resolveFilename = originalResolve;
    }
}

module.exports = {loadScratchBlocks, installWindow, VENDOR_DIR};
