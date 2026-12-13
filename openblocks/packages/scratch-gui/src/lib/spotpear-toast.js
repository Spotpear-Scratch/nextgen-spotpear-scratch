/**
 * OpenBlock / SpotPear: the "Connected" toast (docs/design-connect-flow.md decision 14). The connection dialog
 * announces a board it connected and closes; the toast under the menu bar (components/spotpear-toast) shows it for a
 * few seconds. A window event keeps the two apart: the dialog unmounts as the toast appears.
 */

const CONNECTED_TOAST_EVENT = 'spotpear-connected-toast';
/** How long the toast stays before it closes by itself. */
const CONNECTED_TOAST_MS = 5000;

/**
 * What the toast says about a board just connected.
 * @param {object} args - `boardName` (the editor's profile), `compatibility` (the verdict), `verdict` (versionVerdict)
 * @returns {{boardName: string, upToDate: boolean, image: ?string, api: ?string, tone: string}} the toast's content
 */
const connectedToastDetail = ({boardName, compatibility, verdict}) => {
    const upToDate = Boolean(verdict && verdict.kind === 'upToDate');
    return {
        boardName: boardName || 'the board',
        upToDate,
        image: (compatibility && compatibility.firmwareVersion) || null,
        api: (compatibility && compatibility.boardApi) || null,
        tone: upToDate ? 'ok' : 'plain'
    };
};

/**
 * Announce a connected board to the toast.
 * @param {object} detail - from `connectedToastDetail`
 * @param {Window} [win] - the window (tests)
 */
const announceConnected = (detail, win = (typeof window === 'undefined' ? null : window)) => {
    if (!win || typeof win.dispatchEvent !== 'function') return;
    win.dispatchEvent(new win.CustomEvent(CONNECTED_TOAST_EVENT, {detail}));
};

export {CONNECTED_TOAST_EVENT, CONNECTED_TOAST_MS, announceConnected, connectedToastDetail};
