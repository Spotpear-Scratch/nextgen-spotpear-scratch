import { describe, expect, test } from 'vitest'
import { findFunctions, genBridge, genGlue, snake } from '../src/glue.ts'
import { configHeader, qstrEscape } from '../src/qstr.ts'
import { firmware, fixtureText } from './helpers.ts'

// The shape of the Pybit's IR.cpp: helpers, then the two functions MakeCode exposes.
const IR_LIKE = `#include "pxt.h"

//% color=50 weight=80
namespace pybitInfrared {
int data;
int logic_value(){ return 0; }

//%
int irCode(){ return data; }

//%
int readPulseIn(int status){ return status; }

//% blockId=ir_buffer
Buffer irBuffer(int n) { return NULL; }
}
`

describe('glue', () => {
  test('finds the //% functions and leaves out unsupported types', () => {
    const { found, skipped } = findFunctions('IR.cpp', IR_LIKE)
    expect(found.map((f) => [f.namespace, f.name, f.python])).toEqual([
      ['pybitInfrared', 'irCode', 'ir_code'],
      ['pybitInfrared', 'readPulseIn', 'read_pulse_in'],
    ])
    expect(found[1].args).toEqual([{ type: 'int', name: 'status' }])
    expect(skipped).toEqual([
      { file: 'IR.cpp', namespace: 'pybitInfrared', name: 'irBuffer', types: ['Buffer', 'int'] },
    ])
  })

  test('generates the same glue and config header as build_module.py and mpy_ld.py', () => {
    const { found } = findFunctions('IR.cpp', IR_LIKE)
    const glue = genGlue('pybit_infrared', found)
    const expected = fixtureText('gcc-pybit/module.c')
    expect(glue.split('\n').slice(1)).toEqual(expected.split('\n').slice(1))
    expect(configHeader([glue], firmware.qstrs, 'armv7em')).toBe(fixtureText('gcc-pybit/pybit_infrared.config.h'))
    expect(genBridge(['/work/src/IR.cpp'], 'pybit_infrared', found)).toContain(
      'extern "C" int spotpear_pybit_infrared_read_pulse_in(int status) { return pybitInfrared::readPulseIn(status); }',
    )
  })

  test('names', () => {
    expect(snake('readPulseIn')).toBe('read_pulse_in')
    expect(snake('getIR2Value')).toBe('get_ir2_value')
    expect(['\n', ' ', '<module>', 'utf-8'].map(qstrEscape)).toEqual([
      '_0x0a_',
      '_space_',
      '_lt_module_gt_',
      'utf_hyphen_8',
    ])
  })
})
