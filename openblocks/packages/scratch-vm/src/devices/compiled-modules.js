/**
 * OpenBlock / SpotPear: pack drivers uploaded as compiled modules (`.mpy`) where the board's firmware loads them.
 * A compiled module imports faster and needs less of the board's memory than its Python source, which the board
 * would have to compile itself on every start.
 *
 * The board says which `.mpy` files it loads (`sys.implementation._mpy`) and its MicroPython version
 * (`sys.implementation.version`), both from device-link `readMpyFormat`: version 5 on the micro:bit's SpotPear
 * firmware (MicroPython 1.18), version 6 on our ESP32 boards (MicroPython 1.29, or 1.24 on older firmware); the
 * official micro:bit firmware loads none and gets the Python source as before. The compiler is MicroPython's
 * `mpy-cross` of the board's version (`@spotpear/mpy-cross`), which the editor hands to the VM
 * (`vm.setModuleCompiler`), so the VM itself carries no WebAssembly. 1.24 and 1.29 write the same `.mpy` version,
 * so only the MicroPython version tells which a version-6 board gets; a board that does not say gets 1.24's. The
 * board's native architecture goes with every compile: it only matters for functions marked `@micropython.native` /
 * `@micropython.viper`, and a module without them comes out the same.
 *
 * MicroPython imports `x.py` before `x.mpy` from the same folder, so writing one removes the other.
 */

/** The `-march` values each mpy-cross build has (`@spotpear/mpy-cross` NATIVE_ARCHS). */
const VERSION_6_ARCHS = ['x86', 'x64', 'armv6', 'armv6m', 'armv7m', 'armv7em', 'armv7emsp', 'armv7emdp', 'xtensa',
    'xtensawin', 'rv32imc'];
const ARCHS = {
    1.18: ['x86', 'x64', 'armv6', 'armv7m', 'armv7em', 'armv7emsp', 'armv7emdp', 'xtensa', 'xtensawin'],
    1.24: VERSION_6_ARCHS,
    1.29: VERSION_6_ARCHS
};

/**
 * The mpy-cross build for a board: by the `.mpy` version it loads, and for version 6 by its MicroPython version.
 * @param {object} format - device-link `MpyFormat` of the board
 * @returns {?string} the `@spotpear/mpy-cross` version, or null when there is none for the board
 */
const compilerFor = format => {
    if (format.version === 5) return '1.18';
    if (format.version !== 6) return null;
    const [major, minor] = format.micropython || [];
    return major > 1 || (major === 1 && minor >= 29) ? '1.29' : '1.24';
};

/**
 * How to compile for a board.
 * @param {?object} format - device-link `MpyFormat` of the board (`micropython`: its MicroPython version as
 * `[major, minor, micro]`, null when unknown), null when it loads no `.mpy` files
 * @returns {?{micropython: string, march: (string|undefined)}} the mpy-cross version and architecture, or null when
 * the editor has no compiler for the board
 */
const compileTarget = format => {
    const micropython = format && compilerFor(format);
    if (!micropython) return null;
    return {micropython, march: ARCHS[micropython].includes(format.archName) ? format.archName : void 0};
};

/**
 * Whether the board's loader takes a compiled module, by its header, as MicroPython's `mp_raw_code_load` checks it.
 * @param {Uint8Array} mpy - the module
 * @param {object} format - device-link `MpyFormat` of the board
 * @returns {boolean} true when the board loads it
 */
const boardLoads = (mpy, format) => {
    if (mpy.length < 4 || mpy[0] !== 0x4d || mpy[1] !== format.version) return false;
    const feature = mpy[2] & 3;
    const arch = mpy[2] >> 2;
    // Version 5: the feature flags always match; version 6: the sub-version only for native code.
    if (format.version === 5 && feature !== format.feature) return false;
    if (arch === 0) return true;
    return arch === format.arch && (format.version === 5 || feature === format.feature);
};

/**
 * The other file of a module: `x.mpy` for `x.py` and the other way round.
 * @param {string} path - a module path
 * @returns {string} the path of its counterpart
 */
const counterpartPath = path => (/\.mpy$/.test(path) ? path.replace(/\.mpy$/, '.py') : path.replace(/\.py$/, '.mpy'));

/**
 * Turn the Python drivers of an upload into compiled modules where the board loads them.
 * @param {Array.<object>} drivers - devices/drivers.js entries (`{path, text}` for Python, `{path, bytes}` binary)
 * @param {?object} format - device-link `MpyFormat` of the board
 * @param {?function(string, object): Promise<?{mpy: Uint8Array}>} compileModule - the editor's compiler, called with
 * the source and `{micropython, march, file}`; it resolves to null when compiled uploads are turned off, and
 * rejects with the compile error (`{kind, line, message}`)
 * @returns {Promise<Array.<object>>} the drivers to write, each with `stale`, the path of its counterpart (a Python
 * driver that could not be compiled carries `compileError`, and `notLoaded` when it compiled to a module the board
 * does not load)
 */
const compileDrivers = async (drivers, format, compileModule) => {
    const target = compileModule ? compileTarget(format) : null;
    const out = [];
    for (const driver of drivers) {
        if (typeof driver.text !== 'string' || !/\.py$/.test(driver.path)) {
            out.push(Object.assign({}, driver, {stale: driver.bytes ? counterpartPath(driver.path) : null}));
            continue;
        }
        const file = driver.path.slice(driver.path.lastIndexOf('/') + 1);
        let compiled = null;
        let compileError = null;
        if (target) {
            try {
                compiled = await compileModule(driver.text, Object.assign({file}, target));
            } catch (error) {
                compileError = error;
            }
        }
        if (compiled && compiled.mpy && boardLoads(compiled.mpy, format)) {
            const path = counterpartPath(driver.path);
            out.push({
                path,
                module: driver.module,
                pack: driver.pack,
                bytes: compiled.mpy,
                compiledFrom: file,
                micropython: target.micropython,
                stale: driver.path
            });
        } else {
            out.push(Object.assign({}, driver, {
                stale: target ? counterpartPath(driver.path) : null,
                compileError,
                notLoaded: Boolean(compiled && compiled.mpy)
            }));
        }
    }
    return out;
};

module.exports = {boardLoads, compileDrivers, compileTarget, counterpartPath};
