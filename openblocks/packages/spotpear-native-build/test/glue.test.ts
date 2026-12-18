import { describe, expect, test } from 'vitest'
import { findEnums, findFunctions, genBridge, genGlue, snake } from '../src/glue.ts'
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

//% blockId=ir_image
Image irImage(int n) { return NULL; }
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
      { file: 'IR.cpp', namespace: 'pybitInfrared', name: 'irImage', types: ['Image', 'int'], reason: 'types' },
    ])
  })

  test('generates the glue of build_module.py, plus the static constructor loop', () => {
    const { found } = findFunctions('IR.cpp', IR_LIKE)
    const glue = genGlue('pybit_infrared', found)
    // build_module.py writes STATIC, a macro for static that MicroPython 1.29 no longer has.
    const expected = fixtureText('gcc-pybit/module.c')
      .replaceAll('STATIC ', 'static ')
      .replace(
        'mp_obj_t mpy_init',
        [
          '// Static constructors: placed by the linker (mpy-ld.ts); none when both are the same.',
          'extern void (*const __init_array_start[])(void);',
          'extern void (*const __init_array_end[])(void);',
          '',
          'mp_obj_t mpy_init',
        ].join('\n'),
      )
      .replace(
        '    MP_DYNRUNTIME_INIT_ENTRY\n',
        [
          '    MP_DYNRUNTIME_INIT_ENTRY',
          '    for (void (*const *ctor)(void) = __init_array_start; ctor < __init_array_end; ctor++) {',
          '        (*ctor)();',
          '    }',
          '',
        ].join('\n'),
      )
    expect(glue.split('\n').slice(1)).toEqual(expected.split('\n').slice(1))
    expect(configHeader([glue], firmware.qstrs, 'armv7em')).toBe(fixtureText('gcc-pybit/pybit_infrared.config.h'))
    expect(genBridge(['/work/src/IR.cpp'], 'pybit_infrared', found)).toContain(
      'namespace pybitInfrared { extern "C" int spotpear_pybit_infrared_read_pulse_in(int a0) { return (int)readPulseIn(a0); } }',
    )
  })

  test("bridges MakeCode's value types, enums, floats and default arguments", () => {
    const src = `enum class Colour { Red = 1, Green = 2 };
namespace ext {
//%
String greet(String name, Colour c = Colour::Red) { return name; }
//%
void fill(Buffer b, int v) {}
//%
float half(float x) { return x / 2; }
//%
int later(Action a) { return 0; }
}
`
    const enums = findEnums([src])
    expect([...enums]).toEqual(['Colour'])
    const { found, skipped } = findFunctions('ext.cpp', src, enums)
    expect(skipped).toEqual([])
    expect(found[0].args).toEqual([
      { type: 'String', name: 'name' },
      { type: 'Colour', name: 'c', default: 'Colour::Red' },
    ])
    const bridge = genBridge(['/work/src/ext.cpp'], 'ext', found, enums)
    expect(bridge).toContain(
      'namespace ext { extern "C" void * spotpear_ext_greet(void * a0, int a1, int n_args) { switch (n_args) { ' +
        'case 1: return (void *)greet((String)a0); default: return (void *)greet((String)a0, static_cast<Colour>(a1)); } }',
    )
    expect(bridge).toContain('return half(a0);')
    const glue = genGlue('ext', found, enums)
    expect(glue).toContain('extern void *spotpear_pxt_from_mp(void *obj, int kind);')
    // A String converts with kind 1, an Action with kind 3; a bytearray given as a Buffer gets the changes back.
    expect(glue).toContain('void *p0 = spotpear_pxt_from_mp(args[0], 1);')
    expect(glue).toContain('void *p0 = spotpear_pxt_from_mp(args[0], 3);')
    expect(glue).toContain('spotpear_pxt_buffer_back(args[0], p0);')
    expect(glue).toContain('void * r = spotpear_ext_greet(p0, n_args > 1 ? mp_obj_get_int(args[1]) : 0, n_args);')
    expect(glue).toContain('return spotpear_pxt_to_mp(r);')
    expect(glue).toContain('static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(greet_obj, 1, 2, greet_py);')
    expect(glue).toContain(
      'static mp_obj_t half_py(mp_obj_t a0) { return mp_obj_new_float(spotpear_ext_half(mp_obj_get_float(a0))); }',
    )
  })

  test("takes MakeCode's legacy StringData * and enums named with their scope", () => {
    const src = `class SL25 { public: enum DistanceMode { Short, Long }; };
namespace oled {
//%
void show(StringData *text, int n = 1) {}
//%
bool setMode(SL25::DistanceMode mode) { return true; }
//%
StringData *name() { return 0; }
//%
void forever_stubs(void *a) {}
}
`
    const enums = findEnums([src])
    const { found, skipped } = findFunctions('oled.cpp', src, enums)
    expect(found.map((f) => [f.name, f.args.map((a) => a.type)])).toEqual([
      ['show', ['StringData*', 'int']],
      ['setMode', ['SL25::DistanceMode']],
    ])
    // A returned StringData * stays out (who owns it differs between CODAL and our runtime); a void *
    // parameter makes an internal helper.
    expect(skipped).toEqual([
      { file: 'oled.cpp', namespace: 'oled', name: 'name', types: ['StringData*'], reason: 'types' },
      { file: 'oled.cpp', namespace: 'oled', name: 'forever_stubs', types: ['void', 'void*'], reason: 'internal' },
    ])
    const bridge = genBridge(['/work/src/oled.cpp'], 'oled', found, enums)
    // The function gets the StringData of a ManagedString made from the str, which lives until it returns.
    expect(bridge).toContain(
      'extern "C" void spotpear_oled_show(void * a0, int a1, int n_args) { ' +
        'static_assert(sizeof(::codal::ManagedString) == sizeof(void *), "a ManagedString is its StringData *"); ' +
        '::codal::ManagedString m0 = a0 ? ::codal::ManagedString(((::pxt::String)a0)->getUTF8Data(), ' +
        '((::pxt::String)a0)->getUTF8Size()) : ::codal::ManagedString(); switch (n_args) { ' +
        'case 1: show(*reinterpret_cast<StringData* *>(&m0)); return; ' +
        'default: show(*reinterpret_cast<StringData* *>(&m0), a1); return; } }',
    )
    expect(bridge).toContain('return setMode(static_cast<SL25::DistanceMode>(a0));')
    // The glue converts the str as for a String (kind 1).
    const glue = genGlue('oled', found.slice(0, 1), enums)
    expect(glue).toContain('extern void *spotpear_pxt_from_mp(void *obj, int kind);')
    expect(glue).toContain('void *p0 = spotpear_pxt_from_mp(args[0], 1);')
  })

  test("takes MakeCode's arrays as lists where the firmware converts them", () => {
    const src = `namespace nn {
//%
float train(RefCollection &input, pxt::RefCollection *expected) { return 0; }
//%
RefCollection *outputs(int n = 2) { return 0; }
}
`
    // Not on a firmware without the conversions (the micro:bit's): left out as before.
    expect(findFunctions('nn.cpp', src).skipped.map((f) => f.name)).toEqual(['train', 'outputs'])
    const { found, skipped } = findFunctions('nn.cpp', src, new Set(), { arrays: true })
    expect(skipped).toEqual([])
    const bridge = genBridge(['/work/src/nn.cpp'], 'nn', found)
    expect(bridge).toContain(
      'extern "C" float spotpear_nn_train(void * a0, void * a1) { ' +
        'return train(*(::pxt::RefCollection *)a0, (::pxt::RefCollection *)a1); }',
    )
    expect(bridge).toContain('default: return (void *)outputs(a0);')
    const glue = genGlue('nn', found)
    expect(glue).toContain('extern void *spotpear_pxt_array_from_mp(void *obj);')
    expect(glue).toContain('extern void spotpear_pxt_array_back(void *obj, void *array);')
    // A list argument gets what the C++ code wrote into its array; a returned array is a list.
    expect(glue).toContain('void *p0 = spotpear_pxt_array_from_mp(args[0]);')
    expect(glue).toContain('void *p1 = spotpear_pxt_array_from_mp(args[1]);')
    expect(glue).toContain('spotpear_pxt_array_back(args[0], p0);')
    expect(glue).toContain('spotpear_pxt_array_back(args[1], p1);')
    expect(glue).toContain('return spotpear_pxt_to_mp(r);')
    // Without arrays, the glue declares neither.
    expect(genGlue('ext', [])).not.toContain('spotpear_pxt_array_from_mp')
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
