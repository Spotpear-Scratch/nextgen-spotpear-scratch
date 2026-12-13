/**
 * OpenBlock / SpotPear: can this browser reach a board at all (TODO 24, mock-up approved on 2026-12-13)? Boards
 * are reached through Web Serial (desktop Chrome, Edge, Opera), the WebUSB polyfill (Chrome on Android) or the
 * Web Bluetooth polyfill (Bluefy) – device-link `selectTransport`. Firefox and Safari have none of the three: the
 * connect dialog says so instead of failing, and the hardware header keeps a reminder.
 */

/**
 * @param {?object} [nav] - the browser's `navigator`
 * @returns {boolean} true when one of Web Serial, WebUSB or Web Bluetooth exists
 */
const canReachBoards = function (nav = (typeof navigator === 'undefined' ? null : navigator)) {
    if (!nav) return false;
    return 'serial' in nav || 'usb' in nav || 'bluetooth' in nav;
};

/**
 * Copy the editor's address, to paste into another browser.
 * @param {?object} [nav] - the browser's `navigator`
 * @param {?string} [href] - the address
 * @returns {Promise<boolean>} whether the clipboard took it
 */
const copyEditorAddress = function (
    nav = (typeof navigator === 'undefined' ? null : navigator),
    href = (typeof location === 'undefined' ? '' : location.href)
) {
    if (!nav || !nav.clipboard || !nav.clipboard.writeText) return Promise.resolve(false);
    return nav.clipboard.writeText(href).then(() => true, () => false);
};

export {canReachBoards, copyEditorAddress};
