/**
 * OpenBlock / SpotPear: the driver modules a program needs (TODO 41). A pack may ship a MicroPython `driver`
 * (`ledstrip.py`); when a program imports that module, the driver is uploaded to `/lib/<module>.py` before
 * `main.py` (the serial link skips the write when the board already has the same content). A board without
 * folders (the micro:bit) gets it next to `main.py` as `<module>.py`. A pack's `targets` may give a board a driver
 * of its own (an imported MakeCode extension's driver for the ESP32 boards): that one is uploaded there, under the
 * same module name. The native modules a driver imports (built from a MakeCode extension's C++, `<module>.mpy`) go
 * with it: it imports them where it calls them, so the program's own imports do not name them. Those built for the
 * micro:bit go with the pack's own driver, those built for an ESP32 board (`board`) with that board's driver.
 *
 * A pack may instead fetch its driver from the driver's own repository (`pack.fetch`, docs/design-driver-import.md):
 * a program that imports one of its modules gets every fetched file at `/lib/<as>` (folders included), preceded by
 * the modules of the compatibility layer the pack names (`compat`, bundled with `@spotpear/boards`). A path two
 * packs share is written once. A board without folders (the micro:bit, docs/design-driver-import-microbit.md)
 * gets the layer of its own MicroPython (`compatTarget`) and each fetched package joined into one module by the
 * editor's flattener (`runtime.packageFlattener`, `flattenLibraries` of `@spotpear/driver-import`), marked
 * `mustCompile`: it only fits the board compiled. A pack that cannot go there is an entry with `error`, which stops
 * the upload with the reason.
 */
const {compatModules, compatTarget} = require('@spotpear/boards');

/**
 * Whether a program imports a module (`import m`, `import m as x`, `from m import ...`, `import a, m`).
 * @param {string} code - the program
 * @param {string} module - the module name
 * @returns {boolean} true when a line imports it
 */
const programImports = (code, module) => {
    const lines = String(code).split(/\r?\n/);
    const name = module.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const asImport = new RegExp(`^\\s*import\\s+(?:[\\w.]+\\s*(?:as\\s+\\w+)?\\s*,\\s*)*${name}(?:\\s|,|\\.|$)`);
    const fromImport = new RegExp(`^\\s*from\\s+${name}(?:\\.|\\s)`);
    return lines.some(line => asImport.test(line) || fromImport.test(line));
};

/**
 * The manifest of a registered board.
 * @param {Runtime} runtime - the runtime (its board registry)
 * @param {string} boardId - the board id
 * @returns {?object} the manifest, or null for a board the runtime does not have
 */
const boardManifest = (runtime, boardId) => {
    const entry = runtime.boards && runtime.boards.list().find(board => board.id === boardId);
    return entry ? entry.manifest : null;
};

/**
 * A fetched pack's files for a board without folders: each package joined into one module.
 * @param {Runtime} runtime - the runtime (its `packageFlattener`)
 * @param {object} entry - the pack's registry entry
 * @returns {{files: ?Array.<{as: string, text: string}>, error: ?string}} the files, or why there are none
 */
const flatLibraries = (runtime, entry) => {
    const cannot = why => ({files: null, error: `The ${entry.pack.name} pack cannot go to this board: ${why}`});
    if (!runtime.packageFlattener) {
        return cannot('its files are in folders, which this board does not have, and this editor cannot join ' +
            'them into one module.');
    }
    try {
        return {files: runtime.packageFlattener(entry.pack.fetch, entry.libraries), error: null};
    } catch (error) {
        return cannot(error.message);
    }
};

/**
 * The registry entries of a pack's fetched files as the board takes them.
 * @param {Runtime} runtime - the runtime
 * @param {object} entry - the pack's registry entry
 * @param {boolean} flat - the board has no folders
 * @returns {Array.<object>} driver entries (one with `error` when the files cannot go to the board)
 */
const fetchedFiles = (runtime, entry, flat) => {
    const moduleOf = as => as.replace(/(\/__init__)?\.py$/, '').replace(/\//g, '.');
    if (!flat) {
        return entry.libraries.map(library => ({
            path: `/lib/${library.as}`,
            module: moduleOf(library.as),
            pack: entry.id,
            text: library.text
        }));
    }
    const {files, error} = flatLibraries(runtime, entry);
    if (error) {
        const module = entry.pack.fetch.module;
        return [{path: `/lib/${module}.py`, module, pack: entry.id, error}];
    }
    return files.map(file => ({
        path: `/lib/${file.as}`,
        module: moduleOf(file.as),
        pack: entry.id,
        text: file.text,
        mustCompile: true
    }));
};

/**
 * The drivers to upload with a program: one per registered pack (for the board) whose driver module the
 * program imports, or that another of these drivers imports (a MakeCode extension's driver calls the drivers of
 * the extensions it depends on).
 * @param {Runtime} runtime - the runtime (its pack registry)
 * @param {string} boardId - the board the program targets
 * @param {string} code - the program
 * @returns {Array.<{path: string, module: string, pack: string, text: ?string, bytes: ?Uint8Array, abi: ?number}>}
 * in registration order, each driver followed by its native modules (`bytes`, and the firmware `abi` they need:
 * a SpotPear ESP ABI when `esp`, then `entries`, how long its function table must be, when the build said); on a
 * board without folders a fetched module is `mustCompile`, and a pack that cannot go there is `{path, module,
 * pack, error}`
 */
const driversForProgram = (runtime, boardId, code) => {
    if (!runtime || !runtime.packs) return [];
    const candidates = runtime.packs.forBoard(boardId)
        .map(entry => ({entry, driver: runtime.packs.driverFor(entry, boardId)}))
        .filter(({entry, driver}) => (driver && entry.driverModule) || (entry.fetchModules || []).length);
    const imports = (candidate, text) =>
        (candidate.driver && candidate.entry.driverModule && programImports(text, candidate.entry.driverModule)) ||
        (candidate.entry.fetchModules || []).some(module => programImports(text, module));
    const needed = new Set();
    const pending = [String(code)];
    while (pending.length) {
        const text = pending.pop();
        for (const candidate of candidates) {
            if (!needed.has(candidate) && imports(candidate, text)) {
                needed.add(candidate);
                if (candidate.driver) pending.push(candidate.driver);
            }
        }
    }
    const manifest = boardManifest(runtime, boardId);
    const flat = Boolean(manifest && manifest.connection && manifest.connection.filesystem === 'flat');
    const compat = compatModules(manifest ? compatTarget(manifest) : null);
    const written = new Set();
    const once = item => {
        if (written.has(item.path)) return [];
        written.add(item.path);
        return [item];
    };
    return candidates
        .filter(candidate => needed.has(candidate))
        .flatMap(({entry, driver}) => {
            const fetched = entry.pack.fetch ? (entry.pack.fetch.compat || [])
                .map(module => ({path: `/lib/${module}.py`, module, pack: entry.id, text: compat[module]}))
                .concat(fetchedFiles(runtime, entry, flat)) : [];
            const own = driver && entry.driverModule ? [{
                path: `/lib/${entry.driverModule}.py`,
                module: entry.driverModule,
                pack: entry.id,
                text: driver
            }].concat((entry.natives || [])
                .filter(native => (native.board ? native.board === boardId : driver === entry.driver))
                .map(native => ({
                    path: `/lib/${native.module}.mpy`,
                    module: native.module,
                    pack: entry.id,
                    bytes: native.mpy,
                    abi: native.abi,
                    ...(native.board ? {esp: true} : {}),
                    ...(native.entries ? {entries: native.entries} : {})
                }))) : [];
            return fetched.concat(own).flatMap(once);
        });
};

module.exports = {driversForProgram, programImports};
