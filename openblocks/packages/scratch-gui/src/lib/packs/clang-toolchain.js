/**
 * OpenBlock / SpotPear: the files the browser compiles a MakeCode extension's C++ with, all from the editor's own
 * site and only when an import has C++:
 *
 * - clang.wasm.gz (about 18 MB): the release toolchain/clang-wasm.json pins (the ARM back end, for the micro:bit;
 *   toolchain/clang-wasm-xtensa.json and clang-wasm-riscv.json for the ESP32-S3 and ESP32-C3 boards), put on the
 *   site by the deploy (toolchain/site-toolchain.sh) at `static/toolchain/clang/<tag>/`; checked against the
 *   pin's SHA-256;
 * - the firmware's header bundle (`spotpear-microbit-abi<n>.headers.tar.gz`, `spotpear-esp32c3-abi<n>...` for an
 *   ESP32 board), next to the firmware's images, checked against the `SHA256SUMS` of its release;
 * - the firmware's description (`spotpear-microbit-abi<n>.json`, `spotpear-esp32c3-abi<n>.json`..., from
 *   `@spotpear/native-build`).
 *
 * The two downloads are kept in the Cache API once checked, so they are fetched once per browser. The development
 * server serves a locally built clang.wasm.gz (tools/makecode-import/clang-wasm/package.sh) at the same path and
 * the pin it injects says so (`dev`): its files are checked against the `SHA256SUMS` served next to them.
 */

/** The Cache API cache holding the checked downloads. */
const TOOLCHAIN_CACHE = 'spotpear-toolchain-v1';

/**
 * A download that failed. `code`: `missing` (not on this site), `download` (the network or the server failed),
 * `checksum` (not the expected file) or `unsupported` (this browser cannot unpack or check it).
 */
class ToolchainError extends Error {
    constructor (code, message, url = null) {
        super(message);
        this.name = 'ToolchainError';
        this.code = code;
        this.url = url;
    }
}

/**
 * The pin the build injects for a back end (toolchain/clang-wasm.json for `arm`, clang-wasm-xtensa.json and
 * clang-wasm-riscv.json, plus `dev` on the development server).
 * @param {string} [backend] - `arm` (default), `xtensa` or `riscv`
 * @returns {?object} `{tag, llvm, file, size, sha256, dev}`, or null in a build without one (tests)
 */
const builtInPin = (backend = 'arm') => {
    try {
        if (backend === 'arm') return process.env.SPOTPEAR_CLANG_PIN || null;
        const pins = process.env.SPOTPEAR_CLANG_PINS || {};
        return pins[backend] || null;
    } catch (error) {
        return null;
    }
};

/**
 * @param {Uint8Array} bytes - data
 * @param {object} cryptoImpl - WebCrypto (`subtle.digest`)
 * @returns {Promise<string>} its SHA-256, lower-case hex
 */
const sha256Hex = async (bytes, cryptoImpl) => {
    if (!cryptoImpl || !cryptoImpl.subtle) {
        throw new ToolchainError('unsupported', 'This browser cannot check downloads (no WebCrypto).');
    }
    const digest = new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', bytes));
    return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
};

/**
 * Parse a `sha256sum` listing.
 * @param {string} text - `<hex>  <name>` lines
 * @returns {object} file name -> SHA-256
 */
const parseSha256Sums = text => {
    const sums = {};
    for (const line of String(text).split(/\r?\n/)) {
        const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
        if (match) sums[match[2].trim()] = match[1].toLowerCase();
    }
    return sums;
};

/**
 * Read a response's body, reporting progress when its size is known.
 * @param {Response} response - the response
 * @param {?Function} onProgress - `(received, total)`; total is 0 when unknown
 * @returns {Promise<Uint8Array>} the body
 */
const readBody = async (response, onProgress) => {
    const total = Number(response.headers && response.headers.get('content-length')) || 0;
    if (!onProgress || !response.body || !response.body.getReader) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (onProgress) onProgress(bytes.length, total || bytes.length);
        return bytes;
    }
    const reader = response.body.getReader();
    const parts = [];
    let received = 0;
    for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        parts.push(value);
        received += value.length;
        onProgress(received, total);
    }
    const bytes = new Uint8Array(received);
    let at = 0;
    for (const part of parts) {
        bytes.set(part, at);
        at += part.length;
    }
    return bytes;
};

/**
 * Fetch a file of this site, refusing anything but a successful answer.
 * @param {string} url - where
 * @param {Function} fetchImpl - `fetch`
 * @returns {Promise<Response>} the response
 */
const get = async (url, fetchImpl) => {
    let response;
    try {
        response = await fetchImpl(url);
    } catch (error) {
        throw new ToolchainError('download', `Could not download ${url}: ${error.message || error}`, url);
    }
    if (response.status === 404) throw new ToolchainError('missing', `${url} is not on this site.`, url);
    if (!response.ok) throw new ToolchainError('download', `Could not download ${url}: HTTP ${response.status}`, url);
    return response;
};

/**
 * A file checked against its SHA-256, from the cache when it was downloaded before.
 * @param {string} url - where it is on this site
 * @param {string} sha256 - what it must hash to
 * @param {object} env - `fetch`, `caches` (the Cache API, optional), `crypto`, `onProgress`
 * @returns {Promise<Uint8Array>} its bytes
 */
const fetchVerified = async (url, sha256, env) => {
    const expected = String(sha256 || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expected)) {
        throw new ToolchainError('checksum', `No SHA-256 to check ${url} against.`, url);
    }
    // The key names the content, so a new pin never finds an old file.
    const key = `${url}?sha256=${expected}`;
    let cache = null;
    try {
        cache = env.caches ? await env.caches.open(TOOLCHAIN_CACHE) : null;
    } catch (error) {
        cache = null; // private browsing: no cache, download every time
    }
    if (cache) {
        const hit = await cache.match(key);
        if (hit) {
            const bytes = new Uint8Array(await hit.arrayBuffer());
            if (await sha256Hex(bytes, env.crypto) === expected) {
                if (env.onProgress) env.onProgress(bytes.length, bytes.length);
                return bytes;
            }
            await cache.delete(key);
        }
    }
    const bytes = await readBody(await get(url, env.fetch), env.onProgress);
    const actual = await sha256Hex(bytes, env.crypto);
    if (actual !== expected) {
        throw new ToolchainError('checksum', `${url} is not the expected file (SHA-256 ${actual}, expected ${
            expected}).`, url);
    }
    if (cache) {
        try {
            await cache.put(key, new Response(bytes, {headers: {'content-type': 'application/octet-stream'}}));
        } catch (error) {
            // No room: it is downloaded again next time.
        }
    }
    return bytes;
};

/**
 * Unpack gzip data with the browser's DecompressionStream.
 * @param {Uint8Array} bytes - .gz data
 * @returns {Promise<Uint8Array>} the unpacked data
 */
const gunzip = async bytes => {
    if (typeof DecompressionStream === 'undefined') {
        throw new ToolchainError('unsupported', 'This browser cannot unpack the compiler (no DecompressionStream).');
    }
    const stream = new Blob([bytes]).stream()
        .pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
};

/**
 * The SHA-256 a `SHA256SUMS` next to a file gives it.
 * @param {string} folder - the folder's URL, ending in `/`
 * @param {string} name - the file
 * @param {Function} fetchImpl - `fetch`
 * @returns {Promise<string>} its SHA-256
 */
const listedSha256 = async (folder, name, fetchImpl) => {
    const sums = parseSha256Sums(await (await get(`${folder}SHA256SUMS`, fetchImpl)).text());
    if (!sums[name]) throw new ToolchainError('checksum', `${folder}SHA256SUMS does not list ${name}.`, folder);
    return sums[name];
};

/**
 * The folder clang.wasm.gz is served from.
 * @param {object} pin - the pin
 * @returns {string} `static/toolchain/clang/<tag>/`
 */
const clangFolder = pin => `static/toolchain/clang/${pin.tag}/`;

/**
 * Load clang.wasm: downloaded once, checked, unpacked.
 * @param {object} [options] - `backend` (`arm`, the default, `xtensa` or `riscv`), `pin` (default: the build's
 * for the back end), `fetch`, `caches`, `crypto`, `onProgress`
 * @returns {Promise<Uint8Array>} the WebAssembly
 */
const loadClangWasm = async (options = {}) => {
    const pin = options.pin || builtInPin(options.backend);
    if (!pin || !pin.tag) {
        throw new ToolchainError('missing', options.backend && options.backend !== 'arm' ?
            `This editor was built without a C++ compiler for ${options.backend}.` :
            'This editor was built without a C++ compiler.');
    }
    const env = {
        fetch: options.fetch || ((...args) => fetch(...args)),
        caches: 'caches' in options ? options.caches : (typeof caches === 'undefined' ? null : caches),
        crypto: options.crypto || (typeof crypto === 'undefined' ? null : crypto),
        onProgress: options.onProgress || null
    };
    const folder = clangFolder(pin);
    const file = pin.file || 'clang.wasm.gz';
    const sha256 = pin.dev ? await listedSha256(folder, file, env.fetch) : pin.sha256;
    return gunzip(await fetchVerified(`${folder}${file}`, sha256, env));
};

/**
 * The name of a firmware's files for native modules: `spotpear-microbit-abi<n>` for the micro:bit,
 * `spotpear-<chip>-abi<n>` for an ESP32 board.
 * @param {number} abi - the firmware's ABI
 * @param {?object} [target] - the build target (`nativeTarget` of firmware-abi.js: `chip` for an ESP32 board)
 * @returns {string} the name, without extension
 */
const firmwareFileName = (abi, target) => `spotpear-${target && target.chip ? target.chip : 'microbit'}-abi${abi}`;

/**
 * The header bundle of the SpotPear firmware for an ABI.
 * @param {number} abi - the firmware's ABI
 * @param {?object} [target] - the build target (`chip` for an ESP32 board)
 * @returns {string} its file name
 */
const headerBundleName = (abi, target) => `${firmwareFileName(abi, target)}.headers.tar.gz`;

/**
 * Where the firmware's header bundle is: next to the images of the manifest's alternative with that ABI.
 * @param {?object} firmware - the board manifest's `firmware` (`alternatives`)
 * @param {string} boardBaseUrl - the board's folder (`static/boards/bbc-microbit/`)
 * @param {number} abi - the ABI
 * @returns {?string} the folder's URL, ending in `/`; null when the manifest has no such firmware
 */
const firmwareFolder = (firmware, boardBaseUrl, abi) => {
    const alternative = ((firmware && firmware.alternatives) || []).find(alt => alt && alt.abi === abi);
    const image = alternative && (alternative.images || []).find(entry => entry && entry.url);
    if (!image) return null;
    const url = String(image.url);
    const dir = url.slice(0, url.lastIndexOf('/') + 1);
    return /^([a-z]+:)?\/\//i.test(dir) ? dir : `${boardBaseUrl || ''}${dir}`;
};

/**
 * Where an ESP32 board's header bundle is: next to the images of its own firmware (the manifest's `firmware`).
 * @param {?object} firmware - the board manifest's `firmware` (`images`)
 * @param {string} boardBaseUrl - the board's folder
 * @returns {?string} the folder's URL, ending in `/`; null when the manifest has no images
 */
const espFirmwareFolder = (firmware, boardBaseUrl) => {
    const image = ((firmware && firmware.images) || []).find(entry => entry && entry.url);
    if (!image) return null;
    const url = String(image.url);
    const dir = url.slice(0, url.lastIndexOf('/') + 1);
    return /^([a-z]+:)?\/\//i.test(dir) ? dir : `${boardBaseUrl || ''}${dir}`;
};

/**
 * Load the header bundle of a SpotPear firmware (still gzipped: native-build unpacks it).
 * @param {object} options - `abi`, `target` (`nativeTarget`: an ESP32 board's has `kind` `esp`, `chip` and
 * `backend`), `firmware` and `boardBaseUrl` (the board's), `pin`, `fetch`, `caches`, `crypto`, `onProgress`
 * @returns {Promise<Uint8Array>} the .tar.gz
 */
const loadHeaderBundle = async options => {
    const esp = options.target && options.target.kind === 'esp';
    const pin = options.pin || builtInPin(esp ? options.target.backend : 'arm');
    const fetchImpl = options.fetch || ((...args) => fetch(...args));
    const name = headerBundleName(options.abi, options.target);
    // The development server serves the locally built bundle with the compiler.
    let folder;
    if (pin && pin.dev) folder = clangFolder(pin);
    else if (esp) folder = espFirmwareFolder(options.firmware, options.boardBaseUrl);
    else folder = firmwareFolder(options.firmware, options.boardBaseUrl, options.abi);
    if (!folder) {
        throw new ToolchainError('missing', esp ?
            `This editor has no ${options.target.chip} firmware with SpotPear ESP ABI ${options.abi}.` :
            `This editor has no SpotPear micro:bit firmware with ABI ${options.abi}.`);
    }
    const env = {
        fetch: fetchImpl,
        caches: 'caches' in options ? options.caches : (typeof caches === 'undefined' ? null : caches),
        crypto: options.crypto || (typeof crypto === 'undefined' ? null : crypto),
        onProgress: options.onProgress || null
    };
    return fetchVerified(`${folder}${name}`, await listedSha256(folder, name, fetchImpl), env);
};

/**
 * Load the description of the SpotPear firmware a native module links against.
 * @param {number} abi - the ABI
 * @param {object} [options] - `target` (`chip` for an ESP32 board), `fetch`
 * @returns {Promise<object>} the `FirmwareInfo` of `@spotpear/native-build`
 */
const loadFirmwareInfo = async (abi, options = {}) => {
    const fetchImpl = options.fetch || ((...args) => fetch(...args));
    const response = await get(`static/toolchain/native-build/${firmwareFileName(abi, options.target)}.json`,
        fetchImpl);
    return response.json();
};

export {
    TOOLCHAIN_CACHE,
    ToolchainError,
    builtInPin,
    espFirmwareFolder,
    fetchVerified,
    firmwareFileName,
    firmwareFolder,
    gunzip,
    headerBundleName,
    loadClangWasm,
    loadFirmwareInfo,
    loadHeaderBundle,
    parseSha256Sums,
    sha256Hex
};
