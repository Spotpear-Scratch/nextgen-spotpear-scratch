/**
 * One small monochrome glyph per capability feature (16x16, `currentColor`), rendered next to a block's badge,
 * on library cards and in tooltips. Inline-able through `svgDataUrl`.
 */
import { svgDataUrl } from './bundled'
import { FEATURES } from './features'

const wrap = (title: string, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><title>${title}</title>${body}</svg>`

/** The glyph SVG text per feature. */
export const FEATURE_GLYPHS: Readonly<Record<string, string>> = Object.freeze({
  gpio: wrap(
    'GPIO',
    '<rect x="3" y="3" width="10" height="10" rx="1"/><path d="M6 1v2M10 1v2M6 13v2M10 13v2M1 6h2M1 10h2M13 6h2M13 10h2"/>',
  ),
  pwm: wrap('PWM', '<path d="M1 12h3V4h3v8h3V4h3v8h2"/>'),
  adc: wrap('ADC', '<path d="M1 10c2-6 4-6 6 0s4 6 6 0"/><path d="M1 13h14"/>'),
  dac: wrap('DAC', '<path d="M1 13h2v-3h2v-3h2V4h2v3h2v3h2v3h2"/>'),
  touch: wrap(
    'touch',
    '<path d="M8 15c-3 0-4-2-5-4l-1-3c0-1 1.5-1 2 0l1 2V3a1 1 0 0 1 2 0v5l4 1c1 .3 1.5 1 1.5 2v1c0 2-1.5 3-4.5 3z"/>',
  ),
  i2c: wrap(
    'I2C',
    '<path d="M1 5h14M1 11h14"/><circle cx="5" cy="5" r="1.5" fill="currentColor"/><circle cx="11" cy="11" r="1.5" fill="currentColor"/>',
  ),
  i3c: wrap(
    'I3C',
    '<path d="M1 4h14M1 8h14M1 12h14"/><circle cx="5" cy="4" r="1.5" fill="currentColor"/><circle cx="11" cy="8" r="1.5" fill="currentColor"/><circle cx="7" cy="12" r="1.5" fill="currentColor"/>',
  ),
  spi: wrap('SPI', '<path d="M1 4h14M1 8h14M1 12h14"/><path d="M4 2v4M12 6v4M8 10v4"/>'),
  uart: wrap('UART', '<path d="M2 5h5l2 6h5"/><path d="M2 11h5l2-6h5" opacity=".5"/>'),
  onewire: wrap('1-Wire', '<path d="M1 8h14"/><path d="M8 4v8"/><circle cx="8" cy="8" r="2" fill="currentColor"/>'),
  i2s: wrap('I2S', '<path d="M1 12l3-8 3 8 3-8 3 8"/>'),
  sd: wrap('SD card', '<path d="M5 2h6l2 2v10H3V4z"/><path d="M6 2v3M8 2v3M10 2v3"/>'),
  usb: wrap(
    'USB',
    '<path d="M8 2v11"/><path d="M8 5l3-1 M8 9l-3-1"/><circle cx="11" cy="4" r="1"/><rect x="4" y="7" width="2" height="2"/><path d="M6 13h4"/>',
  ),
  wifi: wrap(
    'Wi-Fi',
    '<path d="M2 6a9 9 0 0 1 12 0M4.5 9a5.5 5.5 0 0 1 7 0"/><circle cx="8" cy="12" r="1" fill="currentColor"/>',
  ),
  ble: wrap('Bluetooth', '<path d="M4 4l8 8-4 3V1l4 3-8 8"/>'),
  display: wrap('display', '<rect x="1.5" y="2.5" width="13" height="9" rx="1"/><path d="M5 14h6"/>'),
  'audio-out': wrap('speaker', '<path d="M2 6h3l4-3v10l-4-3H2z"/><path d="M11 6a3 3 0 0 1 0 4M13 4a6 6 0 0 1 0 8"/>'),
  'audio-in': wrap(
    'microphone',
    '<rect x="6" y="1.5" width="4" height="8" rx="2"/><path d="M4 7a4 4 0 0 0 8 0M8 11v3M6 14h4"/>',
  ),
  battery: wrap(
    'battery',
    '<rect x="1.5" y="5" width="11" height="6" rx="1"/><path d="M13 7v2"/><path d="M4 7v2M7 7v2"/>',
  ),
})

/**
 * The glyph SVG of a feature.
 * @param feature - a capability feature
 * @returns the SVG text
 * @throws {Error} for a feature outside the vocabulary
 */
export function featureGlyph(feature: string): string {
  const svg = FEATURE_GLYPHS[feature]
  if (!svg) throw new Error(`no glyph for feature "${feature}" (known: ${FEATURES.join(', ')})`)
  return svg
}

/**
 * The glyph of a feature as an `<img src>` (`currentColor` resolved to a fixed grey, since data URLs do not
 * inherit colour).
 * @param feature - a capability feature
 * @param color - the stroke colour (default a dark grey)
 * @returns a data URL
 */
export function featureGlyphDataUrl(feature: string, color = '#575e75'): string {
  return svgDataUrl(featureGlyph(feature).replace(/currentColor/g, color))
}
