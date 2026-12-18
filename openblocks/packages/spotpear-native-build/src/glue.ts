// The generated C++ bridge and MicroPython glue for a MakeCode extension's `//%` functions
// (tools/makecode-import/cpp/build_module.py did the int-only part first).
//
// Types a function may take and return, and the Python types they become:
//   int-like (int, uint8_t, ..., an enum of the extension)  int
//   bool                                                     bool
//   float, double                                            float
//   an enum named with its scope (SL25::DistanceMode)         int
//   String, Buffer, Action, TNumber, TValue                  str, bytes/bytearray (a bytearray
//       argument gets the changes back; a Buffer comes back as a bytearray), any callable, number,
//       any value: converted by the SpotPear firmware's MakeCode runtime helpers
//       (spotpear_pxt_from_mp, spotpear_pxt_to_mp and spotpear_pxt_buffer_back, entries of its
//       function table; tools/makecode-import/firmware/spotpear/spotpear_pxtrt.h)
//   StringData * (MakeCode's string type before 2018), as a parameter  str: the bridge makes a
//       CODAL ManagedString of the String and passes its StringData, which lives until the call returns
//   RefCollection * or & (a TypeScript array), when the firmware has MakeCode's arrays  list (a tuple too; a list
//       argument gets the changes back, as a bytearray does): spotpear_pxt_array_from_mp and
//       spotpear_pxt_array_back, entries the ESP32 firmwares' table has from its 223rd on
// Parameters with a default value may be left out in Python; C++ then supplies the default.
// A function with a `void *` parameter is an internal helper (MakeCode's TypeScript has no such
// type, so no block or shim can call it; the Obloq extensions' forever_stubs, a fiber's entry): it
// is left out, and not counted as a function the module lacks.

type Kind = 'int' | 'bool' | 'float' | 'void' | 'value' | 'array'

const INT_TYPES = new Set([
  'int',
  'int8_t',
  'int16_t',
  'int32_t',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'char',
  'signed char',
  'unsigned char',
  'short',
  'unsigned short',
  'unsigned',
  'unsigned int',
  'long',
  'unsigned long',
  'size_t',
])
const FLOAT_TYPES = new Set(['float', 'double', 'NUMBER'])
/** MakeCode's value types and the spotpear_pxt_from_mp kind each is converted with (SPOTPEAR_ARG_*). */
const VALUE_TYPES: Record<string, number> = {
  TValue: 0,
  String: 1,
  Buffer: 2,
  Action: 3,
  TNumber: 4,
  'StringData*': 1,
}
const BUFFER_KIND = 2
/** CODAL's StringData *: a parameter only (who owns a returned one differs between CODAL and our runtime). */
const STRING_DATA = 'StringData*'
/** MakeCode's arrays: a parameter by pointer or reference, a pointer returned. */
const ARRAY_TYPES = new Set(['RefCollection*', 'RefCollection&'])

const FUNC_RE =
  /\/\/%[^\n]*\n(?:\s*\/\/%[^\n]*\n)*\s*(?<ret>[A-Za-z_][\w:]*(?:\s*\*+\s*|\s+))(?<name>[A-Za-z_]\w*)\s*\((?<args>[^)]*)\)\s*\{/g
const NAMESPACE_RE = /\bnamespace\s+(?<ns>[A-Za-z_]\w*)\s*\{/g
const ENUM_RE = /\benum\s+(?:class\s+|struct\s+)?(?<name>[A-Za-z_]\w*)\s*(?::\s*[\w\s]+)?\{/g

export interface CppArg {
  /** The type as written (`uint8_t`, `String`, an enum's name). */
  type: string
  name: string
  /** The default value as written, when the parameter has one. */
  default?: string
}

export interface CppFunction {
  /** The C++ namespace the function is in, if any (the last one opened before it). */
  namespace: string | null
  name: string
  returns: string
  args: CppArg[]
  /** The function's name in the Python module. */
  python: string
}

export interface SkippedFunction {
  file: string
  namespace: string | null
  name: string
  types: string[]
  /**
   * Why: a type not supported yet, an internal helper (a `void *` parameter, which MakeCode's TypeScript
   * cannot pass), or a Python name another function already has.
   */
  reason: 'types' | 'internal' | 'name'
}

export function snake(name: string): string {
  return name.replace(/(?<=[a-z0-9])([A-Z])/g, '_$1').toLowerCase()
}

/**
 * The enums an extension declares, whose values a //% function may take or return as an int.
 * @param texts the extension's C++ sources and headers
 * @returns the enum names
 */
export function findEnums(texts: string[]): Set<string> {
  const names = new Set<string>()
  for (const text of texts) for (const m of text.matchAll(ENUM_RE)) names.add(m.groups?.name ?? '')
  return names
}

/**
 * A type as written, spaces around `*` taken out (`StringData *` is `StringData*`).
 * @param type the C++ type
 * @returns the same type, normalised
 */
function normType(type: string): string {
  return type.trim().replace(/\s*\*\s*/g, '*')
}

function baseType(type: string): string {
  return normType(type)
    .replace(/^const\s+/, '')
    .replace(/^(?:pxt|codal)::/, '')
    .replace(/\s*&$/, '&')
    .trim()
}

/**
 * Whether a type is one of the extension's enums, also named with its scope (`SL25::DistanceMode`).
 * @param type the C++ type
 * @param enums the extension's enums (findEnums)
 * @returns true for an enum
 */
function isEnum(type: string, enums: Set<string>): boolean {
  return enums.has(baseType(type).replace(/^(?:::)?(?:[A-Za-z_]\w*::)*/, ''))
}

function kindOf(type: string, enums: Set<string>, isReturn: boolean, arrays = true): Kind | null {
  const t = baseType(type)
  if (ARRAY_TYPES.has(t)) return arrays && !(isReturn && t.endsWith('&')) ? 'array' : null
  if (t === 'void') return isReturn ? 'void' : null
  if (t === 'bool') return 'bool'
  if (INT_TYPES.has(t) || isEnum(t, enums)) return 'int'
  if (FLOAT_TYPES.has(t)) return 'float'
  if (t === STRING_DATA && isReturn) return null
  if (t in VALUE_TYPES) return 'value'
  return null
}

/**
 * kindOf for a type findFunctions accepted.
 * @param type the C++ type
 * @param enums the extension's enums
 * @param isReturn whether it is the return type
 * @returns its kind
 */
function knownKind(type: string, enums: Set<string>, isReturn: boolean): Kind {
  const kind = kindOf(type, enums, isReturn)
  if (kind === null) throw new Error(`glue: unsupported type ${type} in a function findFunctions accepted`)
  return kind
}

const C_TYPES: Record<Kind, string> = {
  int: 'int',
  bool: 'bool',
  float: 'float',
  void: 'void',
  value: 'void *',
  array: 'void *',
}

function cType(type: string, enums: Set<string>, isReturn = false): string {
  return C_TYPES[knownKind(type, enums, isReturn)]
}

function parseArgs(raw: string): CppArg[] {
  const args: CppArg[] = []
  raw = raw.trim()
  if (!raw || raw === 'void') return args
  for (const part of raw.split(',')) {
    const [decl, ...rest] = part.split('=')
    // The name is the last word, after a space, `*` or `&` (`StringData *text`).
    const named = /^(?<type>.*[\s*&])(?<name>[A-Za-z_]\w*)$/.exec(decl.trim())?.groups
    const arg: CppArg = named ? { type: normType(named.type), name: named.name } : { type: normType(decl), name: '' }
    if (rest.length) arg.default = rest.join('=').trim()
    args.push(arg)
  }
  return args
}

/**
 * The `//%` functions of one C++ file: those MakeCode offers to blocks and TypeScript.
 * @param file the file's name, for messages
 * @param text the C++ source
 * @param enums the extension's enums (findEnums), taken as ints
 * @param options what the firmware converts
 * @param options.arrays MakeCode's arrays (its table has spotpear_pxt_array_from_mp)
 * @returns the functions with supported types, and the others
 */
export function findFunctions(
  file: string,
  text: string,
  enums = new Set<string>(),
  options: { arrays?: boolean } = {},
): { found: CppFunction[]; skipped: SkippedFunction[] } {
  const arrays = options.arrays ?? false
  const namespaces = [...text.matchAll(NAMESPACE_RE)].map((m) => ({ start: m.index, ns: m.groups?.ns ?? '' }))
  const found: CppFunction[] = []
  const skipped: SkippedFunction[] = []
  for (const m of text.matchAll(FUNC_RE)) {
    const groups = m.groups as { ret: string; name: string; args: string }
    let namespace: string | null = null
    for (const n of namespaces) {
      if (n.start < m.index) namespace = n.ns
    }
    const args = parseArgs(groups.args)
    const returns = normType(groups.ret)
    const types = [returns, ...args.map((a) => a.type)]
    const supported =
      kindOf(returns, enums, true, arrays) !== null &&
      args.every((a) => kindOf(a.type, enums, false, arrays) !== null) &&
      // a parameter with a default is followed by others with one
      args.every((a, i) => a.default === undefined || args.slice(i).every((b) => b.default !== undefined))
    if (supported) {
      found.push({ namespace, name: groups.name, returns, args, python: snake(groups.name) })
    } else {
      const internal = args.some((a) => baseType(a.type) === 'void*')
      skipped.push({ file, namespace, name: groups.name, types, reason: internal ? 'internal' : 'types' })
    }
  }
  return { found, skipped }
}

export function cName(module: string, fn: CppFunction): string {
  return `spotpear_${module}_${fn.python}`
}

function requiredArgs(fn: CppFunction): number {
  const i = fn.args.findIndex((a) => a.default !== undefined)
  return i < 0 ? fn.args.length : i
}

/**
 * A bridge unit: includes one of the extension's C++ files and gives each exposed function it
 * defines a C name. Each is defined in the function's namespace, after the file, so the
 * extension's own type names resolve. The C++ files are compiled one unit each, as MakeCode
 * compiles them (two files may rely on that, e.g. a .cpp with its header's include guard).
 * @param files paths of the C++ files to include as the compiler sees them (one, for a unit)
 * @param module the Python module name
 * @param funcs the exposed functions
 * @param enums the extension's enums (findEnums)
 * @returns the C++ source
 */
export function genBridge(files: string[], module: string, funcs: CppFunction[], enums = new Set<string>()): string {
  const out = ['// Generated by @spotpear/native-build: gives each //% function a C name.', '']
  for (const f of files) out.push(`#include "${f}"`)
  out.push('')
  for (const fn of funcs) {
    const retKind = knownKind(fn.returns, enums, true)
    const required = requiredArgs(fn)
    const optional = required < fn.args.length
    // Not the extension's own parameter names: one may hide the function or a type it names.
    const pname = (_a: CppArg, i: number) => `a${i}`
    const params = fn.args.map((a, i) => `${cType(a.type, enums)} ${pname(a, i)}`)
    if (optional) params.push('int n_args')
    // A StringData * parameter: a ManagedString of the String (empty for None), which owns the StringData
    // the function gets; a ManagedString is that one pointer (CODAL's and our runtime's alike).
    const pre: string[] = []
    fn.args.forEach((a, i) => {
      if (baseType(a.type) !== STRING_DATA) return
      const s = `((::pxt::String)${pname(a, i)})`
      pre.push(
        `::codal::ManagedString m${i} = ${pname(a, i)} ? ::codal::ManagedString(${s}->getUTF8Data(), ${s}->getUTF8Size()) : ::codal::ManagedString();`,
      )
    })
    if (pre.length) {
      pre.unshift(
        'static_assert(sizeof(::codal::ManagedString) == sizeof(void *), "a ManagedString is its StringData *");',
      )
    }
    const argExpr = (a: CppArg, i: number) => {
      const kind = kindOf(a.type, enums, false)
      if (baseType(a.type) === STRING_DATA) return `*reinterpret_cast<${a.type} *>(&m${i})`
      if (kind === 'value') return `(${a.type})${pname(a, i)}`
      if (kind === 'array')
        return `${baseType(a.type).endsWith('&') ? '*' : ''}(::pxt::RefCollection *)${pname(a, i)}`
      if (isEnum(a.type, enums)) return `static_cast<${a.type}>(${pname(a, i)})`
      return pname(a, i)
    }
    const call = (n: number) => `${fn.name}(${fn.args.slice(0, n).map(argExpr).join(', ')})`
    const ret = (n: number) => {
      if (retKind === 'void') return `${call(n)}; return;`
      if (retKind === 'value' || retKind === 'array') return `return (void *)${call(n)};`
      if (retKind === 'int') return `return (int)${call(n)};`
      return `return ${call(n)};`
    }
    let body: string
    if (optional) {
      const cases = []
      for (let n = required; n < fn.args.length; n++) cases.push(`case ${n}: ${ret(n)}`)
      body = `switch (n_args) { ${cases.join(' ')} default: ${ret(fn.args.length)} }`
    } else if (retKind === 'void') {
      body = `${call(fn.args.length)};`
    } else {
      body = ret(fn.args.length)
    }
    if (pre.length) body = `${pre.join(' ')} ${body}`
    const def = `extern "C" ${C_TYPES[retKind]} ${cName(module, fn)}(${params.join(', ') || 'void'}) { ${body} }`
    out.push(fn.namespace ? `namespace ${fn.namespace} { ${def} }` : def)
  }
  return out.join('\n') + '\n'
}

/**
 * module.c: the MicroPython glue (py/dynruntime.h) that registers the functions, after running
 * the module's static constructors (the linker puts them between __init_array_start and
 * __init_array_end).
 * @param module the Python module name
 * @param funcs the exposed functions
 * @param enums the extension's enums (findEnums)
 * @returns the C source
 */
export function genGlue(module: string, funcs: CppFunction[], enums = new Set<string>()): string {
  const out = [
    `// Generated by @spotpear/native-build: MicroPython glue for the ${module} native module.`,
    '#include "py/dynruntime.h"',
    '#include <stdbool.h>',
    '',
  ]
  const usesValues = funcs.some(
    (fn) =>
      kindOf(fn.returns, enums, true) === 'value' || fn.args.some((a) => kindOf(a.type, enums, false) === 'value'),
  )
  const usesArrays = funcs.some(
    (fn) =>
      kindOf(fn.returns, enums, true) === 'array' || fn.args.some((a) => kindOf(a.type, enums, false) === 'array'),
  )
  if (usesValues || usesArrays) {
    out.push(
      "// The SpotPear firmware's MakeCode runtime helpers (spotpear_pxtrt.h).",
      'extern void *spotpear_pxt_to_mp(void *v);',
      'extern void *spotpear_pxt_from_mp(void *obj, int kind);',
      'extern void spotpear_pxt_buffer_back(void *obj, void *buffer);',
    )
    if (usesArrays) {
      out.push(
        'extern void *spotpear_pxt_array_from_mp(void *obj);',
        'extern void spotpear_pxt_array_back(void *obj, void *array);',
      )
    }
    out.push('')
  }
  const regs: string[] = []
  for (const fn of funcs) {
    const py = fn.python
    const cfn = cName(module, fn)
    const retKind = knownKind(fn.returns, enums, true)
    const kinds = fn.args.map((a) => knownKind(a.type, enums, false))
    const n = fn.args.length
    const required = requiredArgs(fn)
    const optional = required < n
    const params = kinds.map((k) => C_TYPES[k])
    if (optional) params.push('int')
    out.push(`extern ${C_TYPES[retKind]} ${cfn}(${params.join(', ') || 'void'});`)
    const pointers = (k: Kind) => k === 'value' || k === 'array'
    const simple = n <= 3 && !optional && !kinds.some(pointers) && !pointers(retKind)
    if (simple) {
      // The same glue as build_module.py for int and bool functions.
      const pyargs = Array.from({ length: n }, (_, i) => `mp_obj_t a${i}`).join(', ') || 'void'
      const conv = (k: Kind, i: number) => (k === 'float' ? `mp_obj_get_float(a${i})` : `mp_obj_get_int(a${i})`)
      const call = `${cfn}(${kinds.map(conv).join(', ')})`
      let body: string
      if (retKind === 'void') body = `${call}; return mp_const_none;`
      else if (retKind === 'bool') body = `return mp_obj_new_bool(${call});`
      else if (retKind === 'float') body = `return mp_obj_new_float(${call});`
      else body = `return mp_obj_new_int(${call});`
      out.push(`static mp_obj_t ${py}_py(${pyargs}) { ${body} }`)
      out.push(`static MP_DEFINE_CONST_FUN_OBJ_${n}(${py}_obj, ${py}_py);`)
    } else {
      const lines = [`static mp_obj_t ${py}_py(size_t n_args, const mp_obj_t *args) {`]
      const argExprs: string[] = []
      kinds.forEach((k, i) => {
        const a = fn.args[i]
        const present = i < required ? '' : `n_args > ${i} ? `
        const absent = i < required ? '' : ` : ${pointers(k) ? 'NULL' : '0'}`
        if (k === 'array') {
          lines.push(`    void *p${i} = ${present}spotpear_pxt_array_from_mp(args[${i}])${absent};`)
          argExprs.push(`p${i}`)
        } else if (k === 'value') {
          lines.push(
            `    void *p${i} = ${present}spotpear_pxt_from_mp(args[${i}], ${VALUE_TYPES[baseType(a.type)]})${absent};`,
          )
          argExprs.push(`p${i}`)
        } else {
          const get = k === 'float' ? `mp_obj_get_float(args[${i}])` : `mp_obj_get_int(args[${i}])`
          argExprs.push(`${present}${get}${absent}`)
        }
      })
      if (optional) argExprs.push('n_args')
      const call = `${cfn}(${argExprs.join(', ')})`
      lines.push(retKind === 'void' ? `    ${call};` : `    ${C_TYPES[retKind]} r = ${call};`)
      kinds.forEach((k, i) => {
        const when = i < required ? '' : `if (n_args > ${i}) `
        if (k === 'value' && VALUE_TYPES[baseType(fn.args[i].type)] === BUFFER_KIND) {
          lines.push(`    ${when}spotpear_pxt_buffer_back(args[${i}], p${i});`)
        } else if (k === 'array') {
          lines.push(`    ${when}spotpear_pxt_array_back(args[${i}], p${i});`)
        }
      })
      const result = {
        void: 'mp_const_none',
        bool: 'mp_obj_new_bool(r)',
        int: 'mp_obj_new_int(r)',
        float: 'mp_obj_new_float(r)',
        value: 'spotpear_pxt_to_mp(r)',
        array: 'spotpear_pxt_to_mp(r)',
      }[retKind]
      lines.push(`    return ${result};`, '}')
      out.push(...lines)
      out.push(`static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(${py}_obj, ${required}, ${n}, ${py}_py);`)
    }
    out.push('')
    regs.push(`    mp_store_global(MP_QSTR_${py}, MP_OBJ_FROM_PTR(&${py}_obj));`)
  }
  out.push(
    '// Static constructors: placed by the linker (mpy-ld.ts); none when both are the same.',
    'extern void (*const __init_array_start[])(void);',
    'extern void (*const __init_array_end[])(void);',
    '',
    'mp_obj_t mpy_init(mp_obj_fun_bc_t *self, size_t n_args, size_t n_kw, mp_obj_t *args) {',
    '    MP_DYNRUNTIME_INIT_ENTRY',
    '    for (void (*const *ctor)(void) = __init_array_start; ctor < __init_array_end; ctor++) {',
    '        (*ctor)();',
    '    }',
    ...regs,
    '    MP_DYNRUNTIME_INIT_EXIT',
    '}',
  )
  return out.join('\n') + '\n'
}
