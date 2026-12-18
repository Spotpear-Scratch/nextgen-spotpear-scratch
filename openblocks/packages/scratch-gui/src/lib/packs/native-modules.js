/**
 * OpenBlock / SpotPear: the C++ of a MakeCode extension, built in the browser into the native modules (.mpy) its
 * driver imports, for the SpotPear micro:bit firmware (V2) of one ABI, or for an ESP32 board whose SpotPear
 * firmware has the CODAL-shaped runtime (SpotPear ESP ABI; the clang.wasm of the board's chip). The compiler and
 * the firmware's headers are downloaded once (clang-toolchain.js); the build runs in a Web Worker (about a second
 * per module).
 */
import {loadClangWasm, loadFirmwareInfo, loadHeaderBundle} from './clang-toolchain';

/** The extension's files the C++ build reads. */
const CPP_FILE = /\.(cpp|c|h)$/i;

/**
 * Build every native module an import's driver imports.
 * @param {object} options - `report` (the import report: `nativeModules`), `files` (the extension's files),
 * `abi` (the firmware's), `target` (`nativeTarget` of firmware-abi.js; an ESP32 board's has `kind` `esp`),
 * `board` (the selected board's registry entry: `manifest`, `baseUrl`), `onProgress`
 * (`{stage: 'download', received, total}` then `{stage: 'build', module, index, count}`), `deps` (tests:
 * `loadClangWasm`, `loadHeaderBundle`, `loadFirmwareInfo`, `run`)
 * @returns {Promise<Array<object>>} one entry per module: `{module, abi, mpy, size, functions, missing, warnings}`
 * when built (`missing`: functions the driver calls that the module does not have; for an ESP32 board also
 * `board`, `arch` and `entries`, the function table entries the firmware must have), `{module, error, log}` when
 * not (`log`: the compiler's messages)
 */
const buildNativeModules = async options => {
    const {report, files, abi, board} = options;
    const target = options.target && options.target.kind === 'esp' ? options.target : null;
    const deps = options.deps || {};
    const onProgress = options.onProgress || (() => {});
    const cpp = {};
    Object.keys(files).filter(name => CPP_FILE.test(name))
        .forEach(name => {
            cpp[name] = files[name];
        });
    const jobs = report.nativeModules.map(native => ({module: native.module, cpp}));
    const download = {compiler: [0, 0], headers: [0, 0]};
    const progressOf = part => (received, total) => {
        download[part] = [received, total];
        onProgress({
            stage: 'download',
            received: download.compiler[0] + download.headers[0],
            total: download.compiler[1] + download.headers[1]
        });
    };
    const [wasm, headers, firmware] = await Promise.all([
        (deps.loadClangWasm || loadClangWasm)({
            backend: target ? target.backend : 'arm',
            onProgress: progressOf('compiler')
        }),
        (deps.loadHeaderBundle || loadHeaderBundle)({
            abi,
            target,
            firmware: board && board.manifest ? board.manifest.firmware : null,
            boardBaseUrl: board ? board.baseUrl : null,
            onProgress: progressOf('headers')
        }),
        (deps.loadFirmwareInfo || loadFirmwareInfo)(abi, {target})
    ]);
    const run = deps.run || (args => import(/* webpackChunkName: "native-build-worker" */ './native-build-worker')
        .then(({runNativeBuild}) => runNativeBuild(args)));
    const results = await run({
        wasm,
        headers,
        firmware,
        jobs,
        onProgress: ({module, index}) => onProgress({stage: 'build', module, index, count: jobs.length})
    });
    return results.map(result => {
        if (result.error) return {module: result.module, error: result.error.message, log: result.error.log || ''};
        const wanted = (report.nativeModules.find(native => native.module === result.module) || {functions: []})
            .functions;
        return {
            module: result.module,
            abi,
            ...(target ? {board: target.boardId, arch: target.arch} : {}),
            ...(target && result.tableEntries ? {entries: result.tableEntries} : {}),
            mpy: result.mpy,
            size: result.mpy.length,
            functions: result.functions,
            missing: wanted.filter(fn => !result.functions.includes(fn)),
            warnings: result.warnings
        };
    });
};

export {buildNativeModules};
