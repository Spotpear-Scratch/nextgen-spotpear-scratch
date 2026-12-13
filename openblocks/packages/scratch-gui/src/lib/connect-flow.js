/**
 * OpenBlock / SpotPear: the connect dialog's decisions (docs/design-connect-flow.md), pure so the unit tests
 * cover every branch without a board. The VM's connect-policy verdict (`BOARD_COMPATIBILITY`,
 * devices/board-compatibility.js) is turned into the step the dialog shows and the buttons that step offers.
 */

/** The dialog steps a verdict can lead to. */
const OUTCOMES = {
    /** the port could not be read or the board went away: the error step with Try again */
    error: 'error',
    /** nothing that answers like our firmware: offer the selected board's image */
    unknownSoftware: 'unknownSoftware',
    /** the ROM's download mode (BOOT0 held): say so, offer Try again and the flash */
    inBootloader: 'inBootloader',
    /** our firmware, a board id this editor has no profile for */
    unknownBoard: 'unknownBoard',
    /** our firmware, another board this editor knows: offer to switch the profile */
    switchBoard: 'switchBoard',
    /** our firmware, the selected board: the version dialog */
    version: 'version'
};

const NOT_OURS = ['no-firmware', 'unknown-build'];
const PORT_TROUBLE = ['port-unreadable', 'board-gone'];

/**
 * Which step a verdict leads to.
 * @param {?object} compatibility - the VM's verdict (`state`, `boardId`, ...)
 * @param {?string} selectedBoardId - the manifest id of the board profile in use
 * @param {function(string): ?object} findBoard - looks a board id up in the profiles the editor knows
 * @returns {?string} an OUTCOMES value, or null without a verdict
 */
const outcomeFor = (compatibility, selectedBoardId, findBoard) => {
    if (!compatibility) return null;
    if (PORT_TROUBLE.includes(compatibility.state)) return OUTCOMES.error;
    if (compatibility.state === 'in-bootloader') return OUTCOMES.inBootloader;
    if (NOT_OURS.includes(compatibility.state)) return OUTCOMES.unknownSoftware;
    const boardId = compatibility.boardId || null;
    if (boardId && selectedBoardId && boardId !== selectedBoardId) {
        return findBoard(boardId) ? OUTCOMES.switchBoard : OUTCOMES.unknownBoard;
    }
    return OUTCOMES.version;
};

/**
 * The buttons of the version dialog.
 * @param {object} compatibility - the verdict
 * @returns {{ok: boolean, warning: boolean, flashLabel: string, differs: boolean}} OK allowed (same API major),
 * a warning line (API minor behind), the flash button's label and whether the images differ
 */
const versionButtons = compatibility => {
    const state = compatibility ? compatibility.state : null;
    const ok = state === 'compatible' || state === 'older';
    const {firmwareVersion, expectedVersion, boardNewer} = compatibility || {};
    const differs = Boolean(firmwareVersion && expectedVersion && firmwareVersion !== expectedVersion);
    return {
        ok,
        warning: state === 'older',
        // A board newer than the editor keeps the plain label: the dates say which way the flash would go.
        flashLabel: differs && !boardNewer ? 'Flash to latest' : 'Reflash',
        differs
    };
};

/**
 * The two columns of the version dialog and the connected step.
 * @param {?object} compatibility - the verdict
 * @param {?object} manifestFirmware - the selected profile's `firmware` block (version, apiVersion, built)
 * @param {?string} boardName - the profile's product name
 * @returns {{board: object, editor: object}} `{name, image, built, api}` for each column (null where unknown)
 */
const versionColumns = (compatibility, manifestFirmware, boardName) => ({
    board: {
        name: (compatibility && compatibility.boardName) || null,
        image: (compatibility && compatibility.firmwareVersion) || null,
        built: (compatibility && compatibility.built) || null,
        api: (compatibility && compatibility.boardApi) || null
    },
    editor: {
        name: boardName || null,
        image: (manifestFirmware && manifestFirmware.version) || null,
        built: (manifestFirmware && manifestFirmware.built) || null,
        api: (manifestFirmware && manifestFirmware.apiVersion) || (compatibility && compatibility.manifestApi) || null
    }
});

/**
 * The percentage a flash log line reports, if any (`Writing app: 42%`).
 * @param {string} line - a line of the upload console
 * @returns {?number} 0..100, or null
 */
const flashPercentOf = line => {
    const match = /Writing [^:]+: (\d{1,3})%/.exec(line || '');
    return match ? Math.min(100, parseInt(match[1], 10)) : null;
};

export {OUTCOMES, outcomeFor, versionButtons, versionColumns, flashPercentOf};
