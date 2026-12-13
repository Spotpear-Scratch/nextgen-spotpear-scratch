/**
 * The name menus of the Sprites and Sound categories (TODO 27): `project:sprites`, `project:costumes`,
 * `project:backdrops` and `project:sounds` menus list what the project holds when the dropdown opens. The values
 * are the names, as the generated Python quotes them (`sprite_create('Cat', 'walk')`); a variable dropped on the
 * menu shadow replaces it. A dropdown cannot be empty, so a project without the kind offers the placeholder of
 * `@spotpear/boards` (`(no sprites)`, value ''), which the board reports at run time.
 */
const {projectPlaceholder} = require('@spotpear/boards');

/**
 * Unique names in order of first appearance, as menu items; the placeholder when there are none.
 * @param {Array.<string>} names - the names, possibly repeated
 * @param {string} kind - `sprites`, `costumes` or `sounds` (for the placeholder)
 * @returns {Array.<{text: string, value: string}>} the items
 */
const items = (names, kind) => {
    const unique = [];
    names.forEach(name => {
        if (typeof name === 'string' && name !== '' && !unique.includes(name)) unique.push(name);
    });
    return unique.length ? unique.map(name => ({text: name, value: name})) : [projectPlaceholder(kind)];
};

/**
 * The project's sprites: every original, non-stage target with a sprite.
 * @param {Runtime} runtime - the runtime
 * @returns {Array.<object>} the targets
 */
const spriteTargets = runtime => (runtime.targets || []).filter(
    target => target && target.isOriginal && !target.isStage && target.sprite);

/**
 * The targets whose assets a menu lists: the editing target first (its own costumes and sounds are the likely
 * choice), then the other sprites, then the stage.
 * @param {Runtime} runtime - the runtime
 * @param {?string} editingTargetId - the target being edited (the extension manager passes it)
 * @returns {Array.<object>} the targets
 */
const targetsInMenuOrder = (runtime, editingTargetId) => {
    const all = (runtime.targets || []).filter(target => target && target.isOriginal && target.sprite);
    const editing = all.find(target => target.id === editingTargetId) || null;
    const sprites = all.filter(target => !target.isStage && target !== editing);
    const stage = all.filter(target => target.isStage && target !== editing);
    return (editing ? [editing] : []).concat(sprites, stage);
};

/**
 * `project:sprites`: the names of the project's sprites.
 * @param {Runtime} runtime - the runtime
 * @returns {Array.<{text: string, value: string}>} the items
 */
const projectSprites = runtime => items(spriteTargets(runtime).map(target => target.sprite.name), 'sprites');

/**
 * `project:costumes`: the costume names of every sprite, the editing sprite's first (a sprite's costumes on the
 * board are those of the project sprite with the same name, `docs/design-sprites-and-sound.md`).
 * @param {Runtime} runtime - the runtime
 * @param {?string} editingTargetId - the target being edited
 * @returns {Array.<{text: string, value: string}>} the items
 */
const projectCostumes = (runtime, editingTargetId) => items(
    targetsInMenuOrder(runtime, editingTargetId)
        .filter(target => !target.isStage)
        .flatMap(target => (target.sprite.costumes || []).map(costume => costume.name)),
    'costumes'
);

/**
 * `project:backdrops`: the stage's costume names (the backdrops the upload converts to the display's size,
 * `docs/design-sprites-and-sound.md` decisions 9-13).
 * @param {Runtime} runtime - the runtime
 * @returns {Array.<{text: string, value: string}>} the items
 */
const projectBackdrops = runtime => items(
    (runtime.targets || [])
        .filter(target => target && target.isOriginal && target.isStage && target.sprite)
        .flatMap(target => (target.sprite.costumes || []).map(costume => costume.name)),
    'backdrops'
);

/**
 * `project:sounds`: the sound names of every sprite and of the stage, the editing target's first (the upload
 * bundles the sounds a program names, wherever they live: `scratch-gui/src/lib/sound-bundles.js`).
 * @param {Runtime} runtime - the runtime
 * @param {?string} editingTargetId - the target being edited
 * @returns {Array.<{text: string, value: string}>} the items
 */
const projectSounds = (runtime, editingTargetId) => items(
    targetsInMenuOrder(runtime, editingTargetId)
        .flatMap(target => (target.sprite.sounds || []).map(sound => sound.name)),
    'sounds'
);

module.exports = {projectSprites, projectCostumes, projectSounds, projectBackdrops};
