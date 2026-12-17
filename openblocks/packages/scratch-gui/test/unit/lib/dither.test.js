// device-link's bundle expects the browser's TextEncoder/TextDecoder; jsdom does not provide them.
const {TextEncoder, TextDecoder} = require('util');
global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;
const {ditherMonochrome, luminance} = require('../../../src/lib/dither');
const {spriteBundlesForProject} = require('../../../src/lib/sprite-bundles');
const {decodeLvglIndexed} = require('@spotpear/device-link');

const image = (width, height, pixel) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) data.set(pixel(x, y), ((y * width) + x) * 4);
    }
    return {width, height, data};
};
const lit = raster => {
    let count = 0;
    for (let i = 0; i < raster.width * raster.height; i++) if (raster.data[(i * 4) + 3] && raster.data[i * 4]) count++;
    return count;
};

describe('ditherMonochrome (display.monochrome)', () => {
    test('every opaque pixel becomes black or white; transparency stays, fully', () => {
        const source = image(8, 8, (x, y) => [x * 32, y * 32, 90, x < 4 ? 255 : (y < 4 ? 40 : 200)]);
        const out = ditherMonochrome(source);
        expect([out.width, out.height]).toEqual([8, 8]);
        for (let i = 0; i < 64; i++) {
            const [r, g, b, a] = out.data.subarray(i * 4, (i * 4) + 4);
            expect([0, 255]).toContain(a);
            if (a) {
                expect([0, 255]).toContain(r);
                expect([r, r]).toEqual([g, b]);
            } else {
                expect([r, g, b]).toEqual([0, 0, 0]);
            }
        }
        expect(source.data[3]).toBe(255); // the source is not touched
    });

    test('black, white and grey levels light the share of pixels their luminance says', () => {
        expect(lit(ditherMonochrome(image(16, 16, () => [0, 0, 0, 255])))).toBe(0);
        expect(lit(ditherMonochrome(image(16, 16, () => [255, 255, 255, 255])))).toBe(256);
        const half = lit(ditherMonochrome(image(16, 16, () => [128, 128, 128, 255])));
        expect(Math.abs(half - 128)).toBeLessThanOrEqual(4);
        // pure red is a dark grey to the eye (luma 76): about 30 % of its pixels light, not all and not none
        const red = lit(ditherMonochrome(image(16, 16, () => [255, 0, 0, 255])));
        expect(Math.abs(red - Math.round(256 * luminance(255, 0, 0) / 255))).toBeLessThanOrEqual(4);
    });

    test('error never leaks into transparent pixels', () => {
        // a dark grey column next to transparent ones: the transparent ones stay transparent and the column's
        // own share is kept
        const out = ditherMonochrome(image(4, 32, x => (x === 0 ? [64, 64, 64, 255] : [255, 255, 255, 0])));
        for (let y = 0; y < 32; y++) {
            for (let x = 1; x < 4; x++) expect(out.data[(((y * 4) + x) * 4) + 3]).toBe(0);
        }
        expect(lit(out)).toBeGreaterThan(4);
        expect(lit(out)).toBeLessThan(12);
    });
});

describe('sprite bundles for a monochrome board', () => {
    const fakeVm = targets => ({runtime: {storage: {}, targets}});
    const target = (name, costumes) => ({
        isStage: false, isOriginal: true, getName: () => name, getCostumes: () => costumes
    });
    const grey = (costume, width, height) => image(width, height, () => [128, 128, 128, 255]).data;
    test('costumes come out with a black and white palette only when the board says monochrome', async () => {
        const vm = fakeVm([target('Dog', [{name: 'sit', size: [16, 16], rotationCenterX: 8, rotationCenterY: 8}])]);
        const decode = bundles => decodeLvglIndexed(
            Uint8Array.from(atob(bundles[0].costumes[0].bytes), ch => ch.charCodeAt(0)));
        const box = {width: 40, height: 40};
        const mono = decode(await spriteBundlesForProject(vm, {box, swapGB: false, monochrome: true}, grey));
        const used = new Set(Array.from(mono.indices).map(i => mono.palette[i].join(',')));
        // the palette is stored as RGB565: white reads back as 248,252,248, which the firmware lights
        expect([...used].sort()).toEqual(['0,0,0,255', '248,252,248,255']);
        const colour = decode(await spriteBundlesForProject(vm, {box, swapGB: false}, grey));
        expect(new Set(Array.from(colour.indices).map(i => colour.palette[i].join(','))).size).toBe(1);
    });
});
