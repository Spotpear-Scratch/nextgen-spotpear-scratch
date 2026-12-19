import {loadBundledIndex, loadBundledParts} from '@spotpear/boards';

import {buildLibrary} from '../../../../src/lib/wiring/library';
import log from '../../../../src/lib/log.js';
import {LISTING_FORMAT, loadListing, readListing, resetListing} from '../../../../src/lib/wiring/listing';
import {
    PAGE_SIZE, STATUSES, buildPartsIndex, categoriesOf, makecodeImport, makecodeImports, queryWords, searchParts, targetOfBoard
} from '../../../../src/lib/wiring/parts-search';

const fixture = require('../../../fixtures/parts-listing.json');

const library = buildLibrary(loadBundledParts(), loadBundledIndex(), [], null, 'en');
const index = buildPartsIndex({
    catalogue: library.catalogue,
    collections: library.collections,
    listing: fixture,
    target: 'esp32',
    categoryName: id => ({sensors: 'Sensors', kits: 'Kits'}[id] || id)
});
const ids = results => results.map(result => result.id);

describe('the MakeCode extensions a result can be imported from', () => {
    const repos = (result, target) => makecodeImports(result, target).map(request => request.repo);
    const byId = id => index.find(result => result.id === id);
    const byKey = key => index.find(result => result.key === key);

    test('a driver entry with MakeCode routes: those for the board, Microsoft-approved first, then by blocks', () => {
        // the fixture's entry is still a driver entry; the bundled ssd1306 part is a result of its own (part:ssd1306)
        const ssd = byKey('listing:ssd1306');
        expect(ssd.status).toBe('driver');
        expect(repos(ssd, 'esp32')).toEqual(['Tinkertanker/pxt-oled-ssd1306', 'makecode-extensions/OLED12864_I2C']);
        // the unapproved one works on the micro:bit only; the one whose import failed has no route
        expect(repos(ssd, 'bbc-microbit')).toEqual([
            'Tinkertanker/pxt-oled-ssd1306', 'makecode-extensions/OLED12864_I2C', 'someone/pxt-oled-fun'
        ]);
        // no board: every route
        expect(repos(ssd, null)).toEqual(repos(ssd, 'bbc-microbit'));
        expect(makecodeImports(ssd, 'esp32')[0]).toEqual({
            url: 'https://github.com/Tinkertanker/pxt-oled-ssd1306/tree/3333333333333333333333333333333333333333',
            repo: 'Tinkertanker/pxt-oled-ssd1306',
            commit: '3333333333333333333333333333333333333333',
            licence: 'MIT',
            name: 'SSD1306',
            approved: true,
            blocks: 12
        });
        expect(makecodeImport(ssd, 'esp32').repo).toBe('Tinkertanker/pxt-oled-ssd1306');
    });

    test('a listing without routes: a MakeCode entry offers its MakeCode source, other entries nothing', () => {
        expect(byId('wukong').routes).toBeNull();
        expect(repos(byId('wukong'), 'esp32')).toEqual(['elecfreaks/pxt-wukong']);
        expect(repos(byId('lsm6dsox'), 'esp32')).toEqual([]);
    });

    test('an entry with no sources and no routes has nothing to import', () => {
        const gas = byId('zx-gas');
        expect(gas.status).toBe('unsupported');
        expect(gas.sources).toEqual([]);
        expect(makecodeImports(gas, null)).toEqual([]);
        expect(makecodeImport(gas)).toBeNull();
    });
});

describe('the "pins" status and parts that need no driver', () => {
    test('pins comes after ready and before driver; an unknown status is not supported', () => {
        expect(STATUSES).toEqual(['ready', 'pins', 'driver', 'makecode', 'unsupported']);
        const pir = index.find(result => result.id === 'hc-sr501');
        expect(pir).toMatchObject({status: 'pins', part: null, pinLevel: false});
        const order = index.map(result => result.status);
        expect(order.lastIndexOf('ready')).toBeLessThan(order.indexOf('pins'));
        expect(order.lastIndexOf('pins')).toBeLessThan(order.indexOf('driver'));
        const listing = Object.assign({}, fixture, {
            entries: [Object.assign({}, fixture.entries[0], {id: 'x', part: null, status: 'teleport'})]
        });
        const future = buildPartsIndex({catalogue: {}, collections: [], listing});
        expect(future[0].status).toBe('unsupported');
        expect(searchParts(index, {status: 'pins'}).results.map(result => result.id)).toEqual(['hc-sr501']);
    });

    test('a ready part on the pin blocks is marked; others are not', () => {
        expect(index.find(result => result.key === 'part:push-button').pinLevel).toBe(true);
        expect(index.find(result => result.key === 'part:servo').pinLevel).toBe(false);
        expect(index.find(result => result.key === 'part:led').pinLevel).toBe(false);
    });
});

describe('the texts a result has from the listing', () => {
    test('a listing entry\'s title and description; a bundled part\'s own description is not', () => {
        expect(index.find(result => result.key === 'listing:pxt-pybit').listingTexts).toEqual(['title', 'description']);
        const servo = index.find(result => result.key === 'part:servo');
        expect(servo.listingTexts).toContain('title');
        expect(servo.listingTexts).not.toContain('description');
    });
});

describe('the listing', () => {
    afterEach(() => {
        resetListing();
        delete window.__spotpearPartsListing;
    });

    test('a JSON module is read as its data; another format or no listing is none', () => {
        expect(readListing({default: fixture})).toBe(fixture);
        expect(readListing(fixture)).toBe(fixture);
        expect(readListing(null)).toBeNull();
        const warn = jest.spyOn(log, 'warn').mockImplementation(() => {});
        expect(readListing({listing: LISTING_FORMAT + 1, entries: []})).toBeNull();
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/format 2 is not read/));
        warn.mockRestore();
    });

    test('is loaded once, through the module the build names (Jest: the fixture)', async () => {
        const first = await loadListing();
        expect(first.entries.length).toBe(fixture.entries.length);
        const load = jest.fn();
        expect(await loadListing(load)).toBe(first);
        expect(load).not.toHaveBeenCalled();
    });

    test('a listing that cannot be loaded is none, and the next call tries again', async () => {
        const warn = jest.spyOn(log, 'warn').mockImplementation(() => {});
        expect(await loadListing(() => Promise.reject(new Error('offline')))).toBeNull();
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
        expect(await loadListing(() => Promise.resolve({default: fixture}))).toBe(fixture);
    });

    test('a browser test can put a listing in place before the page loads', async () => {
        const mine = {listing: 1, sources: {}, entries: []};
        window.__spotpearPartsListing = mine;
        expect(await loadListing(() => Promise.reject(new Error('not used')))).toBe(mine);
    });
});

describe('targetOfBoard', () => {
    test('the micro:bit and the ESP32 boards; another board has none', () => {
        expect(targetOfBoard({id: 'bbc-microbit', mcu: 'nRF52833'})).toBe('bbc-microbit');
        expect(targetOfBoard({id: 'spotpear-s3-ai-dog', mcu: 'ESP32-S3'})).toBe('esp32');
        expect(targetOfBoard({id: 'spotpear-c3', firmware: {chip: 'esp32c3'}})).toBe('esp32');
        expect(targetOfBoard({id: 'pico', mcu: 'RP2040'})).toBeNull();
        expect(targetOfBoard(null)).toBeNull();
    });
});

describe('buildPartsIndex', () => {
    test('a bundled part and its listing entry are one result, in the app\'s language', () => {
        const servos = index.filter(result => result.id === 'servo');
        expect(servos).toHaveLength(1);
        expect(servos[0]).toMatchObject({
            key: 'part:servo', part: 'servo', origin: 'bundled', status: 'ready', title: 'Hobby servo', inListing: true
        });
        const german = buildLibrary(loadBundledParts(), loadBundledIndex(), [], null, 'de');
        const de = buildPartsIndex({catalogue: german.catalogue, collections: german.collections, listing: fixture});
        const servo = de.find(result => result.id === 'servo');
        expect(servo.description).toMatch(/Modellbau-Servo/);
        // The listing's English is searched too.
        expect(searchParts(de, {query: 'hobby servo'}).results.map(result => result.id)).toContain('servo');
    });

    test('a part the listing does not cover is ready and taken to work on the board in use', () => {
        const led = index.find(result => result.id === 'led');
        expect(led).toMatchObject({status: 'ready', part: 'led', inListing: false, boards: {esp32: 'yes'}});
        const none = buildPartsIndex({catalogue: library.catalogue, collections: library.collections, listing: null});
        expect(none.every(result => result.status === 'ready' && result.part)).toBe(true);
        expect(none.find(result => result.id === 'led').boards).toEqual({});
    });

    test('a listing entry of its own: no part to put on the list', () => {
        const bme = index.find(result => result.id === 'bme680');
        expect(bme).toMatchObject({key: 'listing:bme680', part: null, origin: null, status: 'driver'});
        expect(bme.sources.map(source => source.kind)).toEqual(['adafruit', 'makecode']);
    });

    test('a part from an added catalogue says which', () => {
        const added = {
            catalogue: Object.assign({}, library.catalogue, {
                'acme-motor': {id: 'acme-motor', name: 'Acme motor', kind: 'module', category: 'robots'}
            }),
            collections: library.collections.concat({
                kind: 'added', name: 'Acme parts', url: 'https://parts.test/kit/index.yaml', parts: ['acme-motor']
            })
        };
        const motor = buildPartsIndex(Object.assign({listing: fixture}, added))
            .find(result => result.id === 'acme-motor');
        expect(motor).toMatchObject({origin: 'added', from: 'Acme parts', url: 'https://parts.test/kit/index.yaml'});
    });

    test('sorted by status, best first, then by name', () => {
        const ranks = index.map(result => STATUSES.indexOf(result.status));
        expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
        const drivers = index.filter(result => result.status === 'driver').map(result => result.name);
        expect(drivers).toEqual([...drivers].sort((a, b) => a.localeCompare(b, [], {sensitivity: 'base'})));
    });

    test('a thousand entries are searched in a few milliseconds', () => {
        const many = Object.assign({}, fixture, {
            entries: Array.from({length: 1000}, (_, n) => Object.assign({}, fixture.entries[n % 20], {
                id: `entry-${n}`, part: null, status: 'driver'
            }))
        });
        const big = buildPartsIndex({catalogue: library.catalogue, collections: library.collections, listing: many});
        const started = Date.now();
        for (let n = 0; n < 20; n++) {
            searchParts(big, {query: 'temperature sensor i2c'.slice(0, 5 + n), target: 'esp32'});
        }
        expect((Date.now() - started) / 20).toBeLessThan(25);
    });
});

describe('searchParts', () => {
    test('every word must be found, in any field, in any case', () => {
        expect(queryWords('  Temp  HUMIDITY ')).toEqual(['temp', 'humidity']);
        const found = ids(searchParts(index, {query: 'HUMIDITY temp'}).results);
        expect(found).toEqual(expect.arrayContaining(['bmp280-aht20', 'bme680', 'sht31d', 'dht11']));
        expect(found).not.toContain('ds18b20');
        // chips, a module, a repository, a category's name
        expect(ids(searchParts(index, {query: 'aht20'}).results)).toEqual(['bmp280-aht20']);
        expect(ids(searchParts(index, {query: 'adafruit_vl53l0x'}).results)).toEqual(['vl53l0x']);
        expect(ids(searchParts(index, {query: 'kitronikltd'}).results)).toEqual(['kitronik-move-motor']);
        expect(ids(searchParts(index, {query: 'kits'}).results)).toEqual(expect.arrayContaining(['pxt-pybit']));
        expect(searchParts(index, {query: 'nothing-like-this'}).results).toEqual([]);
    });

    test('filters by status, category and target; each filter counts with the others applied', () => {
        const makecode = searchParts(index, {status: 'makecode'});
        // ":MOVE motor" sorts first
        expect(ids(makecode.results)).toEqual(['kitronik-move-motor', 'dht11', 'pxt-pybit', 'tm1637', 'wukong']);
        const onEsp = searchParts(index, {status: 'makecode', target: 'esp32'});
        expect(ids(onEsp.results)).toEqual(['dht11', 'pxt-pybit', 'tm1637', 'wukong']);
        // The status counts are for ESP32 only; the target counts for MakeCode only.
        expect(onEsp.counts.status.makecode).toBe(4);
        expect(onEsp.counts.target).toEqual({'bbc-microbit': 5, 'esp32': 4});
        const kits = searchParts(index, {category: 'kits', query: 'robot'});
        expect(ids(kits.results)).toEqual(['kitronik-move-motor', 'pxt-pybit']);
        expect(kits.counts.category.kits).toBe(2);
        expect(kits.counts.status).toEqual({makecode: 2});
    });

    test('a target filter keeps "yes" and "maybe", not "no" or "unknown"', () => {
        const micro = ids(searchParts(index, {target: 'bbc-microbit'}).results);
        expect(micro).toContain('ds18b20'); // maybe
        expect(micro).not.toContain('ili9341'); // no
        expect(ids(searchParts(index, {target: 'esp32'}).results)).not.toContain('ili9341'); // unknown
    });
});

describe('helpers', () => {
    test('the categories in the order of the filter; the MakeCode repository of a result', () => {
        const order = categoriesOf(index);
        expect(order.indexOf('sensors')).toBeLessThan(order.indexOf('kits'));
        expect(order.indexOf('kits')).toBeLessThan(order.indexOf('expansion'));
        // The import names the repository, the commit the listing checked and its licence.
        expect(makecodeImport(index.find(result => result.id === 'pxt-pybit'))).toEqual({
            url: 'https://github.com/siyeenove/pxt_pybit/tree/4f6c1d2b9a8e7f6051423e3d2c1b0a9f8e7d6c5b',
            repo: 'siyeenove/pxt_pybit',
            commit: '4f6c1d2b9a8e7f6051423e3d2c1b0a9f8e7d6c5b',
            licence: 'MIT',
            name: 'Pybit',
            approved: true,
            blocks: 26
        });
        // Without a commit, the default branch.
        expect(makecodeImport(index.find(result => result.id === 'wukong'))).toMatchObject({
            url: 'https://github.com/elecfreaks/pxt-wukong', commit: null
        });
        expect(makecodeImport(index.find(result => result.id === 'lsm6dsox'))).toBeNull();
        expect(PAGE_SIZE).toBe(50);
    });
});
