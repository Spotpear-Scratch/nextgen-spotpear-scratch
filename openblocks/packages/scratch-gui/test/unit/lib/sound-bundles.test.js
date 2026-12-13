// device-link's bundle expects the browser's TextEncoder/TextDecoder; jsdom does not provide them.
const {TextEncoder, TextDecoder} = require('util');
global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;
const {findSound, soundBundleForProgram, soundNamesInProgram, soundRate} = require('../../../src/lib/sound-bundles');
const {parseWavHeader} = require('@spotpear/device-link');

const buffer = (seconds, sampleRate, channels = 1) => ({
    numberOfChannels: channels,
    sampleRate,
    duration: seconds,
    getChannelData: () => new Float32Array(Math.round(seconds * sampleRate)).map((_, i) => Math.sin(i / 9) * 0.4)
});
const target = (name, sounds, isStage = false) => ({isStage, isOriginal: true, sprite: {sounds}});
const fakeVm = (targets, editing = targets[1]) => ({runtime: {targets}, editingTarget: editing});
const decode = () => Promise.resolve(buffer(0.1, 22050, 2));

describe('soundNamesInProgram', () => {
    test('the first argument of every sound_play call, unique, unescaped', () => {
        const code = "sound_play('Meow', True)\nsound_play('Pop')\nsound_play('Meow')\nsound_play('it\\'s')\nsound_play(\"Bark\")\n";
        expect(soundNamesInProgram(code)).toEqual(['Meow', 'Pop', "it's", 'Bark']);
        expect(soundNamesInProgram('play_tone(440, 200)')).toEqual([]);
    });
});

describe('findSound and soundRate', () => {
    test('the editing sprite first, then the other sprites, then the stage', () => {
        const stage = target('Stage', [{name: 'Meow', soundId: 's'}], true);
        const cat = target('Cat', [{name: 'Meow', soundId: 'c'}]);
        const dog = target('Dog', [{name: 'Bark', soundId: 'd'}, {name: 'Meow', soundId: 'dm'}]);
        expect(findSound(fakeVm([stage, cat, dog], cat), 'Meow').sound.soundId).toBe('c');
        expect(findSound(fakeVm([stage, cat, dog], dog), 'Meow').sound.soundId).toBe('dm');
        expect(findSound(fakeVm([stage, cat, dog], cat), 'Bark').sound.soundId).toBe('d');
        expect(findSound(fakeVm([stage, cat, dog], cat), 'Nope')).toBeNull();
        expect(findSound(fakeVm([stage], stage), 'Meow').sound.soundId).toBe('s');
    });
    test('the Sounds tab choice wins over the board default; an odd value falls back', () => {
        expect(soundRate({spotpearRate: 8000}, {rate: 16000})).toBe(8000);
        expect(soundRate({spotpearRate: 12345}, {rate: 22050})).toBe(22050);
        expect(soundRate({}, {})).toBe(16000);
    });
});

describe('soundBundleForProgram', () => {
    test('encodes the sounds the program plays as ADPCM WAV at each sound rate, skips unknown names', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const cat = target('Cat', [{name: 'Meow', soundId: 'c', spotpearRate: 8000}, {name: 'Pop', soundId: 'p'}]);
        const vm = fakeVm([target('Stage', [], true), cat], cat);
        const bundle = await soundBundleForProgram(vm, "sound_play('Meow', True)\nsound_play('Ghost')\nsound_play('Pop')\n", {rate: 16000}, decode);
        expect(bundle.map(s => [s.name, s.rate, s.seconds])).toEqual([['Meow', 8000, 0.1], ['Pop', 16000, 0.1]]);
        const wav = Uint8Array.from(atob(bundle[0].bytes), ch => ch.charCodeAt(0));
        expect(parseWavHeader(wav)).toMatchObject({format: 0x11, channels: 1, sampleRate: 8000, blockAlign: 256});
        expect(parseWavHeader(Uint8Array.from(atob(bundle[1].bytes), ch => ch.charCodeAt(0))).sampleRate).toBe(16000);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('"Ghost"'));
        warn.mockRestore();
    });
    test('a program without sounds gives an empty bundle', async () => {
        expect(await soundBundleForProgram(fakeVm([target('Cat', [])]), 'play_tone(440, 1)', {rate: 16000}, decode)).toEqual([]);
    });
});

// TODO 28: a sound the VM's sound bank has not decoded (a sprite that is not the editing target, a sound never
// played) is decoded from its asset bytes with the AudioContext.
describe('decodeSound', () => {
    const {decodeSound} = require('../../../src/lib/sound-bundles');
    afterEach(() => {
        delete global.AudioContext;
    });
    test('the sound bank\'s decoded buffer when the VM has it', async () => {
        const player = {buffer: buffer(0.2, 44100)};
        const bank = {getSoundPlayer: id => (id === 'c' ? player : null)};
        const sound = {name: 'Meow', soundId: 'c', asset: {data: new Uint8Array([1, 2, 3])}};
        expect(await decodeSound({sprite: {soundBank: bank}}, sound)).toBe(player.buffer);
    });
    test('else decodeAudioData on the asset bytes, closing the context', async () => {
        const decoded = buffer(0.3, 22050);
        const calls = [];
        global.AudioContext = class {
            decodeAudioData (bytes) {
                calls.push(['decode', new Uint8Array(bytes)]);
                return Promise.resolve(decoded);
            }
            close () {
                calls.push(['close']);
                return Promise.resolve();
            }
        };
        const data = new Uint8Array([9, 8, 7, 6]).subarray(1, 3);
        const sound = {name: 'Pop', soundId: 'p', asset: {data}};
        const bank = {getSoundPlayer: () => {
            throw new Error('not loaded');
        }};
        expect(await decodeSound({sprite: {soundBank: bank}}, sound)).toBe(decoded);
        expect(calls[0][0]).toBe('decode');
        expect(Array.from(calls[0][1])).toEqual([8, 7]);
        expect(calls[1]).toEqual(['close']);
        expect(await decodeSound(null, sound)).toBe(decoded);
    });
    test('a sound without asset bytes is an error that names it', async () => {
        global.AudioContext = class {};
        await expect(decodeSound(null, {name: 'Ghost', asset: null})).rejects.toThrow('Ghost');
    });
});
