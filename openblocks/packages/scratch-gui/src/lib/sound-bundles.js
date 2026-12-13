/**
 * Project sounds for the board (docs/design-engines-and-packs.md decisions 10, 11, 16, 18): the sounds a
 * program plays (`sound_play('name')` calls in the generated Python) are taken from the project, the
 * editing sprite first, decoded (the VM's sound bank already holds the AudioContext's decoding; otherwise
 * `decodeAudioData` runs on the asset) and encoded as mono IMA ADPCM WAV at the sound's rate on the board
 * (device-link `encodeSoundWav`, 16 kHz unless the Sounds tab chose another). The bundle is parked on
 * `vm.runtime.spotpearSoundBundle`; the VM's device attaches it to an upload whose program plays a sound,
 * and the serial socket writes only the files the board does not have yet.
 */
import {DEFAULT_SOUND_RATE, SOUND_RATES, encodeSoundWav} from '@spotpear/device-link';
import {bytesToBase64} from './sprite-bundles';
import {getDeviceSounds} from './device-files';

/**
 * The names a program plays: the first argument of every `sound_play(...)` call, unique, in order of first
 * use. Mirrors scratch-vm's `devices/sounds.js`, which decides whether the bundle travels at all.
 * @param {string} code - the generated Python.
 * @returns {Array.<string>} the names.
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
 * Find a sound by name: the editing target first, then every other sprite, then the stage.
 * @param {VM} vm - the VM.
 * @param {string} name - the Scratch sound name.
 * @returns {?{target: object, sound: object}} the owner and the sound, or null.
 */
const findSound = (vm, name) => {
    const runtime = vm.runtime;
    const ordered = [];
    if (vm.editingTarget) ordered.push(vm.editingTarget);
    for (const target of runtime.targets || []) {
        const sprite = target.isOriginal !== false && !target.isStage;
        if (sprite && !ordered.includes(target)) ordered.push(target);
    }
    for (const target of runtime.targets || []) {
        if (!ordered.includes(target) && target.isStage) ordered.push(target);
    }
    for (const target of ordered) {
        const sounds = (target.sprite && target.sprite.sounds) || [];
        const sound = sounds.find(s => s.name === name);
        if (sound) return {target, sound};
    }
    return null;
};

/**
 * The decoded audio of a sound: the sound bank's player buffer when the VM has decoded it, else the
 * AudioContext decodes the asset.
 * @param {object} target - the owner.
 * @param {object} sound - the sound.
 * @returns {Promise<AudioBuffer>} the decoded audio.
 */
const decodeSound = async (target, sound) => {
    const bank = target && target.sprite && target.sprite.soundBank;
    if (bank && sound.soundId) {
        try {
            const player = bank.getSoundPlayer(sound.soundId);
            if (player && player.buffer) return player.buffer;
        } catch (e) {
            // fall through to decodeAudioData
        }
    }
    const data = sound.asset && sound.asset.data;
    if (!data || typeof AudioContext === 'undefined') throw new Error(`sound ${sound.name} has no audio data`);
    const context = new AudioContext();
    try {
        return await context.decodeAudioData(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    } finally {
        if (context.close) context.close().catch(() => {});
    }
};

/**
 * The rate a sound plays at on the board: what the Sounds tab chose for it, else the board default.
 * @param {object} sound - the sound.
 * @param {{rate: number}} settings - the board's sound settings.
 * @returns {number} the rate.
 */
const soundRate = (sound, settings) => (
    SOUND_RATES.includes(sound.spotpearRate) ? sound.spotpearRate : (settings.rate || DEFAULT_SOUND_RATE)
);

/**
 * Encode the sounds a program plays.
 * @param {VM} vm - the VM.
 * @param {string} code - the generated Python.
 * @param {{rate: number}} settings - the board's sound settings.
 * @param {Function} [decode] - test hook: `(target, sound) => Promise<AudioBuffer-like>`.
 * @returns {Promise<Array.<{name: string, bytes: string, rate: number, seconds: number}>>} base64 WAV bytes per
 * sound, in order of first use; names the project does not have are reported and skipped.
 */
const soundBundleForProgram = async (vm, code, settings, decode = decodeSound) => {
    const bundle = [];
    for (const name of soundNamesInProgram(code)) {
        const found = findSound(vm, name);
        if (!found) {
            // eslint-disable-next-line no-console
            console.warn(`SpotPear sounds: the program plays "${name}" but no sprite has that sound`);
            continue;
        }
        const buffer = await decode(found.target, found.sound);
        const channels = [];
        for (let i = 0; i < buffer.numberOfChannels; i++) channels.push(buffer.getChannelData(i));
        const rate = soundRate(found.sound, settings);
        const wav = encodeSoundWav({channels, sampleRate: buffer.sampleRate}, {sampleRate: rate});
        bundle.push({name, bytes: bytesToBase64(wav), rate, seconds: buffer.duration});
    }
    return bundle;
};

/**
 * Prepare the sound bundle for the next upload and park it on the runtime. Never throws: a sound that cannot
 * be converted is reported to the console and the upload goes on without sounds.
 * @param {VM} vm - the VM.
 * @param {string} deviceId - the device id.
 * @param {string} code - the generated Python.
 * @returns {Promise<Array>} the bundle.
 */
const prepareSoundBundle = async (vm, deviceId, code) => {
    let bundle = [];
    try {
        bundle = await soundBundleForProgram(vm, code, getDeviceSounds(vm, deviceId));
    } catch (error) {
        console.warn(`SpotPear sounds: ${error.message}`); // eslint-disable-line no-console
    }
    vm.runtime.spotpearSoundBundle = bundle;
    return bundle;
};

export {decodeSound, findSound, prepareSoundBundle, soundBundleForProgram, soundNamesInProgram, soundRate};
