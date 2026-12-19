/**
 * The wiring model (docs/design-wiring.md): a **part** is a board, a module or a passive helper described by its
 * pins and headers (`part.yaml`); a **diagram** places part instances and joins their pins with wires; a **rule
 * set** says which joins are refused and why. Everything here is plain data: the checker derives the electrical
 * consequences from the facts a part states, so a part author rarely writes a rule.
 */
import type { VariantFacts } from '../types'

export const PART_VERSION = 1
export const RULES_VERSION = 1
export const DIAGRAM_VERSION = 1

/** What a pin is electrically. The matrix of a rule set is keyed by these. */
export const PIN_TYPES = [
  'power-out', // supplies a rail (a board's 3V3 pad)
  'power-in', // needs a supply (a module's VCC)
  'ground',
  'out', // push-pull output that always drives
  'in', // input that never drives
  'io', // a processor pin: input or output as the program says
  'open-drain', // pulls low or lets go (I2C lines, a button to ground)
  'analog', // analog input
  'passive', // no behaviour of its own (a breadboard hole)
  'nc', // must stay unconnected (pads wired to the flash chip)
] as const
export type PinType = (typeof PIN_TYPES)[number]

export const PART_KINDS = ['board', 'module', 'passive'] as const
export type PartKind = (typeof PART_KINDS)[number]

/** `refuse` rejects a wire as it is drawn; `error` lets the diagram stand but blocks an upload. */
export const LEVELS = ['refuse', 'error', 'warning', 'info'] as const
export type Level = (typeof LEVELS)[number]

export const HEADER_SIDES = ['left', 'right', 'top', 'bottom'] as const
export type HeaderSide = (typeof HEADER_SIDES)[number]

export const OUTLINE_SHAPES = ['rect', 'circle', 'polygon'] as const
export type OutlineShape = (typeof OUTLINE_SHAPES)[number]

/** Which way a row of pads runs, or a wire leaves a pad. */
export const DIRECTIONS = ['right', 'down', 'left', 'up'] as const
export type Direction = (typeof DIRECTIONS)[number]

/** Which way a wire leaves a pad; `any` for a pad with no body around it (a junction). */
export const EXITS = [...DIRECTIONS, 'any'] as const
export type Exit = (typeof EXITS)[number]

/** What a two-pin part is, where the checker needs to know. */
export const ELEMENTS = ['resistor', 'capacitor', 'diode', 'switch'] as const
export type Element = (typeof ELEMENTS)[number]

export const PARAM_TYPES = ['number', 'choice', 'boolean'] as const
export type ParamType = (typeof PARAM_TYPES)[number]

export const CONTROL_KINDS = ['button', 'switch', 'led', 'knob'] as const
export type ControlKind = (typeof CONTROL_KINDS)[number]

/** The pin facts a parameter may set (`volts: $voltage`). */
export const PARAM_FACTS = ['volts', 'tolerates', 'current'] as const
export type ParamFact = (typeof PARAM_FACTS)[number]

export interface PartPin {
  /** The key in `pins`: what a wire names (`board:IO6`). */
  id: string
  /** The pin's name in sentences and lists; the id when not given. */
  label: string
  /** The text printed beside the pad, when it is not the name (the MiniTV prints "1" for IO1). */
  silk?: string
  type: PinType
  /** The level the pin supplies or drives, in volts (`power-out`, `out`, `io`). */
  volts?: number
  /** The highest voltage the pin withstands. Unknown when absent: the voltage check then says nothing. */
  tolerates?: number
  /** `power-in`: the supply range `[min, max]` in volts. */
  needs?: [number, number]
  /** Milliamps: what a `power-out` can supply, what a `power-in` draws. */
  current?: number
  /** A module pin's fixed signal role (`i2c.sda`, `uart.tx`, `pwm.in`): keys of a rule set's `signals`. */
  role?: string
  /** A board pin's capabilities (`digital`, `pwm`, `adc`, `i2c`, `uart`, `spi`). */
  caps?: string[]
  /** Processor GPIO number (boards). */
  gpio?: number
  /** The logical pin id the firmware and the pin dropdowns use (the manifest's `pins[].id`). */
  firmwareId?: number
  /** Keys of a rule set's `tags` (`strapping`, `console`, `flash`). */
  tags?: string[]
  /** The part does not work with this pin left open. */
  mustConnect?: boolean
  note?: string
  /** Facts taken from a parameter of the placed part: fact -> parameter id (`resolvePart` fills them in). */
  from?: Partial<Record<ParamFact, string>>
}

/**
 * A row of pins in physical order. Where it sits is said one of four ways: `side` (an edge of a rectangle),
 * `edge` (an edge of a polygon), `arc` (part of a circle's rim) or `at` (explicit coordinates).
 */
export interface PartHeader {
  id: string
  /** Pin ids from the first to the last pad (top to bottom on `left`/`right`, left to right on `top`/`bottom`). */
  pins: string[]
  /** The edge of a rectangular body the row sits on. */
  side?: HeaderSide
  /** The edge of a polygon the row sits on: 0 is the edge from the first point to the second. */
  edge?: number
  /** Degrees clockwise from the top of a circular body: the pads are spread evenly from `from` to `to`. */
  arc?: { from: number; to: number }
  /** The first pad's place, in pin pitches from the top left corner of the outline's box. */
  at?: [number, number]
  /** `at`: which way the row runs from the first pad (default `right`). */
  direction?: Direction
  /** `at`: which way wires leave the pads (default: away from the middle of the body). */
  exit?: Exit
  /** `side`, `edge`: pitches to skip before the first pad. An `edge` row without it is centred on the edge. */
  offset?: number
  /** The distance between two pads, in pin pitches (default 1). */
  step?: number
  /** `side`, `edge`, `arc`: how far inside the outline the pads sit, in pin pitches (default 0: on the edge). */
  inset?: number
  /** The pads carry no names: the artwork names the rows (a breadboard's 170 holes). */
  unlabelled?: boolean
}

/** Which way round a part must be wired. */
export interface PartPolarity {
  /** The pin that goes to the higher voltage (an LED's anode). */
  plus: string
  /** The pin that goes towards ground (an LED's cathode). */
  minus: string
  /** A boolean parameter: the part is only polarised when it is set (an electrolytic capacitor). */
  when?: string
  /** The part burns out wired straight from a supply or an output to ground (an LED). */
  seriesResistor?: boolean
}

/** The shape of a part's body. Sizes are in pin pitches. */
export interface PartOutline {
  shape: OutlineShape
  /** `rect`: the body's size; computed from the pads when absent. */
  width?: number
  height?: number
  /** `circle`. */
  diameter?: number
  /** `polygon`: the corners in order, at least three. */
  points?: [number, number][]
}

/** The pin facts a version of a part may state differently (`variants.<id>.pins.<pin id>`). */
export const VARIANT_PIN_FACTS = ['note', 'tags', 'volts', 'tolerates', 'current'] as const

/** What one version of a pin says differently from the part as written. */
export type PartVariantPin = Partial<Pick<PartPin, (typeof VARIANT_PIN_FACTS)[number]>>

/**
 * One version of a part: what it is or draws differently from the part as written (`variants`). A board's part
 * names the manifest's variants and draws them only (`art`, `outline`): what a board's version does with its
 * pins, what it has and its facts are the manifest's. Any other part writes its versions here in full.
 */
export interface PartVariant {
  /** Shown on the switch (`V2`); required on a part that is no board. */
  name?: string
  description?: string
  /** How to tell this version apart by looking at it, shown under its picture. */
  looks?: string
  /** This version's picture: an SVG file in the part's folder. */
  art?: string
  /** That file's text, filled in when the part is loaded. */
  artSvg?: string
  /** This version's body shape: the same kind of shape and the same box as the part's, so no pad moves. */
  outline?: PartOutline
  /** Memory sizes in bytes. */
  facts?: VariantFacts
  /** Pins that say something else in this version, by pin id: the stated facts replace the part's. */
  pins?: Record<string, PartVariantPin>
  /** What this version has on top of the part as written (lower-case names). */
  features?: string[]
  /** What this version lacks that its driver offers: a module (`ir`) or one function of one (`pybit.ir_read`). */
  without?: string[]
}

/** A value the user sets on a placed part (a resistor's ohms, a supply's volts). */
export interface PartParam {
  id: string
  type: ParamType
  label: string
  default: number | string | boolean
  /** `number`: the allowed range, in the base unit. */
  min?: number
  max?: number
  /** `number`: unit name -> how many base units it is (`{Ω: 1, kΩ: 1000}`); the first is the base unit. */
  units?: Record<string, number>
  /** `number`: values offered as buttons beside the input (a supply's 3.3 and 5). */
  presets?: number[]
  /** `choice`: the values to choose from. */
  options?: string[]
}

/** A part's texts in one language; what is not given stays as the part states it. */
export interface PartTexts {
  name?: string
  description?: string
  /** Parameter id -> its label. */
  params?: Record<string, string>
}

/** Something on a part that is not wired: a key, a lamp. Drawn and named, so the board is recognised. */
export interface PartControl {
  id: string
  kind: ControlKind
  label: string
  /** Its place, in pin pitches from the top left corner of the outline's box. */
  at: [number, number]
  /** The processor pin it is wired to on the board, where there is one. */
  gpio?: number
  note?: string
}

export interface PartI2c {
  /** The addresses the part can be set to; the first is the default. */
  addresses: number[]
  /** Addresses of further chips on the module, always present (the AHT20 beside a BMP280). */
  fixed?: number[]
}

export interface PartDefinition {
  part: typeof PART_VERSION
  /** kebab-case, unique in a catalogue. */
  id: string
  name: string
  kind: PartKind
  /** Catalogue heading (`sensors`, `actuators`, `prototyping`). */
  category?: string
  description?: string
  /** Definition version saved with every instance in a project. */
  version: string
  /** The block pack the part loads in the Code tab. */
  pack?: string
  /**
   * What a module carries besides the chip (`i2c-pullups`, `pullup`, `supply-level`, `regulator`, `level-shifter`,
   * `resistor`).
   */
  onboard?: string[]
  i2c?: PartI2c
  /** What a two-pin part is electrically, where a check depends on it (a resistor makes a pull-up). */
  element?: Element
  polarity?: PartPolarity
  /** The picture drawn on the body: an SVG file in the part's folder (`art.svg`). */
  art?: string
  /** That file's text, filled in when the part is loaded. Drawn as an image, never inlined. */
  artSvg?: string
  /** The body's shape; a rectangle sized from the pads when absent. */
  outline?: PartOutline
  headers: PartHeader[]
  pins: Record<string, PartPin>
  /** Values set per placed part, by id. */
  params?: Record<string, PartParam>
  /** Keys and lamps on the part, by id. */
  controls?: Record<string, PartControl>
  /** Groups of pin ids joined inside the part (several GND pads, a breadboard rail). */
  internal?: string[][]
  /** Rule-set ids the part asks for besides the catalogue default. */
  profiles?: string[]
  /** The part's texts in other languages, by locale (`zh-cn`, `de`); see `localizePart`. */
  i18n?: Record<string, PartTexts>
  /** False when the pad order was not checked against the hardware: the drawing says so. */
  layoutVerified?: boolean
  /**
   * The part's versions by id. A board's: by the id of the manifest's variant, what that version draws. Any other
   * part's: each version in full, the first the one a new instance starts with.
   */
  variants?: Record<string, PartVariant>
}

/** One cell of the type matrix. */
export interface MatrixRule {
  a: PinType
  b: PinType
  level: Level
  code: string
  /** `{a}` and `{b}` name the two pins; `{a.volts}`, `{b.volts}` their levels. */
  message: string
}

export interface SignalRule {
  /** The roles this one may share a net with (TX joins RX). */
  joins?: string[]
  /** Several pins with this same role may share a net (I2C lines, a PWM signal to two servos). */
  shared?: boolean
  /** The capability a board pin needs to carry the signal (`i2c`, `pwm`, `adc`). */
  needs?: string
  /** A sentence added to a refusal (`TX goes to the other side's RX.`). */
  hint?: string
}

export interface TagRule {
  level: Level
  code: string
  message: string
}

/** The named checks the engine implements; a rule set only sets their level. */
export const CHECKS = [
  'voltage',
  'undervoltage',
  'rail-current',
  'unpowered-part',
  'must-connect',
  'i2c-address-clash',
  'i2c-pullup',
  'reserved-pin',
  'capability',
  'signal-clash',
  'reversed-polarity',
  'series-resistor',
  'pullup-voltage',
] as const
export type CheckName = (typeof CHECKS)[number]

export interface RuleSet {
  rules: typeof RULES_VERSION
  id: string
  matrix: MatrixRule[]
  signals: Record<string, SignalRule>
  /** A check left out keeps its built-in level; `off` disables it unless it is a protection. */
  checks: Partial<Record<CheckName, Level | 'off'>>
  tags: Record<string, TagRule>
}

export interface DiagramPart {
  /** Stable instance id, unique in the diagram; what wires and blocks refer to. */
  id: string
  /** The part definition's id. */
  part: string
  /** The definition version the instance was placed with. */
  version?: string
  name: string
  x: number
  y: number
  /** Degrees clockwise: 0, 90, 180 or 270. */
  rotation?: number
  /** Mirrored left to right before it is turned. */
  flip?: boolean
  /** Per-instance settings (`address` for an I2C part). */
  config?: Record<string, number | string | boolean>
  /**
   * A board's pins that are kept for one use: pin id -> one of the pin's capabilities (`i2c`, `pwm`). The
   * checker warns about a wire that brings another signal, and the Code tab offers the pin only to blocks that
   * fit.
   */
  functions?: Record<string, string>
}

export interface DiagramWire {
  id: string
  /** `<instance>:<pin>`. */
  from: string
  to: string
  color?: string
  /** Points the wire is pinned to on its way, in order, in pin pitches: where the user dragged it. */
  via?: [number, number][]
}

/** The files of a part that does not come with the editor, as text. */
export interface PartSource {
  /** The text of its `part.yaml`. */
  yaml: string
  /** The text of the picture `art` names. */
  art?: string
  /** Where the part was fetched from. */
  source?: string
}

/**
 * A part's pin whose wire to the board could not move when the board was changed (docs/design-board-switch.md
 * decision 5): the checker warns about it until it is wired again.
 */
export interface DiagramUnattached {
  /** `<instance>:<pin>` of the part's pin. */
  pin: string
  /** The pad of the old board it was wired to. */
  was: string
  /** The old board's name. */
  board: string
}
/**
 * A part plugged into another part's socket (docs/design-kits.md decision 6): the micro:bit's edge connector in
 * the Pybit's socket. The two headers are joined pin for pin by position, as if each pair were a wire, and the
 * plugged part is drawn in the socket (`placePlugged`).
 */
export interface DiagramPlug {
  /** The instance that is plugged in (the board). */
  part: string
  /** Its header that goes into the socket (`edge`). */
  header: string
  /** The instance with the socket, and the socket's header. */
  into: { part: string; header: string }
}

export interface Diagram {
  version: typeof DIAGRAM_VERSION
  parts: DiagramPart[]
  wires: DiagramWire[]
  /** Parts plugged into another part's socket: joined pin for pin, drawn in the socket, without wires. */
  plugs?: DiagramPlug[]
  /** The parts' pins left without their wire by a change of board. */
  unattached?: DiagramUnattached[]
  /**
   * The definitions of the placed parts that do not come with the editor, by part id, so the project opens
   * without the site they came from.
   */
  definitions?: Record<string, PartSource>
}

/** A pin of a placed part. */
export interface PinRef {
  /** `<instance>:<pin>`. */
  ref: string
  instance: string
  pin: string
}

/** One finding of the checker. */
export interface Verdict {
  /** Stable code, upper case (`SHORT-CIRCUIT`). */
  code: string
  level: Level
  /** The English message, placeholders filled in. */
  message: string
  /** The English sentence the message was made from, placeholders in place: what a translation is looked up by. */
  template: string
  /** The pins the finding is about (`<instance>:<pin>`), for highlighting. */
  pins: string[]
  /** The part instances the finding is about. */
  parts: string[]
  /** The values the message was built from, for a translated message. */
  values: Record<string, string>
}

/** A set of pins that are electrically one node. */
export interface Net {
  /** The lowest pin reference of the net, as a stable name. */
  id: string
  pins: string[]
}

/** Where a module pin ends up on the programmable board. */
export interface PinBinding {
  instance: string
  pin: string
  role: string | null
  /** The board pin on the same net; null when the pin reaches no board pin, or more than one. */
  boardPin: { instance: string; pin: string; label: string; gpio: number | null; firmwareId: number | null } | null
}

/** A bus the wiring implies (an I2C bus from where SDA and SCL of its parts land). */
export interface DerivedBus {
  protocol: 'i2c' | 'uart' | 'spi'
  /** Role -> board pin id (`sda`, `scl`; `tx`, `rx`; `clk`, `mosi` and, where a part has one, `miso`). */
  pins: Record<string, string>
  /** The part instances on the bus. */
  parts: string[]
}

export interface WiringBindings {
  /** The instance id of the programmable board, or null when the diagram has none. */
  board: string | null
  pins: PinBinding[]
  buses: DerivedBus[]
  /** The block packs the placed parts ask for, without duplicates. */
  packs: string[]
}

/** The part definitions a diagram is checked against, by id. */
export type Catalogue = Readonly<Record<string, PartDefinition | undefined>>
