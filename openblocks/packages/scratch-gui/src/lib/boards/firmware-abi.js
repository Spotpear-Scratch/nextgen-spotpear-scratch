/**
 * OpenBlock / SpotPear: what a micro:bit's MicroPython says about itself, for the C++ of MakeCode extensions. A
 * native module (.mpy) built in the browser runs only on the SpotPear micro:bit firmware (V2), whose
 * `os.uname().machine` ends in `(SpotPear ABI <n>)`: the modules link against that firmware's function table
 * number n. The official firmware says nothing of the kind, and a V1 (nRF51822) cannot load them at all.
 *
 * The last board seen is remembered in the browser, so an extension imported while no board is connected is
 * still built for the board the person has.
 */

const STORAGE_KEY = 'spotpear.lastFirmware';

/** The board whose firmware can load native modules. */
const MICROBIT = 'bbc-microbit';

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
        abi: parseSpotPearAbi(compatibility.machine),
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
            abi: parseSpotPearAbi(compatibility.machine),
            version: microbitVersionOf(compatibility.machine)
        };
    }
    return lastFirmware(boardId);
};

/**
 * Whether native modules can be built for the selected board, and for which ABI.
 * @param {?object} board - the selected board (`id`, `variant`: the VM registry entry)
 * @param {?object} seen - the board's firmware: the connected one's, else the last seen (`lastFirmware`)
 * @returns {{state: string, abi: ?number}} `state` is `ready` (a micro:bit V2 on the SpotPear firmware: build
 * for `abi`), `not-microbit`, `v1` (the selected or seen board is a V1), `official` (a V2 on another firmware) or
 * `unknown` (no micro:bit seen yet)
 */
const nativeTarget = (board, seen) => {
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
    MICROBIT,
    firmwareOf,
    lastFirmware,
    microbitVersionOf,
    nativeTarget,
    parseSpotPearAbi,
    rememberBoardFirmware,
    rememberFirmware,
    resetFirmwareMemory
};
