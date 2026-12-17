/**
 * OpenBlock / SpotPear: the driver modules a program needs (TODO 41). A pack may ship a MicroPython `driver`
 * (`ledstrip.py`); when a program imports that module, the driver is uploaded to `/lib/<module>.py` before
 * `main.py` (the serial link skips the write when the board already has the same content). A board without
 * folders (the micro:bit) gets it next to `main.py` as `<module>.py`.
 */

/**
 * Whether a program imports a module (`import m`, `import m as x`, `from m import ...`, `import a, m`).
 * @param {string} code - the program
 * @param {string} module - the module name
 * @returns {boolean} true when a line imports it
 */
const programImports = (code, module) => {
    const lines = String(code).split(/\r?\n/);
    const name = module.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const asImport = new RegExp(`^\\s*import\\s+(?:[\\w.]+\\s*(?:as\\s+\\w+)?\\s*,\\s*)*${name}(?:\\s|,|$)`);
    const fromImport = new RegExp(`^\\s*from\\s+${name}(?:\\.|\\s)`);
    return lines.some(line => asImport.test(line) || fromImport.test(line));
};

/**
 * The drivers to upload with a program: one per registered pack (for the board) whose driver module the
 * program imports.
 * @param {Runtime} runtime - the runtime (its pack registry)
 * @param {string} boardId - the board the program targets
 * @param {string} code - the program
 * @returns {Array.<{path: string, module: string, pack: string, text: string}>} in registration order
 */
const driversForProgram = (runtime, boardId, code) => {
    if (!runtime || !runtime.packs) return [];
    return runtime.packs.forBoard(boardId)
        .filter(entry => entry.driver && entry.driverModule && programImports(code, entry.driverModule))
        .map(entry => ({
            path: `/lib/${entry.driverModule}.py`,
            module: entry.driverModule,
            pack: entry.id,
            text: entry.driver
        }));
};

module.exports = {driversForProgram, programImports};
