/**
 * @jest-environment node
 */
/**
 * OpenBlock / SpotPear: the C++ compiler and the firmware's headers, downloaded from the editor's own site once,
 * checked against their SHA-256 and kept in the Cache API (the browser's fetch, caches and WebCrypto are stood in
 * for; Node has DecompressionStream, Blob and Response like a browser).
 */
import {createHash, webcrypto} from 'crypto';
import {gzipSync} from 'zlib';

import {
    ToolchainError,
    espFirmwareFolder,
    fetchVerified,
    firmwareFileName,
    firmwareFolder,
    gunzip,
    loadClangWasm,
    loadFirmwareInfo,
    loadHeaderBundle,
    parseSha256Sums
} from '../../../src/lib/packs/clang-toolchain';

const sha256 = bytes => createHash('sha256').update(bytes)
    .digest('hex');

const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const WASM_GZ = new Uint8Array(gzipSync(WASM));
const PIN = {tag: 'toolchain-clang-wasm-22.1.0-1', file: 'clang.wasm.gz', sha256: sha256(WASM_GZ), dev: false};
const CLANG_URL = 'static/toolchain/clang/toolchain-clang-wasm-22.1.0-1/clang.wasm.gz';

/**
 * A site: path -> bytes or text; anything else is a 404. Records the requests.
 * @param {object} files - what the site serves
 * @returns {Function} the fetch
 */
const fakeSite = files => {
    const site = jest.fn(url => {
        if (!Object.prototype.hasOwnProperty.call(files, url)) {
            return Promise.resolve(new Response('not found', {status: 404}));
        }
        return Promise.resolve(new Response(files[url], {status: 200}));
    });
    return site;
};

/** The Cache API, in memory. */
const fakeCaches = () => {
    const store = new Map();
    const cache = {
        match: jest.fn(key => Promise.resolve(store.has(key) ? store.get(key).clone() : void 0)),
        put: jest.fn((key, response) => {
            store.set(key, response);
            return Promise.resolve();
        }),
        delete: jest.fn(key => Promise.resolve(store.delete(key)))
    };
    return {store, cache, caches: {open: jest.fn(() => Promise.resolve(cache))}};
};

describe('loadClangWasm', () => {
    test('downloads the pinned clang.wasm.gz once, checks it, unpacks it and keeps it in the cache', async () => {
        const fetch = fakeSite({[CLANG_URL]: WASM_GZ});
        const {caches, store} = fakeCaches();
        const progress = [];
        const onProgress = (received, total) => progress.push([received, total]);
        const first = await loadClangWasm({pin: PIN, fetch, caches, crypto: webcrypto, onProgress});
        expect(Array.from(first)).toEqual(Array.from(WASM));
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch).toHaveBeenCalledWith(CLANG_URL);
        expect([...store.keys()]).toEqual([`${CLANG_URL}?sha256=${PIN.sha256}`]);
        expect(progress[progress.length - 1][0]).toBe(WASM_GZ.length);

        const again = await loadClangWasm({pin: PIN, fetch, caches, crypto: webcrypto});
        expect(Array.from(again)).toEqual(Array.from(WASM));
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    test('a download that is not the pinned file is refused and not kept', async () => {
        const other = new Uint8Array(gzipSync(new Uint8Array([1, 2, 3])));
        const {caches, store} = fakeCaches();
        await expect(loadClangWasm({pin: PIN, fetch: fakeSite({[CLANG_URL]: other}), caches, crypto: webcrypto}))
            .rejects.toMatchObject({name: 'ToolchainError', code: 'checksum'});
        expect(store.size).toBe(0);
    });

    test('a cached copy that no longer matches is dropped and downloaded again', async () => {
        const {caches, store, cache} = fakeCaches();
        store.set(`${CLANG_URL}?sha256=${PIN.sha256}`, new Response(new Uint8Array([9, 9])));
        const fetch = fakeSite({[CLANG_URL]: WASM_GZ});
        const wasm = await loadClangWasm({pin: PIN, fetch, caches, crypto: webcrypto});
        expect(Array.from(wasm)).toEqual(Array.from(WASM));
        expect(cache.delete).toHaveBeenCalled();
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    test('a site without the compiler says so (code missing)', async () => {
        await expect(loadClangWasm({pin: PIN, fetch: fakeSite({}), caches: null, crypto: webcrypto}))
            .rejects.toMatchObject({code: 'missing', url: CLANG_URL});
    });

    test('a network failure is a download error', async () => {
        const fetch = () => Promise.reject(new TypeError('Failed to fetch'));
        await expect(loadClangWasm({pin: PIN, fetch, caches: null, crypto: webcrypto}))
            .rejects.toMatchObject({code: 'download', message: expect.stringContaining('Failed to fetch')});
    });

    test('works without the Cache API (private browsing)', async () => {
        const caches = {open: () => Promise.reject(new Error('SecurityError'))};
        const wasm = await loadClangWasm({
            pin: PIN,
            fetch: fakeSite({[CLANG_URL]: WASM_GZ}),
            caches,
            crypto: webcrypto
        });
        expect(Array.from(wasm)).toEqual(Array.from(WASM));
    });

    test('the development server\'s build is checked against the SHA256SUMS served next to it', async () => {
        const local = new Uint8Array(gzipSync(new Uint8Array([0, 97, 115, 109, 2])));
        const folder = 'static/toolchain/clang/toolchain-clang-wasm-22.1.0-1/';
        const fetch = fakeSite({
            [CLANG_URL]: local,
            [`${folder}SHA256SUMS`]: `${sha256(local)}  clang.wasm.gz\n`
        });
        const wasm = await loadClangWasm({
            pin: Object.assign({}, PIN, {dev: true}),
            fetch,
            caches: null,
            crypto: webcrypto
        });
        expect(Array.from(wasm)).toEqual([0, 97, 115, 109, 2]);
    });

    test('a build without a pin cannot load a compiler', async () => {
        await expect(loadClangWasm({pin: null, fetch: fakeSite({})})).rejects.toBeInstanceOf(ToolchainError);
    });
});

describe('the firmware\'s header bundle and description', () => {
    const BUNDLE = new Uint8Array(gzipSync(Buffer.from('headers')));
    const firmware = {
        version: '2.1.2',
        alternatives: [{
            id: 'spotpear',
            abi: 1,
            version: 'abi1',
            images: [{name: 'v2', url: 'firmware/abi1/spotpear-microbit-abi1.hex'}]
        }]
    };

    test('next to the SpotPear firmware\'s images, checked against its release\'s SHA256SUMS', async () => {
        const folder = 'static/boards/bbc-microbit/firmware/abi1/';
        expect(firmwareFolder(firmware, 'static/boards/bbc-microbit/', 1)).toBe(folder);
        expect(firmwareFolder(firmware, 'static/boards/bbc-microbit/', 2)).toBeNull();
        const fetch = fakeSite({
            [`${folder}spotpear-microbit-abi1.headers.tar.gz`]: BUNDLE,
            [`${folder}SHA256SUMS`]: `${sha256(BUNDLE)}  spotpear-microbit-abi1.headers.tar.gz\n` +
                `${'0'.repeat(64)}  spotpear-microbit-abi1.hex\n`
        });
        const bytes = await loadHeaderBundle({
            abi: 1,
            firmware,
            boardBaseUrl: 'static/boards/bbc-microbit/',
            pin: PIN,
            fetch,
            caches: null,
            crypto: webcrypto
        });
        expect(Array.from(bytes)).toEqual(Array.from(BUNDLE));
    });

    test('a bundle the SHA256SUMS does not list, or an ABI the manifest lacks, is refused', async () => {
        const folder = 'static/boards/bbc-microbit/firmware/abi1/';
        const fetch = fakeSite({[`${folder}SHA256SUMS`]: ''});
        await expect(loadHeaderBundle({
            abi: 1,
            firmware,
            boardBaseUrl: 'static/boards/bbc-microbit/',
            pin: PIN,
            fetch,
            caches: null,
            crypto: webcrypto
        })).rejects.toMatchObject({code: 'checksum'});
        await expect(loadHeaderBundle({abi: 3, firmware, boardBaseUrl: '', pin: PIN, fetch}))
            .rejects.toMatchObject({code: 'missing'});
    });

    test('an ESP32 board\'s bundle is next to its own firmware\'s images, named after its chip', async () => {
        const c3 = {images: [{name: 'bootloader', addr: '0x0', url: 'firmware/c65a092c3f/bootloader.bin'}]};
        const base = 'static/boards/spotpear-c3-minitv-144/';
        const folder = `${base}firmware/c65a092c3f/`;
        expect(espFirmwareFolder(c3, base)).toBe(folder);
        expect(espFirmwareFolder({images: [{url: 'https://example.org/fw/app.bin'}]}, base))
            .toBe('https://example.org/fw/');
        expect(espFirmwareFolder({images: []}, base)).toBeNull();
        const target = {kind: 'esp', chip: 'esp32c3', backend: 'riscv'};
        expect(firmwareFileName(1, target)).toBe('spotpear-esp32c3-abi1');
        expect(firmwareFileName(2, null)).toBe('spotpear-microbit-abi2');
        const fetch = fakeSite({
            [`${folder}spotpear-esp32c3-abi1.headers.tar.gz`]: BUNDLE,
            [`${folder}SHA256SUMS`]: `${sha256(BUNDLE)}  spotpear-esp32c3-abi1.headers.tar.gz\n`
        });
        const bytes = await loadHeaderBundle({
            abi: 1, target, firmware: c3, boardBaseUrl: base, pin: PIN, fetch, caches: null, crypto: webcrypto
        });
        expect(Array.from(bytes)).toEqual(Array.from(BUNDLE));
        await expect(loadHeaderBundle({abi: 1, target, firmware: {images: []}, boardBaseUrl: base, pin: PIN, fetch}))
            .rejects.toMatchObject({code: 'missing', message: expect.stringContaining('SpotPear ESP ABI 1')});
    });

    test('an ESP32 board\'s description is named after its chip', async () => {
        const fetch = fakeSite({'static/toolchain/native-build/spotpear-esp32s3-abi1.json': '{"arch":"xtensawin"}'});
        expect(await loadFirmwareInfo(1, {fetch, target: {kind: 'esp', chip: 'esp32s3'}}))
            .toEqual({arch: 'xtensawin'});
    });

    test('a build without the ESP32 compiler says which back end it lacks', async () => {
        await expect(loadClangWasm({backend: 'riscv', fetch: fakeSite({})}))
            .rejects.toMatchObject({code: 'missing', message: expect.stringContaining('riscv')});
    });

    test('the description comes from the files @spotpear/native-build ships', async () => {
        const fetch = fakeSite({'static/toolchain/native-build/spotpear-microbit-abi1.json': '{"arch":"armv7em"}'});
        expect(await loadFirmwareInfo(1, {fetch})).toEqual({arch: 'armv7em'});
    });
});

describe('helpers', () => {
    test('parseSha256Sums reads sha256sum output, binary marks included', () => {
        const a = 'a'.repeat(64);
        const b = 'B'.repeat(64);
        expect(parseSha256Sums(`${a}  clang.wasm.gz\n${b} *x.tar.gz\nnot a line\n`))
            .toEqual({'clang.wasm.gz': a, 'x.tar.gz': 'b'.repeat(64)});
    });

    test('gunzip unpacks gzip data', async () => {
        expect(Array.from(await gunzip(WASM_GZ))).toEqual(Array.from(WASM));
    });

    test('fetchVerified refuses to check against nothing', async () => {
        await expect(fetchVerified('x', '', {fetch: fakeSite({x: 'y'})})).rejects.toMatchObject({code: 'checksum'});
    });
});
