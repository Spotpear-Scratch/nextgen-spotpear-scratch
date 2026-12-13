/*
 * RGBA → RGB565 conversion for the flash asset store, plus the LVGL v9 binary image header.
 *
 * Everything here is pure (typed arrays in, typed arrays out) so it runs and is tested under Node; the
 * browser side (rasterising an SVG/PNG costume through a canvas) lives in the GUI (`lib/asset-convert.js`).
 *
 * LVGL v9 binary image layout (`lv_image_header_t`, 12 bytes, little-endian, followed by the pixel data):
 *
 *   offset  size  field
 *   0       1     magic      LV_IMAGE_HEADER_MAGIC = 0x19
 *   1       1     cf         colour format: LV_COLOR_FORMAT_RGB565 = 0x12
 *   2       2     flags      0 (not premultiplied, not compressed, not allocated)
 *   4       2     w          width in pixels
 *   6       2     h          height in pixels
 *   8       2     stride     bytes per row (w * 2 for RGB565)
 *   10      2     reserved_2 0
 *   12      ...   data       h rows of stride bytes, RGB565 pixels little-endian (`byteSwap` flips each pair)
 *
 * This is what `lv_bin_decoder` expects of a `.bin` file, so a stored asset can be shown with
 * `lv.image.set_src(img, 'S:/assets/<file>')` on a v9 build without further conversion.
 */

/** LVGL v9 `LV_IMAGE_HEADER_MAGIC`. */
export const LV_IMAGE_HEADER_MAGIC = 0x19
/** LVGL v9 `LV_COLOR_FORMAT_RGB565`. */
export const LV_COLOR_FORMAT_RGB565 = 0x12
/** Size of `lv_image_header_t`. */
export const LV_IMAGE_HEADER_SIZE = 12

export interface RgbaImage {
  width: number
  height: number
  /** `width * height * 4` bytes, row-major RGBA (what `ImageData.data` holds). */
  data: Uint8Array | Uint8ClampedArray
}

export interface Rgb565Options {
  /** Emit the high byte first (for `LV_COLOR_16_SWAP` builds). Default false: little-endian. */
  byteSwap?: boolean
  /** Colour transparent pixels are blended over, `[r, g, b]`. Default black. */
  background?: [number, number, number]
}

export type ResizeMode = 'nearest' | 'bilinear'

/**
 * Pack one pixel as RGB565.
 * @param r Red 0..255.
 * @param g Green 0..255.
 * @param b Blue 0..255.
 * @returns The 16-bit value.
 */
export function packRgb565(r: number, g: number, b: number): number {
  return ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3)
}

/**
 * Convert RGBA pixels to RGB565 bytes. Alpha is blended over `background` (the store keeps plain RGB565).
 * @param image The RGBA source.
 * @param options Byte order and background.
 * @returns `width * height * 2` bytes.
 */
export function rgbaToRgb565(image: RgbaImage, options: Rgb565Options = {}): Uint8Array {
  const { width, height, data } = image
  if (data.length < width * height * 4) throw new Error('RGBA data is shorter than width * height * 4')
  const [br, bg, bb] = options.background ?? [0, 0, 0]
  const swap = options.byteSwap === true
  const out = new Uint8Array(width * height * 2)
  for (let i = 0, o = 0; i < width * height; i++, o += 2) {
    const p = i * 4
    const a = data[p + 3]
    let r = data[p]
    let g = data[p + 1]
    let b = data[p + 2]
    if (a < 255) {
      r = Math.round((r * a + br * (255 - a)) / 255)
      g = Math.round((g * a + bg * (255 - a)) / 255)
      b = Math.round((b * a + bb * (255 - a)) / 255)
    }
    const v = packRgb565(r, g, b)
    if (swap) {
      out[o] = v >> 8
      out[o + 1] = v & 0xff
    } else {
      out[o] = v & 0xff
      out[o + 1] = v >> 8
    }
  }
  return out
}

/**
 * The largest size with the source's aspect ratio that fits in a box.
 * @param width Source width in pixels.
 * @param height Source height in pixels.
 * @param boxWidth Width the result may not exceed.
 * @param boxHeight Height the result may not exceed.
 * @param upscale Whether a smaller source grows to fill the box. Default true.
 * @returns The fitted size (at least 1 × 1).
 */
export function fitInBox(
  width: number,
  height: number,
  boxWidth: number,
  boxHeight: number,
  upscale = true,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 1, height: 1 }
  let scale = Math.min(boxWidth / width, boxHeight / height)
  if (!upscale && scale > 1) scale = 1
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/**
 * Resample an RGBA image to a new size.
 * @param image The source.
 * @param width Target width.
 * @param height Target height.
 * @param mode `nearest` or `bilinear` (default).
 * @returns A new RGBA image (the source itself when the size does not change).
 */
export function resizeRgba(
  image: RgbaImage,
  width: number,
  height: number,
  mode: ResizeMode = 'bilinear',
): RgbaImage {
  if (width === image.width && height === image.height) return image
  if (width <= 0 || height <= 0) throw new Error('Target size must be positive')
  const src = image.data
  const sw = image.width
  const sh = image.height
  const out = new Uint8Array(width * height * 4)
  const xRatio = sw / width
  const yRatio = sh / height
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      if (mode === 'nearest') {
        const sx = Math.min(sw - 1, Math.floor((x + 0.5) * xRatio))
        const sy = Math.min(sh - 1, Math.floor((y + 0.5) * yRatio))
        const p = (sy * sw + sx) * 4
        out[o] = src[p]
        out[o + 1] = src[p + 1]
        out[o + 2] = src[p + 2]
        out[o + 3] = src[p + 3]
        continue
      }
      // Bilinear: sample at pixel centres, clamp at the edges.
      const fx = Math.max(0, Math.min(sw - 1, (x + 0.5) * xRatio - 0.5))
      const fy = Math.max(0, Math.min(sh - 1, (y + 0.5) * yRatio - 0.5))
      const x0 = Math.floor(fx)
      const y0 = Math.floor(fy)
      const x1 = Math.min(sw - 1, x0 + 1)
      const y1 = Math.min(sh - 1, y0 + 1)
      const tx = fx - x0
      const ty = fy - y0
      const p00 = (y0 * sw + x0) * 4
      const p10 = (y0 * sw + x1) * 4
      const p01 = (y1 * sw + x0) * 4
      const p11 = (y1 * sw + x1) * 4
      for (let c = 0; c < 4; c++) {
        const top = src[p00 + c] * (1 - tx) + src[p10 + c] * tx
        const bottom = src[p01 + c] * (1 - tx) + src[p11 + c] * tx
        out[o + c] = Math.round(top * (1 - ty) + bottom * ty)
      }
    }
  }
  return { width, height, data: out }
}

export interface LvImageHeaderFields {
  /** Colour format. Default `LV_COLOR_FORMAT_RGB565`. */
  cf?: number
  width: number
  height: number
  /** Bytes per row. Default `width * 2`. */
  stride?: number
  /** Header flags. Default 0. */
  flags?: number
}

export interface LvImageHeader {
  magic: number
  cf: number
  flags: number
  width: number
  height: number
  stride: number
}

/**
 * Write an LVGL v9 `lv_image_header_t` (see the layout at the top of this file).
 * @param fields Width, height and optional colour format / stride / flags.
 * @returns The 12 header bytes.
 */
export function lvImageHeader(fields: LvImageHeaderFields): Uint8Array {
  const cf = fields.cf ?? LV_COLOR_FORMAT_RGB565
  const stride = fields.stride ?? fields.width * 2
  const flags = fields.flags ?? 0
  const ranges: [string, number, number][] = [
    ['width', fields.width, 0xffff],
    ['height', fields.height, 0xffff],
    ['stride', stride, 0xffff],
    ['flags', flags, 0xffff],
    ['cf', cf, 0xff],
  ]
  for (const [name, value, max] of ranges) {
    if (!Number.isInteger(value) || value < 0 || value > max) {
      throw new Error(`LVGL header ${name} out of range: ${value}`)
    }
  }
  const header = new Uint8Array(LV_IMAGE_HEADER_SIZE)
  const view = new DataView(header.buffer)
  header[0] = LV_IMAGE_HEADER_MAGIC
  header[1] = cf
  view.setUint16(2, flags, true)
  view.setUint16(4, fields.width, true)
  view.setUint16(6, fields.height, true)
  view.setUint16(8, stride, true)
  view.setUint16(10, 0, true)
  return header
}

/**
 * Parse an LVGL v9 image header (the inverse of `lvImageHeader`).
 * @param bytes A binary image (at least 12 bytes).
 * @returns The header fields.
 */
export function parseLvImageHeader(bytes: Uint8Array): LvImageHeader {
  if (bytes.length < LV_IMAGE_HEADER_SIZE) throw new Error('Too short for an LVGL image header')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return {
    magic: bytes[0],
    cf: bytes[1],
    flags: view.getUint16(2, true),
    width: view.getUint16(4, true),
    height: view.getUint16(6, true),
    stride: view.getUint16(8, true),
  }
}

export interface EncodeLvglOptions extends Rgb565Options {
  /** Fit the image into this box first (aspect ratio kept). */
  box?: { width: number; height: number }
  /** Resampling when a resize happens. Default bilinear. */
  resize?: ResizeMode
  /** Grow a small source to the box. Default true. */
  upscale?: boolean
}

export interface LvglImage {
  bytes: Uint8Array
  width: number
  height: number
  format: 'rgb565'
}

/**
 * Turn RGBA pixels into a complete LVGL v9 binary image (header + RGB565 data), optionally resized to a box.
 * @param image The RGBA source.
 * @param options Box, resampling, byte order, background.
 * @returns The file bytes and the final size.
 */
export function encodeLvglRgb565(image: RgbaImage, options: EncodeLvglOptions = {}): LvglImage {
  let source = image
  if (options.box) {
    const size = fitInBox(image.width, image.height, options.box.width, options.box.height, options.upscale)
    source = resizeRgba(image, size.width, size.height, options.resize)
  }
  const pixels = rgbaToRgb565(source, options)
  const header = lvImageHeader({ width: source.width, height: source.height })
  const bytes = new Uint8Array(header.length + pixels.length)
  bytes.set(header, 0)
  bytes.set(pixels, header.length)
  return { bytes, width: source.width, height: source.height, format: 'rgb565' }
}
