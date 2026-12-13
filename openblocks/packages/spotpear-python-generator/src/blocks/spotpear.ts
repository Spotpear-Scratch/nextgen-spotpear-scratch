// Ported from openblock-blocks/generators/python/spotpear.js
//
// LEGACY notes that apply throughout this file (all preserved for fidelity):
//  * `.replace(/^\((.*)\)$/, "$1")` strips ONE pair of outer parentheses that
//    valueToCode may have added around an operator expression, e.g. `(1 + 2)`
//    becomes `1 + 2`. In fb562ce6 (default, golden reference) it is only applied
//    to the COLOR of `show`/`setBackgroundColor` and to the rgb reporter's
//    operands; ff3a7402 ("quick and dirty fix to the double parenthesis
//    problem") additionally applies it to every coordinate/colour argument of
//    drawLine/drawRectangle/drawCircle/drawPixel/show.
//  * `.replace(/#/y, '0x')` uses the sticky flag, so it only rewrites a `#` at
//    position 0 of the colour string (`#ff0000` -> `0xff0000`).
import type { PythonGenerator } from '../generator'
import { PyOrder } from '../order'
import { fieldValue, rawCode } from './helpers'

const stripParens = (s: string): string => s.replace(/^\((.*)\)$/, '$1')
// Paren-stripping that only happens in the ff3a7402 variant.
const stripParensFf = (gen: PythonGenerator, s: string): string =>
  gen.legacyVariant === 'ff3a7402' ? stripParens(s) : s
// `#rrggbb` -> `0xrrggbb` (+ ff3a7402 paren strip).
const hexColourFf = (gen: PythonGenerator, s: string): string => stripParensFf(gen, s.replace(/#/y, '0x'))
// `#rrggbb` -> `0xrrggbb` + paren strip, in both variants.
const hexColour = (s: string): string => s.replace(/#/y, '0x').replace(/^\((.*)\)$/, '$1')

/**
 * One operand of `spotpear_display_rgb`, folded the way the old generator did it.
 * @param operand - the operand's code, or 0 when the input is empty
 * @returns a literal clamped to 0..255, or the paren-stripped expression
 */
const rgbOperand = (operand: string | number): string | number =>
  typeof operand === 'string' && isNaN(Number(operand))
    ? stripParens(operand)
    : Math.max(0, Math.min(Number(operand), 255))

export default function registerSpotpear(generator: PythonGenerator): void {
  const forBlock = generator.forBlock
  const FC = PyOrder.FUNCTION_CALL

  forBlock.spotpear_pin_setDigitalOutput = function (block, gen) {
    const pin = fieldValue(block, 'PIN')
    const level = gen.valueToCode(block, 'LEVEL', FC) || 'LOW'
    return `pin${pin}.write_digital(${level})\n`
  }

  forBlock.spotpear_pin_menu_level = function (block) {
    const code = fieldValue(block, 'level') || '0'
    return [code, PyOrder.ATOMIC]
  }

  forBlock.spotpear_pin_setPwmOutput = function (block, gen) {
    const pin = fieldValue(block, 'PIN')
    const out = gen.valueToCode(block, 'OUT', FC) || '0'
    return `pin${pin}.write_analog(${out})\n`
  }

  forBlock.spotpear_pin_readDigitalPin = function (block) {
    const pin = fieldValue(block, 'PIN') || '0'
    return [`pin${pin}.read_digital()`, PyOrder.ATOMIC]
  }

  forBlock.spotpear_pin_pinTouched = function (block) {
    const pin = fieldValue(block, 'PIN') || '0'
    return [`pin${pin}.is_touched()`, PyOrder.ATOMIC]
  }

  forBlock.spotpear_timer_setTimer = function (block, gen) {
    const timer = fieldValue(block, 'TIMER')
    const value = gen.valueToCode(block, 'VALUE', FC) || '0'
    // Without a "when timer expires" hat the callback does not exist; default it to None (set_timer accepts
    // it). The default is emitted before the hats, so a hat's def replaces it (TODO 101).
    gen.customFunctions_[`default on_timer_trigger_timer${timer}`] = `on_timer_trigger_timer${timer} = None\n`
    return `set_timer(${timer}, ${value}, on_timer_trigger_timer${timer})\n`
  }

  forBlock.spotpear_display_setLED = function (block) {
    const state = fieldValue(block, 'STATE') || 0
    return `set_led(${state})\n`
  }

  forBlock.spotpear_display_drawLine = function (block, gen) {
    let x1 = gen.valueToCode(block, 'X1', FC) || ''
    let y1 = gen.valueToCode(block, 'Y1', FC) || ''
    let x2 = gen.valueToCode(block, 'X2', FC) || ''
    let y2 = gen.valueToCode(block, 'Y2', FC) || ''
    let color = gen.valueToCode(block, 'COLOR', FC) || ''
    const width = gen.valueToCode(block, 'WIDTH', FC) || ''
    color = hexColourFf(gen, color)
    x1 = stripParensFf(gen, x1)
    y1 = stripParensFf(gen, y1)
    x2 = stripParensFf(gen, x2)
    y2 = stripParensFf(gen, y2)
    // NOTE: width is never paren-stripped (old behaviour in both variants).
    return `draw_line(${x1}, ${y1}, ${x2}, ${y2}, ${color}, ${width})\n`
  }

  forBlock.spotpear_display_drawRectangle = function (block, gen) {
    let x1 = gen.valueToCode(block, 'X', FC) || ''
    let y1 = gen.valueToCode(block, 'Y', FC) || ''
    let width = gen.valueToCode(block, 'WIDTH', FC) || ''
    let height = gen.valueToCode(block, 'HEIGHT', FC) || ''
    let color = gen.valueToCode(block, 'COLOR', FC) || ''
    color = hexColourFf(gen, color)
    x1 = stripParensFf(gen, x1)
    y1 = stripParensFf(gen, y1)
    width = stripParensFf(gen, width)
    height = stripParensFf(gen, height)
    return `draw_rectangle(${x1}, ${y1}, ${width}, ${height}, ${color})\n`
  }

  forBlock.spotpear_display_drawCircle = function (block, gen) {
    let x1 = gen.valueToCode(block, 'X', FC) || ''
    let y1 = gen.valueToCode(block, 'Y', FC) || ''
    let radius = gen.valueToCode(block, 'RADIUS', FC) || ''
    let color = gen.valueToCode(block, 'COLOR', FC) || ''
    color = hexColourFf(gen, color)
    x1 = stripParensFf(gen, x1)
    y1 = stripParensFf(gen, y1)
    radius = stripParensFf(gen, radius)
    return `draw_circle(${x1}, ${y1}, ${radius}, ${color})\n`
  }

  forBlock.spotpear_display_showImage = function (block, gen) {
    let arg0 = gen.valueToCode(block, 'VALUE', PyOrder.ATOMIC) || '0'

    arg0 =
      `${arg0.slice(0, 5)}:${arg0.slice(5, 10)}:${arg0.slice(10, 15)}` +
      `:${arg0.slice(15, 20)}:${arg0.slice(20, 25)}`
    return `draw_grid( parse_matrix('${arg0}'), 5, 0xff0000, 128, 128 )\n`
  }

  forBlock.spotpear_display_showImage16x16 = function (block, gen) {
    let arg0 = gen.valueToCode(block, 'VALUE', PyOrder.ATOMIC) || '0'

    const rows: string[] = []
    for (let i = 0; i < 16; i++) {
      rows.push(arg0.slice(i * 16, (i + 1) * 16))
    }
    arg0 = rows.join(':')
    return `draw_grid( parse_matrix('${arg0}'), 1, 0xff0000, 128, 128 )\n`
  }

  forBlock.spotpear_display_show = function (block, gen) {
    const txt = gen.valueToCode(block, 'TEXT', FC) || ''
    let x1 = gen.valueToCode(block, 'X', FC) || ''
    let y1 = gen.valueToCode(block, 'Y', FC) || ''
    let color = gen.valueToCode(block, 'COLOR', FC) || ''
    color = hexColour(color)
    // LEGACY: SIZE is a dropdown *field* on this block (menu without
    // acceptReporters), not an input, so valueToCode always returns '' and
    // the size is always 14 regardless of the selected menu item. Preserved
    // (a fix would be `block.getFieldValue('SIZE') || '14'`).
    const size = gen.valueToCode(block, 'SIZE', FC) || '14'
    x1 = stripParensFf(gen, x1)
    y1 = stripParensFf(gen, y1)
    return `display_text_at_position(${txt}, ${x1}, ${y1}, ${color}, ${size})\n`
  }

  forBlock.spotpear_display_clearDisplay = function () {
    return 'clear_screen()\n'
  }

  forBlock.spotpear_display_setBackgroundColor = function (block, gen) {
    let color = gen.valueToCode(block, 'COLOR', FC) || ''
    color = hexColour(color)
    return `set_screen_background_color(${color})\n`
  }

  forBlock.spotpear_display_drawPixel = function (block, gen) {
    let x = gen.valueToCode(block, 'X', FC) || ''
    let y = gen.valueToCode(block, 'Y', FC) || ''
    let color = gen.valueToCode(block, 'COLOR', FC) || ''
    color = hexColourFf(gen, color)
    x = stripParensFf(gen, x)
    y = stripParensFf(gen, y)
    return `draw_pixel(${x}, ${y}, ${color})\n`
  }

  forBlock.spotpear_display_rgb = function (block, gen) {
    // LEGACY: the colour is folded at generation time with JS bit shifts, so
    // it only works for literal numbers; an expression (isNaN) is paren-
    // stripped and then shifted as a string, yielding a garbage number.
    // The result is a JS number, returned as-is (scrub_ stringifies it).
    const order = FC
    const cr = rgbOperand(gen.valueToCode(block, 'RED', order) || 0)
    const cg = rgbOperand(gen.valueToCode(block, 'GREEN', order) || 0)
    const cb = rgbOperand(gen.valueToCode(block, 'BLUE', order) || 0)

    const code = (Number(cr) << 16) + (Number(cg) << 8) + Number(cb) + 0x0
    return [rawCode(code), PyOrder.ATOMIC]
  }

  forBlock.spotpear_sensor_buttonIsPressed = function (block) {
    const key = fieldValue(block, 'KEY')
    return [`button_${key}.is_pressed()`, PyOrder.ATOMIC]
  }

  forBlock.spotpear_sensor_runningTime = function () {
    return ['running_time()', PyOrder.ATOMIC]
  }

  forBlock.spotpear_wireless_openWirelessCommunication = function (_block, gen) {
    gen.imports_.radio = 'import radio'
    return 'radio.on()\n'
  }

  forBlock.spotpear_wireless_closeWirelessCommunication = function (_block, gen) {
    gen.imports_.radio = 'import radio'
    return 'radio.off()\n'
  }

  forBlock.spotpear_wireless_resetWirelessCommunication = function (_block, gen) {
    gen.imports_.radio = 'import radio'
    return 'radio.reset()\n'
  }

  forBlock.spotpear_wireless_sendWirelessMessage = function (block, gen) {
    gen.imports_.radio = 'import radio'
    const msg = gen.valueToCode(block, 'TEXT', FC) || ''
    return `radio.send(str(${msg}))\n`
  }

  forBlock.spotpear_wireless_receiveWirelessMessage = function (_block, gen) {
    gen.imports_.radio = 'import radio'
    return ['radio.receive()', PyOrder.ATOMIC]
  }

  forBlock.spotpear_wireless_setWirelessCommunicationChannel = function (block, gen) {
    gen.imports_.radio = 'import radio'
    const ch = fieldValue(block, 'CH')
    return `radio.config(channel = ${ch})\n`
  }

  forBlock.spotpear_console_consolePrint = function (block, gen) {
    const msg = gen.valueToCode(block, 'TEXT', FC) || ''
    return `print(${msg})\n`
  }
}
