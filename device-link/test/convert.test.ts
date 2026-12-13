import { describe, expect, test } from 'vitest'
import {
  encodeLvglRgb565,
  encodeWav,
  fitInBox,
  floatToInt16,
  gifSize,
  int16ToFloat32,
  isGif,
  LV_COLOR_FORMAT_RGB565,
  LV_IMAGE_HEADER_MAGIC,
  lvImageHeader,
  mixToMono,
  packRgb565,
  parseLvImageHeader,
  parseWavHeader,
  resample,
  resizeRgba,
  rgbaToRgb565,
} from '../src/index'

const rgba = (
  width: number,
  height: number,
  pixels: number[][],
): { width: number; height: number; data: Uint8Array } => ({
  width,
  height,
  data: new Uint8Array(pixels.flat()),
})

describe('rgb565', () => {
  test('packs known colours', () => {
    expect(packRgb565(255, 0, 0)).toBe(0xf800)
    expect(packRgb565(0, 255, 0)).toBe(0x07e0)
    expect(packRgb565(0, 0, 255)).toBe(0x001f)
    expect(packRgb565(255, 255, 255)).toBe(0xffff)
    expect(packRgb565(0, 0, 0)).toBe(0x0000)
    expect(packRgb565(0x12, 0x34, 0x56)).toBe(0x11aa) // 00010 001101 01010
  })

  test('emits little-endian bytes, or swapped, and blends alpha over the background', () => {
    const image = rgba(2, 2, [
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [255, 255, 255, 0],
    ])
    expect([...rgbaToRgb565(image)]).toEqual([0x00, 0xf8, 0xe0, 0x07, 0x1f, 0x00, 0x00, 0x00])
    expect([...rgbaToRgb565(image, { byteSwap: true })]).toEqual([0xf8, 0x00, 0x07, 0xe0, 0x00, 0x1f, 0x00, 0x00])
    expect([...rgbaToRgb565(image, { background: [255, 255, 255] })].slice(6)).toEqual([0xff, 0xff])
    const half = rgba(1, 1, [[255, 255, 255, 128]])
    expect([...rgbaToRgb565(half)]).toEqual([0x10, 0x84]) // 128/255*255 ≈ 128 → 0x8410
    expect(() => rgbaToRgb565({ width: 2, height: 2, data: new Uint8Array(3) })).toThrow(/shorter/)
  })

  test('fitInBox keeps the aspect ratio', () => {
    expect(fitInBox(200, 100, 128, 128)).toEqual({ width: 128, height: 64 })
    expect(fitInBox(100, 200, 128, 128)).toEqual({ width: 64, height: 128 })
    expect(fitInBox(10, 10, 466, 466)).toEqual({ width: 466, height: 466 })
    expect(fitInBox(10, 10, 466, 466, false)).toEqual({ width: 10, height: 10 })
    expect(fitInBox(0, 0, 10, 10)).toEqual({ width: 1, height: 1 })
  })

  test('resizes with nearest and bilinear sampling', () => {
    const image = rgba(2, 1, [
      [0, 0, 0, 255],
      [200, 100, 50, 255],
    ])
    const nearest = resizeRgba(image, 4, 1, 'nearest')
    expect([...nearest.data]).toEqual([0, 0, 0, 255, 0, 0, 0, 255, 200, 100, 50, 255, 200, 100, 50, 255])
    const bilinear = resizeRgba(image, 3, 1, 'bilinear')
    expect(bilinear.width).toBe(3)
    // Centre sample sits exactly between the two source pixels.
    expect([...bilinear.data.subarray(4, 8)]).toEqual([100, 50, 25, 255])
    expect([...bilinear.data.subarray(0, 4)]).toEqual([0, 0, 0, 255])
    expect([...bilinear.data.subarray(8, 12)]).toEqual([200, 100, 50, 255])
    expect(resizeRgba(image, 2, 1)).toBe(image)
    // Downscale 4x4 checkerboard to 2x2 with bilinear: each output is a blend.
    const board = rgba(
      4,
      4,
      Array.from({ length: 16 }, (_, i) =>
        (i + Math.floor(i / 4)) % 2 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255],
      ),
    )
    const small = resizeRgba(board, 2, 2)
    expect(small.data[0]).toBeGreaterThan(64)
    expect(small.data[0]).toBeLessThan(192)
    expect(() => resizeRgba(image, 0, 1)).toThrow(/positive/)
  })

  test('writes the LVGL v9 header byte for byte', () => {
    const header = lvImageHeader({ width: 466, height: 320 })
    // magic, cf, flags(2), w(2), h(2), stride(2), reserved(2)
    expect([...header]).toEqual([0x19, 0x12, 0x00, 0x00, 0xd2, 0x01, 0x40, 0x01, 0xa4, 0x03, 0x00, 0x00])
    expect(header[0]).toBe(LV_IMAGE_HEADER_MAGIC)
    expect(header[1]).toBe(LV_COLOR_FORMAT_RGB565)
    expect(parseLvImageHeader(header)).toEqual({
      magic: 0x19,
      cf: 0x12,
      flags: 0,
      width: 466,
      height: 320,
      stride: 932,
    })
    expect([...lvImageHeader({ width: 1, height: 1, cf: 0x14, stride: 3, flags: 0x0102 })]).toEqual([
      0x19, 0x14, 0x02, 0x01, 0x01, 0x00, 0x01, 0x00, 0x03, 0x00, 0x00, 0x00,
    ])
    expect(() => lvImageHeader({ width: 70000, height: 1 })).toThrow(/width out of range/)
    expect(() => parseLvImageHeader(new Uint8Array(3))).toThrow(/Too short/)
  })

  test('encodeLvglRgb565 fits the image into the box and prefixes the header', () => {
    const image = rgba(
      4,
      2,
      Array.from({ length: 8 }, () => [255, 0, 0, 255]),
    )
    const out = encodeLvglRgb565(image, { box: { width: 2, height: 2 }, resize: 'nearest' })
    expect(out).toMatchObject({ width: 2, height: 1, format: 'rgb565' })
    expect(out.bytes.length).toBe(12 + 2 * 1 * 2)
    expect(parseLvImageHeader(out.bytes)).toMatchObject({ width: 2, height: 1, stride: 4 })
    expect([...out.bytes.subarray(12)]).toEqual([0x00, 0xf8, 0x00, 0xf8])
    const same = encodeLvglRgb565(image)
    expect(same.width).toBe(4)
    expect(same.bytes.length).toBe(12 + 16)
  })
})

describe('wav', () => {
  test('int16 / float conversions clamp and round', () => {
    expect([...floatToInt16(new Float32Array([0, 1, -1, 0.5, 2, -2]))]).toEqual([
      0, 32767, -32768, 16384, 32767, -32768,
    ])
    expect([...int16ToFloat32(new Int16Array([0, -32768, 16384]))]).toEqual([0, -1, 0.5])
  })

  test('resample interpolates linearly', () => {
    const ramp = new Float32Array([0, 1, 2, 3])
    expect([...resample(ramp, 4, 8)]).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3])
    expect([...resample(ramp, 4, 2)]).toEqual([0, 2])
    expect(resample(ramp, 4, 4)).toBe(ramp)
    expect(resample(new Float32Array([1]), 44100, 16000).length).toBe(1)
    expect(resample(new Float32Array(44100), 44100, 16000).length).toBe(16000)
    expect(resample(new Float32Array(44100), 44100, 22050).length).toBe(22050)
  })

  test('mixToMono averages', () => {
    expect([...mixToMono([new Float32Array([1, 0]), new Float32Array([0, 0.5])])]).toEqual([0.5, 0.25])
  })

  test('encodeWav writes a canonical 16 kHz mono header and samples', () => {
    const source = { channels: [new Float32Array([0, 0.5, -0.5, 1])], sampleRate: 16000 }
    const wav = encodeWav(source)
    expect(wav.length).toBe(44 + 8)
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe('RIFF')
    expect(String.fromCharCode(...wav.subarray(8, 16))).toBe('WAVEfmt ')
    const view = new DataView(wav.buffer)
    expect(view.getUint32(4, true)).toBe(36 + 8)
    expect(view.getUint32(16, true)).toBe(16)
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint32(28, true)).toBe(32000)
    expect(view.getUint16(32, true)).toBe(2)
    expect(view.getUint16(34, true)).toBe(16)
    expect(String.fromCharCode(...wav.subarray(36, 40))).toBe('data')
    expect(view.getUint32(40, true)).toBe(8)
    expect([
      view.getInt16(44, true),
      view.getInt16(46, true),
      view.getInt16(48, true),
      view.getInt16(50, true),
    ]).toEqual([0, 16384, -16384, 32767])
    expect(parseWavHeader(wav)).toEqual({
      format: 1,
      sampleRate: 16000,
      channels: 1,
      bitsPerSample: 16,
      dataBytes: 8,
      frames: 4,
    })
  })

  test('encodeWav resamples 44.1 kHz stereo to 22.05 kHz, mono or stereo', () => {
    const left = new Float32Array(4410).fill(0.5)
    const right = new Float32Array(4410).fill(-0.5)
    const mono = encodeWav({ channels: [left, right], sampleRate: 44100 }, { sampleRate: 22050 })
    const monoHeader = parseWavHeader(mono)
    expect(monoHeader).toMatchObject({ sampleRate: 22050, channels: 1, frames: 2205 })
    expect(new DataView(mono.buffer).getInt16(44, true)).toBe(0)
    const stereo = encodeWav({ channels: [left, right], sampleRate: 44100 }, { sampleRate: 22050, channels: 2 })
    expect(parseWavHeader(stereo)).toMatchObject({ sampleRate: 22050, channels: 2, frames: 2205, dataBytes: 8820 })
    const view = new DataView(stereo.buffer)
    expect(view.getInt16(44, true)).toBe(16384)
    expect(view.getInt16(46, true)).toBe(-16384)
    // Int16 input and a mono source duplicated to stereo.
    const fromInt = encodeWav({ channels: [new Int16Array([1000, -1000])], sampleRate: 16000 }, { channels: 2 })
    const v = new DataView(fromInt.buffer)
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([1000, 1000, -1000])
    expect(() => encodeWav({ channels: [], sampleRate: 8000 })).toThrow(/No channels/)
    expect(() => encodeWav({ channels: [left], sampleRate: 44100 }, { sampleRate: 8000 as never })).toThrow(
      /Unsupported/,
    )
    expect(() => parseWavHeader(new Uint8Array(10))).toThrow(/RIFF/)
  })
})

describe('gif', () => {
  test('recognises the signature and reads the size', () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x20, 0x00, 0x00])
    expect(isGif(gif)).toBe(true)
    expect(gifSize(gif)).toEqual({ width: 16, height: 32 })
    expect(isGif(new Uint8Array([1, 2, 3]))).toBe(false)
    expect(() => gifSize(new Uint8Array(12))).toThrow(/Not a GIF/)
  })
})
