/**
 * MakeCode TypeScript -> MicroPython for the micro:bit V2, and `//%` annotations -> SpotPear blocks.
 *
 * The extension's files are parsed with the TypeScript compiler (handed in, so this module never loads it) through
 * an in-memory compiler host: nothing is read from a disk and nothing of the extension is run.
 */
import type { BoardArgument, BoardBlock, BoardMenu } from '@spotpear/boards'
import type * as TS from 'typescript'
import type { EventFunction, FlaggedItem, NativeFunction, TypeScriptModule } from './types'

/** A block before grouping: MakeCode orders blocks by weight and separates groups. */
export interface DraftBlock {
  block: BoardBlock
  group: string
  weight: number
}

export interface Translation {
  /** The namespace whose blocks became the pack. */
  namespace: string
  /** The Python module the blocks import (the driver's file name without `.py`). */
  moduleName: string
  category: { id: string; name: string; color1: string; color2: string; color3: string }
  blocks: DraftBlock[]
  menus: Partial<Record<string, BoardMenu>>
  python: string
  /** opcode -> the `_locales` key of its block text and how its placeholders map to argument names. */
  blockTexts: Record<string, { key: string; placeholder: Record<string, string> }>
  /** menu name -> the `_locales` key prefix of its items (`pybit.PybitWheels`) and its members. */
  menuTexts: Record<string, { prefix: string; members: string[] }>
  translated: string[]
  flagged: FlaggedItem[]
  native: NativeFunction[]
  events: EventFunction[]
  warnings: string[]
}

/** Raised when an extension has nothing the importer can turn into blocks. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportError'
  }
}

type Attrs = Partial<Record<string, string>>

/**
 * A C++ function's name in its native module: `@spotpear/native-build`'s `snake()`, which the driver's calls must match.
 * @param s the C++ name (`readIRCode`)
 * @returns the Python name (`read_ircode`)
 */
export const nativeSnake = (s: string): string => s.replace(/(?<=[a-z0-9])([A-Z])/g, '_$1').toLowerCase()

export const snake = (s: string): string =>
  s
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()

const PY_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise',
  'return', 'try', 'while', 'with', 'yield', 'None', 'True', 'False',
]) // prettier-ignore
const PY_RESERVED = new Set([
  ...PY_KEYWORDS,
  // builtins and micro:bit names the generated code calls
  'str', 'int', 'float', 'len', 'abs', 'min', 'max', 'round', 'print', 'range', 'list', 'bytes', 'bytearray', 'ord',
  'chr', 'sleep', 'display', 'i2c', 'spi', 'uart', 'math', 'utime', 'machine', 'ustruct', 'music', 'random', 'id',
  'type', 'pin0', 'pin1', 'pin2', 'button_a', 'button_b', 'self', 'accelerometer', 'Image', 'sum',
]) // prettier-ignore
const pyName = (n: string): string => {
  const clean = n.replace(/\$/g, '_S')
  return PY_RESERVED.has(clean) ? `${clean}_` : clean
}
/**
 * An attribute name: only Python's keywords need a change (`effect.None`, `e.from`).
 * @param n - the TypeScript name
 * @returns the Python name
 */
const pyAttr = (n: string): string => (PY_KEYWORDS.has(n) ? `${n}_` : n)
const pyString = (s: string): string => JSON.stringify(s)

/** micro:bit V2 edge connector pins MicroPython names `pin0`..`pin20`. */
const MICROBIT_PINS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19, 20]
const ANALOG_PINS = [0, 1, 2, 3, 4, 10]
/** MakeCode's pin types, shown as a menu of pins whose value is the MicroPython pin object. */
const PIN_MENUS: Record<string, number[]> = {
  DigitalPin: MICROBIT_PINS,
  AnalogPin: MICROBIT_PINS,
  AnalogInPin: ANALOG_PINS,
}
const PIN = (n: string): string | null => {
  const m = /^(?:DigitalPin|AnalogPin|AnalogInPin)\.P(\d+)$/.exec(n)
  return m ? `pin${m[1]}` : null
}
const PULL: Record<string, string> = {
  'PinPullMode.PullUp': 'PULL_UP',
  'PinPullMode.PullDown': 'PULL_DOWN',
  'PinPullMode.PullNone': 'NO_PULL',
}
/** MakeCode's IconNames -> MicroPython's Image constants. */
const ICONS: Record<string, string> = {
  Heart: 'HEART', SmallHeart: 'HEART_SMALL', Yes: 'YES', No: 'NO', Happy: 'HAPPY', Sad: 'SAD', Confused: 'CONFUSED',
  Angry: 'ANGRY', Asleep: 'ASLEEP', Surprised: 'SURPRISED', Silly: 'SILLY', Fabulous: 'FABULOUS', Meh: 'MEH',
  TShirt: 'TSHIRT', Rollerskate: 'ROLLERSKATE', Duck: 'DUCK', House: 'HOUSE', Tortoise: 'TORTOISE',
  Butterfly: 'BUTTERFLY', StickFigure: 'STICKFIGURE', Ghost: 'GHOST', Sword: 'SWORD', Giraffe: 'GIRAFFE',
  Skull: 'SKULL', Umbrella: 'UMBRELLA', Snake: 'SNAKE', Rabbit: 'RABBIT', Cow: 'COW', QuarterNote: 'MUSIC_CROTCHET',
  EigthNote: 'MUSIC_QUAVER', Pitchfork: 'PITCHFORK', Target: 'TARGET', Triangle: 'TRIANGLE',
  LeftTriangle: 'TRIANGLE_LEFT', Chessboard: 'CHESSBOARD', Diamond: 'DIAMOND', SmallDiamond: 'DIAMOND_SMALL',
  Square: 'SQUARE', SmallSquare: 'SQUARE_SMALL', Scissors: 'SCISSORS',
} // prettier-ignore
const NUMBER_FORMAT: Record<string, string> = {
  Int8LE: '<b', UInt8LE: '<B', Int16LE: '<h', UInt16LE: '<H', Int32LE: '<i', UInt32LE: '<I', Float32LE: '<f',
  Float64LE: '<d', Int8BE: '>b', UInt8BE: '>B', Int16BE: '>h', UInt16BE: '>H', Int32BE: '>i', UInt32BE: '>I',
  Float32BE: '>f', Float64BE: '>d',
} // prettier-ignore
/** MakeCode namespaces of the micro:bit runtime: a call into them without a mapping below is flagged. */
const RUNTIME_NAMESPACES =
  /^(pins|control|basic|serial|input|led|music|radio|bluetooth|game|images|Math|console|loops|power)$/

/** Helpers added to the driver when a translated call needs them. */
const HELPERS: Record<string, string> = {
  _i2c_read_number: `def _i2c_read_number(addr, fmt, repeat=False):
    return ustruct.unpack(fmt, i2c.read(addr, ustruct.calcsize(fmt), repeat))[0]`,
  _i2c_write_number: `def _i2c_write_number(addr, value, fmt, repeat=False):
    i2c.write(addr, ustruct.pack(fmt, int(value)), repeat)`,
  _buf_get: `def _buf_get(buf, fmt, offset):
    return ustruct.unpack_from(fmt, buf, offset)[0]`,
  _buf_set: `def _buf_set(buf, fmt, offset, value):
    ustruct.pack_into(fmt, buf, offset, int(value))`,
  _pulse_in: `def _pulse_in(pin, level, timeout=2000000):
    t = machine.time_pulse_us(pin, level, timeout)
    return t if t > 0 else 0`,
  _servo_write: `def _servo_write(pin, angle):
    pin.set_analog_period(20)
    pin.write_analog(int((0.5 + max(0, min(180, angle)) / 90) * 1023 / 20))`,
  _servo_pulse: `def _servo_pulse(pin, micros):
    pin.set_analog_period(20)
    pin.write_analog(int(micros * 1023 / 20000))`,
  _map: `def _map(value, from_low, from_high, to_low, to_high):
    return (value - from_low) * (to_high - to_low) / (from_high - from_low) + to_low`,
  _index_of: `def _index_of(seq, item):
    try:
        return seq.index(item)
    except ValueError:
        return -1`,
  _spi_init: `_spi_config = {}


def _spi_init(**settings):
    # MakeCode sets frequency, format and pins one at a time; spi.init() takes them all at once.
    _spi_config.update(settings)
    spi.init(**_spi_config)`,
  _spi_write: `def _spi_write(value):
    buf = bytearray(1)
    spi.write_readinto(bytes([value & 0xFF]), buf)
    return buf[0]`,
  _todo: `def _todo(what):
    raise NotImplementedError("not translated from MakeCode yet: " + what)`,
}

const strip = (s: string): string =>
  s.startsWith('(') && s.endsWith(')') && balanced(s.slice(1, -1)) ? s.slice(1, -1) : s
function balanced(s: string): boolean {
  let d = 0
  for (const c of s) {
    if (c === '(') d++
    if (c === ')' && --d < 0) return false
  }
  return d === 0
}

/**
 * The `//%` attributes written just before a node: `{block: "...", weight: "80", ...}`.
 * @param ts - the compiler
 * @param node - a declaration
 * @returns the attributes; a bare word is `"true"`
 */
function annotations(ts: TypeScriptModule, node: TS.Node): Attrs {
  const text = node.getSourceFile().getFullText()
  const ranges = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []
  const attrs: Attrs = {}
  for (const r of ranges) {
    for (const line of text.slice(r.pos, r.end).split('\n')) {
      const m = /^\s*(?:\/\/|\/\*\*?|\*)\s*%(.*)$/.exec(line)
      if (!m) continue
      const re = /([\w.]+)\s*=\s*("(?:[^"\\]|\\.)*"|\[[^\]]*\]|\S+)|([\w.]+)/g
      let a: RegExpExecArray | null
      while ((a = re.exec(m[1]))) {
        if (a[3]) attrs[a[3]] = 'true'
        else attrs[a[1]] = a[2].startsWith('"') ? a[2].slice(1, -1).replace(/\\\\/g, '\\') : a[2]
      }
    }
  }
  return attrs
}

function hueToHex(h: number): string {
  // Blockly's hue colours: saturation 0.45, value 0.65.
  const s = 0.45
  const v = 0.65
  const f = (n: number): number => {
    const k = (n + h / 60) % 6
    return v - v * s * Math.max(Math.min(k, 4 - k, 1), 0)
  }
  return `#${[f(5), f(3), f(1)]
    .map((x) =>
      Math.round(x * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}
function shade(hex: string, factor: number): string {
  return `#${[1, 3, 5]
    .map((i) =>
      Math.round(parseInt(hex.slice(i, i + 2), 16) * factor)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}
const colourOf = (value: string | undefined): string => {
  if (value && /^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase()
  if (value && /^#[0-9a-fA-F]{3}$/.test(value))
    return `#${[...value.slice(1)].map((c) => c + c).join('')}`.toLowerCase()
  const hue = Number(value)
  return value && Number.isFinite(hue) ? hueToHex(((hue % 360) + 360) % 360) : '#0fbd8c'
}

/**
 * Block text: MakeCode's `%name`/`$name` placeholders (and `|` line breaks) as SpotPear's `[NAME]`.
 * @param text - the `block=` text or its translation
 * @param placeholder - parameter name -> argument name
 * @returns the SpotPear text
 */
export function blockText(text: string, placeholder: Record<string, string>): string {
  return (
    text
      .replace(/\\%/g, '\uE000')
      .replace(/\|/g, ' ')
      .replace(/\*\*|__/g, '')
      // Square brackets are SpotPear's placeholders: a literal pair (`[ppm]`) is shown in parentheses.
      .replace(/\[/g, '(')
      .replace(/\]/g, ')')
      .replace(/[%$](\w+)(=[\w.]+)?/g, (m, n: string) => (placeholder[n] ? `[${placeholder[n]}]` : m))
      .replace(/\uE000/g, '%')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

interface ShimDecl {
  ns: string
  fn: TS.FunctionDeclaration
  shim: string
}

/**
 * Translate an extension whose sources are given in memory.
 * @param ts - the TypeScript compiler
 * @param sources - path -> text of the `.ts` and `.d.ts` files `pxt.json` lists
 * @returns the translation
 */
export function translate(ts: TypeScriptModule, sources: Record<string, string>): Translation {
  const paths = Object.keys(sources)
  const rootNames = paths.map((p) => `/${p}`)
  const parsed = new Map<string, TS.SourceFile>()
  const host: TS.CompilerHost = {
    getSourceFile: (fileName, languageVersion) => {
      const rel = fileName.replace(/^\//, '')
      if (!(rel in sources)) return undefined
      let sf = parsed.get(rel)
      if (!sf) {
        sf = ts.createSourceFile(fileName, sources[rel], languageVersion, true)
        parsed.set(rel, sf)
      }
      return sf
    },
    getDefaultLibFileName: () => '/lib.d.ts',
    writeFile: () => undefined,
    getCurrentDirectory: () => '/',
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (f) => f.replace(/^\//, '') in sources,
    readFile: (f) => sources[f.replace(/^\//, '')],
  }
  const program = ts.createProgram(rootNames, { noLib: true, target: ts.ScriptTarget.ES2017, noResolve: true }, host)
  const checker = program.getTypeChecker()
  const files = rootNames.map((f) => program.getSourceFile(f)).filter((sf): sf is TS.SourceFile => !!sf)
  const codeFiles = files.filter((sf) => !sf.isDeclarationFile)

  const flagged: FlaggedItem[] = []
  const translated: string[] = []
  const native: NativeFunction[] = []
  const events: EventFunction[] = []
  const warnings: string[] = []
  const imports = new Set(['from microbit import *'])
  const helpers = new Set<string>()
  const enumValues: Partial<Record<string, Record<string, number | string>>> = {}
  const menus: Partial<Record<string, BoardMenu>> = {}
  const menuTexts: Translation['menuTexts'] = {}
  const moduleVars = new Set<string>()
  const blocks: DraftBlock[] = []
  const blockTexts: Translation['blockTexts'] = {}
  /** `otherNs.fn` -> the native function a `.d.ts` binds it to. */
  const shimCalls = new Map<string, ShimDecl>()
  let currentFunction = ''
  let closureCount = 0
  /** Nested `def`s a closure inside the current statement needs, emitted before the statement. */
  let pendingDefs: string[] = []
  let currentIndent = ''
  /** Names local to the functions being translated, innermost last (for `nonlocal`). */
  const scopes: Set<string>[] = []
  /** What a `break` would leave, innermost last; a function body starts a new list. */
  let breakTargets: ('loop' | 'switch')[] = []

  const fileName = (sf: TS.SourceFile): string => sf.fileName.replace(/^\//, '')
  const flag = (node: TS.Node, why: string): string => {
    const sf = node.getSourceFile()
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart())
    flagged.push({
      name: currentFunction,
      reason: why,
      where: `${fileName(sf)}:${line + 1}`,
      code: node.getText().split('\n')[0].slice(0, 100),
    })
    helpers.add('_todo')
    return `_todo(${pyString(why)})`
  }
  const helper = (name: string): string => (helpers.add(name), name)
  const imp = (line: string): void => void imports.add(line)
  const isString = (node: TS.Node): boolean => {
    try {
      return (checker.getTypeAtLocation(node).flags & ts.TypeFlags.StringLike) !== 0
    } catch {
      return false
    }
  }
  const isFunctionParam = (p: TS.ParameterDeclaration): boolean => !!p.type && ts.isFunctionTypeNode(p.type)

  // ------------------------------------------------------------------------------------- which namespace

  const namespaceBlock = (st: TS.Statement): { name: string; body: TS.ModuleBlock } | null => {
    if (!ts.isModuleDeclaration(st) || !st.body) return null
    let name = st.name.text
    let body: TS.ModuleBody = st.body
    // `namespace a.b { }` nests module declarations.
    while (ts.isModuleDeclaration(body) && body.body) {
      name += `.${body.name.text}`
      body = body.body
    }
    return ts.isModuleBlock(body) ? { name, body } : null
  }
  const namespaces: { name: string; body: TS.ModuleBlock; decl: TS.Statement; sf: TS.SourceFile }[] = []
  for (const sf of files) {
    for (const st of sf.statements) {
      const ns = namespaceBlock(st)
      if (ns) namespaces.push({ ...ns, decl: st, sf })
    }
  }
  const blockCount = (name: string): number =>
    namespaces
      .filter((n) => n.name === name)
      .flatMap((n) => n.body.statements)
      .filter((s) => ts.isFunctionDeclaration(s) && annotations(ts, s).block).length
  const names = [...new Set(namespaces.map((n) => n.name))]
  if (!names.length) {
    throw new ImportError(
      files.length
        ? `No namespace in ${files.map(fileName).join(', ')}: the extension declares no blocks.`
        : 'The extension lists no TypeScript files: it only bundles other extensions, or its code is not in pxt.json.',
    )
  }
  // The namespace with the most blocks (the first on a tie) becomes the pack.
  const mainNs = names.reduce((best, n) => (blockCount(n) > blockCount(best) ? n : best), names[0])
  const own = namespaces.filter((n) => n.name === mainNs)
  for (const n of names) {
    if (n !== mainNs && blockCount(n)) {
      warnings.push(`namespace ${n} has ${blockCount(n)} blocks that are not imported (only ${mainNs} is)`)
    }
  }
  const nsAttrs: Attrs = {}
  for (const n of own) Object.assign(nsAttrs, annotations(ts, n.decl))
  const moduleName = `mc_${snake(mainNs.replace(/\./g, '_')).replace(/[^a-z0-9_]/g, '_')}`

  // Calls into other namespaces that a `.d.ts` binds to C++.
  for (const n of namespaces) {
    if (!n.sf.isDeclarationFile) continue
    for (const s of n.body.statements) {
      if (!ts.isFunctionDeclaration(s) || !s.name) continue
      const shim = annotations(ts, s).shim
      if (shim) shimCalls.set(`${n.name}.${s.name.text}`, { ns: n.name, fn: s, shim })
    }
  }

  // ------------------------------------------------------------------------------------- enums

  /**
   * The value of an enum member's initializer: numbers, operators on them and earlier members. Anything else is
   * not evaluated (the extension's code is never run).
   * @param node - the initializer
   * @param known - earlier members of the same enum
   * @returns the value, or null when it is not a constant
   */
  const constValue = (node: TS.Expression, known: Record<string, number | string>): number | string | null => {
    if (ts.isNumericLiteral(node)) return Number(node.text)
    if (ts.isStringLiteral(node)) return node.text
    if (ts.isParenthesizedExpression(node)) return constValue(node.expression, known)
    if (ts.isIdentifier(node)) return node.text in known ? known[node.text] : null
    if (ts.isPropertyAccessExpression(node)) {
      const owner = node.expression.getText().split('.').pop() ?? ''
      return enumValues[owner]?.[node.name.text] ?? (node.name.text in known ? known[node.name.text] : null)
    }
    if (ts.isPrefixUnaryExpression(node)) {
      const v = constValue(node.operand, known)
      if (typeof v !== 'number') return null
      if (node.operator === ts.SyntaxKind.MinusToken) return -v
      if (node.operator === ts.SyntaxKind.PlusToken) return v
      if (node.operator === ts.SyntaxKind.TildeToken) return ~v
      return null
    }
    if (ts.isBinaryExpression(node)) {
      const l = constValue(node.left, known)
      const r = constValue(node.right, known)
      if (typeof l !== 'number' || typeof r !== 'number') return null
      const ops: Partial<Record<TS.SyntaxKind, (a: number, b: number) => number>> = {
        [ts.SyntaxKind.PlusToken]: (a, b) => a + b,
        [ts.SyntaxKind.MinusToken]: (a, b) => a - b,
        [ts.SyntaxKind.AsteriskToken]: (a, b) => a * b,
        [ts.SyntaxKind.SlashToken]: (a, b) => a / b,
        [ts.SyntaxKind.PercentToken]: (a, b) => a % b,
        [ts.SyntaxKind.LessThanLessThanToken]: (a, b) => a << b,
        [ts.SyntaxKind.GreaterThanGreaterThanToken]: (a, b) => a >> b,
        [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken]: (a, b) => a >>> b,
        [ts.SyntaxKind.BarToken]: (a, b) => a | b,
        [ts.SyntaxKind.AmpersandToken]: (a, b) => a & b,
        [ts.SyntaxKind.CaretToken]: (a, b) => a ^ b,
      }
      const op = ops[node.operatorToken.kind]
      return op ? op(l, r) : null
    }
    return null
  }

  const enumLines: string[] = []
  const enumDecl = (en: TS.EnumDeclaration, prefix: string): void => {
    const name = en.name.text
    if (enumValues[name]) return
    const values: Record<string, number | string> = {}
    let next = 0
    const items: { text: string; value: string }[] = []
    enumLines.push('', '', `class ${pyName(name)}:`)
    for (const m of en.members) {
      const member = m.name.getText()
      let v: number | string | null = next
      if (m.initializer) {
        v = constValue(m.initializer, values)
        if (v === null) {
          warnings.push(
            `enum ${name}.${member}: the value ${m.initializer.getText()} is not a constant; ${next} used`,
          )
          v = next
        }
      }
      if (typeof v === 'number') next = v + 1
      values[member] = v
      enumLines.push(`    ${pyName(member)} = ${typeof v === 'number' ? String(v) : pyString(v)}`)
      items.push({ text: annotations(ts, m).block ?? member, value: String(v) })
    }
    if (!en.members.length) enumLines.push('    pass')
    enumValues[name] = values
    if (items.length) {
      menus[name] = { items }
      menuTexts[name] = { prefix: prefix ? `${prefix}.${name}` : name, members: Object.keys(values) }
    }
  }
  // Enums at the top of a file and in the pack's namespace; `.d.ts` enums are the ones MakeCode makes from C++.
  for (const sf of files) for (const st of sf.statements) if (ts.isEnumDeclaration(st)) enumDecl(st, '')
  for (const n of own) for (const s of n.body.statements) if (ts.isEnumDeclaration(s)) enumDecl(s, mainNs)
  const enumNames = new Set(Object.keys(enumValues))
  for (const [type, pins] of Object.entries(PIN_MENUS)) {
    menus[type] ??= { items: pins.map((p) => ({ text: `P${p}`, value: `pin${p}` })) }
  }

  // ------------------------------------------------------------------------------------- expressions

  const BIN: Partial<Record<TS.SyntaxKind, string>> = {
    [ts.SyntaxKind.EqualsEqualsEqualsToken]: '==',
    [ts.SyntaxKind.EqualsEqualsToken]: '==',
    [ts.SyntaxKind.ExclamationEqualsEqualsToken]: '!=',
    [ts.SyntaxKind.ExclamationEqualsToken]: '!=',
    [ts.SyntaxKind.AmpersandAmpersandToken]: 'and',
    [ts.SyntaxKind.BarBarToken]: 'or',
    [ts.SyntaxKind.PlusToken]: '+',
    [ts.SyntaxKind.MinusToken]: '-',
    [ts.SyntaxKind.AsteriskToken]: '*',
    [ts.SyntaxKind.SlashToken]: '/',
    [ts.SyntaxKind.PercentToken]: '%',
    [ts.SyntaxKind.AsteriskAsteriskToken]: '**',
    [ts.SyntaxKind.LessThanToken]: '<',
    [ts.SyntaxKind.LessThanEqualsToken]: '<=',
    [ts.SyntaxKind.GreaterThanToken]: '>',
    [ts.SyntaxKind.GreaterThanEqualsToken]: '>=',
    [ts.SyntaxKind.AmpersandToken]: '&',
    [ts.SyntaxKind.BarToken]: '|',
    [ts.SyntaxKind.CaretToken]: '^',
    [ts.SyntaxKind.LessThanLessThanToken]: '<<',
    [ts.SyntaxKind.GreaterThanGreaterThanToken]: '>>',
  }
  const ASSIGN: Partial<Record<TS.SyntaxKind, string>> = {
    [ts.SyntaxKind.EqualsToken]: '=',
    [ts.SyntaxKind.PlusEqualsToken]: '+=',
    [ts.SyntaxKind.MinusEqualsToken]: '-=',
    [ts.SyntaxKind.AsteriskEqualsToken]: '*=',
    [ts.SyntaxKind.SlashEqualsToken]: '/=',
    [ts.SyntaxKind.PercentEqualsToken]: '%=',
    [ts.SyntaxKind.BarEqualsToken]: '|=',
    [ts.SyntaxKind.AmpersandEqualsToken]: '&=',
    [ts.SyntaxKind.CaretEqualsToken]: '^=',
    [ts.SyntaxKind.LessThanLessThanEqualsToken]: '<<=',
    [ts.SyntaxKind.GreaterThanGreaterThanEqualsToken]: '>>=',
  }
  const isIncDec = (x: TS.Node): x is TS.PrefixUnaryExpression | TS.PostfixUnaryExpression =>
    (ts.isPostfixUnaryExpression(x) || ts.isPrefixUnaryExpression(x)) &&
    (x.operator === ts.SyntaxKind.PlusPlusToken || x.operator === ts.SyntaxKind.MinusMinusToken)

  const nativeCall = (decl: ShimDecl, args: string[], name: string): string => {
    if (decl.shim === 'TD_ID') return args[0] ?? 'None'
    if (decl.shim === 'TD_NOOP') return 'None'
    const parts = decl.shim.split(/:+/)
    const cppFn = (parts.at(-1) ?? '').replace(/\W/g, '_')
    const mod = snake((parts.length > 1 ? parts[0] : decl.ns).replace(/\W/g, '_'))
    const fn = nativeSnake(cppFn)
    if (!native.some((n) => n.shim === decl.shim)) {
      native.push({ name, shim: decl.shim, module: `${mod}.${fn}`, pyModule: mod, pyFunction: fn, cpp: cppFn })
    }
    // Imported where it is called, so the driver loads even before the native module exists.
    return `__import__(${pyString(mod)}).${fn}(${args.join(', ')})`
  }

  const expr = (node: TS.Expression): string => {
    if (ts.isNumericLiteral(node)) return node.getText().replace(/_/g, '')
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return pyString(node.text)
    if (node.kind === ts.SyntaxKind.TrueKeyword) return 'True'
    if (node.kind === ts.SyntaxKind.FalseKeyword) return 'False'
    if (node.kind === ts.SyntaxKind.NullKeyword) return 'None'
    if (node.kind === ts.SyntaxKind.ThisKeyword) return 'self'
    if (ts.isIdentifier(node)) {
      if (node.text === 'undefined') return 'None'
      if (node.text === 'NaN') return "float('nan')"
      if (node.text === 'Infinity') return "float('inf')"
      return pyName(node.text)
    }
    if (ts.isParenthesizedExpression(node)) return `(${strip(expr(node.expression))})`
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node)) {
      return expr(node.expression)
    }
    if (ts.isTemplateExpression(node)) {
      const parts: string[] = []
      if (node.head.text) parts.push(pyString(node.head.text))
      for (const span of node.templateSpans) {
        parts.push(`str(${strip(expr(span.expression))})`)
        if (span.literal.text) parts.push(pyString(span.literal.text))
      }
      return `(${parts.join(' + ') || '""'})`
    }
    if (ts.isTaggedTemplateExpression(node)) {
      const hex = ts.isNoSubstitutionTemplateLiteral(node.template) ? node.template.text.replace(/\s+/g, '') : null
      if (node.tag.getText() === 'hex' && hex !== null && /^([0-9a-fA-F]{2})*$/.test(hex)) {
        return `bytearray(b"${hex.replace(/../g, '\\x$&')}")`
      }
      return flag(node, `${node.tag.getText()}\`...\` literal`)
    }
    if (ts.isArrayLiteralExpression(node)) return `[${node.elements.map((x) => strip(expr(x))).join(', ')}]`
    if (ts.isPrefixUnaryExpression(node)) {
      const ops: Partial<Record<TS.SyntaxKind, string>> = {
        [ts.SyntaxKind.ExclamationToken]: 'not ',
        [ts.SyntaxKind.MinusToken]: '-',
        [ts.SyntaxKind.PlusToken]: '+',
        [ts.SyntaxKind.TildeToken]: '~',
      }
      const op = ops[node.operator]
      if (!op) return flag(node, '++/-- inside an expression')
      return `(${op}${expr(node.operand)})`
    }
    if (ts.isPostfixUnaryExpression(node)) return flag(node, '++/-- inside an expression')
    if (ts.isConditionalExpression(node)) {
      return `(${strip(expr(node.whenTrue))} if ${strip(expr(node.condition))} else ${strip(expr(node.whenFalse))})`
    }
    if (ts.isBinaryExpression(node)) {
      const k = node.operatorToken.kind
      if (ASSIGN[k]) return flag(node, 'assignment inside an expression')
      // `x | 0` is TypeScript's idiom for "to integer".
      if (k === ts.SyntaxKind.BarToken && node.right.getText() === '0') return `int(${strip(expr(node.left))})`
      if (k === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken) {
        warnings.push(`${currentFunction}: \`>>>\` translated as \`>>\` (same for non-negative numbers)`)
        return `(${expr(node.left)} >> ${expr(node.right)})`
      }
      if (k === ts.SyntaxKind.QuestionQuestionToken) {
        const left = strip(expr(node.left))
        return `(${left} if ${left} is not None else ${strip(expr(node.right))})`
      }
      const op = BIN[k]
      if (!op) return flag(node, `operator ${node.operatorToken.getText()}`)
      if (op === '+' && (isString(node.left) || isString(node.right))) {
        const side = (n: TS.Expression): string => (isString(n) ? expr(n) : `str(${strip(expr(n))})`)
        return `(${side(node.left)} + ${side(node.right)})`
      }
      return `(${expr(node.left)} ${op} ${expr(node.right)})`
    }
    if (ts.isElementAccessExpression(node)) return `${expr(node.expression)}[${strip(expr(node.argumentExpression))}]`
    if (ts.isPropertyAccessExpression(node)) return property(node)
    if (ts.isCallExpression(node)) return call(node)
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return closure(node)
    if (ts.isObjectLiteralExpression(node)) return flag(node, 'object literal')
    if (ts.isNewExpression(node)) {
      return `${pyName(node.expression.getText())}(${(node.arguments ?? []).map((a) => strip(expr(a))).join(', ')})`
    }
    return flag(node, `expression kind ${ts.SyntaxKind[node.kind]}`)
  }

  /**
   * A function value: a lambda when it is one expression, else a nested `def` emitted before the statement.
   * @param node - the arrow function or function expression
   * @returns the lambda, or the name of the nested def
   */
  const closure = (node: TS.ArrowFunction | TS.FunctionExpression): string => {
    const params = paramList(node.parameters)
    if (!ts.isBlock(node.body)) return `(lambda ${params.join(', ')}: ${strip(expr(node.body))})`
    const name = `_handler${++closureCount}`
    const lines: string[] = [`${currentIndent}def ${name}(${params.join(', ')}):`]
    const inner = `${currentIndent}    `
    const declared = scopes.at(-1) ?? new Set<string>()
    const outer = new Set([...scopes.flatMap((s) => [...s])])
    const assigned = assignedNames(node).filter((v) => !localNames(node).has(v))
    const globals = assigned.filter((v) => moduleVars.has(v) && !outer.has(v))
    const nonlocals = assigned.filter((v) => outer.has(v) || declared.has(v))
    if (globals.length) lines.push(`${inner}global ${globals.map(pyName).join(', ')}`)
    if (nonlocals.length) lines.push(`${inner}nonlocal ${nonlocals.map(pyName).join(', ')}`)
    const savedIndent = currentIndent
    const savedPending = pendingDefs
    pendingDefs = []
    const savedTargets = breakTargets
    breakTargets = []
    scopes.push(localNames(node))
    stmts(node.body.statements, inner, lines)
    scopes.pop()
    breakTargets = savedTargets
    pendingDefs = savedPending
    currentIndent = savedIndent
    pendingDefs.push(...lines)
    return name
  }

  const property = (node: TS.PropertyAccessExpression): string => {
    const full = node.getText()
    const pin = PIN(full)
    if (pin) return pin
    if (PULL[full]) return full // only meaningful inside pins.setPull, handled there
    if (full.startsWith('NumberFormat.')) return pyString(NUMBER_FORMAT[full.slice(13)] ?? '<B')
    if (full === 'PulseValue.High') return '1'
    if (full === 'PulseValue.Low') return '0'
    if (full === 'Math.PI') return (imp('import math'), 'math.pi')
    if (node.name.text === 'length') return `len(${strip(expr(node.expression))})`
    const left = node.expression.getText()
    if (left === mainNs) return pyName(snake(node.name.text)) // own namespace: pybit.foo -> foo
    const owner = left.split('.').pop() ?? ''
    if (enumNames.has(owner) && (left === owner || left === `${mainNs}.${owner}`)) {
      return `${pyName(owner)}.${pyName(node.name.text)}`
    }
    return `${expr(node.expression)}.${pyAttr(node.name.text)}`
  }

  const call = (node: TS.CallExpression): string => {
    const callee = node.expression
    const a = node.arguments.map((x) => strip(expr(x)))
    const name = callee.getText()
    const pinArg = (i: number): string => PIN(node.arguments.at(i)?.getText() ?? '') ?? `${a[i]}`
    const api: Record<string, () => string> = {
      'basic.pause': () => `sleep(${a[0]})`,
      'basic.showString': () => `display.scroll(str(${a[0]}))`,
      'basic.showNumber': () => `display.scroll(str(${a[0]}))`,
      'basic.clearScreen': () => 'display.clear()',
      'control.waitMicros': () => (imp('import utime'), `utime.sleep_us(${a[0]})`),
      'control.millis': () => (imp('import utime'), 'utime.ticks_ms()'),
      'control.micros': () => (imp('import utime'), 'utime.ticks_us()'),
      'input.runningTime': () => (imp('import utime'), 'utime.ticks_ms()'),
      'input.runningTimeMicros': () => (imp('import utime'), 'utime.ticks_us()'),
      'input.buttonIsPressed': () =>
        node.arguments.at(0)?.getText() === 'Button.B' ? 'button_b.is_pressed()' : 'button_a.is_pressed()',
      'basic.showIcon': () => {
        const icon = ICONS[/^IconNames\.(\w+)$/.exec(node.arguments.at(0)?.getText() ?? '')?.[1] ?? '']
        return icon ? `display.show(Image.${icon})` : flag(node, 'basic.showIcon with a computed icon')
      },
      'led.enable': () => `(display.on() if ${a[0]} else display.off())`,
      'led.plotBrightness': () => `display.set_pixel(${a[0]}, ${a[1]}, int(${a[2]} * 9 / 255))`,
      'input.acceleration': () => {
        const axis = /^Dimension\.(\w+)$/.exec(node.arguments.at(0)?.getText() ?? '')?.[1]
        if (axis === 'X' || axis === 'Y' || axis === 'Z') return `accelerometer.get_${axis.toLowerCase()}()`
        if (axis === 'Strength') {
          imp('import math')
          return 'math.sqrt(sum(v * v for v in accelerometer.get_values()))'
        }
        return flag(node, 'input.acceleration with a computed axis')
      },
      'Math.roundWithPrecision': () => `round(${a[0]}, ${a[1]})`,
      'serial.writeBuffer': () => `uart.write(${a[0]})`,
      'pins.spiWrite': () => `${helper('_spi_write')}(${a[0]})`,
      'pins.spiFrequency': () => `${helper('_spi_init')}(baudrate=${a[0]})`,
      'pins.spiFormat': () => `${helper('_spi_init')}(bits=${a[0]}, mode=${a[1]})`,
      'pins.spiPins': () => `${helper('_spi_init')}(mosi=${pinArg(0)}, miso=${pinArg(1)}, sclk=${pinArg(2)})`,
      'pins.spiTransfer': () => `spi.write_readinto(${a[0]}, ${a[1]})`,
      'led.plot': () => `display.set_pixel(${a[0]}, ${a[1]}, 9)`,
      'led.unplot': () => `display.set_pixel(${a[0]}, ${a[1]}, 0)`,
      'music.playTone': () => (imp('import music'), `music.pitch(${a[0]}, ${a[1]})`),
      'pins.digitalReadPin': () => `${pinArg(0)}.read_digital()`,
      'pins.digitalWritePin': () => `${pinArg(0)}.write_digital(${a[1]})`,
      'pins.analogReadPin': () => `${pinArg(0)}.read_analog()`,
      'pins.analogWritePin': () => `${pinArg(0)}.write_analog(${a[1]})`,
      'pins.analogSetPeriod': () => `${pinArg(0)}.set_analog_period_microseconds(${a[1]})`,
      'pins.servoWritePin': () => `${helper('_servo_write')}(${pinArg(0)}, ${a[1]})`,
      'pins.servoSetPulse': () => `${helper('_servo_pulse')}(${pinArg(0)}, ${a[1]})`,
      'pins.setPull': () => {
        const p = pinArg(0)
        const mode = PULL[node.arguments.at(1)?.getText() ?? '']
        return mode ? `${p}.set_pull(${p}.${mode})` : flag(node, 'pins.setPull with a computed mode')
      },
      'pins.pulseIn': () => (imp('import machine'), `${helper('_pulse_in')}(${pinArg(0)}, ${a.slice(1).join(', ')})`),
      'pins.createBuffer': () => `bytearray(${a[0]})`,
      'pins.createBufferFromArray': () => `bytearray(${a[0]})`,
      'control.createBuffer': () => `bytearray(${a[0]})`,
      'pins.i2cWriteBuffer': () => `i2c.write(${a.join(', ')})`,
      'pins.i2cReadBuffer': () => `i2c.read(${a.join(', ')})`,
      'pins.i2cWriteNumber': () => (imp('import ustruct'), `${helper('_i2c_write_number')}(${a.join(', ')})`),
      'pins.i2cReadNumber': () => (imp('import ustruct'), `${helper('_i2c_read_number')}(${a.join(', ')})`),
      'pins.map': () => `${helper('_map')}(${a.join(', ')})`,
      'Math.map': () => `${helper('_map')}(${a.join(', ')})`,
      'serial.writeLine': () => `print(${a[0]})`,
      'serial.writeString': () => `print(${a[0]}, end="")`,
      'serial.writeNumber': () => `print(${a[0]}, end="")`,
      'Math.abs': () => `abs(${a[0]})`,
      'Math.min': () => `min(${a.join(', ')})`,
      'Math.max': () => `max(${a.join(', ')})`,
      'Math.round': () => `round(${a[0]})`,
      'Math.floor': () => (imp('import math'), `math.floor(${a[0]})`),
      'Math.ceil': () => (imp('import math'), `math.ceil(${a[0]})`),
      'Math.trunc': () => `int(${a[0]})`,
      'Math.idiv': () => `int(${a[0]} / ${a[1]})`,
      'Math.sqrt': () => (imp('import math'), `math.sqrt(${a[0]})`),
      'Math.pow': () => `(${a[0]} ** ${a[1]})`,
      'Math.sin': () => (imp('import math'), `math.sin(${a[0]})`),
      'Math.cos': () => (imp('import math'), `math.cos(${a[0]})`),
      'Math.tan': () => (imp('import math'), `math.tan(${a[0]})`),
      'Math.atan2': () => (imp('import math'), `math.atan2(${a[0]}, ${a[1]})`),
      'Math.log': () => (imp('import math'), `math.log(${a[0]})`),
      'Math.exp': () => (imp('import math'), `math.exp(${a[0]})`),
      'Math.constrain': () => `min(max(${a[0]}, ${a[1]}), ${a[2]})`,
      'Math.clamp': () => `min(max(${a[2]}, ${a[0]}), ${a[1]})`,
      'Math.randomRange': () => (imp('import random'), `random.randint(${a[0]}, ${a[1]})`),
      parseInt: () => `int(${a[0]})`,
      parseFloat: () => `float(${a[0]})`,
      'String.fromCharCode': () => `chr(${a[0]})`,
    }
    if (Object.prototype.hasOwnProperty.call(api, name)) return api[name]()
    const shimmed = shimCalls.get(name)
    if (shimmed && shimmed.ns !== mainNs) return nativeCall(shimmed, a, `${currentFunction} -> ${name}`)

    if (ts.isPropertyAccessExpression(callee)) {
      const obj = callee.expression.getText()
      const method = callee.name.text
      if (obj === mainNs) return `${pyName(snake(method))}(${a.join(', ')})`
      if (RUNTIME_NAMESPACES.test(obj)) return flag(node, `no MicroPython mapping for ${name}`)
      const target = expr(callee.expression)
      const methods: Record<string, () => string> = {
        getNumber: () => (imp('import ustruct'), `${helper('_buf_get')}(${target}, ${a.join(', ')})`),
        setNumber: () => (imp('import ustruct'), `${helper('_buf_set')}(${target}, ${a.join(', ')})`),
        push: () => `${target}.append(${a[0]})`,
        pop: () => `${target}.pop()`,
        shift: () => `${target}.pop(0)`,
        unshift: () => `${target}.insert(0, ${a[0]})`,
        removeAt: () => `${target}.pop(${a[0]})`,
        indexOf: () =>
          isString(callee.expression) ? `${target}.find(${a[0]})` : `${helper('_index_of')}(${target}, ${a[0]})`,
        charAt: () => `${target}[${a[0]}]`,
        charCodeAt: () => `ord(${target}[${a[0]}])`,
        substr: () => `${target}[${a[0]}:${a[0]} + ${a[1] ?? `len(${target})`}]`,
        substring: () => `${target}[${a[0]}:${a[1] ?? ''}]`,
        slice: () => `${target}[${a[0] ?? ''}:${a[1] ?? ''}]`,
        split: () => `${target}.split(${a[0]})`,
        toUpperCase: () => `${target}.upper()`,
        toLowerCase: () => `${target}.lower()`,
        includes: () => `(${a[0]} in ${target})`,
        join: () => `${a[0] ?? '","'}.join([str(x) for x in ${target}])`,
        toString: () => `str(${target})`,
      }
      if (Object.prototype.hasOwnProperty.call(methods, method)) return methods[method]()
      // A method of a variable of the extension's own code (another extension's namespace has no symbol here).
      const symbol = checker.getSymbolAtLocation(callee.expression)
      const VALUE = ts.SymbolFlags.Variable | ts.SymbolFlags.Property
      if (symbol && symbol.flags & VALUE && symbol.declarations?.some((d) => !d.getSourceFile().isDeclarationFile)) {
        return `${target}.${pyAttr(method)}(${a.join(', ')})`
      }
    }
    if (ts.isIdentifier(callee)) return `${pyName(snake(callee.text))}(${a.join(', ')})`
    return flag(node, `call to ${name} (another extension or an unknown API)`)
  }

  // ------------------------------------------------------------------------------------- statements

  /**
   * Names a function declares (parameters, `let`/`const`, nested functions), not looking into nested ones.
   * @param fn - the declaration to look into
   * @returns its local variable names
   */
  const localNames = (fn: TS.SignatureDeclaration): Set<string> => {
    const locals = new Set(fn.parameters.map((p) => p.name.getText()))
    const visit = (n: TS.Node): void => {
      if (ts.isVariableDeclaration(n)) locals.add(n.name.getText())
      if (ts.isFunctionDeclaration(n) && n !== fn && n.name) locals.add(n.name.text)
      if (!ts.isFunctionLike(n) || n === fn) ts.forEachChild(n, visit)
    }
    visit(fn)
    return locals
  }
  /**
   * Names a function assigns to (`x = `, `x += `, `x++`), not looking into nested functions.
   * @param fn - the declaration to look into
   * @returns the variable names it assigns
   */
  const assignedNames = (fn: TS.SignatureDeclaration): string[] => {
    const out = new Set<string>()
    const visit = (n: TS.Node): void => {
      if (ts.isBinaryExpression(n) && ASSIGN[n.operatorToken.kind] && ts.isIdentifier(n.left)) out.add(n.left.text)
      if (isIncDec(n) && ts.isIdentifier(n.operand)) out.add(n.operand.text)
      if (!ts.isFunctionLike(n) || n === fn) ts.forEachChild(n, visit)
    }
    visit(fn)
    return [...out]
  }

  const stmts = (list: readonly TS.Statement[], ind: string, out: string[]): void => {
    const before = out.length
    for (const s of list) stmt(s, ind, out)
    if (out.length === before) out.push(`${ind}pass`)
  }
  const body = (node: TS.Statement, ind: string, out: string[]): void =>
    stmts(ts.isBlock(node) ? node.statements : [node], ind, out)
  const loopBody = (node: TS.Statement, ind: string, out: string[]): void => {
    breakTargets.push('loop')
    body(node, ind, out)
    breakTargets.pop()
  }

  /**
   * One statement; the nested `def`s its closures need come first.
   * @param s - the statement
   * @param ind - its indentation
   * @param out - the lines to append to
   */
  const stmt = (s: TS.Statement, ind: string, out: string[]): void => {
    const savedIndent = currentIndent
    const savedPending = pendingDefs
    currentIndent = ind
    pendingDefs = []
    const lines: string[] = []
    statement(s, ind, lines)
    out.push(...pendingDefs, ...lines)
    pendingDefs = savedPending
    currentIndent = savedIndent
  }

  const varStatement = (list: TS.VariableDeclarationList, ind: string, out: string[]): void => {
    for (const d of list.declarations) {
      if (!ts.isIdentifier(d.name)) {
        out.push(`${ind}${flag(d, 'destructuring declaration')}`)
        continue
      }
      out.push(`${ind}${pyName(d.name.text)} = ${d.initializer ? strip(expr(d.initializer)) : 'None'}`)
    }
  }
  const expressionStatement = (x: TS.Expression, ind: string, out: string[]): void => {
    if (ts.isBinaryExpression(x) && ASSIGN[x.operatorToken.kind]) {
      const target = strip(expr(x.left))
      let value = strip(expr(x.right))
      // MakeCode buffers keep the low 8 bits of what is stored; bytearray would raise instead.
      if (ts.isElementAccessExpression(x.left) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        value = `(${value}) & 0xFF`
      }
      out.push(`${ind}${target} ${ASSIGN[x.operatorToken.kind]} ${value}`)
      return
    }
    if (isIncDec(x)) {
      out.push(`${ind}${strip(expr(x.operand))} ${x.operator === ts.SyntaxKind.PlusPlusToken ? '+=' : '-='} 1`)
      return
    }
    out.push(`${ind}${strip(expr(x))}`)
  }

  const statement = (s: TS.Statement, ind: string, out: string[]): void => {
    const e = (n: TS.Expression): string => strip(expr(n))
    const I = `${ind}    `
    if (ts.isBlock(s)) return stmts(s.statements, ind, out)
    if (ts.isEmptyStatement(s)) return
    if (ts.isVariableStatement(s)) return varStatement(s.declarationList, ind, out)
    if (ts.isExpressionStatement(s)) return expressionStatement(s.expression, ind, out)
    if (ts.isReturnStatement(s)) return void out.push(`${ind}return${s.expression ? ` ${e(s.expression)}` : ''}`)
    if (ts.isBreakStatement(s)) {
      // Python has no break out of an if/elif chain: only a break that ends a case is dropped (see switch).
      if (s.label) return void out.push(`${ind}${flag(s, 'labelled break')}`)
      if (breakTargets.at(-1) !== 'loop') return void out.push(`${ind}${flag(s, 'break inside a switch case')}`)
      return void out.push(`${ind}break`)
    }
    if (ts.isContinueStatement(s)) return void out.push(`${ind}continue`)
    if (ts.isIfStatement(s)) {
      out.push(`${ind}if ${e(s.expression)}:`)
      body(s.thenStatement, I, out)
      let els = s.elseStatement
      while (els && ts.isIfStatement(els)) {
        out.push(`${ind}elif ${e(els.expression)}:`)
        body(els.thenStatement, I, out)
        els = els.elseStatement
      }
      if (els) {
        out.push(`${ind}else:`)
        body(els, I, out)
      }
      return
    }
    if (ts.isWhileStatement(s)) {
      out.push(`${ind}while ${e(s.expression)}:`)
      return loopBody(s.statement, I, out)
    }
    if (ts.isDoStatement(s)) {
      out.push(`${ind}while True:`)
      loopBody(s.statement, I, out)
      out.push(`${I}if not (${e(s.expression)}):`, `${I}    break`)
      return
    }
    if (ts.isForOfStatement(s)) {
      const init = s.initializer
      const v = ts.isVariableDeclarationList(init) ? init.declarations.at(0)?.name.getText() : init.getText()
      out.push(`${ind}for ${pyName(v ?? '_')} in ${e(s.expression)}:`)
      return loopBody(s.statement, I, out)
    }
    if (ts.isForStatement(s)) {
      // for (let i = A; i < B; i++) -> for i in range(A, B)
      const d = s.initializer && ts.isVariableDeclarationList(s.initializer) ? s.initializer.declarations[0] : null
      const v = d?.name.getText()
      const c = s.condition
      const inc = s.incrementor?.getText().replace(/\s+/g, ' ')
      if (
        d?.initializer &&
        c &&
        ts.isBinaryExpression(c) &&
        c.left.getText() === v &&
        (c.operatorToken.kind === ts.SyntaxKind.LessThanToken ||
          c.operatorToken.kind === ts.SyntaxKind.LessThanEqualsToken) &&
        (inc === `${v}++` || inc === `++${v}` || inc === `${v} += 1`)
      ) {
        const end = c.operatorToken.kind === ts.SyntaxKind.LessThanToken ? e(c.right) : `${e(c.right)} + 1`
        out.push(`${ind}for ${pyName(v)} in range(${e(d.initializer)}, ${end}):`)
        return loopBody(s.statement, I, out)
      }
      if (s.initializer) {
        if (ts.isVariableDeclarationList(s.initializer)) varStatement(s.initializer, ind, out)
        else expressionStatement(s.initializer, ind, out)
      }
      out.push(`${ind}while ${s.condition ? e(s.condition) : 'True'}:`)
      loopBody(s.statement, I, out)
      if (s.incrementor) expressionStatement(s.incrementor, I, out)
      warnings.push(
        `${currentFunction}: a for loop became a while loop; \`continue\` inside it would skip the increment`,
      )
      return
    }
    if (ts.isSwitchStatement(s)) {
      const subject = e(s.expression)
      let first = true
      let pending: string[] = []
      for (const clause of s.caseBlock.clauses) {
        if (ts.isCaseClause(clause)) pending.push(`${subject} == ${e(clause.expression)}`)
        if (!clause.statements.length) continue // falls through to the next case
        const statements = clause.statements.filter((x) => !ts.isBreakStatement(x))
        if (ts.isDefaultClause(clause)) out.push(first ? `${ind}if True:` : `${ind}else:`)
        else out.push(`${ind}${first ? 'if' : 'elif'} ${pending.join(' or ')}:`)
        breakTargets.push('switch')
        stmts(statements, I, out)
        breakTargets.pop()
        first = false
        pending = []
      }
      return
    }
    if (ts.isFunctionDeclaration(s)) return func(s, ind, out)
    if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEnumDeclaration(s)) return
    out.push(`${ind}${flag(s, `statement kind ${ts.SyntaxKind[s.kind]}`)}`)
  }

  // ------------------------------------------------------------------------------------- functions and blocks

  /**
   * Python parameters. After one with a default every parameter needs one: TypeScript allows `(a = 1, b)`.
   * @param params - the TypeScript parameters
   * @returns the Python parameters
   */
  function paramList(params: readonly TS.ParameterDeclaration[]): string[] {
    let defaulted = false
    return params.map((p, i) => {
      let n = ts.isIdentifier(p.name) ? pyName(p.name.text) : `_arg${i}`
      if (!ts.isIdentifier(p.name)) flag(p, 'destructuring parameter')
      if (p.dotDotDotToken) return `*${n}`
      if (p.initializer) n = `${n}=${strip(expr(p.initializer))}`
      else if (p.questionToken || defaulted) n = `${n}=None`
      defaulted ||= n.includes('=')
      return n
    })
  }

  /**
   * MakeCode's text for a default (`DigitalPin.P1`, `PybitDir.FW`, `50`) as Python and as a menu value.
   * @param type - the parameter's type
   * @param defl - the default as written
   * @returns the default as Python and as a menu value
   */
  const defaultValue = (type: string, defl: string): { python: string; menu: string } => {
    const pin = PIN(defl)
    if (pin) return { python: pin, menu: pin }
    const member = defl.split('.').pop() ?? defl
    const v = enumValues[type]?.[member]
    if (v !== undefined) return { python: typeof v === 'number' ? String(v) : pyString(v), menu: String(v) }
    if (/^-?\d+(\.\d+)?$/.test(defl)) return { python: defl, menu: defl }
    if (defl === 'true' || defl === 'false') return { python: defl === 'true' ? 'True' : 'False', menu: defl }
    return { python: pyString(defl.replace(/^"|"$/g, '')), menu: defl }
  }

  const usedOpcodes = new Set<string>()
  const addBlock = (fn: TS.FunctionDeclaration, attrs: Attrs, source: string, callName: string): void => {
    const fnName = fn.name?.text ?? ''
    const args: Record<string, BoardArgument> = {}
    const placeholder: Record<string, string> = {}
    // MakeCode binds %name to the parameter of that name; a name that matches none takes the next parameter not
    // named in the text (some extensions rely on this).
    const named = [...source.replace(/\\%/g, '').matchAll(/[%$](\w+)/g)].map((m) => m[1])
    const pnames = fn.parameters.map((p) => p.name.getText())
    const free = pnames.filter((n) => !named.includes(n))
    const alias: Record<string, string> = {}
    for (const n of named) {
      const next = pnames.includes(n) ? undefined : free.shift()
      if (next) alias[n] = next
    }
    const shown = new Set([...named.filter((n) => pnames.includes(n)), ...Object.values(alias)])
    const fixed: Record<string, string> = {}
    for (const p of fn.parameters) {
      const pname = p.name.getText()
      const key = snake(pname)
        .toUpperCase()
        .replace(/[^A-Z0-9_]/g, '_')
      const type = p.type ? p.type.getText() : 'number'
      const defl = attrs[`${pname}.defl`] ?? (p.initializer ? p.initializer.getText() : undefined)
      if (!shown.has(pname)) {
        // not in the block text: MakeCode passes the default
        fixed[pname] = defl !== undefined ? defaultValue(type, defl).python : 'None'
        continue
      }
      placeholder[pname] = key
      if (attrs[`${pname}.shadow`] === 'colorNumberPicker') {
        args[key] = { type: 'color', default: '#ff0000' }
      } else if (menus[type]) {
        const first = menus[type].items?.[0]?.value ?? ''
        args[key] = {
          type: 'string',
          menu: type,
          default: defl !== undefined ? defaultValue(type, defl).menu : first,
        }
      } else if (type === 'boolean') {
        args[key] = { type: 'boolean' }
      } else if (type === 'string') {
        args[key] = { type: 'string', default: defl !== undefined ? defl.replace(/^"|"$/g, '') : '' }
      } else {
        const n = defl !== undefined ? Number(defl) : 0
        args[key] = { type: 'number', default: Number.isFinite(n) ? n : 0 }
        const min = Number(attrs[`${pname}.min`])
        const max = Number(attrs[`${pname}.max`])
        if (min === 0 && (max === 255 || max === 1023)) Object.assign(args[key], { min, max })
      }
    }
    for (const [n, p] of Object.entries(alias)) placeholder[n] = placeholder[p]
    const text = blockText(source, placeholder)
    const ret = fn.type ? fn.type.getText() : 'void'
    const callArgs = fn.parameters.map((p) => {
      const pname = p.name.getText()
      if (pname in fixed) return fixed[pname]
      const key = placeholder[pname]
      if (args[key].type === 'color') return `\${${key}|hex}`
      return args[key].menu ? `\${${key}:field}` : `\${${key}}`
    })
    let opcode = fnName.replace(/\W/g, '_')
    while (usedOpcodes.has(opcode)) opcode += '_'
    usedOpcodes.add(opcode)
    const block: BoardBlock = {
      opcode,
      blockType: ret === 'boolean' ? 'boolean' : ret === 'void' ? 'command' : 'reporter',
      text,
      python: { code: `${moduleName}.${callName}(${callArgs.join(', ')})`, imports: [`import ${moduleName}`] },
    }
    if (block.blockType !== 'command') block.python.order = 'FUNCTION_CALL'
    if (Object.keys(args).length) block.arguments = args
    blocks.push({ block, group: attrs.group ?? '', weight: Number(attrs.weight ?? 0) || 0 })
    blockTexts[opcode] = { key: `${mainNs}.${fnName}|block`, placeholder }
  }

  const wantsBlock = (fn: TS.FunctionDeclaration, attrs: Attrs, ind: string): boolean =>
    ind === '' && attrs.blockHidden !== 'true' && attrs.deprecated !== 'true' && !fn.parameters.some(isFunctionParam)

  const func = (fn: TS.FunctionDeclaration, ind: string, out: string[]): void => {
    if (!fn.name) return void out.push(`${ind}${flag(fn, 'function without a name')}`)
    const name = fn.name.text
    const py = pyName(snake(name))
    const savedFunction = currentFunction
    currentFunction = `${mainNs}.${name}`
    const attrs = annotations(ts, fn)
    const params = paramList(fn.parameters).join(', ')
    out.push('', `${ind}def ${py}(${params}):`)
    const I = `${ind}    `
    const before = flagged.length
    const argNames = fn.parameters.map((p) => pyName(p.name.getText()))
    if (attrs.shim) {
      // MakeCode binds this function to C++; here it calls the native module of the C++ route.
      out.push(`${I}return ${nativeCall({ ns: mainNs, fn, shim: attrs.shim }, argNames, currentFunction)}`)
    } else if (!fn.body) {
      out.push(`${I}${flag(fn, 'declared without a body or a C++ shim')}`)
    } else {
      const outer = new Set(scopes.flatMap((s) => [...s]))
      const locals = localNames(fn)
      const assigned = assignedNames(fn).filter((v) => !locals.has(v))
      const globals = assigned.filter((v) => moduleVars.has(v) && !outer.has(v))
      const nonlocals = assigned.filter((v) => outer.has(v))
      if (globals.length) out.push(`${I}global ${globals.map(pyName).join(', ')}`)
      if (nonlocals.length) out.push(`${I}nonlocal ${nonlocals.map(pyName).join(', ')}`)
      const savedTargets = breakTargets
      breakTargets = []
      scopes.push(locals)
      stmts(fn.body.statements, I, out)
      scopes.pop()
      breakTargets = savedTargets
    }
    if (fn.parameters.some(isFunctionParam)) events.push({ name: currentFunction, block: attrs.block ?? '' })
    if (flagged.length === before && ind === '' && !attrs.shim) translated.push(currentFunction)
    if (attrs.block && wantsBlock(fn, attrs, ind)) addBlock(fn, attrs, attrs.block, py)
    currentFunction = savedFunction
  }

  // ------------------------------------------------------------------------------------- walk the extension

  const bodyLines: string[] = []
  for (const n of own) {
    for (const s of n.body.statements) {
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) moduleVars.add(d.name.getText())
    }
  }
  for (const n of own) {
    if (n.sf.isDeclarationFile) {
      // Functions MakeCode implements in C++: the driver calls the native module, the block calls the driver.
      for (const s of n.body.statements) {
        if (!ts.isFunctionDeclaration(s) || !s.name) continue
        if (!annotations(ts, s).shim) continue
        currentFunction = `${mainNs} (module level)`
        func(s, '', bodyLines)
      }
      continue
    }
    bodyLines.push('')
    for (const s of n.body.statements) {
      currentFunction = `${mainNs} (module level)`
      if (ts.isEnumDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) continue
      if (ts.isModuleDeclaration(s)) continue
      if (ts.isFunctionDeclaration(s)) func(s, '', bodyLines)
      else if (ts.isClassDeclaration(s)) {
        bodyLines.push(flag(s, `class ${s.name?.text ?? ''} (classes are not translated yet)`))
      } else stmt(s, '', bodyLines)
    }
  }
  // Statements outside any namespace run when MakeCode starts the program; they are not part of a driver.
  for (const sf of codeFiles) {
    const loose = sf.statements.filter(
      (s) =>
        !ts.isModuleDeclaration(s) &&
        !ts.isEnumDeclaration(s) &&
        !ts.isInterfaceDeclaration(s) &&
        !ts.isTypeAliasDeclaration(s) &&
        !ts.isEmptyStatement(s),
    )
    if (loose.length) {
      warnings.push(`${fileName(sf)}: ${loose.length} statements outside a namespace are left out of the driver`)
    }
  }

  const category = {
    id: `mc${mainNs.replace(/[^A-Za-z0-9]/g, '')}`,
    name: nsAttrs.block ?? mainNs,
    color1: colourOf(nsAttrs.color),
    color2: '',
    color3: '',
  }
  category.color2 = shade(category.color1, 0.9)
  category.color3 = shade(category.color1, 0.8)

  const py = [...[...imports].sort()]
  for (const h of Object.keys(HELPERS)) if (helpers.has(h)) py.push('', '', HELPERS[h])
  py.push(...enumLines, ...bodyLines)

  return {
    namespace: mainNs,
    moduleName,
    category,
    blocks,
    menus,
    python: py.join('\n'),
    blockTexts,
    menuTexts,
    translated,
    flagged,
    native,
    events,
    warnings: [...new Set(warnings)],
  }
}
