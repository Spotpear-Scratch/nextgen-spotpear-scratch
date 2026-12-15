/**
 * OpenBlock / SpotPear: the flash dialog's fallback (docs/design-repo-migration.md decision 7). When the editor
 * cannot download a firmware image, or a download does not match the board's manifest, the user can download the
 * files of the release themselves and choose them; they reach the flasher by file name and are checked against the
 * manifest's sha256 like a download (device-link `downloadImages`).
 */

/**
 * The flasher's image fetcher over files the user chose.
 * @param {?Object.<string, Uint8Array>} files - file name (`micropython.bin`) -> bytes; null when none were chosen
 * @returns {?Function} `url -> Promise<Uint8Array>`, or null (the flasher downloads as usual)
 */
const fetcherForFiles = function (files) {
    if (!files) return null;
    return url => {
        const name = String(url).split(/[?#]/)[0].split('/').pop();
        if (Object.prototype.hasOwnProperty.call(files, name)) return Promise.resolve(files[name]);
        return Promise.reject(new Error(`${name} was not chosen`));
    };
};

/** The kinds of failure the dialog has a step for; `usb` is the board's DAPLink interface (the micro:bit). */
const KINDS = {FirmwareDownloadError: 'download', FirmwareIntegrityError: 'integrity', DaplinkError: 'usb'};

/**
 * What the dialog needs of a failed flash.
 * @param {Error} error - what the flash threw
 * @returns {{message: string, kind: string, url: ?string, touched: boolean}} `kind` is `download`, `integrity`,
 * `usb` or `other`; `message` is the download's reason when there is one; `touched` is true when a write through
 * the USB interface had begun, so the board may hold part of an image
 */
const flashFailure = function (error) {
    return {
        // a download failure's dialog names the image itself: only the reason (`HTTP 404`)
        message: error.reason || error.message,
        kind: KINDS[error.name] || 'other',
        url: error.url || null,
        touched: Boolean(error.touched)
    };
};

module.exports = {fetcherForFiles, flashFailure};
