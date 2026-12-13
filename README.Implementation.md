# Implementation notes

Things a maintainer needs to know that are not visible from the block palette or the board. The design
decisions live in `docs/design-*.md`; this file records the small deviations from stock Scratch that a
project file, a board or a browser can run into.

## Implementation Quirks

### The project file (`.sb3`) carries one extra field per sound

Scratch 3 saves each sound as `{name, assetId, dataFormat, format, rate, sampleCount, md5ext}`. When the
Sounds tab in upload mode has chosen a board rate for a sound (8000, 16000, 22050 or 32000 Hz, decision 10
of `docs/design-engines-and-packs.md`), the record gains **`spotpearRate`** with that number:

```json
{"name": "Meow", "assetId": "…", "dataFormat": "wav", "format": "", "rate": 44100,
 "sampleCount": 24000, "md5ext": "….wav", "spotpearRate": 22050}
```

* `rate` stays Scratch's own sample rate of the asset; `spotpearRate` is the rate the sound is encoded at
  for the board (IMA ADPCM, `device-link/src/convert/adpcm.ts`). Nothing about the asset changes.
* A sound without a choice writes no field, so a project that never used the Sounds tab saves exactly as
  vanilla Scratch would. Vanilla Scratch ignores the field on load and drops it on its next save.
* On load, only one of the four rates is accepted; anything else (a string, 11025, a typo) is ignored and
  the board default applies at upload time.
* Where: two lines marked `OpenBlock / SpotPear` in `scratch-vm/src/serialization/sb3.js`
  (`serializeSound`, the sound loop of `parseScratchObject`) call `serializeSoundRate` /
  `deserializeSoundRate` in `scratch-vm/src/devices/sounds.js`. Tests: `test/unit/devices_sounds.js`,
  the round trip at the end of `test/unit/serialization_sb3.js`. TODO 69.

The other project-level addition, the block packs a project uses (`meta.spotpear.packs`), is described in
`docs/design-packs-and-capabilities.md`.
