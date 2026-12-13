/**
 * Project sounds that travel with a program (SpotPear sounds, docs/design-engines-and-packs.md decisions
 * 11 and 18).
 *
 * The GUI decodes and encodes the sounds a program plays (it needs the AudioContext, so the VM never does)
 * and parks the bundle on `runtime.spotpearSoundBundle`; a program that plays a sound takes it along in the
 * upload config, where the serial socket writes it to /assets/sounds/ through device-link's `uploadSounds`,
 * skipping files the board already has.
 */

/**
 * Whether a generated program plays sounds at all.
 * @param {string} code - the program.
 * @returns {boolean} true when it calls `sound_play`.
 */
const programUsesSounds = code => /\bsound_play\(/.test(code || '');

/**
 * The names a program plays: the first argument of every `sound_play('name'...)` call (the generator quotes
 * with single quotes and escapes with a backslash; double quotes are accepted for hand-written code).
 * @param {string} code - the program.
 * @returns {Array.<string>} the names, unique, in order of first use.
 */
const soundNamesInProgram = code => {
    const names = [];
    const pattern = /\bsound_play\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g;
    let match;
    while ((match = pattern.exec(code || '')) !== null) {
        const raw = typeof match[1] === 'string' ? match[1] : match[2];
        const name = raw.replace(/\\(.)/g, '$1');
        if (!names.includes(name)) names.push(name);
    }
    return names;
};

/**
 * The sound bundle to upload with a program: the GUI's prepared bundle when the program plays a sound, an
 * empty one otherwise (so a program without sounds never waits for sound files).
 * @param {Runtime} runtime - the runtime (`spotpearSoundBundle` set by the GUI).
 * @param {string} code - the program.
 * @returns {Array.<{name: string, bytes: string}>} sounds with base64 WAV bytes.
 */
const soundsForProgram = (runtime, code) => {
    if (!programUsesSounds(code)) return [];
    const bundle = runtime && runtime.spotpearSoundBundle;
    return Array.isArray(bundle) ? bundle : [];
};

/**
 * The rates the boards play (device-link's `SOUND_RATES`, kept here so the VM's serialiser needs no import of
 * the TypeScript package): IMA ADPCM at 8, 16, 22.05 or 32 kHz.
 */
const SOUND_RATES = [8000, 16000, 22050, 32000];

const isSoundRate = rate => SOUND_RATES.includes(rate);

/**
 * Save the rate chosen in the Sounds tab (`sound.spotpearRate`) into the sound's sb3 record (TODO 69, an
 * extra field `spotpearRate` beside Scratch's own; README.Implementation.md "Implementation Quirks"). A
 * sound without a choice writes nothing, so the file looks like vanilla Scratch's.
 * @param {object} sound - the runtime sound.
 * @param {object} obj - the sb3 record being built.
 */
const serializeSoundRate = (sound, obj) => {
    if (sound && isSoundRate(sound.spotpearRate)) obj.spotpearRate = sound.spotpearRate;
};

/**
 * Read the rate back from an sb3 sound record; anything but a rate the boards play is ignored.
 * @param {object} soundSource - the sb3 record.
 * @param {object} sound - the runtime sound being built.
 */
const deserializeSoundRate = (soundSource, sound) => {
    if (soundSource && isSoundRate(soundSource.spotpearRate)) sound.spotpearRate = soundSource.spotpearRate;
};

module.exports = {
    programUsesSounds,
    soundNamesInProgram,
    soundsForProgram,
    serializeSoundRate,
    deserializeSoundRate,
    SOUND_RATES
};
