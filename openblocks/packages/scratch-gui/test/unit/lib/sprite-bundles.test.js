// device-link's bundle expects the browser's TextEncoder/TextDecoder; jsdom does not provide them.
const {TextEncoder, TextDecoder} = require('util');
global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;
const {spriteBundlesForProject, rasterizeCostumeForSprite, rasterizeBackdrop, cropCentre, bytesToBase64} = require('../../../src/lib/sprite-bundles');
const {decodeLvglIndexed} = require('@spotpear/device-link');

const solid = (r, g, b) => (costume, width, height) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set([r, g, b, 255], i * 4);
    return data;
};

const fakeVm = targets => ({runtime: {storage: {}, targets}});
const target = (name, costumes, isStage = false) => ({
    isStage, isOriginal: true, getName: () => name, getCostumes: () => costumes
});

describe('rasterizeCostumeForSprite', () => {
    test('scales down into the box, never up, and centres the rotation centre', async () => {
        const costume = {name: 'c', size: [200, 100], rotationCenterX: 0, rotationCenterY: 0, bitmapResolution: 1};
        const raster = await rasterizeCostumeForSprite({}, costume, {width: 64, height: 64}, solid(255, 0, 0));
        // 200x100 fits 64 wide -> 64x32; pivot (0,0) doubles both -> 128x64
        expect([raster.width, raster.height]).toEqual([128, 64]);
        const small = {name: 's', size: [10, 10], rotationCenterX: 5, rotationCenterY: 5, bitmapResolution: 1};
        const kept = await rasterizeCostumeForSprite({}, small, {width: 64, height: 64}, solid(0, 0, 0));
        expect([kept.width, kept.height]).toEqual([10, 10]);
    });
    test('bitmap costumes count their rotation centre in costume units', async () => {
        const costume = {name: 'b', size: [40, 40], rotationCenterX: 20, rotationCenterY: 20, bitmapResolution: 2};
        const raster = await rasterizeCostumeForSprite({}, costume, {width: 64, height: 64}, solid(0, 0, 0));
        expect([raster.width, raster.height]).toEqual([64, 64]); // 80x80 natural -> 64x64, pivot at the centre
    });
});

describe('rasterizeBackdrop', () => {
    // Half the column index in the red channel, half the row index in green (both under 256): the crop is
    // checked by pixel.
    const gradient = (costume, width, height) => {
        const data = new Uint8ClampedArray(width * height * 4);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) data.set([x >> 1, y >> 1, 0, 255], ((y * width) + x) * 4);
        }
        return data;
    };
    const pixel = (raster, x, y) => Array.from(raster.data.subarray(((y * raster.width) + x) * 4, (((y * raster.width) + x) * 4) + 4));
    test('covers the display with the aspect kept, centred and cropped (a 4:3 backdrop on a square panel)', async () => {
        const costume = {name: 'sky', size: [480, 360], rotationCenterX: 240, rotationCenterY: 180, bitmapResolution: 1};
        const raster = await rasterizeBackdrop({}, costume, {width: 240, height: 240}, gradient);
        expect([raster.width, raster.height]).toEqual([240, 240]);
        // scaled to 320x240 (the height rules), the crop starts 40 columns in
        expect(pixel(raster, 0, 0)).toEqual([20, 0, 0, 255]);
        expect(pixel(raster, 239, 239)).toEqual([139, 119, 0, 255]);
    });
    test('scales a small backdrop up to the display', async () => {
        const costume = {name: 'dot', size: [10, 20], rotationCenterX: 5, rotationCenterY: 10, bitmapResolution: 1};
        const raster = await rasterizeBackdrop({}, costume, {width: 128, height: 128}, gradient);
        expect([raster.width, raster.height]).toEqual([128, 128]);
        // scaled to 128x256 (the width rules), the crop starts 64 rows down
        expect(pixel(raster, 0, 0)).toEqual([0, 32, 0, 255]);
    });
    test('cropCentre returns the image itself when nothing is cut', () => {
        const image = {width: 2, height: 2, data: new Uint8ClampedArray(16)};
        expect(cropCentre(image, 2, 2)).toBe(image);
    });
});

describe('spriteBundlesForProject', () => {
    test('one bundle per sprite (not the stage), costumes in order, encoded as indexed LVGL images', async () => {
        const vm = fakeVm([
            target('Stage', [{name: 'backdrop1', size: [480, 360], rotationCenterX: 240, rotationCenterY: 180}], true),
            target('Cat', [
                {name: 'walk', size: [20, 10], rotationCenterX: 10, rotationCenterY: 5},
                {name: 'sit', size: [8, 8], rotationCenterX: 4, rotationCenterY: 4}
            ])
        ]);
        const bundles = await spriteBundlesForProject(vm, {box: {width: 64, height: 64}, swapGB: true}, solid(255, 200, 0));
        expect(bundles.map(b => [b.name, b.backdrops])).toEqual([['Cat', false]]);
        expect(bundles[0].costumes.map(c => [c.name, c.width, c.height, c.bits])).toEqual([['walk', 20, 10, 4], ['sit', 8, 8, 4]]);
        const bytes = Uint8Array.from(atob(bundles[0].costumes[0].bytes), ch => ch.charCodeAt(0));
        const decoded = decodeLvglIndexed(bytes);
        expect(decoded.palette[1]).toEqual([248, 0, 200, 255]); // green and blue exchanged for the panel
        expect(Array.from(decoded.indices).every(i => i === 1)).toBe(true);
    });
    test('with a display size the stage\'s backdrops come last, in one bundle flagged backdrops', async () => {
        const vm = fakeVm([
            target('Stage', [
                {name: 'backdrop1', size: [480, 360], rotationCenterX: 240, rotationCenterY: 180},
                {name: 'night', size: [480, 360], rotationCenterX: 240, rotationCenterY: 180}
            ], true),
            target('Cat', [{name: 'walk', size: [20, 10], rotationCenterX: 10, rotationCenterY: 5}])
        ]);
        const settings = {box: {width: 64, height: 64}, swapGB: false, display: {width: 128, height: 128}};
        const bundles = await spriteBundlesForProject(vm, settings, solid(0, 0, 255));
        expect(bundles.map(b => [b.name, b.backdrops])).toEqual([['Cat', false], ['backdrops', true]]);
        expect(bundles[1].costumes.map(c => [c.name, c.width, c.height])).toEqual([['backdrop1', 128, 128], ['night', 128, 128]]);
        const noStage = await spriteBundlesForProject(fakeVm([target('Cat', [])]), settings, solid(0, 0, 0));
        expect(noStage.map(b => b.name)).toEqual(['Cat']);
    });
    test('bytesToBase64 round-trips', () => {
        const bytes = new Uint8Array([0, 1, 2, 250, 255]);
        expect(Uint8Array.from(atob(bytesToBase64(bytes)), ch => ch.charCodeAt(0))).toEqual(bytes);
    });
});
