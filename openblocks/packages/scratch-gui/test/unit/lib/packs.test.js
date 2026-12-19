/**
 * OpenBlock / SpotPear block packs, GUI side: the content hash, origin confirmation, the localStorage fallback of
 * the pack store, the library catalogue and the resolver the VM asks for a project's packs.
 */
import {canonicalJson, fnv1a64, packHash} from '../../../src/lib/packs/pack-hash';
import {confirmationText, ensureOriginConfirmed, originOf} from '../../../src/lib/packs/origins';
import {
    deleteCachedPack,
    listCachedPacks,
    listConfirmedOrigins,
    putCachedPack
} from '../../../src/lib/packs/pack-store';
import {buildPackCatalogue, staticCapability} from '../../../src/lib/packs/catalogue';
import {fetchPackFromUrl, registerPackInVM, resolveRecordedPack} from '../../../src/lib/packs/pack-loader';

const c3Manifest = {
    id: 'spotpear-c3-minitv-144',
    firmware: {version: 'x', apiVersion: '1.5.0'},
    features: ['gpio', 'i2c']
};

/**
 * A VM stub with a board loaded and a pack registry.
 * @param {Array<object>} packs - registry entries
 * @returns {object} the stub
 */
const fakeVm = (packs = []) => ({
    runtime: {
        getDevice: () => ({deviceId: 'spotpear', type: 'spotpear'}),
        analysisRealDeviceId: id => id,
        boards: {get: () => ({id: 'spotpear-c3-minitv-144', manifest: c3Manifest})},
        packs: {
            list: () => packs,
            has: id => packs.some(entry => entry.id === id),
            get: id => packs.find(entry => entry.id === id) || null
        }
    },
    addBlockPack: jest.fn()
});

beforeEach(() => {
    localStorage.clear();
});

describe('pack hash', () => {
    test('canonical JSON sorts keys at every level and drops undefined', () => {
        expect(canonicalJson({b: 1, a: [{z: 1, y: void 0, x: 2}], c: 'x'})).toBe('{"a":[{"x":2,"z":1}],"b":1,"c":"x"}');
    });
    test('the same content hashes the same, different content differently', async () => {
        const a = await packHash({pack: {id: 'p', name: 'P'}, blocks: {categories: []}, driver: null});
        const b = await packHash({pack: {name: 'P', id: 'p'}, blocks: {categories: []}});
        const c = await packHash({pack: {id: 'p', name: 'P'}, blocks: {categories: []}, driver: 'x = 1'});
        expect(a).toBe(b);
        expect(a).not.toBe(c);
        expect(a).toMatch(/^([0-9a-f]{64}|fnv1a64-[0-9a-f]{16})$/);
        expect(fnv1a64('abc')).toMatch(/^fnv1a64-[0-9a-f]{16}$/);
        expect(fnv1a64('abc')).not.toBe(fnv1a64('abd'));
        // The drivers of pack.targets count when there are any; none hashes as before.
        expect(await packHash({pack: {id: 'p', name: 'P'}, blocks: {categories: []}, targetDrivers: {}})).toBe(a);
        expect(await packHash({pack: {id: 'p', name: 'P'}, blocks: {categories: []}, targetDrivers: {'e/p.py': 'x'}}))
            .not.toBe(a);
    });
});

describe('origins', () => {
    test('originOf', () => {
        expect(originOf('https://packs.test/c3/index.json')).toBe('https://packs.test');
        expect(originOf('http://localhost:8601/x/pack.json')).toBe('http://localhost:8601');
        expect(originOf('static/packs/example-led-strip/pack.json')).toBe('http://localhost');
        expect(originOf('::not a url')).toBe('http://localhost');
    });
    test('a new origin is asked once, then remembered; a refusal is not', async () => {
        const answers = [];
        const ask = question => {
            answers.push(question);
            return answers.length > 1;
        };
        expect(await ensureOriginConfirmed('https://packs.test', 'C3 packs', ask)).toBe(false);
        expect(await ensureOriginConfirmed('https://packs.test', 'C3 packs', ask)).toBe(true);
        expect(await ensureOriginConfirmed('https://packs.test', 'Other', ask)).toBe(true);
        expect(answers).toHaveLength(2);
        expect(answers[0]).toBe(confirmationText('https://packs.test', 'C3 packs'));
        expect(answers[0]).toContain('https://packs.test');
        expect(await listConfirmedOrigins()).toEqual(['https://packs.test']);
        expect(await ensureOriginConfirmed(null, 'bundled', ask)).toBe(true);
        expect(await ensureOriginConfirmed(location.origin, 'own', ask)).toBe(true);
        expect(answers).toHaveLength(2);
    });
});

describe('pack store (localStorage fallback)', () => {
    test('put, list oldest first, delete', async () => {
        await putCachedPack({id: 'b', source: 'url', url: 'https://x/b/pack.json', addedAt: 2});
        await putCachedPack({id: 'a', source: 'bundled', addedAt: 1});
        expect((await listCachedPacks()).map(record => record.id)).toEqual(['a', 'b']);
        await deleteCachedPack('a');
        expect((await listCachedPacks()).map(record => record.id)).toEqual(['b']);
        localStorage.setItem('spotpear.packs', '{not json');
        expect(await listCachedPacks()).toEqual([]);
    });
});

describe('catalogue', () => {
    test('static capability from requires against the board manifest', () => {
        const board = {manifest: c3Manifest};
        expect(staticCapability({requires: {api: '>=1.0', features: ['gpio']}}, board)).toEqual({state: 'ok', reasons: []});
        expect(staticCapability({requires: {api: '>=2.0'}}, board).state).toBe('missing');
        expect(staticCapability({requires: {features: ['spi']}}, board)).toEqual({
            state: 'unknown',
            reasons: ['needs spi, which the board does not have']
        });
        expect(staticCapability({requires: {api: '>=1.0'}}, null).state).toBe('unknown');
        expect(staticCapability({}, null)).toEqual({state: 'ok', reasons: []});
    });

    test('bundled packs first, then session packs and placeholders for the selected board', () => {
        const placeholder = {
            id: 'gone',
            source: 'placeholder',
            url: 'https://x/gone/pack.json',
            hash: 'h',
            icon: null,
            pack: {id: 'gone', name: 'Gone', boards: ['*']},
            placeholder: {reason: 'not in the store', tooltip: 't'}
        };
        const other = {
            id: 'other',
            source: 'url',
            url: 'https://x/other/pack.json',
            hash: 'h2',
            icon: '<svg/>',
            pack: {id: 'other', name: 'Other', description: 'd', boards: ['spotpear-s3-amoled-143']},
            placeholder: null
        };
        const example = {id: 'example-led-strip', source: 'bundled', pack: {id: 'example-led-strip', boards: ['*']}, placeholder: null};
        const cards = buildPackCatalogue(fakeVm([placeholder, other, example]), 'icon.svg');
        // The six C3 header packs and the five packs that fetch their driver (bundled, not added) come first in id
        // order, then the example, then the rest.
        const headerPacks = ['c3-header-bmp280-aht20', 'c3-header-buzzer', 'c3-header-ds18b20', 'c3-header-gpio',
            'c3-header-neopixel', 'c3-header-servo', 'drv-bme280', 'drv-dht', 'drv-sht3x', 'drv-ssd1306',
            'drv-vl53l0x'];
        expect(cards.map(card => [card.id, card.source, card.added, card.removable])).toEqual(
            headerPacks.map(id => [id, 'bundled', false, false]).concat([
                ['example-led-strip', 'bundled', true, true],
                ['gone', 'placeholder', true, true]
            ]));
        const exampleCard = cards.find(card => card.id === 'example-led-strip');
        const goneCard = cards.find(card => card.id === 'gone');
        expect(exampleCard.capability.state).toBe('ok');
        expect(exampleCard.iconURL).toMatch(/^data:image\/svg\+xml/);
        expect(cards.find(card => card.id === 'c3-header-ds18b20').capability.state).toBe('unknown');
        expect(goneCard.capability).toEqual({state: 'missing', reasons: ['not in the store']});
        expect(goneCard.description).toBe('not in the store');
        expect(goneCard.iconURL).toBe('icon.svg');
        const fresh = buildPackCatalogue(fakeVm([]), 'icon.svg');
        expect(fresh.map(card => [card.id, card.added])).toEqual(
            headerPacks.concat(['example-led-strip']).map(id => [id, false]));
        // The VM's report wins over the static estimate once the check has run.
        const withReport = fakeVm([example]);
        withReport.runtime.capabilities = {report: {packs: {'example-led-strip': {state: 'missing', reasons: [{text: 'nope'}]}}}};
        expect(buildPackCatalogue(withReport, 'icon.svg').find(card => card.id === 'example-led-strip').capability)
            .toEqual({state: 'missing', reasons: ['nope']});
    });
});

describe('loader', () => {
    test('registerPackInVM hands the record to the VM once', () => {
        const vm = fakeVm([]);
        const record = {id: 'p', pack: {id: 'p'}, blocks: {}, baseUrl: 'b/', url: 'u', hash: 'h', source: 'url', icon: null, driver: 'x'};
        expect(registerPackInVM(vm, record)).toBe(true);
        expect(vm.addBlockPack).toHaveBeenCalledWith({id: 'p'}, {}, {
            baseUrl: 'b/',
            url: 'u',
            hash: 'h',
            source: 'url',
            icon: null,
            driver: 'x',
            natives: [],
            nativeBlocks: [],
            unbuiltBlocks: [],
            translations: {},
            targetDrivers: {},
            libraries: []
        });
        expect(registerPackInVM(fakeVm([{id: 'p'}]), record)).toBe(false);
    });

    test('fetchPackFromUrl brings the translations and target drivers; a bad translation is left out', async () => {
        const files = {
            'https://packs.test/p/pack.json': {
                packVersion: 2,
                id: 'p',
                name: 'P',
                boards: ['*'],
                driver: 'p.py',
                blocks: 'blocks.json',
                translations: {'zh-cn': 'translations/zh-cn.json', 'ja': 'translations/ja.json'},
                targets: {'spotpear-c3-minitv-144': {driver: 'esp32/p.py'}}
            },
            'https://packs.test/p/blocks.json': {categories: [{
                id: 'pp',
                name: 'P',
                color1: '#123456',
                color2: '#123456',
                color3: '#123456',
                blocks: [{opcode: 'go', blockType: 'command', text: 'go', python: {code: 'go()\n'}}],
                menus: {}
            }]},
            'https://packs.test/p/translations/zh-cn.json': {texts: {go: '走'}},
            'https://packs.test/p/translations/ja.json': {texts: {go: 1}},
            'https://packs.test/p/p.py': 'def go():\n    pass\n',
            'https://packs.test/p/esp32/p.py': 'import machine\n'
        };
        const saved = global.fetch;
        const textOf = url => (typeof files[url] === 'string' ? files[url] : JSON.stringify(files[url]));
        global.fetch = jest.fn(url => Promise.resolve(files[url] ?
            {ok: true, status: 200, text: () => Promise.resolve(textOf(url))} :
            {ok: false, status: 404}));
        try {
            const record = await fetchPackFromUrl('https://packs.test/p/pack.json');
            expect(record.translations).toEqual({'zh-cn': {texts: {go: '走'}}});
            expect(record.targetDrivers).toEqual({'esp32/p.py': 'import machine\n'});
        } finally {
            global.fetch = saved;
        }
    });

    test('resolveRecordedPack: bundled by id, then the store, else null', async () => {
        const bundled = await resolveRecordedPack({id: 'example-led-strip', url: 'anything', hash: 'stale'});
        expect(bundled.source).toBe('bundled');
        expect(bundled.pack.id).toBe('example-led-strip');
        expect(bundled.driver).toContain('def strip_init');
        expect(bundled.baseUrl).toBe('static/packs/example-led-strip/');
        expect(await resolveRecordedPack({id: 'nope', url: 'https://x/nope/pack.json'})).toBeNull();
        await putCachedPack({id: 'stored', source: 'url', url: 'https://x/stored/pack.json', hash: 'h1', pack: {id: 'stored'}, blocks: {}});
        expect((await resolveRecordedPack({id: 'stored', hash: 'h1'})).url).toBe('https://x/stored/pack.json');
        expect((await resolveRecordedPack({id: 'stored', hash: 'other'})).hash).toBe('h1');
        await putCachedPack({id: 'example-led-strip', source: 'bundled'});
        expect((await resolveRecordedPack({id: 'example-led-strip'})).source).toBe('bundled');
    });
});
