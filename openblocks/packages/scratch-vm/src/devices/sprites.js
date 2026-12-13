/**
 * Sprite costumes that travel with a program (SpotPear sprites, docs/design-sprites-and-sound.md).
 *
 * The GUI converts the project's sprites to LVGL indexed images before an upload (it needs a canvas, so the
 * VM never does the rasterising) and parks the bundles on `runtime.spotpearSpriteBundles`; a program that
 * creates a sprite takes them along in the upload config, where the serial socket writes them to
 * /assets/sprites/ through device-link's `uploadSprites`, skipping costumes the board already has.
 */

/**
 * Whether a generated program uses sprites at all.
 * @param {string} code - the program.
 * @returns {boolean} true when it calls `sprite_create`.
 */
const programUsesSprites = code => /\bsprite_create\(/.test(code || '');

/**
 * Whether a generated program paints a backdrop (docs/design-sprites-and-sound.md decisions 9-13).
 * @param {string} code - the program.
 * @returns {boolean} true when it calls `switch_backdrop` or `next_backdrop`.
 */
const programUsesBackdrops = code => /\b(?:switch|next)_backdrop\(/.test(code || '');

/**
 * The bundles to upload with a program: the GUI's prepared sprite bundles when the program creates a sprite,
 * its backdrop bundle (`backdrops: true`) when the program paints a backdrop, nothing otherwise (so a program
 * without either never waits for image files).
 * @param {Runtime} runtime - the runtime (`spotpearSpriteBundles` set by the GUI).
 * @param {string} code - the program.
 * @returns {Array.<{name: string, backdrops: boolean, costumes: Array.<{name: string, bytes: string}>}>} bundles
 * with base64 bytes.
 */
const spriteBundlesForProgram = (runtime, code) => {
    const bundles = runtime && runtime.spotpearSpriteBundles;
    if (!Array.isArray(bundles)) return [];
    const sprites = programUsesSprites(code);
    const backdrops = programUsesBackdrops(code);
    return bundles.filter(bundle => (bundle.backdrops ? backdrops : sprites));
};

module.exports = {programUsesSprites, programUsesBackdrops, spriteBundlesForProgram};
