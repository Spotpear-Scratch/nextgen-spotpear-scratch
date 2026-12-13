/*
 * PCM → 16-bit WAV for the flash asset store: mixdown to mono (or keep stereo), linear resampling to the
 * board's rate (16 kHz or 22.05 kHz), and a canonical 44-byte RIFF header. Pure functions; the browser side
 * gets the source samples from the VM's decoded `AudioBuffer`.
 */

export type WavRate = 16000 | 22050
export const WAV_RATES: readonly WavRate[] = Object.freeze([16000, 22050])
/** Size of the canonical RIFF/WAVE header written by `encodeWav`. */
export const WAV_HEADER_SIZE = 44

export interface PcmSource {
  /** One array per channel, all the same length. Float32 in -1..1 or Int16. */
  channels: (Float32Array | Int16Array)[]
  sampleRate: number
}

export interface EncodeWavOptions {
  /** Output sample rate. Default 16000. */
  sampleRate?: WavRate
  /** Output channel count; 1 mixes down, 2 keeps (or duplicates) stereo. Default 1. */
  channels?: 1 | 2
}

export interface WavHeader {
  sampleRate: number
  channels: number
  bitsPerSample: number
  dataBytes: number
  /** Samples per channel. */
  frames: number
  /** WAVE format tag: 1 PCM, 0x11 IMA ADPCM. */
  format: number
  /** IMA ADPCM only: bytes per block and samples per block. */
  blockAlign?: number
  samplesPerBlock?: number
}

/**
 * Convert an Int16 channel to Float32 (-1..1).
 * @param samples Int16 samples.
 * @returns Float32 samples.
 */
export function int16ToFloat32(samples: Int16Array): Float32Array {
  const out = new Float32Array(samples.length)
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] / 32768
  return out
}

/**
 * Convert Float32 samples (-1..1, clamped) to Int16.
 * @param samples Float32 samples.
 * @returns Int16 samples.
 */
export function floatToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    out[i] = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767)
  }
  return out
}

/**
 * Linear-interpolation resampler. Good enough for speech and effects at 16 / 22.05 kHz; no anti-alias filter.
 * @param samples Source samples.
 * @param fromRate Source rate.
 * @param toRate Target rate.
 * @returns The resampled signal (the input itself when the rates match).
 */
export function resample(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || samples.length === 0) return samples
  if (fromRate <= 0 || toRate <= 0) throw new Error('Sample rates must be positive')
  const length = Math.max(1, Math.round((samples.length * toRate) / fromRate))
  const out = new Float32Array(length)
  const step = fromRate / toRate
  for (let i = 0; i < length; i++) {
    const pos = i * step
    const i0 = Math.floor(pos)
    const i1 = Math.min(samples.length - 1, i0 + 1)
    const t = pos - i0
    out[i] = samples[Math.min(i0, samples.length - 1)] * (1 - t) + samples[i1] * t
  }
  return out
}

const toFloat = (channel: Float32Array | Int16Array): Float32Array =>
  channel instanceof Int16Array ? int16ToFloat32(channel) : channel

/**
 * Mix channels down to one by averaging.
 * @param channels One Float32 array per channel, equal lengths.
 * @returns A single channel of the same length.
 */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]
  const length = channels[0].length
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    let sum = 0
    for (const channel of channels) sum += channel[i]
    out[i] = sum / channels.length
  }
  return out
}

/**
 * Encode PCM as a 16-bit WAV at 16 kHz or 22.05 kHz.
 * @param source Channels and their rate.
 * @param options Target rate and channel count.
 * @returns The WAV file bytes.
 */
export function encodeWav(source: PcmSource, options: EncodeWavOptions = {}): Uint8Array {
  const sampleRate = options.sampleRate ?? 16000
  const channelCount = options.channels ?? 1
  if (!WAV_RATES.includes(sampleRate)) throw new Error(`Unsupported WAV rate ${sampleRate}; use 16000 or 22050`)
  if (source.channels.length === 0) throw new Error('No channels to encode')
  const floats = source.channels.map(toFloat)
  let channels: Float32Array[]
  if (channelCount === 1) {
    channels = [mixToMono(floats)]
  } else {
    channels = floats.length >= 2 ? [floats[0], floats[1]] : [floats[0], floats[0]]
  }
  const resampled = channels.map((channel) => resample(channel, source.sampleRate, sampleRate))
  const frames = resampled[0].length
  const pcm = resampled.map(floatToInt16)
  const dataBytes = frames * channelCount * 2
  const out = new Uint8Array(WAV_HEADER_SIZE + dataBytes)
  const view = new DataView(out.buffer)
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i)
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channelCount, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channelCount * 2, true) // byte rate
  view.setUint16(32, channelCount * 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  ascii(36, 'data')
  view.setUint32(40, dataBytes, true)
  let o = WAV_HEADER_SIZE
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channelCount; c++) {
      view.setInt16(o, pcm[c][i], true)
      o += 2
    }
  }
  return out
}

/**
 * Read the header of a canonical WAV written by `encodeWav` (or any PCM WAV whose `fmt ` chunk comes first).
 * @param bytes The file.
 * @returns Rate, channels, bit depth and data size.
 */
export function parseWavHeader(bytes: Uint8Array): WavHeader {
  const text = (offset: number, length: number): string =>
    String.fromCharCode(...bytes.subarray(offset, offset + length))
  if (bytes.length < WAV_HEADER_SIZE || text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') {
    throw new Error('Not a RIFF/WAVE file')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 12
  let format: Omit<WavHeader, 'dataBytes' | 'frames'> | null = null
  while (offset + 8 <= bytes.length) {
    const id = text(offset, 4)
    const size = view.getUint32(offset + 4, true)
    if (id === 'fmt ') {
      const tag = view.getUint16(offset + 8, true)
      format = {
        format: tag,
        channels: view.getUint16(offset + 10, true),
        sampleRate: view.getUint32(offset + 12, true),
        bitsPerSample: view.getUint16(offset + 22, true),
      }
      if (tag === 0x11 && size >= 20) {
        format.blockAlign = view.getUint16(offset + 20, true)
        format.samplesPerBlock = view.getUint16(offset + 26, true)
      }
    } else if (id === 'data') {
      if (!format) throw new Error('WAV data chunk before fmt chunk')
      const frames =
        format.format === 0x11 && format.blockAlign && format.samplesPerBlock
          ? Math.floor(size / format.blockAlign) * format.samplesPerBlock
          : size / ((format.bitsPerSample / 8) * format.channels)
      return { ...format, dataBytes: size, frames }
    }
    offset += 8 + size + (size & 1)
  }
  throw new Error('WAV file has no data chunk')
}
