/*
 * IMA ADPCM for the boards' sound files (docs/design-engines-and-packs.md decisions 10 and 16): mono 16-bit
 * PCM → WAV format tag 0x11 with 256-byte blocks (505 samples each). The block header carries the first
 * sample and the step index, so the firmware decodes whole blocks with no state between them
 * (board-firmware/cmodules/spotpear_adpcm). board-firmware/tests/fakes/spotpear_adpcm.py is the reference:
 * `encodeImaAdpcmWav` must produce the same bytes (test/fixtures/adpcm-sine.json).
 */
import { floatToInt16, mixToMono, type PcmSource, resample } from './wav'

export const ADPCM_BLOCK_ALIGN = 256
export const WAVE_FORMAT_IMA_ADPCM = 0x11
/** Sample rates the boards play project sounds at; the Sounds tab offers these. */
export type SoundRate = 8000 | 16000 | 22050 | 32000
export const SOUND_RATES: readonly SoundRate[] = Object.freeze([8000, 16000, 22050, 32000])
export const DEFAULT_SOUND_RATE: SoundRate = 16000

const INDEX_TABLE = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8]
const STEP_TABLE = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107,
  118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
  1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894,
  6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794,
  32767,
]

const clamp16 = (v: number): number => (v > 32767 ? 32767 : v < -32768 ? -32768 : v)

/**
 * Samples one block of `blockAlign` bytes holds: the header sample plus two per remaining byte.
 * @param blockAlign Bytes per block.
 * @returns The sample count.
 */
export function samplesPerBlock(blockAlign: number = ADPCM_BLOCK_ALIGN): number {
  if (blockAlign < 4) throw new Error('blockAlign must be at least 4')
  return (blockAlign - 4) * 2 + 1
}

/**
 * Encode one IMA ADPCM block: `samples[0]` goes in the header with the step index in force, the rest as
 * nibbles (low nibble first).
 * @param samples Exactly `samplesPerBlock(blockAlign)` Int16 samples.
 * @param index The step index carried over from the previous block (0 for the first).
 * @returns The block bytes and the index to carry to the next block.
 */
export function encodeImaAdpcmBlock(samples: Int16Array, index = 0): { bytes: Uint8Array; index: number } {
  let predictor = clamp16(samples[0])
  const headerIndex = index
  const nibbles: number[] = []
  for (let i = 1; i < samples.length; i++) {
    const step = STEP_TABLE[index]
    let diff = samples[i] - predictor
    let nibble = 0
    if (diff < 0) {
      nibble = 8
      diff = -diff
    }
    let delta = step >> 3
    if (diff >= step) {
      nibble |= 4
      diff -= step
      delta += step
    }
    if (diff >= step >> 1) {
      nibble |= 2
      diff -= step >> 1
      delta += step >> 1
    }
    if (diff >= step >> 2) {
      nibble |= 1
      delta += step >> 2
    }
    predictor = clamp16(nibble & 8 ? predictor - delta : predictor + delta)
    index = Math.max(0, Math.min(88, index + INDEX_TABLE[nibble]))
    nibbles.push(nibble)
  }
  if (nibbles.length % 2) nibbles.push(0)
  const bytes = new Uint8Array(4 + nibbles.length / 2)
  new DataView(bytes.buffer).setInt16(0, clamp16(samples[0]), true)
  bytes[2] = headerIndex
  bytes[3] = 0
  for (let i = 0; i < nibbles.length; i += 2) bytes[4 + i / 2] = nibbles[i] | (nibbles[i + 1] << 4)
  return { bytes, index }
}

/**
 * A complete mono IMA ADPCM WAV from Int16 samples: `fmt ` (with samples per block), `fact` (total samples)
 * and `data` of whole blocks, the last one padded by repeating the last sample.
 * @param samples Mono Int16 PCM.
 * @param sampleRate The rate the samples are at.
 * @param blockAlign Bytes per block (256).
 * @returns The WAV file bytes.
 */
export function encodeImaAdpcmWav(
  samples: Int16Array,
  sampleRate: number,
  blockAlign = ADPCM_BLOCK_ALIGN,
): Uint8Array {
  const perBlock = samplesPerBlock(blockAlign)
  const total = samples.length
  const blocks: Uint8Array[] = []
  let index = 0
  for (let start = 0; start < total; start += perBlock) {
    const chunk = new Int16Array(perBlock)
    const slice = samples.subarray(start, start + perBlock)
    chunk.set(slice)
    const last = slice.length ? slice[slice.length - 1] : 0
    for (let i = slice.length; i < perBlock; i++) chunk[i] = last
    const block = encodeImaAdpcmBlock(chunk, index)
    blocks.push(block.bytes)
    index = block.index
  }
  const dataBytes = blocks.length * blockAlign
  const fmtSize = 20
  const out = new Uint8Array(12 + 8 + fmtSize + 8 + 4 + 8 + dataBytes)
  const view = new DataView(out.buffer)
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i)
  }
  ascii(0, 'RIFF')
  view.setUint32(4, out.length - 8, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, fmtSize, true)
  view.setUint16(20, WAVE_FORMAT_IMA_ADPCM, true)
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, Math.floor((sampleRate * blockAlign) / perBlock), true) // average byte rate
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 4, true) // bits per sample
  view.setUint16(36, 2, true) // cbSize
  view.setUint16(38, perBlock, true) // samples per block
  ascii(40, 'fact')
  view.setUint32(44, 4, true)
  view.setUint32(48, total, true)
  ascii(52, 'data')
  view.setUint32(56, dataBytes, true)
  let o = 60
  for (const block of blocks) {
    out.set(block, o)
    o += block.length
  }
  return out
}

export interface EncodeSoundOptions {
  /** Output rate; default 16 kHz. */
  sampleRate?: SoundRate
}

/**
 * A project sound for the board: mixdown to mono, resample to the chosen rate, IMA ADPCM WAV.
 * @param source Decoded channels (the AudioContext's) and their rate.
 * @param options The output rate.
 * @returns The WAV file bytes.
 */
export function encodeSoundWav(source: PcmSource, options: EncodeSoundOptions = {}): Uint8Array {
  const sampleRate = options.sampleRate ?? DEFAULT_SOUND_RATE
  if (!SOUND_RATES.includes(sampleRate))
    throw new Error(`Unsupported sound rate ${sampleRate}; use ${SOUND_RATES.join(', ')}`)
  if (source.channels.length === 0) throw new Error('No channels to encode')
  const floats = source.channels.map((channel) =>
    channel instanceof Int16Array ? Float32Array.from(channel, (v) => v / 32768) : channel,
  )
  const mono = resample(mixToMono(floats), source.sampleRate, sampleRate)
  return encodeImaAdpcmWav(floatToInt16(mono), sampleRate)
}
