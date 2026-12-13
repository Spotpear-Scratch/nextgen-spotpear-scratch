const test = require('tap').test;
const Runtime = require('../../src/engine/runtime');
const Sprite = require('../../src/sprites/sprite');
const RenderedTarget = require('../../src/sprites/rendered-target');
const {projectSprites, projectCostumes, projectSounds, projectBackdrops} = require('../../src/devices/project-menus');

/**
 * A runtime with a stage and two sprites.
 * @returns {{runtime: Runtime, stage: RenderedTarget, cat: RenderedTarget, dog: RenderedTarget}} the targets
 */
const project = () => {
    const runtime = new Runtime();
    const make = (name, costumes, sounds, isStage) => {
        const sprite = new Sprite(null, runtime);
        sprite.name = name;
        sprite.costumes = costumes.map(n => ({name: n}));
        sprite.sounds = sounds.map(n => ({name: n}));
        const target = new RenderedTarget(sprite, runtime);
        target.isStage = isStage;
        runtime.addTarget(target);
        return target;
    };
    const stage = make('Stage', ['backdrop1'], ['pop'], true);
    const cat = make('Cat', ['walk', 'sit'], ['Meow'], false);
    const dog = make('Dog', ['run', 'sit'], ['Bark', 'pop'], false);
    return {runtime, stage, cat, dog};
};

test('projectSprites: the sprites, not the stage; a placeholder without any', t => {
    const {runtime} = project();
    t.same(projectSprites(runtime), [{text: 'Cat', value: 'Cat'}, {text: 'Dog', value: 'Dog'}]);
    t.same(projectSprites(new Runtime()), [{text: '(no sprites)', value: ''}]);
    t.end();
});

test('projectCostumes: every sprite\'s costumes, the editing sprite first, unique; never the backdrops', t => {
    const {runtime, cat, dog, stage} = project();
    t.same(projectCostumes(runtime, dog.id).map(i => i.value), ['run', 'sit', 'walk']);
    t.same(projectCostumes(runtime, cat.id).map(i => i.value), ['walk', 'sit', 'run']);
    t.same(projectCostumes(runtime, stage.id).map(i => i.value), ['walk', 'sit', 'run'], 'editing the stage');
    t.same(projectCostumes(runtime, null).map(i => i.value), ['walk', 'sit', 'run'], 'no editing target');
    t.same(projectCostumes(new Runtime(), null), [{text: '(no costumes)', value: ''}]);
    t.end();
});

test('projectSounds: the sprites\' and the stage\'s sounds, the editing target first, unique', t => {
    const {runtime, cat, dog, stage} = project();
    t.same(projectSounds(runtime, cat.id).map(i => i.value), ['Meow', 'Bark', 'pop']);
    t.same(projectSounds(runtime, dog.id).map(i => i.value), ['Bark', 'pop', 'Meow']);
    t.same(projectSounds(runtime, stage.id).map(i => i.value), ['pop', 'Meow', 'Bark']);
    t.same(projectSounds(new Runtime(), null), [{text: '(no sounds)', value: ''}]);
    t.end();
});

test('projectBackdrops: the stage\'s costumes only; a placeholder without any', t => {
    const {runtime} = project();
    t.same(projectBackdrops(runtime), [{text: 'backdrop1', value: 'backdrop1'}]);
    t.same(projectBackdrops(new Runtime()), [{text: '(no backdrops)', value: ''}]);
    t.end();
});

test('clones are not listed twice', t => {
    const {runtime, cat} = project();
    const clone = cat.makeClone();
    runtime.addTarget(clone);
    t.same(projectSprites(runtime).map(i => i.value), ['Cat', 'Dog']);
    t.end();
});
