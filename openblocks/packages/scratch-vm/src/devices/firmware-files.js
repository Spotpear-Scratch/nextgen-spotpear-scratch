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

/**
 * The kinds of failure the dialog has a step for; `usb` is the board's DAPLink interface (the micro:bit); `chip` and
 * `flashSize` are the flasher refusing a board the firmware is not for (nothing was written).
 */
const KINDS = {
    FirmwareDownloadError: 'download',
    FirmwareIntegrityError: 'integrity',
    DaplinkError: 'usb',
    ChipMismatchError: 'chip',
    FlashSizeError: 'flashSize'
};

const MB = 1024 * 1024;

/**
 * A flash size the way people read it (device-link `formatFlashBytes`).
 * @param {number} bytes - a size in bytes
 * @returns {string} `4 MB`, `512 KB`
 */
const flashBytes = bytes => (bytes >= MB && bytes % MB === 0 ? `${bytes / MB} MB` : `${Math.ceil(bytes / 1024)} KB`);

/**
 * A chip as people read it.
 * @param {string} chip - the manifest's chip (`esp32s3`) or esptool's (`ESP32-S3 (QFN56)`)
 * @returns {string} `ESP32-S3`
 */
const chipName = chip => chip.split('(')[0].trim()
    .toUpperCase()
    .replace(/^ESP32(?=[A-Z])/, 'ESP32-');

/**
 * What the board has and what the firmware needs, when the flasher refused the board.
 * @param {Error} error - what the flash threw
 * @returns {object} `{board, firmware}`: chip names (`chip`) or flash sizes (`flashSize`); empty otherwise
 */
const refusal = function (error) {
    if (error.name === 'ChipMismatchError') return {board: chipName(error.chip), firmware: chipName(error.expected)};
    if (error.name === 'FlashSizeError') {
        return {board: flashBytes(error.detected), firmware: flashBytes(error.required)};
    }
    return {};
};

/**
 * What the dialog needs of a failed flash.
 * @param {Error} error - what the flash threw
 * @returns {{message: string, kind: string, url: ?string, touched: boolean}} `kind` is `download`, `integrity`,
 * `usb`, `chip`, `flashSize` or `other`; `message` is the download's reason when there is one; `touched` is true
 * when a write through the USB interface had begun, so the board may hold part of an image; a refusal (`chip`,
 * `flashSize`) adds `board` and `firmware`, what the board has and what the firmware needs
 */
const flashFailure = function (error) {
    return Object.assign({
        // a download failure's dialog names the image itself: only the reason (`HTTP 404`)
        message: error.reason || error.message,
        kind: KINDS[error.name] || 'other',
        url: error.url || null,
        touched: Boolean(error.touched)
    }, refusal(error));
};

module.exports = {fetcherForFiles, flashFailure};
