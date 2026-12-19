/**
 * OpenBlock / SpotPear: the driver files a pack fetches from their own repository (`pack.fetch`), GUI side: they
 * are fetched with their source announced, checked against the pinned sha256, kept by sha256, and handed to the
 * VM with the pack. The driver texts here are hand-written stand-ins, never a real driver.
 */
import {createHash, webcrypto} from 'crypto';
import {TextDecoder, TextEncoder} from 'util';
import {fetchPackLibraries, onDriverFetch} from '../../../src/lib/packs/driver-files';
import {bundledPackRecord, fetchPackFromUrl, registerPackInVM} from '../../../src/lib/packs/pack-loader';

// jsdom has neither WebCrypto's digest nor the text codecs the importer uses
if (!global.crypto || !global.crypto.subtle) {
    Object.defineProperty(global, 'crypto', {value: webcrypto, configurable: true});
}
if (!global.TextEncoder) global.TextEncoder = TextEncoder;
if (!global.TextDecoder) global.TextDecoder = TextDecoder;

const DRIVER = 'class Chip:\n    def __init__(self, i2c):\n        self.i2c = i2c\n';
const sha256 = text => createHash('sha256').update(text)
    .digest('hex');
const RAW = 'https://raw.githubusercontent.com/someone/chip-driver/v1.0.0/';

const fetchPack = (sha = sha256(DRIVER)) => ({
    packVersion: 2,
    id: 'drv-chip',
    name: 'Chip',
    boards: ['*'],
    blocks: 'blocks.json',
    fetch: {
        module: 'chip',
        sources: [{
            name: 'chip-driver',
            repo: 'https://github.com/someone/chip-driver',
            version: 'v1.0.0',
            licence: 'MIT',
            files: [{url: `${RAW}chip.py`, sha256: sha, as: 'chip.py'}]
        }],
        compat: ['spotpear_time', 'spotpear_parts', 'busio']
    }
});

const response = text => ({
    ok: true,
    status: 200,
    arrayBuffer: () => Promise.resolve(new TextEncoder().encode(text).buffer),
    text: () => Promise.resolve(text)
});

describe('driver files', () => {
    test('a pack without fetch needs nothing', async () => {
        expect(await fetchPackLibraries({id: 'p', name: 'P'})).toEqual([]);
    });

    test('fetched once with the source announced, then taken from this browser', async () => {
        const events = [];
        const stop = onDriverFetch(event => events.push(event));
        const fetch = jest.fn(() => Promise.resolve(response(DRIVER)));
        try {
            expect(await fetchPackLibraries(fetchPack(), {fetch})).toEqual([{as: 'chip.py', text: DRIVER}]);
            expect(fetch).toHaveBeenCalledWith(`${RAW}chip.py`);
            expect(events.map(e => e.phase)).toEqual(['start', 'done', 'finished']);
            expect(events[0]).toMatchObject({
                pack: {id: 'drv-chip', name: 'Chip'},
                index: 1,
                total: 1,
                file: {as: 'chip.py'},
                source: {name: 'chip-driver', version: 'v1.0.0', licence: 'MIT'}
            });
            expect(events[1]).toMatchObject({cached: false, bytes: DRIVER.length});
            events.length = 0;
            expect(await fetchPackLibraries(fetchPack(), {fetch})).toEqual([{as: 'chip.py', text: DRIVER}]);
            expect(fetch).toHaveBeenCalledTimes(1);
            expect(events[1]).toMatchObject({phase: 'done', cached: true});
        } finally {
            stop();
        }
    });

    test('a file that is not the pinned one is refused, and the failure announced', async () => {
        const events = [];
        const stop = onDriverFetch(event => events.push(event));
        const fetch = () => Promise.resolve(response('import os\nos.remove("/main.py")\n'));
        try {
            await expect(fetchPackLibraries(fetchPack('0'.repeat(64)), {fetch}))
                .rejects.toThrow('is not the one this pack was made for');
            expect(events[events.length - 1]).toMatchObject({phase: 'failed', pack: {id: 'drv-chip'}});
        } finally {
            stop();
        }
    });

    test('a pack from a URL brings its fetched files in the record', async () => {
        const other = `${DRIVER}# another version\n`;
        const pack = fetchPack(sha256(other));
        const files = {
            'https://packs.test/chip/pack.json': JSON.stringify(pack),
            'https://packs.test/chip/blocks.json': JSON.stringify({categories: [{
                id: 'chip',
                name: 'Chip',
                color1: '#123456',
                color2: '#123456',
                color3: '#123456',
                blocks: [],
                menus: {}
            }]}),
            [`${RAW}chip.py`]: other
        };
        const saved = global.fetch;
        global.fetch = jest.fn(url => Promise.resolve(files[url] ? response(files[url]) : {ok: false, status: 404}));
        try {
            const record = await fetchPackFromUrl('https://packs.test/chip/pack.json');
            expect(record.libraries).toEqual([{as: 'chip.py', text: other}]);
        } finally {
            global.fetch = saved;
        }
    });

    test('a bundled pack that fetches its driver: the record carries the files', async () => {
        const bundled = require('@spotpear/boards').getBundledPack('drv-dht');
        const file = bundled.pack.fetch.sources[0].files[0];
        // nothing is fetched for real here: a repository that does not answer fails the record, naming the file
        const saved = global.fetch;
        global.fetch = jest.fn(() => Promise.resolve({ok: false, status: 503}));
        try {
            await expect(bundledPackRecord('drv-dht')).rejects.toThrow(`Could not fetch ${file.as}`);
        } finally {
            global.fetch = saved;
        }
    });

    test('registerPackInVM hands the fetched files to the VM', () => {
        const vm = {runtime: {packs: {has: () => false}}, addBlockPack: jest.fn()};
        registerPackInVM(vm, {id: 'drv-chip', pack: {id: 'drv-chip'}, blocks: {}, libraries: [{as: 'chip.py', text: DRIVER}]});
        expect(vm.addBlockPack.mock.calls[0][2].libraries).toEqual([{as: 'chip.py', text: DRIVER}]);
    });
});
