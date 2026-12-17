/**
 * OpenBlock / SpotPear: a Microsoft MakeCode extension on GitHub as a draft block pack. The extension's files are
 * fetched from GitHub and translated in the browser by `@spotpear/makecode-import` (the TypeScript compiler it
 * needs is loaded on the first import); the draft is checked like any pack before it is offered.
 *
 * An extension with C++ gets its native modules built too (native-modules.js) when the board is a micro:bit V2 on
 * the SpotPear firmware, or an ESP32 board whose SpotPear firmware has the ESP32 runtime for MakeCode C++
 * (`firmware-abi.js`); otherwise the draft keeps the blocks that reach C++ and says they need that firmware. The
 * modules built for an ESP32 board go with the pack's driver for that board (`natives` entries with `board`), and
 * its blocks that reach them are no longer marked as not on that board.
 */
import {validateBlocks, validatePack} from '@spotpear/boards';
import {importFromGitHub, parseGitHubUrl} from '@spotpear/makecode-import';

import {buildNativeModules} from './native-modules';
import {packHash} from './pack-hash';
import {PackLoadError} from './pack-loader';

/** What the pack library records as the source of an imported draft. */
const MAKECODE_SOURCE = 'makecode';

/**
 * Whether the add-pack field holds a GitHub repository (a MakeCode extension) rather than a pack or index URL.
 * @param {string} url - what the user typed
 * @returns {boolean} true for github.com/<owner>/<repo>[/tree/<ref>] and github:<owner>/<repo>
 */
const isMakeCodeUrl = url => {
    const text = url.trim();
    return /^(https?:\/\/)?(www\.)?github\.com\//i.test(text) || /^github:/i.test(text) ?
        parseGitHubUrl(text) !== null :
        false;
};

const validationMessage = (what, result) => `The imported ${what} is not valid:\n${
    result.errors.map(err => `${err.path}: ${err.message}`).join('\n')}`;

/**
 * The C++ part of an import: the native modules built for the board, or why they were not.
 * @param {object} result - the import (`report`)
 * @param {object} files - the extension's files
 * @param {object} options - `target` (`nativeTarget`: `{state, abi}`), `board`, `onProgress`, `buildNative`
 * @returns {Promise<?{state: string, abi: ?number, modules: Array<object>, error: ?string}>} null without C++;
 * `state` is `built`, `partial` (some modules did not compile: the others are kept), `failed`, or the target's
 * state when nothing was built (`unknown`, `official`, `v1`, `not-microbit`); a module that did not compile has
 * its `error` and the compiler's `log`
 */
const nativePart = (result, files, options) => {
    const wanted = result.report.nativeModules;
    if (!wanted.length) return Promise.resolve(null);
    const target = options.target || {state: 'unknown', abi: null};
    if (target.state !== 'ready') {
        return Promise.resolve({
            state: target.state,
            abi: null,
            modules: wanted.map(native => ({module: native.module, functions: native.functions})),
            error: null
        });
    }
    const build = options.buildNative || buildNativeModules;
    // An ESP32 board's build says which board and chip it is for.
    const esp = target.kind === 'esp' ? {kind: 'esp', boardId: target.boardId, chip: target.chip} : {};
    return build({
        report: result.report,
        files,
        abi: target.abi,
        target,
        board: options.board,
        onProgress: options.onProgress
    })
        .then(modules => {
            const failed = modules.filter(native => native.error);
            let state = 'built';
            if (failed.length) state = failed.length === modules.length ? 'failed' : 'partial';
            return {
                state,
                abi: target.abi,
                ...esp,
                modules,
                error: failed.length ? failed.map(native => `${native.module}: ${native.error}`).join('\n') : null
            };
        })
        .catch(err => ({
            state: 'failed',
            abi: target.abi,
            ...esp,
            modules: wanted.map(native => ({module: native.module, functions: native.functions})),
            error: err.message || String(err),
            code: err.code || null
        }));
};

/**
 * The pack with an ESP32 board's blocks that reach the built native modules no longer marked as not on that board
 * (the importer marks every block that reaches C++ on the ESP32 boards; esp32.ts).
 * @param {object} pack - the checked pack
 * @param {string} boardId - the ESP32 board the modules were built for
 * @param {Array<object>} wanted - the import report's `nativeModules` (`module`, `blocks`)
 * @param {Array<object>} built - the modules built
 * @returns {object} the pack, a copy when its target changed
 */
const withNativesOnBoard = (pack, boardId, wanted, built) => {
    const target = pack.targets && pack.targets[boardId];
    if (!target || !target.unavailable) return pack;
    const unavailable = Object.assign({}, target.unavailable);
    for (const module of built) {
        const blocks = (wanted.find(native => native.module === module.module) || {blocks: []}).blocks;
        const reason = `(native module ${module.module})`;
        for (const opcode of blocks) {
            if (String(unavailable[opcode] || '').includes(reason)) delete unavailable[opcode];
        }
    }
    const next = Object.assign({}, target);
    if (Object.keys(unavailable).length) next.unavailable = unavailable;
    else delete next.unavailable;
    return Object.assign({}, pack, {targets: Object.assign({}, pack.targets, {[boardId]: next})});
};

/**
 * A draft pack record from an import, checked like every pack.
 * @param {object} result - the import (`pack`, `blocks`, `driver`, `targetDrivers`, `translations`, `report`)
 * @param {object} fetched - what was fetched (`files`, `source`)
 * @param {object} options - as importMakeCodeExtension's
 * @returns {Promise<{record: object, native: ?object}>} the record (not registered) and its C++ part
 */
const draftOf = async (result, fetched, options) => {
    const packResult = validatePack(result.pack);
    if (!packResult.ok) throw new PackLoadError(validationMessage('pack', packResult), packResult.errors);
    const blocksResult = validateBlocks(result.blocks);
    if (!blocksResult.ok) throw new PackLoadError(validationMessage('blocks', blocksResult), blocksResult.errors);
    const native = await nativePart(result, fetched.files, options);
    const built = native ? native.modules.filter(module => module.mpy) : [];
    const espBoard = native && native.kind === 'esp' ? native.boardId : null;
    // When some modules compiled, the blocks of the others are marked on their own (the micro:bit's: an ESP32
    // board's stay in its target's `unavailable`).
    const unbuiltBlocks = built.length && !espBoard ? [...new Set(result.report.nativeModules
        .filter(wanted => !built.some(module => module.module === wanted.module))
        .flatMap(wanted => wanted.blocks))] : [];
    const pack = espBoard ? withNativesOnBoard(packResult.value, espBoard, result.report.nativeModules, built) :
        packResult.value;
    const hash = await packHash({
        pack,
        blocks: blocksResult.value,
        driver: result.driver,
        targetDrivers: result.targetDrivers
    });
    return {
        record: {
            id: packResult.value.id,
            pack,
            blocks: blocksResult.value,
            hash,
            baseUrl: fetched.source.url,
            url: fetched.source.url,
            icon: null,
            driver: result.driver,
            targetDrivers: result.targetDrivers,
            natives: built.map(module => ({
                module: module.module,
                abi: module.abi,
                ...(module.board ? {board: module.board, arch: module.arch} : {}),
                ...(module.entries ? {entries: module.entries} : {}),
                mpy: module.mpy
            })),
            nativeBlocks: result.report.nativeBlocks,
            unbuiltBlocks,
            translations: result.translations,
            source: MAKECODE_SOURCE
        },
        native
    };
};

/**
 * Fetch and import a MakeCode extension, with the GitHub extensions it depends on as draft packs of their own.
 * @param {string} url - its GitHub URL
 * @param {object} [options] - `fetch` (defaults to the browser's); for the C++: `target` (`nativeTarget` of
 * firmware-abi.js), `board` (the selected board's registry entry), `onProgress`, `buildNative` (tests)
 * @returns {Promise<{record: object, report: object, fetched: object, native: ?object, requests: number,
 * dependencies: Array<{record: object, report: object, native: ?object}>}>} the draft's pack record (not
 * registered), the import report, what was fetched (the API's rate limit, notes), the C++ part (`nativePart`),
 * the GitHub requests made in all and the dependencies' drafts, each before the drafts that need it
 */
const importMakeCodeExtension = (url, options = {}) => importFromGitHub(url, {fetch: options.fetch})
    .then(async ({main, dependencies, requests}) => {
        if (!main.report.blockCount) {
            throw new PackLoadError(`No block of ${main.fetched.source.url} could be imported.`);
        }
        const drafts = [];
        for (const dependency of dependencies) {
            const draft = await draftOf(dependency, dependency.fetched, options);
            drafts.push({...draft, report: dependency.report});
        }
        const {record, native} = await draftOf(main, main.fetched, options);
        return {
            record,
            report: main.report,
            fetched: main.fetched,
            native,
            requests: requests.raw + requests.api,
            dependencies: drafts
        };
    })
    .catch(err => {
        // FetchError and ImportError carry messages meant for the user.
        if (err && (err.name === 'FetchError' || err.name === 'ImportError')) throw new PackLoadError(err.message);
        throw err;
    });

export {MAKECODE_SOURCE, importMakeCodeExtension, isMakeCodeUrl};
