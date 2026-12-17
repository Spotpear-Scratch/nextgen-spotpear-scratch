/**
 * OpenBlock / SpotPear: what a board's MicroPython says about itself, for the C++ of MakeCode extensions. A
 * native module (.mpy) built in the browser runs only on a SpotPear firmware with a function table: the micro:bit's
 * (V2), whose `os.uname().machine` ends in `(SpotPear ABI <n>)`, and our ESP32 boards' with the CODAL-shaped
 * runtime, whose machine ends in `(SpotPear ESP ABI <n>)`: the modules link against that firmware's function table
 * number n. The official micro:bit firmware and older ESP32 firmware say nothing of the kind, and a micro:bit V1
 * (nRF51822) cannot load them at all.
 *
 * The last board seen is remembered in the browser, so an extension imported while no board is connected is
 * still built for the board the person has.
 */

const STORAGE_KEY = 'spotpear.lastFirmware';

/** The board whose firmware can load native modules. */
const MICROBIT = 'bbc-microbit';

/**
 * Our ESP32 boards: the native architecture of their .mpy loader and the chip, which names the header bundle and
 * the firmware description a module is built with (`spotpear-<chip>-abi<n>`).
 */
const ESP_BOARDS = {
    'spotpear-c3-minitv-144': {arch: 'rv32imc', chip: 'esp32c3', backend: 'riscv'},
    'spotpear-s3-amoled-143': {arch: 'xtensawin', chip: 'esp32s3', backend: 'xtensa'},
    'spotpear-s3-lcd-128-box': {arch: 'xtensawin', chip: 'esp32s3', backend: 'xtensa'}
};

/** The last firmware seen per board, for a browser without local storage. */
let session = null;

/**
 * The SpotPear ABI a MicroPython's banner states.
 * @param {?string} text - `os.uname().machine` or `.version` (`micro:bit with nRF52833 (SpotPear ABI 1)`)
 * @returns {?number} the ABI, or null when the text does not state one
 */
const parseSpotPearAbi = text => {
    const match = /SpotPear ABI (\d+)/.exec(String(text || ''));
    return match ? parseInt(match[1], 10) : null;
};

/**
 * The SpotPear ESP ABI an ESP32 board's banner states (the firmware has the CODAL-shaped runtime).
 * @param {?string} text - `os.uname().machine` (`... with ESP32C3 (SpotPear ESP ABI 1)`)
 * @returns {?number} the ABI, or null when the text does not state one
 */
const parseSpotPearEspAbi = text => {
    const match = /SpotPear ESP ABI (\d+)/.exec(String(text || ''));
    return match ? parseInt(match[1], 10) : null;
};

/**
 * The ABI a board's banner states, of the kind its board has.
 * @param {?string} boardId - the board
 * @param {?string} machine - its `os.uname().machine`
 * @returns {?number} the SpotPear ESP ABI for an ESP32 board, the SpotPear ABI otherwise
 */
const abiOf = (boardId, machine) => (ESP_BOARDS[boardId] ? parseSpotPearEspAbi(machine) : parseSpotPearAbi(machine));

/**
 * The micro:bit version a banner names by its processor.
 * @param {?string} machine - `os.uname().machine`
 * @returns {?string} `v2` (nRF52833), `v1` (nRF51822) or null
 */
const microbitVersionOf = machine => {
    const text = String(machine || '');
    if (/nRF52833/i.test(text)) return 'v2';
    if (/nRF51822/i.test(text)) return 'v1';
    return null;
};

/**
 * @returns {object} board id -> `{machine, abi, version, at}`
 */
const storedFirmware = () => {
    if (session) return session;
    try {
        const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
        session = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    } catch (error) {
        session = {};
    }
    return session;
};

/**
 * Remember what a connected board said.
 * @param {?object} compatibility - the connect-policy result (`BOARD_COMPATIBILITY`: `boardId`, `machine`)
 * @param {number} [now] - the time, for tests
 * @returns {?object} what was remembered, or null when the result names no board
 */
const rememberFirmware = (compatibility, now = Date.now()) => {
    if (!compatibility || !compatibility.boardId || !compatibility.machine) return null;
    const seen = {
        machine: compatibility.machine,
        abi: abiOf(compatibility.boardId, compatibility.machine),
        version: microbitVersionOf(compatibility.machine),
        at: now
    };
    session = Object.assign({}, storedFirmware(), {[compatibility.boardId]: seen});
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch (error) {
        // Kept for this page only.
    }
    return seen;
};

/**
 * @param {string} boardId - a board id
 * @returns {?object} the last firmware seen on it: `{machine, abi, version, at}`
 */
const lastFirmware = boardId => storedFirmware()[boardId] || null;

const remembering = new WeakSet();

/**
 * Remember every board's firmware as it connects. Attached once per VM.
 * @param {object} vm - the VM
 */
const rememberBoardFirmware = vm => {
    if (!vm || typeof vm.on !== 'function' || remembering.has(vm)) return;
    remembering.add(vm);
    vm.on('BOARD_COMPATIBILITY', compatibility => rememberFirmware(compatibility));
};

/**
 * The firmware of a board: the connected one's when that board is connected, else the last seen.
 * @param {object} vm - the VM (its capability checker holds the connected board's connect-policy result)
 * @param {string} boardId - a board id
 * @returns {?object} `{machine, abi, version}` (`at` too when remembered), or null when never seen
 */
const firmwareOf = (vm, boardId) => {
    const checker = vm && vm.runtime && vm.runtime.capabilities;
    const compatibility = checker ? checker.compatibility : null;
    if (compatibility && compatibility.boardId === boardId && compatibility.machine) {
        return {
            machine: compatibility.machine,
            abi: abiOf(boardId, compatibility.machine),
            version: microbitVersionOf(compatibility.machine)
        };
    }
    return lastFirmware(boardId);
};

/**
 * Whether native modules can be built for the selected board, and for which ABI.
 * @param {?object} board - the selected board (`id`, `variant`: the VM registry entry)
 * @param {?object} seen - the board's firmware: the connected one's, else the last seen (`lastFirmware`)
 * @returns {{state: string, abi: ?number}} `state` is `ready` (build for `abi`; for an ESP32 board also `kind`
 * `esp`, `boardId`, `arch`, `chip` and `backend`, the clang.wasm), `not-microbit` (a board that cannot run
 * extension C++), `v1` (the selected or seen micro:bit is a V1), `official` (a micro:bit V2 on another
 * firmware), `unknown` (no micro:bit seen yet), `esp-runtime` (an ESP32 board whose firmware has no ESP32 runtime
 * for MakeCode C++) or `esp-unknown` (that ESP32 board not seen yet)
 */
const nativeTarget = (board, seen) => {
    const esp = board ? ESP_BOARDS[board.id] : null;
    if (esp) {
        if (!seen) return {state: 'esp-unknown', abi: null};
        if (typeof seen.abi !== 'number') return {state: 'esp-runtime', abi: null};
        return Object.assign({state: 'ready', abi: seen.abi, kind: 'esp', boardId: board.id}, esp);
    }
    if (!board || board.id !== MICROBIT) return {state: 'not-microbit', abi: null};
    if (board.variant === 'v1' || (seen && seen.version === 'v1')) return {state: 'v1', abi: null};
    if (!seen) return {state: 'unknown', abi: null};
    if (typeof seen.abi !== 'number') return {state: 'official', abi: null};
    return {state: 'ready', abi: seen.abi};
};

/** Forget what was remembered (tests). */
const resetFirmwareMemory = () => {
    session = null;
};

export {
    ESP_BOARDS,
    MICROBIT,
    firmwareOf,
    lastFirmware,
    microbitVersionOf,
    nativeTarget,
    parseSpotPearAbi,
    parseSpotPearEspAbi,
    rememberBoardFirmware,
    rememberFirmware,
    resetFirmwareMemory
};
