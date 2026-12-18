/**
 * Sprite costumes for the board (docs/design-sprites-and-sound.md): every costume of every sprite in the
 * project is rasterised at a size that fits the board's sprite box, padded so its rotation centre is the
 * bitmap's centre, and encoded as an LVGL indexed image (device-link `encodeLvglIndexed`, 4-bit palette or
 * 8-bit when a costume has more than 15 colours, entry 0 transparent). The stage's backdrops travel in one
 * more bundle (`backdrops: true`), each scaled to cover the board's display, centred and cropped (decisions
 * 9-13). The bundles are parked on `vm.runtime.spotpearSpriteBundles`; the VM's device attaches them to an
 * upload whose program creates a sprite or paints a backdrop, and the serial socket writes only the files
 * the board does not have yet.
 */
import {encodeLvglIndexed, padToPivot} from '@spotpear/device-link';
import {getDeviceDisplay, getDeviceSprites} from './device-files';
import {ditherMonochrome} from './dither';
import getCostumeUrl from './get-costume-url';

const loadImage = url => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`could not load ${url}`));
    image.src = url;
});

/**
 * Rasterise a costume for a sprite: scaled down to fit the box (never up), then padded so the costume's
 * rotation centre is the centre of the bitmap.
 * @param {object} storage - `vm.runtime.storage`.
 * @param {object} costume - the costume (`asset`, `bitmapResolution`, `rotationCenterX/Y`, `size`).
 * @param {{width: number, height: number}} box - the sprite box of the board.
 * @param {function} [drawImage] - test hook: `(costume, width, height) => Uint8ClampedArray` RGBA pixels.
 * @returns {Promise<{width: number, height: number, data: Uint8ClampedArray}>} centred RGBA pixels.
 */
/**
 * Load a costume's image and measure it.
 * @param {object} storage - `vm.runtime.storage`.
 * @param {object} costume - the costume.
 * @param {{width: number, height: number}} fallback - the size assumed when the image cannot be measured.
 * @param {function} [drawImage] - test hook; when given nothing is loaded.
 * @returns {Promise<{image: ?Image, naturalWidth: number, naturalHeight: number, resolution: number}>} the image.
 */
const loadCostume = async (storage, costume, fallback, drawImage) => {
    const resolution = costume.bitmapResolution || 1;
    let naturalWidth = 0;
    let naturalHeight = 0;
    let image = null;
    if (!drawImage) {
        image = await loadImage(getCostumeUrl(storage, costume.asset));
        naturalWidth = image.naturalWidth || image.width || 0;
        naturalHeight = image.naturalHeight || image.height || 0;
    }
    if (!(naturalWidth > 0 && naturalHeight > 0)) {
        naturalWidth = (costume.size && costume.size[0] * resolution) || fallback.width;
        naturalHeight = (costume.size && costume.size[1] * resolution) || fallback.height;
    }
    return {image, naturalWidth, naturalHeight, resolution};
};

/**
 * Draw a costume's image at a size.
 * @param {?Image} image - the loaded image (null with the test hook).
 * @param {object} costume - the costume (for the test hook).
 * @param {number} width - target width.
 * @param {number} height - target height.
 * @param {function} [drawImage] - test hook: `(costume, width, height) => Uint8ClampedArray` RGBA pixels.
 * @returns {Uint8ClampedArray} RGBA pixels, width x height.
 */
const drawCostume = (image, costume, width, height, drawImage) => {
    if (drawImage) return drawImage(costume, width, height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
};

const rasterizeCostumeForSprite = async (storage, costume, box, drawImage = null) => {
    const {image, naturalWidth, naturalHeight, resolution} = await loadCostume(storage, costume, box, drawImage);
    const scale = Math.min(1, box.width / naturalWidth, box.height / naturalHeight);
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));
    const data = drawCostume(image, costume, width, height, drawImage);
    // Rotation centres are in costume units (bitmaps: natural pixels / resolution); scale them with the image.
    const pivotX = (costume.rotationCenterX || 0) * resolution * scale;
    const pivotY = (costume.rotationCenterY || 0) * resolution * scale;
    return padToPivot({width, height, data}, pivotX, pivotY);
};

/**
 * The centre `width` x `height` window of an RGBA image (a cover-scaled backdrop cropped to the display).
 * @param {{width: number, height: number, data: Uint8ClampedArray}} image - the source.
 * @param {number} width - the window's width (at most the image's).
 * @param {number} height - the window's height (at most the image's).
 * @returns {{width: number, height: number, data: Uint8ClampedArray}} the window.
 */
const cropCentre = (image, width, height) => {
    if (image.width === width && image.height === height) return image;
    const left = Math.floor((image.width - width) / 2);
    const top = Math.floor((image.height - height) / 2);
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        const src = (((top + y) * image.width) + left) * 4;
        data.set(image.data.subarray(src, src + (width * 4)), y * width * 4);
    }
    return {width, height, data};
};

/**
 * Rasterise a backdrop for the display: scaled (up or down) so it covers the whole display with its aspect
 * kept, centred, cropped to the display (design decision 10).
 * @param {object} storage - `vm.runtime.storage`.
 * @param {object} costume - the stage costume.
 * @param {{width: number, height: number}} display - the board's display size.
 * @param {function} [drawImage] - test hook, see `rasterizeCostumeForSprite`.
 * @returns {Promise<{width: number, height: number, data: Uint8ClampedArray}>} RGBA pixels, display-sized.
 */
const rasterizeBackdrop = async (storage, costume, display, drawImage = null) => {
    const {image, naturalWidth, naturalHeight} = await loadCostume(storage, costume, display, drawImage);
    const scale = Math.max(display.width / naturalWidth, display.height / naturalHeight);
    const width = Math.max(display.width, Math.round(naturalWidth * scale));
    const height = Math.max(display.height, Math.round(naturalHeight * scale));
    const data = drawCostume(image, costume, width, height, drawImage);
    return cropCentre({width, height, data}, display.width, display.height);
};

const bytesToBase64 = bytes => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
};

/**
 * Convert the project's sprites (every non-stage target) to bundles for the upload config, and the stage's
 * backdrops to one more bundle (`backdrops: true`, last) when `settings.display` is given.
 * @param {VM} vm - the VM.
 * @param {object} settings - the board's sprite settings (`box`, `swapGB`, `monochrome`, see `getDeviceSprites`)
 * and its display size (`display: {width, height}`).
 * @param {function} [drawImage] - test hook, see `rasterizeCostumeForSprite`.
 * @returns {Promise<Array.<{name: string, backdrops: boolean, costumes: Array.<object>}>>} bundles with base64
 * file bytes (`name`, `bytes`, `width`, `height`, `bits` per costume), sprites and costumes in project order.
 */
const spriteBundlesForProject = async (vm, settings, drawImage = null) => {
    const bundles = [];
    const encode = (name, raster) => {
        // a one-colour panel (`display.monochrome`): dithered to black and white before the palette is built
        const pixels = settings.monochrome ? ditherMonochrome(raster) : raster;
        const encoded = encodeLvglIndexed(pixels, {swapGB: settings.swapGB});
        return {
            name,
            bytes: bytesToBase64(encoded.bytes),
            width: encoded.width,
            height: encoded.height,
            bits: encoded.bits
        };
    };
    let stage = null;
    for (const target of vm.runtime.targets) {
        if (!target.isOriginal) continue;
        if (target.isStage) {
            stage = target;
            continue;
        }
        const costumes = [];
        for (const costume of target.getCostumes()) {
            costumes.push(encode(costume.name,
                await rasterizeCostumeForSprite(vm.runtime.storage, costume, settings.box, drawImage)));
        }
        bundles.push({name: target.getName(), backdrops: false, costumes});
    }
    if (stage && settings.display) {
        const costumes = [];
        for (const costume of stage.getCostumes()) {
            costumes.push(encode(costume.name,
                await rasterizeBackdrop(vm.runtime.storage, costume, settings.display, drawImage)));
        }
        if (costumes.length) bundles.push({name: 'backdrops', backdrops: true, costumes});
    }
    return bundles;
};

/**
 * Prepare the sprite bundles for the next upload and park them on the runtime. Never throws: a costume that
 * cannot be converted is reported to the console and the upload goes on without sprites.
 * @param {VM} vm - the VM.
 * @param {string} deviceId - the device id.
 * @returns {Promise<Array>} the bundles.
 */
const prepareSpriteBundles = async (vm, deviceId) => {
    let bundles = [];
    try {
        const settings = Object.assign({}, getDeviceSprites(vm, deviceId),
            {display: getDeviceDisplay(vm, deviceId)});
        bundles = await spriteBundlesForProject(vm, settings);
    } catch (error) {
        console.warn(`SpotPear sprites: ${error.message}`); // eslint-disable-line no-console
    }
    vm.runtime.spotpearSpriteBundles = bundles;
    return bundles;
};

export {
    bytesToBase64,
    cropCentre,
    prepareSpriteBundles,
    rasterizeBackdrop,
    rasterizeCostumeForSprite,
    spriteBundlesForProject
};
