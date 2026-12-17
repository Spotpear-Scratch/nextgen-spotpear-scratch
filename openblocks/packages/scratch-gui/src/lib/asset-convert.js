/**
 * Browser-side conversion of project costumes and sounds into the board's asset formats (SpotPear goal 5).
 *
 * - A costume (SVG or bitmap) is rasterised through a canvas: the costume's data URI is loaded into an
 *   `Image`, drawn into a canvas of the size that fits the board's display box (aspect ratio kept), and the
 *   RGBA pixels go to device-link's pure `encodeLvglRgb565()`, which resizes nothing further and writes the
 *   LVGL v9 `lv_image_header_t` (12 bytes: magic 0x19, cf 0x12 RGB565, flags, w, h, stride, reserved)
 *   followed by little-endian RGB565 rows. Transparent pixels are blended over black.
 * - A sound is taken from the VM's decoded `AudioBuffer` (the sprite's sound bank) and goes to
 *   `encodeWav()`: mixed to mono, resampled with linear interpolation to 16 kHz, 16-bit PCM WAV.
 *
 * Everything that needs a DOM (Image, canvas) lives here; the codecs are in `@spotpear/device-link`
 * (`src/convert/rgb565.ts`, `src/convert/wav.ts`) where they are tested under Node with known vectors.
 *
 * The result of both converters is `{entry, bytes, previewUrl, ...}`: `entry` is the store index entry
 * without the fields the board computes (`file`, `bytes`, `md5`), `bytes` the file to upload.
 */
import {encodeLvglRgb565, encodeWav, fitInBox} from '@spotpear/device-link';
import {ditherMonochrome} from './dither';
import getCostumeUrl from './get-costume-url';

/** Sound assets are stored at this rate (the boards' I2S output rate for speech and effects). */
const SOUND_SAMPLE_RATE = 16000;

const loadImage = url => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The costume image could not be decoded'));
    image.src = url;
});

/**
 * Every costume and sound of the project, for the "Add from project" picker.
 * @param {VM} vm - the VM.
 * @returns {Array<{id: string, kind: string, name: string, targetName: string, target: object, index: number,
 * costume: ?object, sound: ?object}>} one item per costume and sound, sprites first.
 */
const listProjectAssets = vm => {
    const items = [];
    const targets = (vm && vm.runtime && vm.runtime.targets) || [];
    const originals = targets.filter(target => target.isOriginal !== false && target.sprite);
    // Sprites first, the stage last.
    originals.sort((a, b) => (a.isStage ? 1 : 0) - (b.isStage ? 1 : 0));
    for (const target of originals) {
        const targetName = target.getName ? target.getName() : target.sprite.name;
        (target.sprite.costumes || []).forEach((costume, index) => {
            items.push({
                id: `${target.id}:costume:${index}`,
                kind: 'image',
                name: costume.name,
                targetName,
                target,
                index,
                costume,
                sound: null
            });
        });
        (target.sprite.sounds || []).forEach((sound, index) => {
            items.push({
                id: `${target.id}:sound:${index}`,
                kind: 'sound',
                name: sound.name,
                targetName,
                target,
                index,
                costume: null,
                sound
            });
        });
    }
    return items;
};

/**
 * Draw a costume into a canvas that fits the display box.
 * @param {object} storage - `vm.runtime.storage`.
 * @param {object} costume - the costume (`asset`, `name`, `size`, `bitmapResolution`).
 * @param {{width: number, height: number}} box - the display size.
 * @param {boolean} [monochrome] - dither to black and white (a one-colour panel, `display.monochrome`).
 * @returns {Promise<{width: number, height: number, data: Uint8ClampedArray, previewUrl: string}>} RGBA pixels
 * of the fitted size and a PNG data URL for the preview.
 */
const rasterizeCostume = async (storage, costume, box, monochrome = false) => {
    const url = getCostumeUrl(storage, costume.asset);
    const image = await loadImage(url);
    const resolution = costume.bitmapResolution || 1;
    let width = image.naturalWidth || image.width || 0;
    let height = image.naturalHeight || image.height || 0;
    if (!(width > 0 && height > 0)) {
        // An SVG without intrinsic size: fall back to the size the renderer measured.
        width = (costume.size && costume.size[0] * resolution) || box.width;
        height = (costume.size && costume.size[1] * resolution) || box.height;
    }
    const size = fitInBox(width, height, box.width, box.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, size.width, size.height);
    context.drawImage(image, 0, 0, size.width, size.height);
    const pixels = context.getImageData(0, 0, size.width, size.height);
    if (monochrome) {
        // a one-colour panel: the file and its preview are the dithered black and white image
        pixels.data.set(ditherMonochrome({width: size.width, height: size.height, data: pixels.data}).data);
        context.putImageData(pixels, 0, 0);
    }
    return {
        width: size.width,
        height: size.height,
        data: pixels.data,
        previewUrl: canvas.toDataURL('image/png')
    };
};

/**
 * Convert a costume to an LVGL RGB565 binary image sized to the display.
 * @param {VM} vm - the VM (for its storage).
 * @param {object} costume - the costume.
 * @param {{width: number, height: number}} box - the display size.
 * @param {boolean} [monochrome] - dither to black and white first (a one-colour panel).
 * @returns {Promise<{entry: object, bytes: Uint8Array, previewUrl: string, width: number, height: number}>}
 * the store entry (without file / bytes / md5), the file and a preview.
 */
const convertCostume = async (vm, costume, box, monochrome = false) => {
    const raster = await rasterizeCostume(vm.runtime.storage, costume, box, monochrome);
    const image = encodeLvglRgb565({width: raster.width, height: raster.height, data: raster.data});
    return {
        entry: {
            name: costume.name,
            kind: 'image',
            format: 'rgb565',
            width: image.width,
            height: image.height,
            source: {
                scratchAssetId: costume.assetId || (costume.asset && costume.asset.assetId),
                md5ext: costume.md5
            }
        },
        bytes: image.bytes,
        previewUrl: raster.previewUrl,
        width: image.width,
        height: image.height
    };
};

/**
 * The decoded audio of a sound, from its sprite's sound bank.
 * @param {object} target - the sprite or stage owning the sound.
 * @param {object} sound - the sound (`soundId`).
 * @returns {?AudioBuffer} the buffer, or null when the audio engine has not decoded it.
 */
const getSoundBuffer = (target, sound) => {
    const bank = target && target.sprite && target.sprite.soundBank;
    if (!bank || !sound || !sound.soundId) return null;
    try {
        const player = bank.getSoundPlayer(sound.soundId);
        return (player && player.buffer) || null;
    } catch (e) {
        return null;
    }
};

/**
 * Convert a sound to a 16 kHz 16-bit mono WAV.
 * @param {object} target - the sprite or stage owning the sound.
 * @param {object} sound - the sound.
 * @returns {Promise<{entry: object, bytes: Uint8Array, previewUrl: null, seconds: number}>} the store entry,
 * the file and its length.
 */
const convertSound = (target, sound) => {
    const buffer = getSoundBuffer(target, sound);
    if (!buffer) {
        return Promise.reject(new Error('The sound has not been decoded yet; play it once and try again'));
    }
    const channels = [];
    for (let i = 0; i < buffer.numberOfChannels; i++) channels.push(buffer.getChannelData(i));
    const bytes = encodeWav({channels, sampleRate: buffer.sampleRate}, {sampleRate: SOUND_SAMPLE_RATE, channels: 1});
    return Promise.resolve({
        entry: {
            name: sound.name,
            kind: 'sound',
            format: 'wav',
            source: {
                scratchAssetId: sound.assetId || (sound.asset && sound.asset.assetId),
                md5ext: sound.md5
            }
        },
        bytes,
        previewUrl: null,
        seconds: buffer.duration
    });
};

/**
 * Convert one picker item.
 * @param {VM} vm - the VM.
 * @param {object} item - from `listProjectAssets`.
 * @param {{width: number, height: number}} box - the display size for costumes.
 * @param {boolean} [monochrome] - the board's panel shows one colour (`display.monochrome`): costumes are dithered.
 * @returns {Promise<object>} see `convertCostume` / `convertSound`.
 */
const convertProjectAsset = (vm, item, box, monochrome = false) => (
    item.kind === 'image' ? convertCostume(vm, item.costume, box, monochrome) : convertSound(item.target, item.sound)
);

export {
    SOUND_SAMPLE_RATE,
    listProjectAssets,
    rasterizeCostume,
    convertCostume,
    convertSound,
    convertProjectAsset
};
