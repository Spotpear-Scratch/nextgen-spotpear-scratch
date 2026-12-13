import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import {
  ADPCM_BLOCK_ALIGN,
  encodeImaAdpcmBlock,
  encodeImaAdpcmWav,
  encodeSoundWav,
  parseWavHeader,
  samplesPerBlock,
  SOUND_RATES,
} from '../src/index'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixture = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'adpcm-sine.json'), 'utf8')) as {
  rate: number
  samples: number[]
  block0: string
  block0_index: number
  wav: string
}
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

describe('IMA ADPCM encoder against the firmware reference', () => {
  test('a block: 505 samples into 256 bytes, header sample and index', () => {
    expect(samplesPerBlock(ADPCM_BLOCK_ALIGN)).toBe(505)
    const block = encodeImaAdpcmBlock(Int16Array.from(fixture.samples.slice(0, 505)), 0)
    expect(block.bytes).toHaveLength(256)
    expect(hex(block.bytes)).toBe(fixture.block0)
    expect(block.index).toBe(fixture.block0_index)
  })
  test('a whole file is byte-identical to the Python reference encoder', () => {
    const wav = encodeImaAdpcmWav(Int16Array.from(fixture.samples), fixture.rate)
    expect(hex(wav)).toBe(fixture.wav)
    const header = parseWavHeader(wav)
    expect(header).toEqual({
      format: 0x11,
      channels: 1,
      sampleRate: 16000,
      bitsPerSample: 4,
      blockAlign: 256,
      samplesPerBlock: 505,
      dataBytes: 3 * 256,
      frames: 3 * 505,
    })
  })
  test('encodeSoundWav mixes, resamples and encodes at one of the board rates', () => {
    const left = new Float32Array(2205).map((_, i) => Math.sin(i / 7) * 0.5)
    const right = new Float32Array(2205).map((_, i) => Math.sin(i / 7) * 0.5)
    const wav = encodeSoundWav({ channels: [left, right], sampleRate: 22050 }, { sampleRate: 8000 })
    const header = parseWavHeader(wav)
    expect(header.sampleRate).toBe(8000)
    expect(header.frames).toBe(2 * 505) // 800 samples -> two blocks, the last padded
    expect(() => encodeSoundWav({ channels: [left], sampleRate: 22050 }, { sampleRate: 12000 as never })).toThrow(
      /Unsupported sound rate/,
    )
    expect(SOUND_RATES).toEqual([8000, 16000, 22050, 32000])
  })
})
