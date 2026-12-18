import { execFileSync } from 'node:child_process'
import { validateBlocks, validatePack } from '@spotpear/boards'
import ts from 'typescript'
import { describe, expect, test } from 'vitest'
import { formatReport, importExtension, ImportError } from '../src/index'
import { readFixture } from './helpers.js'

const extension = (sources, pxt = {}) => ({
  'pxt.json': JSON.stringify({ name: 'demo', version: '1.0.0', files: Object.keys(sources), ...pxt }),
  ...sources,
})

const blocksOf = (result) => result.blocks.categories[0].blocks.filter((b) => b !== '---')
const python3 = (() => {
  try {
    execFileSync('python3', ['-I', '-c', 'pass'])
    return true
  } catch {
    return false
  }
})()

describe('the Pybit extension (siyeenove/pxt_pybit)', async () => {
  const result = await importExtension(readFixture('siyeenove_pxt_pybit'), { typescript: ts })

  test('makes a valid draft pack for the micro:bit', () => {
    expect(validatePack(result.pack).ok).toBe(true)
    expect(validateBlocks(result.blocks).ok).toBe(true)
    expect(result.report.checks.pack.ok && result.report.checks.blocks.ok).toBe(true)
    expect(result.pack).toMatchObject({
      id: 'makecode-pxt-pybit',
      boards: ['bbc-microbit', 'spotpear-c3-minitv-144', 'spotpear-s3-amoled-143', 'spotpear-s3-lcd-128-box'],
      driver: 'mc_pybit.py',
      version: '1.0.2',
      requires: { features: ['gpio', 'i2c'] },
    })
    expect(result.pack.description).toContain('not checked')
  })

  test('26 blocks and 16 menus; the block calls the function the driver defines', () => {
    const blocks = blocksOf(result)
    expect(blocks).toHaveLength(26)
    expect(result.report.menuCount).toBe(16)
    const display = blocks.find((b) => b.opcode === 'display')
    expect(display.python.code).toBe('mc_pybit.display_(${SIDE:field}, ${STR})')
    expect(result.driver).toMatch(/^def display_\(side, str_\):/m)
    for (const b of blocks) {
      const fn = /^mc_pybit\.(\w+)\(/.exec(b.python.code)[1]
      expect(result.driver).toMatch(new RegExp(`^def ${fn}\\(`, 'm'))
    }
  })

  test('report: nothing for a person, the C++ function, the event hat, core dependency', () => {
    const { report } = result
    expect(report.translated).toHaveLength(27)
    expect(report.flagged).toEqual([])
    expect(report.native).toEqual([
      {
        name: 'pybit.irCode',
        shim: 'pybitInfrared::irCode',
        module: 'pybit_infrared.ir_code',
        pyModule: 'pybit_infrared',
        pyFunction: 'ir_code',
        cpp: 'irCode',
      },
    ])
    expect(report.nativeModules).toEqual([
      { module: 'pybit_infrared', functions: ['ir_code'], blocks: ['event_mcpybit_irCallBack'] },
    ])
    // irCode is called by the IR handler only: its hat is what reaches C++
    expect(report.nativeBlocks).toEqual(['event_mcpybit_irCallBack'])
    expect(report.cppFiles).toEqual(['IR.cpp'])
    expect(report.events).toEqual([
      {
        name: 'pybit.irCallBack',
        block: 'on IR receiving',
        hat: 'event_mcpybit_irCallBack',
        reason: null,
        values: [],
      },
    ])
    expect(report.dependencies).toEqual([
      { name: 'core', spec: '*', kind: 'core', status: 'core', note: "the micro:bit's own API" },
    ])
    expect(formatReport(report)).toContain('| pybit.irCode | `pybitInfrared::irCode` | `pybit_infrared.ir_code` |')
  })

  test('the IR handler runs in the background: a generator whose pause hands the board back', () => {
    expect(result.driver).toContain(
      '    def _handler1():\n        global irVal\n        while True:\n            irVal = ir_code()\n' +
        '            if irVal > 0xff:\n                handler()\n            yield 20\n    _background(_handler1)\n',
    )
    expect(result.driver).toContain(
      'def when_ir_call_back():\n    return _when(("ir_call_back",), lambda h: ir_call_back(h))',
    )
  })

  test('the event function is a hat the program polls', () => {
    expect(result.blocks.hats).toEqual([
      {
        opcode: 'event_mcpybit_irCallBack',
        blockType: 'hat',
        text: 'on IR receiving',
        python: {
          hat: {
            kind: 'poll',
            name: 'on_mc_pybit_ir_call_back',
            condition: 'mc_pybit.when_ir_call_back()',
            imports: ['import mc_pybit'],
          },
        },
      },
    ])
  })

  test('Chinese texts from _locales, by their English text', () => {
    expect(result.report.languages).toEqual(['zh-cn'])
    expect(result.pack.translations).toEqual({ 'zh-cn': 'translations/zh-cn.json' })
    const zh = result.translations['zh-cn'].texts
    expect(zh['left wheel']).toBe('左轮')
    expect(zh['on IR receiving']).toBe('当接收到红外信号')
    expect(zh['set [WHEEL] to stop']).toBe('设置 [WHEEL] 停止')
    expect(Object.keys(zh).length).toBeGreaterThan(40)
  })

  test.runIf(python3)('the driver is valid Python', () => {
    // compile() only parses: nothing of the driver runs.
    execFileSync('python3', ['-I', '-c', 'import sys; compile(sys.stdin.read(), "mc_pybit.py", "exec")'], {
      input: result.driver,
    })
  })

  test('an ESP32 driver for the SpotPear boards: the blocks that need the micro:bit are listed with why', () => {
    expect(result.pack.targets['spotpear-c3-minitv-144'].driver).toBe('esp32/mc_pybit.py')
    const esp32 = result.targetDrivers['esp32/mc_pybit.py']
    expect(esp32).toContain('import spotpear_engines')
    expect(esp32).not.toContain('from microbit import')
    expect(esp32).toContain('pin13 = _Wired(13)')
    expect(esp32).toContain('return _native("pybit_infrared").ir_code()')
    const unavailable = result.pack.targets['spotpear-s3-lcd-128-box'].unavailable
    expect(unavailable.sonar).toMatch(/pin P13 directly/)
    expect(unavailable.event_mcpybit_irCallBack).toMatch(/pin P9 directly/)
    // The motors are on I2C: they work on the ESP32 boards' I2C #1.
    expect(unavailable.wheelStop).toBeUndefined()
    expect(result.report.targets[0].flagged.map((f) => f.name)).toContain('ir_code')
  })

  test.runIf(python3)('the ESP32 driver is valid Python', () => {
    execFileSync('python3', ['-I', '-c', 'import sys; compile(sys.stdin.read(), "mc_pybit.py", "exec")'], {
      input: result.targetDrivers['esp32/mc_pybit.py'],
    })
  })
})

describe('the Tinker Kit extension (pisupply/pxt-tinker-kit)', async () => {
  const result = await importExtension(readFixture('pisupply_pxt-tinker-kit'), { typescript: ts })

  test('top-level enums become menus and classes; pins are a menu of pin objects', () => {
    expect(result.driver).toContain('class ADKeys:\n    A = 1')
    const led = blocksOf(result).find((b) => b.opcode === 'LED')
    expect(led.arguments.P).toEqual({ type: 'string', menu: 'DigitalPin' })
    expect(led.python.code).toBe('mc_tinker_kit.led(${P:field}, ${STATE:field})')
    // The board's pins: on the micro:bit P0..P20, on an ESP32 board its header pins (the menu's value is the pin's id).
    expect(result.blocks.categories[0].menus.DigitalPin).toEqual({ source: 'pins' })
    expect(result.driver).toMatch(/def led\(p, state\):\n {4}_pin\(p\)\.write_digital\(state\)/)
    expect(validateBlocks(result.blocks).ok).toBe(true)
  })

  test('a GitHub dependency importExtension is not given is reported as not imported', () => {
    expect(result.report.dependencies).toContainEqual({
      name: 'OLED',
      spec: 'github:PiSupply/pxt-oled-ssd1306',
      kind: 'github',
      status: 'not imported',
      note: 'not fetched',
    })
    expect(result.report.warnings.join('\n')).toMatch(/OLED \(github:PiSupply\/pxt-oled-ssd1306\).*not imported/)
  })
})

describe('translation details', () => {
  test('blocks declared in a .d.ts and bound to C++ call the native module', async () => {
    const result = await importExtension(
      extension({
        'shims.d.ts': `
declare namespace robot {
    //% block="turn left" shim=robot::turnLeft
    function turnLeft(): void;
    //% block="speed %s" shim=robot::speed
    function speed(s: number): number;
}`,
      }),
      { typescript: ts },
    )
    expect(blocksOf(result).map((b) => b.opcode)).toEqual(['turnLeft', 'speed'])
    expect(result.driver).toContain('def speed(s):\n    return __import__("robot").speed(s)')
    expect(result.report.native.map((n) => n.module)).toEqual(['robot.turn_left', 'robot.speed'])
    expect(result.report.nativeModules).toEqual([
      { module: 'robot', functions: ['turn_left', 'speed'], blocks: ['turnLeft', 'speed'] },
    ])
    expect(result.report.nativeBlocks).toEqual(['turnLeft', 'speed'])
  })

  test('blocks that reach C++ through other functions are listed as native blocks', async () => {
    const result = await importExtension(
      extension({
        'main.ts': `
namespace car {
    //% shim=carIR::code
    function code(): number { return 0 }
    function twice(): number { return code() * 2 }
    //% block="IR value"
    export function value(): number { return twice() }
    //% block="speed"
    export function speed(): number { return 3 }
}`,
      }),
      { typescript: ts },
    )
    expect(result.report.nativeModules).toEqual([{ module: 'car_ir', functions: ['code'], blocks: ['value'] }])
    expect(result.report.nativeBlocks).toEqual(['value'])
  })

  test('each native module lists the blocks that reach it', async () => {
    const result = await importExtension(
      extension({
        'shims.d.ts': `
declare namespace kit {
    //% block="distance" shim=sonar::distance
    function distance(): number;
    //% block="IR code" shim=infrared::code
    function code(): number;
}`,
      }),
      { typescript: ts },
    )
    expect(result.report.nativeModules).toEqual([
      { module: 'sonar', functions: ['distance'], blocks: ['distance'] },
      { module: 'infrared', functions: ['code'], blocks: ['code'] },
    ])
  })

  test('native function names follow @spotpear/native-build, acronyms included', async () => {
    const result = await importExtension(
      extension({
        'shims.d.ts': `
declare namespace sensorIR {
    //% block="code" shim=sensorIR::readIRCode
    function readIRCode(): number;
}`,
      }),
      { typescript: ts },
    )
    // native-build's snake(): an underscore only after a lower-case letter or a digit
    expect(result.driver).toContain('__import__("sensor_ir").read_ircode()')
    expect(result.report.nativeModules).toEqual([
      { module: 'sensor_ir', functions: ['read_ircode'], blocks: ['readIRCode'] },
    ])
    expect(result.report.checks.blocks.ok).toBe(true)
  })

  test('enum values are computed from constants, never run', async () => {
    const result = await importExtension(
      extension({
        'main.ts': `
namespace demo {
    export enum Reg { A = 1 << 3, B = A | 1, C, D = 0x10 - 2, E = someCall() }
    //% block="read %r"
    export function read(r: Reg): number { return r }
}`,
      }),
      { typescript: ts },
    )
    expect(result.driver).toContain('class Reg:\n    A = 8\n    B = 9\n    C = 10\n    D = 14\n    E = 15')
    expect(result.report.warnings.join('\n')).toContain('Reg.E: the value someCall() is not a constant')
    expect(result.blocks.categories[0].menus.Reg.items.map((i) => i.value)).toEqual(['8', '9', '10', '14', '15'])
  })

  test('hidden and deprecated functions get no block; the namespace with the most blocks is the pack', async () => {
    const result = await importExtension(
      extension({
        'a.ts': 'namespace helpers {\n    //% block="x"\n    export function x(): void {}\n}',
        'b.ts': `
//% color=200 block="Demo"
namespace demo {
    //% block="shown"
    export function shown(): void {}
    //% block="hidden" blockHidden=true
    export function hidden(): void {}
    //% block="old" deprecated=true
    export function old(): void {}
    //% block="other"
    export function other(): void {}
}`,
      }),
      { typescript: ts },
    )
    expect(blocksOf(result).map((b) => b.opcode)).toEqual(['shown', 'other'])
    expect(result.blocks.categories[0]).toMatchObject({ id: 'mcdemo', name: 'Demo' })
    expect(result.report.warnings).toContain('namespace helpers has 1 blocks that are not imported (only demo is)')
  })

  test('a closure that assigns a local of its function uses nonlocal', async () => {
    const result = await importExtension(
      extension({
        'main.ts': `
namespace demo {
    export function each(f: () => void): void { f() }
    //% block="count"
    export function count(): number {
        let n = 0
        each(() => { n += 1 })
        return n
    }
}`,
      }),
      { typescript: ts },
    )
    expect(result.driver).toContain('    def _handler1():\n        nonlocal n\n        n += 1\n    each(_handler1)')
    expect(result.report.flagged).toEqual([])
  })

  test('hex literals become bytearrays; SPI settings are kept together for spi.init()', async () => {
    const result = await importExtension(
      extension({
        'main.ts': `
namespace demo {
    //% block="send"
    export function send(): number {
        const init = hex\`AE 00 10\`
        pins.spiFrequency(1000000)
        pins.spiFormat(8, 3)
        basic.showIcon(IconNames.SmallHeart)
        return pins.spiWrite(init[0])
    }
}`,
      }),
      { typescript: ts },
    )
    expect(result.driver).toContain('    init = bytearray(b"\\xAE\\x00\\x10")\n')
    expect(result.driver).toContain('    _spi_init(baudrate=1000000)\n    _spi_init(bits=8, mode=3)\n')
    expect(result.driver).toContain('    display.show(Image.HEART_SMALL)\n    return _spi_write(init[0])')
    expect(result.report.flagged).toEqual([])
  })

  test('valid Python where TypeScript allows more: defaults, breaks in a switch, keyword attributes', async () => {
    const result = await importExtension(
      extension({
        'main.ts': `
namespace demo {
    export function f(a = 1, b: number, c?: number): number { return a + b }
    export function g(e: any, k: number): void {
        while (true) {
            switch (k) {
                case 1:
                    if (e.from) break
                    k = 2
                    break
                default:
                    break
            }
            break
        }
    }
}`,
      }),
      { typescript: ts },
    )
    expect(result.driver).toContain('def f(a=1, b=None, c=None):')
    // a break before the end of a case: the cases run inside a loop that runs once
    expect(result.driver).toContain(
      '        while True:\n            if k == 1:\n                if e.from_:\n                    break\n' +
        '                k = 2\n            else:\n                pass\n            break\n        break\n',
    )
    expect(result.report.flagged).toEqual([])
  })

  test('literal square brackets in a block text are shown in parentheses', async () => {
    const result = await importExtension(
      extension({
        'main.ts': `
namespace demo {
    //% block="CO2 %v [ppm]"
    export function co2(v: number): void {}
    //% block="[Grove - LCD] clear"
    export function clear(): void {}
}`,
      }),
      { typescript: ts },
    )
    expect(blocksOf(result).map((b) => b.text)).toEqual(['CO2 [V] (ppm)', '(Grove - LCD) clear'])
    expect(result.report.droppedBlocks).toEqual([])
    expect(result.report.checks.blocks.ok).toBe(true)
  })

  test('a variable or parameter that holds a function is called by its own name', async () => {
    const result = await importExtension(
      extension({
        'main.ts': `
namespace morse {
    let symbolHandler: (s: string) => void = null
    //% block="on symbol"
    export function onSymbol(handler: (s: string) => void): void { symbolHandler = handler }
    //% block="dot"
    export function dot(): void { if (symbolHandler) symbolHandler(".") }
    export function each(onItem: (n: number) => void): void { onItem(1) }
}`,
      }),
      { typescript: ts },
    )
    expect(result.driver).toContain('symbolHandler(".")')
    expect(result.driver).toContain('onItem(1)')
  })

  test('Math.idiv and Math.pow keep their arguments together', async () => {
    const result = await importExtension(
      extension({
        'main.ts': `
namespace calc {
    //% block="half %n"
    export function half(n: number): number { return Math.idiv(n - 1, 2) + Math.pow(n + 1, 2) }
}`,
      }),
      { typescript: ts },
    )
    expect(result.driver).toContain('return int((n - 1) / 2) + ((n + 1) ** 2)')
  })

  test('an extension without code is an ImportError, not a crash', async () => {
    await expect(importExtension(extension({}, { files: ['README.md'] }), { typescript: ts })).rejects.toThrow(
      ImportError,
    )
    await expect(importExtension({ 'pxt.json': '{' }, { typescript: ts })).rejects.toThrow(/not valid JSON/)
    await expect(importExtension({}, { typescript: ts })).rejects.toThrow(/no pxt.json/)
  })

  test('without a compiler given, TypeScript is loaded on demand', async () => {
    const result = await importExtension(readFixture('siyeenove_pxt_pybit'))
    expect(result.report.blockCount).toBe(26)
  })
})

describe("the micro:bit's board settings from pxt.json yotta.config", () => {
  const CODE = {
    'main.ts': `
namespace demo {
    //% block="ping"
    export function ping(): number { return 1 }
}`,
  }
  const bluetooth = (values) => ({ yotta: { config: { 'microbit-dal': { bluetooth: values } } } })

  test('No Pairing Required becomes the open option of the micro:bit, in its target', async () => {
    const result = await importExtension(
      extension(CODE, bluetooth({ open: 1, whitelist: 0, security_level: null })),
      {
        typescript: ts,
      },
    )
    expect(result.pack.targets['bbc-microbit']).toEqual({ settings: { 'ble-security': 'open' } })
    expect(result.report.settings).toEqual([{ board: 'bbc-microbit', values: { 'ble-security': 'open' } }])
    expect(validatePack(result.pack).ok).toBe(true)
    expect(formatReport(result.report)).toContain('- bbc-microbit: ble-security = open')
  })

  test('passkey pairing', async () => {
    const result = await importExtension(
      extension(CODE, bluetooth({ open: 0, whitelist: 1, security_level: 'SECURITY_MODE_ENCRYPTION_WITH_MITM' })),
      { typescript: ts },
    )
    expect(result.pack.targets['bbc-microbit'].settings).toEqual({ 'ble-security': 'passkey' })
  })

  test('a combination that is none of the options is a warning, and the pack asks for nothing', async () => {
    const result = await importExtension(extension(CODE, bluetooth({ open: 1, whitelist: 1 })), { typescript: ts })
    expect(result.pack.targets['bbc-microbit']).toBeUndefined()
    expect(result.report.settings).toEqual([])
    expect(result.report.warnings).toContainEqual(expect.stringMatching(/none of the Bluetooth security choices/))
  })

  test('an extension without yotta.config asks for nothing', async () => {
    const result = await importExtension(extension(CODE), { typescript: ts })
    expect(result.pack.targets['bbc-microbit']).toBeUndefined()
    expect(result.report.settings).toEqual([])
  })
})
