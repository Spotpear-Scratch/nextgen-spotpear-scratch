/**
 * OpenBlock / SpotPear: a board added from a URL brings the steps that upgrade projects saved with older
 * versions of its blocks (`manifest.upgrades`, docs/design-project-upgrades.md): the loader fetches the file
 * relative to the manifest and the VM registration receives it.
 */
const {TextEncoder, TextDecoder} = require('util');
global.TextEncoder = global.TextEncoder || TextEncoder;
global.TextDecoder = global.TextDecoder || TextDecoder;
const {getBundledBoard} = require('@spotpear/boards');
const {fetchBoardFromUrl, registerBoardInVM} = require('../../../src/lib/boards/board-loader');

const c3 = getBundledBoard('spotpear-c3-minitv-144');

/**
 * A fetch serving one board folder at https://v.test/board/.
 * @param {object} files - path under the folder -> JSON body or SVG text
 * @returns {Function} the fetch mock, which records the URLs asked for in `.seen`
 */
const serve = files => {
    const seen = [];
    const fetchMock = jest.fn(url => {
        seen.push(url);
        const name = url.replace('https://v.test/board/', '');
        if (!(name in files)) return Promise.resolve({ok: false, status: 404, text: () => Promise.resolve('')});
        const body = typeof files[name] === 'string' ? files[name] : JSON.stringify(files[name]);
        return Promise.resolve({ok: true, status: 200, text: () => Promise.resolve(body)});
    });
    fetchMock.seen = seen;
    return fetchMock;
};

describe('boards from a URL and their upgrades', () => {
    const manifest = {...c3.manifest, id: 'vendor-c3', deviceId: 'vendorc3'};
    delete manifest.packs;
    delete manifest.connectionIcon;

    test('the loader fetches upgrades.json next to the manifest', async () => {
        global.fetch = serve({
            'manifest.json': manifest,
            'blocks.json': c3.blocks,
            'icon.svg': c3.icon,
            'upgrades.json': c3.upgrades
        });
        const record = await fetchBoardFromUrl('https://v.test/board/manifest.json');
        expect(global.fetch.seen).toContain('https://v.test/board/upgrades.json');
        expect(record.upgrades.steps.map(s => `${s.from}->${s.to}`)).toEqual(['0->1', '1->2']);
    });

    test('a board without "upgrades" fetches none', async () => {
        const plain = {...manifest};
        delete plain.upgrades;
        delete plain.blocksVersion;
        global.fetch = serve({'manifest.json': plain, 'blocks.json': c3.blocks, 'icon.svg': c3.icon});
        const record = await fetchBoardFromUrl('https://v.test/board/manifest.json');
        expect(record.upgrades).toBeNull();
        expect(global.fetch.seen.some(url => url.endsWith('upgrades.json'))).toBe(false);
    });

    test('registerBoardInVM hands the upgrades to the VM', () => {
        const entry = {};
        const vm = {
            runtime: {boards: {has: () => false}},
            addBoardFromManifest: jest.fn(() => entry)
        };
        registerBoardInVM(vm, {deviceId: 'x', manifest: {}, blocks: {}, baseUrl: 'b/', upgrades: c3.upgrades});
        expect(vm.addBoardFromManifest).toHaveBeenCalledWith({}, {}, 'b/', c3.upgrades);
    });
});
