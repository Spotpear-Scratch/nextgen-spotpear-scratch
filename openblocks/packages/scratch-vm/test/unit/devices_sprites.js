const test = require('tap').test;
const {programUsesSprites, programUsesBackdrops, spriteBundlesForProgram} = require('../../src/devices/sprites');

const cat = {name: 'Cat', backdrops: false, costumes: [{name: 'walk', bytes: 'AAA='}]};
const backdrops = {name: 'backdrops', backdrops: true, costumes: [{name: 'sky', bytes: 'AAA='}]};
const runtime = {spotpearSpriteBundles: [cat, backdrops]};

test('programUsesSprites / programUsesBackdrops look for the calls', t => {
    t.equal(programUsesSprites("sprite_create('Cat')\n"), true);
    t.equal(programUsesSprites("switch_backdrop('sky')\n"), false);
    t.equal(programUsesBackdrops("switch_backdrop('sky')\n"), true);
    t.equal(programUsesBackdrops('next_backdrop()\n'), true);
    t.equal(programUsesBackdrops("sprite_create('Cat')\nprint(backdrop_name())\n"), false,
        'reading the name needs no file');
    t.equal(programUsesBackdrops(null), false);
    t.end();
});

test('spriteBundlesForProgram: the sprites when a sprite is created, the backdrops when one is painted', t => {
    t.same(spriteBundlesForProgram(runtime, "sprite_create('Cat')\n"), [cat]);
    t.same(spriteBundlesForProgram(runtime, 'next_backdrop()\n'), [backdrops]);
    t.same(spriteBundlesForProgram(runtime, "sprite_create('Cat')\nswitch_backdrop(1)\n"), [cat, backdrops]);
    t.same(spriteBundlesForProgram(runtime, 'print(1)\n'), []);
    t.same(spriteBundlesForProgram({}, "sprite_create('Cat')\n"), [], 'nothing prepared');
    t.end();
});
