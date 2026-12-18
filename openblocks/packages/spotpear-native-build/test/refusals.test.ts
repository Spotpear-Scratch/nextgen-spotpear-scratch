import { describe, expect, test } from 'vitest'
import { refusalNames, refusalsIn } from '../src/refusals.ts'

const text = (s: string) => new TextEncoder().encode(s)

describe('refusals: what a linked module would refuse when it runs', () => {
  test('names come from the headers: Missing{...} and spcodal_unsupported(...)', () => {
    const headers = new Map([
      [
        'include/MicroBit.h',
        text(`struct Missing { const char *what; };
    int getX() { return Missing{"the motion sensor"}.fail(); }
    Missing missing{"the LED matrix"};
    int isTouched() { spcodal_unsupported("touch pins"); return 0; }
    void x() { codal::Missing{"Bluetooth pairing mode"}.fail(); }`),
      ],
      ['include/other.h', text('int y() { return Missing{"the motion sensor"}.fail(); }')],
      ['lib/libc.a', new Uint8Array([0, 1, 2])],
    ])
    expect(refusalNames(headers)).toEqual([
      'Bluetooth pairing mode',
      'the LED matrix',
      'the motion sensor',
      'touch pins',
    ])
  })

  test('a module reaches a refusal when its code holds the name as a C string', () => {
    const names = ['the LED matrix', 'the motion sensor', 'touch pins']
    const mpy = text('M\x06\x00...the LED matrix\x00...xtouch pins\x00...the motion sensorz')
    expect(refusalsIn(mpy, names)).toEqual(['the LED matrix', 'touch pins'])
    expect(refusalsIn(text('nothing here'), names)).toEqual([])
  })
})
