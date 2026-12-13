const test = require('tap').test;
const {programUsesSounds, soundNamesInProgram, soundsForProgram} = require('../../src/devices/sounds');

test('programUsesSounds: only a program that calls sound_play', t => {
    t.equal(programUsesSounds("sound_play('Meow', True)\n"), true);
    t.equal(programUsesSounds('play_tone(440, 200)\n'), false);
    t.equal(programUsesSounds(''), false);
    t.end();
});

test('soundNamesInProgram: the first argument of every call, unique, unescaped', t => {
    const code = [
        "sound_play('Meow', True)", "sound_play('Pop')", "sound_play('Meow')",
        "sound_play('it\\'s')", 'sound_play("Bark")'
    ].join('\n');
    t.same(soundNamesInProgram(code), ['Meow', 'Pop', "it's", 'Bark']);
    t.same(soundNamesInProgram('x = 1'), []);
    t.end();
});

test('soundsForProgram: the parked bundle when the program plays a sound, nothing otherwise', t => {
    const bundle = [{name: 'Meow', bytes: 'AAAA'}];
    t.same(soundsForProgram({spotpearSoundBundle: bundle}, "sound_play('Meow')"), bundle);
    t.same(soundsForProgram({spotpearSoundBundle: bundle}, 'play_tone(440, 1)'), []);
    t.same(soundsForProgram({}, "sound_play('Meow')"), []);
    t.same(soundsForProgram(null, "sound_play('Meow')"), []);
    t.end();
});

const {serializeSoundRate, deserializeSoundRate} = require('../../src/devices/sounds');

test('serializeSoundRate: the rate chosen in the Sounds tab travels in the sb3 (TODO 69)', t => {
    const obj = {name: 'Meow', rate: 44100};
    serializeSoundRate({name: 'Meow', spotpearRate: 22050}, obj);
    t.equal(obj.spotpearRate, 22050, 'a chosen rate is written');
    t.equal(obj.rate, 44100, "Scratch's own sample rate is untouched");

    const untouched = {name: 'Pop'};
    serializeSoundRate({name: 'Pop'}, untouched);
    t.notOk('spotpearRate' in untouched, 'no field when no rate was chosen (a vanilla-looking sb3)');

    const bad = {name: 'Bark'};
    serializeSoundRate({name: 'Bark', spotpearRate: 12345}, bad);
    t.notOk('spotpearRate' in bad, 'a rate the board cannot play is dropped');
    t.end();
});

test('deserializeSoundRate: the field is read back, garbage ignored', t => {
    const sound = {name: 'Meow'};
    deserializeSoundRate({name: 'Meow', spotpearRate: 8000}, sound);
    t.equal(sound.spotpearRate, 8000);

    const plain = {name: 'Pop'};
    deserializeSoundRate({name: 'Pop'}, plain);
    t.notOk('spotpearRate' in plain, 'a sound saved by vanilla Scratch has no rate');

    const junk = {name: 'Bark'};
    deserializeSoundRate({name: 'Bark', spotpearRate: '16000'}, junk);
    t.notOk('spotpearRate' in junk, 'a string is not a rate');
    deserializeSoundRate({name: 'Bark', spotpearRate: 11025}, junk);
    t.notOk('spotpearRate' in junk, 'an unsupported rate is ignored');
    t.end();
});
