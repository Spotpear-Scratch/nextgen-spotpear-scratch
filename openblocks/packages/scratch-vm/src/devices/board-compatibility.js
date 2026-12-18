/**
 * OpenBlock / SpotPear: the connect policy (docs/design-packs-and-capabilities.md section 3, TODO 38). After the
 * serial link has probed a board (`spotpear_board.info()`) and fetched its API (`spotpear_board.api()`), this
 * classifies what it found against the board manifest the editor is using, into exactly one of:
 *
 *   port-unreadable the port opened but this browser cannot read it   -> replug or serial_ready.py, Retry
 *   board-gone     the board is no longer on the bus                  -> plug it back in, Retry
 *   no-firmware    no MicroPython REPL answered                      -> "does not answer like a board with
 * MicroPython installed", Reflash
 *   unknown-build  a REPL, but no spotpear_board.api()               -> "Python found but not a compatible API",
 * Reflash
 *   incompatible   board API major < manifest API major              -> upload blocked, Reflash required
 *   older          same major, board minor < manifest minor          -> warning, Reflash suggested, upload allowed
 *   compatible     equal or newer with the same major                -> nothing (an update note if the image differs)
 *
 * A board that runs a MicroPython without the SpotPear module (the BBC micro:bit; the manifest's
 * `connection.probe.identity: "uname"`) has no API to compare: it is `compatible` when its `os.uname().machine`
 * starts with the manifest's banner prefix, and `unknown-build` (nothing to reflash with) when it does not.
 *
 * Pure: no I/O, so the unit tests cover every state without a board.
 */

const parseVersion = version => String(version || '')
    .replace(/-.*$/, '')
    .split('.')
    .map(part => parseInt(part, 10) || 0);

/**
 * The image comparison of a compatible board. The version strings are git hashes, so they order nothing; the
 * build dates (the board's `os.uname().version`, the manifest's `firmware.built`) do when both are known.
 * @param {object} info - the probed board info
 * @param {object} api - the board's API table
 * @param {?object} expected - the manifest's firmware descriptor
 * @returns {object} `state`, `reason`, `action`, `actionLabel`, `updateAvailable`, `boardNewer`
 */
const imageNote = (info, api, expected) => {
    const expectedVersion = (expected && expected.version) || null;
    const firmwareVersion = info.firmwareVersion || null;
    // `info.board` is the board id; the machine string carries the product name.
    const boardName = String(info.machine || info.board || 'board').replace(/\s*\(version [^)]+\)\s*$/, '');
    const same = !expectedVersion || !firmwareVersion || firmwareVersion === expectedVersion;
    const editorApi = (expected && expected.apiVersion) || api.apiVersion;
    const apiText = `Your board's API ${api.apiVersion} is compatible with the editor's API ${editorApi}`;
    if (same) {
        return {
            state: 'compatible',
            reason: `${apiText}.`,
            action: null,
            actionLabel: null,
            updateAvailable: false,
            boardNewer: false
        };
    }
    const boardBuilt = info.built || null;
    const editorBuilt = (expected && expected.built) || null;
    const ordered = boardBuilt && editorBuilt && boardBuilt !== editorBuilt;
    if (ordered && boardBuilt > editorBuilt) {
        return {
            state: 'compatible',
            reason: `${apiText}; your board runs a newer ${boardName} firmware than this editor ships ` +
                `(your image ${firmwareVersion} built ${boardBuilt}, editor's image ${expectedVersion} ` +
                `built ${editorBuilt}).`,
            action: null,
            actionLabel: null,
            updateAvailable: false,
            boardNewer: true
        };
    }
    const age = ordered ?
        `a newer ${boardName} firmware is available` :
        `a different ${boardName} firmware image is available`;
    const dates = ordered ? ` built ${boardBuilt}` : '';
    const editorDates = ordered ? ` built ${editorBuilt}` : '';
    return {
        state: 'compatible',
        reason: `${apiText}, but ${age} (your image ${firmwareVersion}${dates}, new image ` +
            `${expectedVersion}${editorDates}).`,
        action: 'update',
        actionLabel: 'Update available',
        updateAvailable: true,
        boardNewer: false
    };
};

/**
 * Classify a probed board.
 * @param {object} found - what the link found: `info` (device-link `BoardInfo`, null when no REPL answered),
 * `api` (the parsed `api.json`, null when the build has none), `error` (the probe / api error text, if any),
 * `diagnosis` (device-link's recovery diagnosis when the probe could not be recovered: `unreadable-port`, `port-gone`)
 * @param {?object} expected - the firmware descriptor of the manifest (`version`, `apiVersion`, `board`), or null
 * @param {?object} link - the manifest's link descriptor (`toLinkDescriptor`: `board`, `name`, `identity`,
 * `bannerPrefix`), or null for a board that answers `spotpear_board.info()`
 * @returns {object} `{state, reason, action, boardId, boardName, built, boardApi, manifestApi, firmwareVersion,
 * expectedVersion, updateAvailable, boardNewer, uploadBlocked, features, api}`
 */
const classifyBoard = (found, expected, link = null) => {
    const info = found.info || null;
    const api = found.api || null;
    const manifestApi = (expected && expected.apiVersion) || null;
    const expectedVersion = (expected && expected.version) || null;
    const firmwareVersion = info ? info.firmwareVersion || null : null;
    const base = {
        // The board's own id and product name, for the connect dialog to spot a board other than the selected one.
        boardId: info ? info.board || null : null,
        boardName: info ? String(info.machine || '').replace(/\s*\(version [^)]+\)\s*$/, '') || null : null,
        built: info ? info.built || null : null,
        boardApi: api ? api.apiVersion || null : null,
        manifestApi,
        firmwareVersion,
        expectedVersion,
        features: info ? info.features || [] : [],
        machine: info ? info.machine : null,
        api,
        updateAvailable: false,
        boardNewer: false,
        uploadBlocked: false
    };
    if (!info && found.diagnosis === 'unreadable-port') {
        // device-link's recovery stopped at once: nothing in the page can change the port's state
        // (docs/design-board-recovery.md decision 9), so say what does.
        return Object.assign(base, {
            state: 'port-unreadable',
            reason: `This browser cannot read the port: ${found.error}.`,
            action: 'retry',
            actionLabel: 'Retry',
            uploadBlocked: true
        });
    }
    if (!info && found.diagnosis === 'port-gone') {
        return Object.assign(base, {
            state: 'board-gone',
            reason: `The board went away: ${found.error}.`,
            action: 'retry',
            actionLabel: 'Retry',
            uploadBlocked: true
        });
    }
    if (!info && found.diagnosis === 'rom-download') {
        // The chip is in the ROM's download mode: recovery reset it once (BOOT0 assumed released) and it came
        // back the same way, so the key is still held or GPIO0 is tied low (docs/design-board-recovery.md 17-18).
        return Object.assign(base, {
            state: 'in-bootloader',
            reason: 'This board is in its ROM download mode (the BOOT0 emergency / reflash mode, boot:0x2): its ' +
                'BOOT0 key is held down or GPIO0 is tied low, so it did not start its firmware. The editor reset it ' +
                'once and it came back the same way. Release the key and try again to boot normally, or reflash it ' +
                'and then release it.',
            action: 'retry',
            actionLabel: 'Try again',
            uploadBlocked: true
        });
    }
    // A board the editor has no firmware for (a work-in-progress board, manifest `status: "wip"`, has no
    // firmware block) cannot be reflashed from here: say so instead of offering a Reflash that has no image.
    const reflash = expected ?
        {tail: 'Reflash it to use it with this editor?', action: 'reflash', actionLabel: 'Reflash'} :
        {tail: 'This editor has no firmware for this board yet.', action: null, actionLabel: null};
    if (!info) {
        return Object.assign(base, {
            state: 'no-firmware',
            reason: 'This board does not answer like a board with MicroPython installed' +
                `${found.error ? ` (${found.error})` : ''}. ${reflash.tail}`,
            action: reflash.action,
            actionLabel: reflash.actionLabel,
            uploadBlocked: true
        });
    }
    if (link && link.identity === 'uname' && info.source !== 'spotpear_board') {
        const machine = String(info.machine || '');
        if (!link.bannerPrefix || !machine.startsWith(link.bannerPrefix)) {
            return Object.assign(base, {
                state: 'unknown-build',
                reason: `This board says it is "${machine}", which is not a ${link.name}.`,
                action: null,
                actionLabel: null,
                uploadBlocked: true
            });
        }
        return Object.assign(base, {
            // the banner is all this board says about itself: it is the selected board
            boardId: link.board,
            // its maker's MicroPython in any release is used as it is: there is no version of ours to expect
            expectedVersion: null,
            state: 'compatible',
            reason: `${machine}, MicroPython ${info.version}.`,
            action: null,
            actionLabel: null
        });
    }
    if (!api || !api.apiVersion) {
        return Object.assign(base, {
            state: 'unknown-build',
            reason: 'Python found but not a compatible API: this MicroPython has no spotpear_board.api().' +
                `${expected ? '' : ` ${reflash.tail}`}`,
            action: reflash.action,
            actionLabel: reflash.actionLabel,
            uploadBlocked: true
        });
    }
    if (!manifestApi) {
        // The manifest states no API version: nothing to compare with, treat as compatible.
        const note = imageNote(info, api, expected);
        return Object.assign(base, note, {
            reason: `Board API ${api.apiVersion}; the board manifest states no API version.${
                note.updateAvailable ? ` ${note.reason}` : ''}`
        });
    }
    const [boardMajor, boardMinor] = parseVersion(api.apiVersion);
    const [wantMajor, wantMinor] = parseVersion(manifestApi);
    if (boardMajor < wantMajor) {
        return Object.assign(base, {
            state: 'incompatible',
            reason: `The board runs API ${api.apiVersion}; this editor needs API ${manifestApi} ` +
                '(a different major version).',
            action: 'reflash',
            actionLabel: 'Reflash required',
            uploadBlocked: true
        });
    }
    if (boardMajor === wantMajor && boardMinor < wantMinor) {
        return Object.assign(base, {
            state: 'older',
            reason: `The board runs API ${api.apiVersion}, older than the ${manifestApi} this editor expects: ` +
                'possible incompatibilities.',
            action: 'reflash',
            actionLabel: 'Reflash suggested'
        });
    }
    return Object.assign(base, imageNote(info, api, expected));
};

module.exports = {classifyBoard, imageNote, parseVersion};
