// Qstr handling of MicroPython's mpy_ld (tools/mpy_ld.py and py/makeqstrdata.py, v1.18; and
// configHeaderV6 as in v1.24).

// makeqstrdata.py names characters with html.entities.codepoint2name plus its own additions;
// these are all the ASCII ones. Other characters become _0xNN_, which differs from
// makeqstrdata.py only for Latin-1 letters, which qstr names in C source cannot contain.
const CHAR_NAMES: Record<string, string> = {
  '"': 'quot',
  '&': 'amp',
  '<': 'lt',
  '>': 'gt',
  '-': 'hyphen',
  ' ': 'space',
  "'": 'squot',
  ',': 'comma',
  '.': 'dot',
  ':': 'colon',
  ';': 'semicolon',
  '/': 'slash',
  '%': 'percent',
  '#': 'hash',
  '(': 'paren_open',
  ')': 'paren_close',
  '[': 'bracket_open',
  ']': 'bracket_close',
  '{': 'brace_open',
  '}': 'brace_close',
  '*': 'star',
  '!': 'bang',
  '\\': 'backslash',
  '+': 'plus',
  $: 'dollar',
  '=': 'equals',
  '?': 'question',
  '@': 'at_sign',
  '^': 'caret',
  '|': 'pipe',
  '~': 'tilde',
}

/**
 * The C identifier suffix of a qstr, as in `MP_QSTR_<escaped>`.
 * @param qstr the string
 * @returns the identifier suffix
 */
export function qstrEscape(qstr: string): string {
  return qstr.replace(/[^A-Za-z0-9_]/g, (c) => {
    const code = c.codePointAt(0) ?? 0
    return `_${CHAR_NAMES[c] ?? `0x${code.toString(16).padStart(2, '0')}`}_`
  })
}

export interface QstrUse {
  /** Static qstr identifiers (`MP_QSTR_...`), in the firmware's order. */
  staticQstrs: string[]
  /** Other `MP_QSTR_...` identifiers used as values, sorted. */
  vals: string[]
  /** `MP_QSTR_...` identifiers used as objects through MP_OBJ_NEW_QSTR(), sorted. */
  objs: string[]
}

/**
 * mpy_ld.py's extract_qstrs: the qstrs a module's C source uses.
 * @param sources the C sources
 * @param staticQstrList the firmware's static qstrs
 * @returns static, value and object qstrs
 */
export function extractQstrs(sources: string[], staticQstrList: string[]): QstrUse {
  const vals = new Set<string>()
  const objs = new Set<string>()
  for (const source of sources) {
    for (let line of source.split('\n')) {
      while (line) {
        let m = /MP_OBJ_NEW_QSTR\((MP_QSTR_[A-Za-z0-9_]*)\)/.exec(line)
        if (m) {
          objs.add(m[1])
        } else {
          m = /MP_QSTR_[A-Za-z0-9_]*/.exec(line)
          if (m) vals.add(m[0])
        }
        line = m ? line.slice(0, m.index) + line.slice(m.index + m[0].length) : ''
      }
    }
  }
  const staticQstrs = staticQstrList.map((q) => `MP_QSTR_${qstrEscape(q)}`)
  for (const q of staticQstrs) vals.delete(q)
  return { staticQstrs, vals: [...vals].sort(), objs: [...objs].sort() }
}

/**
 * mpy_ld.py --preprocess: the config header a module's C glue is compiled with.
 * @param sources the C sources
 * @param staticQstrList the firmware's static qstrs
 * @param arch the native architecture, which sets the qstr table's entry size
 * @returns the C header text
 */
export function configHeader(sources: string[], staticQstrList: string[], arch: string): string {
  const { staticQstrs, vals, objs } = extractQstrs(sources, staticQstrList)
  const lines = [
    '#include <stdint.h>',
    'typedef uintptr_t mp_uint_t;',
    'typedef intptr_t mp_int_t;',
    'typedef uintptr_t mp_off_t;',
  ]
  staticQstrs.forEach((q, i) => lines.push(`#define ${q} (${i + 1})`))
  vals.forEach((q, i) => lines.push(`#define ${q} (mp_native_qstr_val_table[${i}])`))
  objs.forEach((q, i) => lines.push(`#define MP_OBJ_NEW_QSTR_${q} ((mp_obj_t)mp_native_qstr_obj_table[${i}])`))
  // The ESP32 can only read 32-bit values from IRAM.
  const qstrType = arch === 'xtensawin' ? 'uint32_t' : 'uint16_t'
  lines.push(`extern const ${qstrType} mp_native_qstr_val_table[];`)
  lines.push('extern const mp_uint_t mp_native_qstr_obj_table[];')
  return lines.join('\n') + '\n'
}

/**
 * The qstr names a link needs, read back from a config header as mpy_ld.py --qstrs does.
 * @param header a header written by configHeader
 * @returns the module's value and object qstrs
 */
export function qstrsFromConfigHeader(header: string): { vals: string[]; objs: string[] } {
  const vals: string[] = []
  const objs: string[] = []
  for (const line of header.split('\n')) {
    let m = /^#define MP_QSTR_([A-Za-z0-9_]*) \(mp_native_/.exec(line)
    if (m) {
      vals.push(m[1])
    } else {
      m = /^#define MP_OBJ_NEW_QSTR_MP_QSTR_([A-Za-z0-9_]*)/.exec(line)
      if (m) objs.push(m[1])
    }
  }
  return { vals, objs }
}

/**
 * mpy_ld.py --preprocess of MicroPython 1.24 to 1.29 (.mpy version 6, our ESP32 firmwares): the config
 * header a module's C is compiled with. Every qstr it uses outside the static ones is an entry of
 * mp_native_qstr_table, which the loader fills in; mpy_ld (--qstrs) reads them back from it.
 * @param sources the C sources
 * @param staticQstrList the firmware's static qstrs
 * @param intTypes whether the header declares mp_int_t and mp_uint_t (1.24 does; 1.29's py/mpconfig.h does)
 * @returns the C header text
 */
export function configHeaderV6(sources: string[], staticQstrList: string[], intTypes = true): string {
  const used = new Set<string>()
  for (const source of sources) for (const m of source.matchAll(/MP_QSTR_[A-Za-z0-9_]*/g)) used.add(m[0])
  const staticQstrs = staticQstrList.map((q) => `MP_QSTR_${qstrEscape(q)}`)
  for (const q of staticQstrs) used.delete(q)
  const lines = intTypes
    ? [
        '#include <stdint.h>',
        'typedef uintptr_t mp_uint_t;',
        'typedef intptr_t mp_int_t;',
        'typedef uintptr_t mp_off_t;',
      ]
    : ['#include <stdint.h>', 'typedef uintptr_t mp_off_t;']
  staticQstrs.forEach((q, i) => lines.push(`#define ${q} (${i + 1})`))
  ;[...used].sort().forEach((q, i) => lines.push(`#define ${q} (mp_native_qstr_table[${i + 1}])`))
  lines.push('extern const uint16_t mp_native_qstr_table[];')
  lines.push(`extern const ${intTypes ? 'mp_uint_t' : 'uintptr_t'} mp_native_obj_table[];`)
  return lines.join('\n') + '\n'
}
