/**
 * RGBA → LVGL v9 indexed images (I4 / I8) for sprite costumes on the flash file system.
 *
 * An indexed image is the 12-byte `lv_image_header_t` (see rgb565.ts), a palette of 2^bits entries as
 * `lv_color32_t` (bytes blue, green, red, alpha) and then the pixels, `bits` per pixel, most significant
 * first, rows padded to `stride` bytes. Palette entry 0 is fully transparent and every pixel whose alpha is
 * below the threshold maps to it, so a costume keeps its outline over the canvas. A 32×32 costume is
 * 12 + 64 + 512 bytes as I4. LVGL streams the file while it draws, so nothing of this stays in RAM.
 *
 * Colours are quantised to the panel's RGB565 before counting, then reduced with median cut when the
 * costume has more colours than the palette holds (15 for I4, 255 for I8). `swapGB` exchanges the green
 * and blue channels of the palette for a panel that shows them exchanged (the MiniTV).
 */
import { LV_IMAGE_HEADER_SIZE, lvImageHeader, type RgbaImage } from './rgb565'

/** LVGL v9 `LV_COLOR_FORMAT_I4`. */
export const LV_COLOR_FORMAT_I4 = 0x09
/** LVGL v9 `LV_COLOR_FORMAT_I8`. */
export const LV_COLOR_FORMAT_I8 = 0x0a

export type IndexedBits = 4 | 8

export interface IndexedOptions {
  /** Palette depth, or `'auto'` (default): I4 when 15 colours suffice, I8 otherwise. */
  bits?: IndexedBits | 'auto'
  /** Exchange the green and blue channels of the palette. Default false. */
  swapGB?: boolean
  /** Pixels with alpha below this are transparent (palette entry 0). Default 128. */
  alphaThreshold?: number
}

export interface Quantized {
  /** Opaque palette colours as `[r, g, b]`, without the transparent entry 0. */
  palette: [number, number, number][]
  /** One palette index per pixel (0 = transparent), row-major. */
  indices: Uint8Array
}

export interface IndexedImage {
  bytes: Uint8Array
  width: number
  height: number
  bits: IndexedBits
  /** Opaque colours in the palette. */
  colors: number
}

/**
 * A colour quantised to what an RGB565 panel can show.
 * @param r Red, 0..255.
 * @param g Green, 0..255.
 * @param b Blue, 0..255.
 * @returns The colour as 0xRRGGBB with the bits RGB565 drops cleared.
 */
const to565 = (r: number, g: number, b: number): number => ((r & 0xf8) << 16) | ((g & 0xfc) << 8) | (b & 0xf8)

/**
 * Pad an image with transparent pixels so that a point of it becomes the centre of the result. Sprites are
 * positioned by their costume's rotation centre, and LVGL positions an image by its corner: centring the
 * pivot lets the firmware place a sprite with one subtraction.
 * @param image The RGBA source.
 * @param pivotX Pivot x in image pixels (may be fractional).
 * @param pivotY Pivot y in image pixels.
 * @returns A new image whose centre is the pivot (the source itself when already centred).
 */
export function padToPivot(image: RgbaImage, pivotX: number, pivotY: number): RgbaImage {
  const { width, height, data } = image
  const px = Math.round(pivotX)
  const py = Math.round(pivotY)
  const newWidth = 2 * Math.max(px, width - px)
  const newHeight = 2 * Math.max(py, height - py)
  if (newWidth === width && newHeight === height) return image
  const out = new Uint8Array(newWidth * newHeight * 4)
  const offsetX = newWidth / 2 - px
  const offsetY = newHeight / 2 - py
  for (let y = 0; y < height; y++) {
    const src = y * width * 4
    const dst = ((y + offsetY) * newWidth + offsetX) * 4
    out.set(data.subarray(src, src + width * 4), dst)
  }
  return { width: newWidth, height: newHeight, data: out }
}

interface Box {
  colors: number[]
  counts: number[]
}

const channel = (c: number, i: number): number => (c >> (16 - 8 * i)) & 0xff

/**
 * Median cut: split the colour set until `max` boxes remain, then average each box.
 * @param histogram Colour → pixel count.
 * @param max Palette size.
 * @returns The palette.
 */
function medianCut(histogram: Map<number, number>, max: number): [number, number, number][] {
  const boxes: Box[] = [{ colors: [...histogram.keys()], counts: [...histogram.values()] }]
  while (boxes.length < max) {
    let widest = -1
    let widestRange = 0
    let widestChannel = 0
    boxes.forEach((box, index) => {
      if (box.colors.length < 2) return
      for (let ch = 0; ch < 3; ch++) {
        let lo = 255
        let hi = 0
        for (const c of box.colors) {
          const v = channel(c, ch)
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
        if (hi - lo > widestRange) {
          widestRange = hi - lo
          widest = index
          widestChannel = ch
        }
      }
    })
    if (widest < 0) break
    const box = boxes[widest]
    const order = box.colors
      .map((_, i) => i)
      .sort((a, b) => channel(box.colors[a], widestChannel) - channel(box.colors[b], widestChannel))
    const total = box.counts.reduce((a, b) => a + b, 0)
    let acc = 0
    let cut = 0
    while (cut < order.length - 1 && acc + box.counts[order[cut]] < total / 2) {
      acc += box.counts[order[cut]]
      cut++
    }
    const pick = (ids: number[]): Box => ({
      colors: ids.map((i) => box.colors[i]),
      counts: ids.map((i) => box.counts[i]),
    })
    boxes.splice(widest, 1, pick(order.slice(0, cut + 1)), pick(order.slice(cut + 1)))
  }
  return boxes.map((box) => {
    let r = 0
    let g = 0
    let b = 0
    let n = 0
    box.colors.forEach((c, i) => {
      const w = box.counts[i]
      r += channel(c, 0) * w
      g += channel(c, 1) * w
      b += channel(c, 2) * w
      n += w
    })
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)]
  })
}

/**
 * Reduce an RGBA image to at most `maxColors` opaque colours plus transparency.
 * @param image The RGBA source.
 * @param maxColors Palette size without the transparent entry (15 for I4).
 * @param alphaThreshold Pixels below it are transparent.
 * @returns The palette and one index per pixel.
 */
export function quantize(image: RgbaImage, maxColors: number, alphaThreshold = 128): Quantized {
  const { width, height, data } = image
  const histogram = new Map<number, number>()
  const n = width * height
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] < alphaThreshold) continue
    const c = to565(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
    histogram.set(c, (histogram.get(c) ?? 0) + 1)
  }
  let palette: [number, number, number][]
  if (histogram.size <= maxColors) {
    palette = [...histogram.keys()].map((c) => [channel(c, 0), channel(c, 1), channel(c, 2)])
  } else {
    palette = medianCut(histogram, maxColors)
  }
  const cache = new Map<number, number>()
  const nearest = (c: number): number => {
    const hit = cache.get(c)
    if (hit !== undefined) return hit
    let best = 0
    let bestDist = Infinity
    palette.forEach(([r, g, b], index) => {
      const dr = r - channel(c, 0)
      const dg = g - channel(c, 1)
      const db = b - channel(c, 2)
      const dist = dr * dr + dg * dg + db * db
      if (dist < bestDist) {
        bestDist = dist
        best = index
      }
    })
    cache.set(c, best + 1)
    return best + 1
  }
  const indices = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] < alphaThreshold) continue
    indices[i] = nearest(to565(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]))
  }
  return { palette, indices }
}

/**
 * Encode an RGBA image as an LVGL indexed binary image.
 * @param image The RGBA source (already sized and centred).
 * @param options Depth, channel exchange, alpha threshold.
 * @returns The file bytes with their geometry.
 */
export function encodeLvglIndexed(image: RgbaImage, options: IndexedOptions = {}): IndexedImage {
  const threshold = options.alphaThreshold ?? 128
  const wanted = options.bits ?? 'auto'
  let bits: IndexedBits = wanted === 8 ? 8 : 4
  let quantized = quantize(image, bits === 4 ? 15 : 255, threshold)
  if (wanted === 'auto' && quantized.palette.length >= 15) {
    // Exact count: 15 colours fit I4; only re-quantise when the histogram needed reducing.
    const exact = quantize(image, 255, threshold)
    if (exact.palette.length > 15) {
      bits = 8
      quantized = exact
    }
  }
  const { width, height } = image
  const entries = 1 << bits
  const stride = bits === 4 ? Math.ceil(width / 2) : width
  const header = lvImageHeader({ cf: bits === 4 ? LV_COLOR_FORMAT_I4 : LV_COLOR_FORMAT_I8, width, height, stride })
  const bytes = new Uint8Array(LV_IMAGE_HEADER_SIZE + entries * 4 + stride * height)
  bytes.set(header, 0)
  let at = LV_IMAGE_HEADER_SIZE + 4 // entry 0 stays 0,0,0,0: transparent
  for (const [r, g, b] of quantized.palette) {
    const [gg, bb] = options.swapGB ? [b, g] : [g, b]
    bytes[at] = bb
    bytes[at + 1] = gg
    bytes[at + 2] = r
    bytes[at + 3] = 255
    at += 4
  }
  const pixels = LV_IMAGE_HEADER_SIZE + entries * 4
  const { indices } = quantized
  for (let y = 0; y < height; y++) {
    const row = pixels + y * stride
    for (let x = 0; x < width; x++) {
      const index = indices[y * width + x]
      if (bits === 8) {
        bytes[row + x] = index
      } else if (x % 2 === 0) {
        bytes[row + (x >> 1)] |= index << 4
      } else {
        bytes[row + (x >> 1)] |= index
      }
    }
  }
  return { bytes, width, height, bits, colors: quantized.palette.length }
}

/**
 * Read back an indexed image (the inverse of `encodeLvglIndexed`, for tests and previews).
 * @param bytes The file bytes.
 * @returns Geometry, depth, palette (with entry 0) as `[r, g, b, a]` and the indices.
 */
export function decodeLvglIndexed(bytes: Uint8Array): {
  width: number
  height: number
  bits: IndexedBits
  palette: [number, number, number, number][]
  indices: Uint8Array
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const cf = bytes[1]
  if (cf !== LV_COLOR_FORMAT_I4 && cf !== LV_COLOR_FORMAT_I8)
    throw new Error(`not an indexed LVGL image (cf 0x${cf.toString(16)})`)
  const bits: IndexedBits = cf === LV_COLOR_FORMAT_I4 ? 4 : 8
  const width = view.getUint16(4, true)
  const height = view.getUint16(6, true)
  const stride = view.getUint16(8, true)
  const entries = 1 << bits
  const palette: [number, number, number, number][] = []
  for (let i = 0; i < entries; i++) {
    const at = LV_IMAGE_HEADER_SIZE + i * 4
    palette.push([bytes[at + 2], bytes[at + 1], bytes[at], bytes[at + 3]])
  }
  const pixels = LV_IMAGE_HEADER_SIZE + entries * 4
  const indices = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = pixels + y * stride + (bits === 8 ? x : x >> 1)
      indices[y * width + x] = bits === 8 ? bytes[at] : x % 2 === 0 ? bytes[at] >> 4 : bytes[at] & 0x0f
    }
  }
  return { width, height, bits, palette, indices }
}
