/**
 * OpenBlock / SpotPear: costumes and backdrops for a one-colour panel (`display.monochrome` in the board manifest,
 * the AI Dog's OLED). Floyd-Steinberg error diffusion on the pixels' luminance turns an RGBA image into black
 * and white, so shading and photographs keep their shape on a panel whose pixels are only on or off; the
 * firmware then lights every pixel that is white. Transparency is kept as it is (alpha below half becomes fully
 * transparent, the rest opaque) and takes no part in the error diffusion, so a costume's outline stays sharp:
 * a pixel's error goes to its opaque neighbours only.
 */

/**
 * Rec. 601 luma: the weights the eye gives red, green and blue.
 * @param {number} r - red, 0-255.
 * @param {number} g - green, 0-255.
 * @param {number} b - blue, 0-255.
 * @returns {number} the luminance, 0-255.
 */
const luminance = (r, g, b) => (0.299 * r) + (0.587 * g) + (0.114 * b);

/**
 * Dither an RGBA image to black and white.
 * @param {{width: number, height: number, data: Uint8ClampedArray}} raster - RGBA pixels.
 * @returns {{width: number, height: number, data: Uint8ClampedArray}} a new image, every opaque pixel black or
 * white, every other one transparent black.
 */
const ditherMonochrome = raster => {
    const {width, height, data} = raster;
    const out = new Uint8ClampedArray(width * height * 4);
    const level = new Float32Array(width * height);
    const opaque = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
        opaque[i] = data[(i * 4) + 3] >= 128 ? 1 : 0;
        level[i] = luminance(data[i * 4], data[(i * 4) + 1], data[(i * 4) + 2]);
    }
    // Floyd-Steinberg's neighbours and weights (sixteenths): right, below left, below, below right.
    const NEIGHBOURS = [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]];
    const inside = (x, y) => x >= 0 && x < width && y < height && opaque[(y * width) + x] === 1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = (y * width) + x;
            if (!opaque[i]) continue;
            const value = level[i] >= 128 ? 255 : 0;
            out.set([value, value, value, 255], i * 4);
            // The error goes to the opaque neighbours only, their weights scaled up to the whole, so a thin
            // stroke next to transparency keeps its brightness instead of losing the error to the outside.
            let total = 0;
            for (const [dx, dy, weight] of NEIGHBOURS) if (inside(x + dx, y + dy)) total += weight;
            if (!total) continue;
            const error = (level[i] - value) / total;
            for (const [dx, dy, weight] of NEIGHBOURS) {
                if (inside(x + dx, y + dy)) level[((y + dy) * width) + x + dx] += error * weight;
            }
        }
    }
    return {width, height, data: out};
};

export {ditherMonochrome, luminance};
