// device-link's bundle expects the browser's TextEncoder/TextDecoder; jsdom does not provide them.
const {TextEncoder, TextDecoder} = require('util');
global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;
const {boardPacksSpec, fetchBoardPacks, registerBoardInVM, unregisterBoardPacks} = require('../../../src/lib/boards/board-loader');
const {boardPacksMode, buildPackCatalogue} = require('../../../src/lib/packs/catalogue');
const {selectBoard, addBoardFromAddress} = require('../../../src/lib/boards/startup-board');

describe('a board\'s own packs', () => {
    test('boardPacksSpec normalises the manifest field', () => {
        expect(boardPacksSpec({})).toBeNull();
        expect(boardPacksSpec({packs: 'packs/index.json'})).toEqual({index: 'packs/index.json', mode: 'complement'});
        expect(boardPacksSpec({packs: {index: 'p.json', mode: 'replace'}})).toEqual({index: 'p.json', mode: 'replace'});
        expect(boardPacksMode({manifest: {packs: {index: 'x', mode: 'replace'}}})).toBe('replace');
        expect(boardPacksMode({manifest: {packs: 'x'}})).toBe('complement');
        expect(boardPacksMode(null)).toBe('complement');
    });
    test('fetchBoardPacks fetches the index relative to the manifest; a failing index is skipped, not fatal', async () => {
        const pack = {id: 'vendor-servo', name: 'Servo', boards: ['*'], blocks: 'blocks.json', packVersion: 1, version: '1.0.0'};
        const blocks = {categories: [{id: 'servo', name: 'Servo', color1: '#000000', color2: '#000000', color3: '#000000', blocks: []}]};
        const seen = [];
        global.fetch = jest.fn(url => {
            seen.push(url);
            const body = url.endsWith('index.json') ?
                {packsVersion: 1, name: 'Vendor packs', packs: [{id: 'vendor-servo', url: 'vendor-servo/pack.json'}]} :
                (url.endsWith('pack.json') ? pack : blocks);
            return Promise.resolve({ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(body))});
        });
        const record = {deviceId: 'vendorboard', manifest: {packs: {index: 'packs/index.json', mode: 'replace'}}};
        const result = await fetchBoardPacks(record, 'https://v.test/board/manifest.json');
        expect(seen[0]).toBe('https://v.test/board/packs/index.json');
        expect(result.skipped).toEqual([]);
        expect(result.packs.map(p => [p.id, p.source, p.boardId])).toEqual([['vendor-servo', 'board', 'vendorboard']]);
        global.fetch = jest.fn(() => Promise.resolve({ok: false, status: 404, text: () => Promise.resolve('nope')}));
        const failed = await fetchBoardPacks(record, 'https://v.test/board/manifest.json');
        expect(failed.packs).toEqual([]);
        expect(failed.skipped[0]).toContain('https://v.test/board/packs/index.json');
        expect(await fetchBoardPacks({manifest: {}}, 'https://v.test/m.json')).toEqual({packs: [], skipped: []});
    });
    test('registerBoardInVM registers the packs with the board; unregisterBoardPacks removes them', () => {
        const entry = {};
        const registered = new Set();
        const vm = {
            runtime: {boards: {has: () => false, get: () => entry}, packs: {has: id => registered.has(id)}},
            addBoardFromManifest: () => entry,
            addBlockPack: jest.fn(pack => registered.add(pack.id)),
            removeBlockPack: jest.fn(id => registered.delete(id))
        };
        const packs = [{id: 'a', pack: {id: 'a'}, blocks: {}, source: 'board', boardId: 'x'}, {id: 'b', pack: {id: 'b'}, blocks: {}, source: 'board', boardId: 'x'}];
        expect(registerBoardInVM(vm, {deviceId: 'x', manifest: {}, blocks: {}, baseUrl: '', packs})).toBe(true);
        expect(entry.packIds).toEqual(['a', 'b']);
        expect(vm.addBlockPack).toHaveBeenCalledTimes(2);
        expect(vm.addBlockPack.mock.calls[0][2]).toMatchObject({source: 'board'});
        expect(unregisterBoardPacks(vm, 'x')).toBe(2);
        expect(registered.size).toBe(0);
        expect(unregisterBoardPacks({runtime: {boards: {get: () => null}}}, 'y')).toBe(0);
    });
    test('the pack library hides the bundled packs for a board in replace mode and keeps board packs non-removable', () => {
        const boardPack = {id: 'vendor-servo', pack: {id: 'vendor-servo', name: 'Servo', boards: ['*']}, source: 'board', icon: null, url: 'u'};
        const vm = mode => ({
            runtime: {
                getDevice: () => ({deviceId: 'vendorboard', type: 'vendorboard'}),
                analysisRealDeviceId: id => id,
                boards: {get: () => ({id: 'vendor-board', manifest: {features: [], packs: {index: 'x', mode}}})},
                packs: {list: () => [boardPack], has: () => true, get: () => boardPack}
            }
        });
        const replaced = buildPackCatalogue(vm('replace'));
        expect(replaced.map(c => [c.id, c.source, c.removable])).toEqual([['vendor-servo', 'board', false]]);
        const complemented = buildPackCatalogue(vm('complement'));
        expect(complemented.some(c => c.source === 'bundled')).toBe(true);
        expect(complemented.find(c => c.id === 'vendor-servo').removable).toBe(false);
    });
});

describe('the startup board', () => {
    test('selectBoard loads the device like the library and reports the id; addBoardFromAddress wires it up', async () => {
        const selected = [];
        const manager = {isDeviceLoaded: () => false, loadDeviceURL: jest.fn(() => Promise.resolve())};
        const vm = {extensionManager: manager, installDeviceExtensions: jest.fn(), runtime: {boards: {has: () => false, list: () => []}}};
        await selectBoard(vm, {deviceId: 'd', deviceExtensions: ['ext']}, id => selected.push(id));
        expect(manager.loadDeviceURL).toHaveBeenCalled();
        expect(vm.installDeviceExtensions).toHaveBeenCalledWith(['ext']);
        expect(selected).toEqual(['d']);
        await selectBoard(vm, null, id => selected.push(id));
        expect(selected).toEqual(['d']);
        expect(await addBoardFromAddress(vm, jest.fn(), jest.fn(), {location: {href: 'https://e.test/', search: ''}, history: {replaceState: jest.fn()}})).toBeNull();
    });
});
