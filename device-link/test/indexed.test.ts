import { describe, expect, test } from 'vitest'
import {
  decodeLvglIndexed,
  encodeLvglIndexed,
  LV_COLOR_FORMAT_I4,
  LV_COLOR_FORMAT_I8,
  padToPivot,
  quantize,
} from '../src/index'

const rgba = (width: number, height: number, fill: (x: number, y: number) => number[]) => {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(fill(x, y), (y * width + x) * 4)
  }
  return { width, height, data }
}

describe('padToPivot', () => {
  test('pads so the pivot becomes the centre, transparent elsewhere', () => {
    const image = rgba(4, 2, () => [255, 0, 0, 255])
    const padded = padToPivot(image, 1, 0) // pivot near the top-left corner
    expect([padded.width, padded.height]).toEqual([6, 4])
    // centre of the result is (3, 2); the source's (1, 0) lands there
    const at = (x: number, y: number) => Array.from(padded.data.subarray((y * 6 + x) * 4, (y * 6 + x) * 4 + 4))
    expect(at(3, 2)).toEqual([255, 0, 0, 255])
    expect(at(2, 2)).toEqual([255, 0, 0, 255])
    expect(at(0, 0)).toEqual([0, 0, 0, 0])
    expect(at(5, 3)).toEqual([255, 0, 0, 255])
    expect(at(1, 3)).toEqual([0, 0, 0, 0])
  })
  test('returns the source when the pivot is the centre already', () => {
    const image = rgba(4, 4, () => [0, 0, 0, 255])
    expect(padToPivot(image, 2, 2)).toBe(image)
  })
})

describe('quantize', () => {
  test('few colours: exact palette, transparent pixels map to index 0', () => {
    const image = rgba(4, 1, (x) => (x === 3 ? [9, 9, 9, 10] : x === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255]))
    const q = quantize(image, 15)
    expect(q.palette).toHaveLength(2)
    expect(Array.from(q.indices)).toEqual([1, 2, 2, 0])
  })
  test('many colours reduce to the palette size and every pixel gets a nearest entry', () => {
    const image = rgba(16, 16, (x, y) => [x * 16, y * 16, 128, 255])
    const q = quantize(image, 15)
    expect(q.palette.length).toBeLessThanOrEqual(15)
    expect(q.palette.length).toBeGreaterThan(8)
    expect(Array.from(q.indices).every((i) => i >= 1 && i <= q.palette.length)).toBe(true)
  })
})

describe('encodeLvglIndexed', () => {
  test('I4 layout: header, 16 BGRA palette entries, two pixels per byte, stride rounds up', () => {
    const image = rgba(3, 2, (x, y) =>
      y === 1 && x === 2 ? [0, 0, 0, 0] : x === 0 ? [255, 128, 0, 255] : [0, 255, 0, 255],
    )
    const out = encodeLvglIndexed(image)
    expect(out.bits).toBe(4)
    expect(out.colors).toBe(2)
    expect(out.bytes.length).toBe(12 + 64 + 2 * 2)
    expect(out.bytes[0]).toBe(0x19)
    expect(out.bytes[1]).toBe(LV_COLOR_FORMAT_I4)
    expect(Array.from(out.bytes.subarray(12, 16))).toEqual([0, 0, 0, 0]) // entry 0 transparent
    const decoded = decodeLvglIndexed(out.bytes)
    expect([decoded.width, decoded.height]).toEqual([3, 2])
    expect(decoded.palette[1]).toEqual([248, 128, 0, 255]) // red quantised to RGB565
    expect(decoded.palette[2]).toEqual([0, 252, 0, 255]) // green quantised to RGB565 (6 bits)
    expect(Array.from(decoded.indices)).toEqual([1, 2, 2, 1, 2, 0])
  })
  test('swapGB exchanges the green and blue channels of the palette', () => {
    const image = rgba(1, 1, () => [255, 200, 0, 255])
    const out = encodeLvglIndexed(image, { swapGB: true })
    expect(decodeLvglIndexed(out.bytes).palette[1]).toEqual([248, 0, 200, 255])
  })
  test('auto picks I8 when a costume has more than 15 colours, 4 when forced', () => {
    const image = rgba(8, 8, (x, y) => [x * 32, y * 32, 0, 255])
    const auto = encodeLvglIndexed(image)
    expect(auto.bits).toBe(8)
    expect(auto.bytes[1]).toBe(LV_COLOR_FORMAT_I8)
    expect(auto.bytes.length).toBe(12 + 256 * 4 + 64)
    expect(auto.colors).toBe(64)
    const forced = encodeLvglIndexed(image, { bits: 4 })
    expect(forced.bits).toBe(4)
    expect(forced.colors).toBeLessThanOrEqual(15)
  })
})
