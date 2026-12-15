/**
 * OpenBlock / SpotPear: the flash dialog's fallback (docs/design-repo-migration.md decision 7, mock-up approved on
 * 2026-12-13). When an image cannot be downloaded or does not match the board's manifest, the dialog links to the
 * image's GitHub release and lets the user choose the files they downloaded; each is checked here against the
 * manifest (name, size, sha256) before the flash, and checked again by device-link while flashing.
 */

/** Where the firmware releases are published. */
const RELEASES = 'https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/releases';

/**
 * The release page of a board's firmware.
 * @param {?object} firmware - the manifest's `firmware` (`release` is the tag)
 * @returns {?string} the tag's page, the releases list when the manifest names no tag, null without firmware
 */
const releaseUrl = function (firmware) {
    if (!firmware) return null;
    return firmware.release ? `${RELEASES}/tag/${firmware.release}` : RELEASES;
};

/**
 * @param {?string} url - an image's URL
 * @returns {?string} its file name (`micropython.bin`)
 */
const imageName = function (url) {
    if (!url) return null;
    return String(url).split(/[?#]/)[0].split('/').pop();
};

/**
 * The file to copy onto a board's drive by hand (a micro:bit's universal .hex), on this site.
 * @param {?object} firmware - the manifest's `firmware` (`universal.url`, relative to the manifest)
 * @param {?string} baseUrl - the board's folder
 * @returns {?{name: string, href: string}} the file's name and where to download it; null when the board has none
 */
const universalFile = function (firmware, baseUrl) {
    const url = firmware && firmware.universal ? firmware.universal.url : null;
    if (!url) return null;
    return {name: imageName(url), href: /^([a-z]+:)?\/\//i.test(url) ? url : `${baseUrl || ''}${url}`};
};

/**
 * The browser's SHA-256 of some bytes.
 * @param {Uint8Array} bytes - the data
 * @returns {Promise<string>} lower-case hex
 */
const webCryptoSha256 = async function (bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
};

/**
 * Check the files the user chose against the board's firmware images.
 * @param {object} firmware - the manifest's `firmware` (`images[].url`, `size`, `sha256`)
 * @param {Array.<{name: string, arrayBuffer: Function}>} chosen - the files (a FileList works)
 * @param {Function} [digest] - `bytes -> Promise<hex sha256>`; WebCrypto by default
 * @returns {Promise<{ready: boolean, rows: Array.<{name: string, status: string}>, files: object}>} one row per
 * image (`ok`, `missing`, `mismatch`) then per extra file (`extra`); `files` maps the file names to their bytes
 */
const checkChosenFiles = async function (firmware, chosen, digest = webCryptoSha256) {
    const byName = new Map(Array.from(chosen || []).map(file => [file.name, file]));
    const files = {};
    const rows = [];
    for (const image of firmware.images || []) {
        const name = imageName(image.url);
        const file = byName.get(name);
        byName.delete(name);
        if (!file) {
            rows.push({name, status: 'missing'});
            continue;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        let matches = typeof image.size !== 'number' || bytes.length === image.size;
        if (matches && image.sha256) matches = (await digest(bytes)) === image.sha256.toLowerCase();
        rows.push({name, status: matches ? 'ok' : 'mismatch'});
        if (matches) files[name] = bytes;
    }
    for (const name of byName.keys()) rows.push({name, status: 'extra'});
    // An extra file is harmless (it is not flashed); every image must be there and match.
    const ready = rows.length > 0 && rows.every(row => row.status === 'ok' || row.status === 'extra');
    return {ready, rows, files};
};

export {checkChosenFiles, imageName, releaseUrl, universalFile};
