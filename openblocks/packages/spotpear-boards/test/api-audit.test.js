/**
 * The audit of block templates against a board API (TODO 36): the call extractor on its edge cases, then every
 * problem kind against a hand-made api.json.
 */
import { describe, expect, test } from 'vitest'
import {
  auditBlocks,
  extractCalls,
  formatProblems,
  moduleFromPython,
  parseParameterList,
  scanPython,
  scanTemplate,
  splitArguments,
  validateBoardApi,
} from '../src/index.ts'

const fn = (params = [], required = params.filter((p) => !('default' in p)).length, extra = {}) => ({
  params,
  required,
  varargs: false,
  kwargs: false,
  ...extra,
})
const P = (name, def) => (def === undefined ? { name } : { name, default: def })

/** A small board API: main module `spotpear`, a `power` module with a class. */
const API = {
  apiVersion: '1.2.0',
  board: 'test-board',
  modules: {
    spotpear: {
      functions: {
        set_pin: fn([P('pin'), P('level')]),
        set_pwm: fn([P('pin'), P('duty'), P('freq', '1000')]),
        read_pin: fn([P('pin')]),
        get_button: fn([P('n')]),
        radio_on: fn([P('channel', 'None')]),
        draw_grid: fn([P('grid'), P('border'), P('color'), P('w'), P('h')]),
        log: fn([P('msg')], 1, { varargs: true }),
        configure: fn([P('a')], 1, { kwargs: true }),
        sleep: fn([P('ms')]),
      },
      constants: ['SCREEN_WIDTH'],
      classes: {
        Timer: { functions: { __init__: fn([P('self'), P('period'), P('cb', 'None')]) } },
        Plain: true,
      },
    },
    power: { functions: { reset: fn([]), lightsleep: fn([P('ms')]) }, classes: { Pin: true } },
  },
}

const cat = (blocks, menus) => ({
  categories: [{ id: 'x', name: 'X', color1: '#000000', color2: '#000000', color3: '#000000', blocks, menus }],
})
const command = (opcode, code, extra = {}) => ({
  opcode,
  blockType: 'command',
  text: opcode,
  python: { code },
  ...extra,
})

describe('scanTemplate: calls in a template', () => {
  test('bare and dotted callees with positional counts', () => {
    const calls = scanTemplate('set_pin(${PIN}, ${LEVEL=0})\npower.reset()\n', 'code')
    expect(calls.map((c) => [c.name, c.module, c.func, c.positional])).toEqual([
      ['set_pin', null, 'set_pin', 2],
      ['power.reset', 'power', 'reset', 0],
    ])
    expect(calls.every((c) => c.scope === 'code')).toBe(true)
  })

  test('nested calls are found, each with its own count', () => {
    const calls = scanTemplate("radio_send(str(${TEXT}), int(len('a,b')))", 'code')
    expect(calls.map((c) => [c.name, c.positional])).toEqual([
      ['radio_send', 2],
      ['str', 1],
      ['int', 1],
      ['len', 1],
    ])
  })

  test('commas inside strings, brackets and lambdas do not split arguments', () => {
    expect(splitArguments("a, 'x, y', [1, 2], f(3, 4), {5: 6}")).toEqual([
      'a',
      "'x, y'",
      '[1, 2]',
      'f(3, 4)',
      '{5: 6}',
    ])
    expect(splitArguments('obj, lambda o, v: o.set_x(v), 3')).toEqual(['obj', 'lambda o, v: o.set_x(v)', '3'])
    expect(splitArguments('')).toEqual([])
    expect(splitArguments(' \n ')).toEqual([])
  })

  test('keyword arguments and star arguments', () => {
    const [call] = scanTemplate('set_pwm(${PIN}, ${OUT}, freq = 500)\n', 'code')
    expect(call.positional).toBe(2)
    expect(call.keywords).toEqual(['freq'])
    const [star] = scanTemplate('log(*args, **kw)', 'code')
    expect(star.starArgs).toBe(true)
    // `==` is a comparison, not a keyword argument.
    const [cmp] = scanTemplate('f(a == 1)', 'code')
    expect(cmp.positional).toBe(1)
    expect(cmp.keywords).toEqual([])
  })

  test('filters and fallbacks stay one positional; placeholders in strings are text', () => {
    const calls = scanTemplate(
      "draw_grid(parse_matrix('${VALUE:matrix=0|rows(5)}'), 5, ${COLOR|hex}, 128, 128)\n",
      'code',
    )
    expect(calls.map((c) => [c.name, c.positional])).toEqual([
      ['draw_grid', 5],
      ['parse_matrix', 1],
    ])
  })

  test('a callee that contains a placeholder is reported as templated, with its raw text', () => {
    const [call] = scanTemplate('pin${PIN:field}.write_digital(${LEVEL=LOW})\n', 'code')
    expect(call.templated).toBe(true)
    expect(call.name).toBe('pin${PIN:field}.write_digital')
    expect(call.module).toBe('pin${PIN:field}')
    expect(call.func).toBe('write_digital')
  })

  test('methods of expressions and subscripts are marked, keywords are not calls', () => {
    const calls = scanTemplate('touch_get()[3] == ${G:field} and draw_x(1).set_pos(2, 3) if not (a) else b', 'code')
    expect(calls.map((c) => [c.name, c.onExpression])).toEqual([
      ['touch_get', false],
      ['draw_x', false],
      ['set_pos', true],
    ])
  })

  test('INDENT is whitespace', () => {
    expect(scanTemplate('if x:\n${INDENT}go(1)\n', 'code').map((c) => c.name)).toEqual(['go'])
  })
})

describe('scanPython: helper definitions', () => {
  test('defs, parameters, locals and nested calls', () => {
    const text = [
      'def helper(name, size=14, *rest, **opts):',
      '  obj = shape(name)  # a comment, with(a, call)',
      "  label = 'not(a call)'",
      '  for i, item in enumerate(obj):',
      '    item.set_size(int(size))',
      '  with open(name) as fh:',
      '    fh.read()',
      '  cb = lambda o, v: o.set_x(v)',
      '  def inner(q):',
      '    return q',
      '  return inner(obj)',
      '',
      'TABLE = {}',
    ].join('\n')
    const { calls, names } = scanPython(text, 'definition:helper')
    expect(
      names.functions.map((f) => [f.name, f.topLevel, f.params.map((p) => p.name), f.varargs, f.kwargs]),
    ).toEqual([
      ['helper', true, ['name', 'size'], true, true],
      ['inner', false, ['q'], false, false],
    ])
    expect(names.functions[0].params[1].hasDefault).toBe(true)
    for (const local of ['name', 'size', 'obj', 'label', 'i', 'item', 'fh', 'cb', 'o', 'v', 'q', 'TABLE', 'inner']) {
      expect(names.locals.has(local), local).toBe(true)
    }
    expect(calls.map((c) => c.name)).toEqual([
      'shape',
      'enumerate',
      'item.set_size',
      'int',
      'open',
      'fh.read',
      'o.set_x',
      'inner',
    ])
    // Methods of locals are dotted calls whose module is a local name: the audit skips them through `locals`.
    expect(calls.find((c) => c.name === 'item.set_size')).toMatchObject({
      module: 'item',
      func: 'set_size',
      onExpression: false,
    })
  })

  test('triple-quoted strings and docstrings are skipped', () => {
    const { calls } = scanPython('def f():\n  """doc with call(1, 2)"""\n  return g(1)\n', 's')
    expect(calls.map((c) => c.name)).toEqual(['g'])
  })

  test('parseParameterList', () => {
    expect(parseParameterList('a, b=1, *args, c: int = 2, **kw')).toEqual({
      params: [
        { name: 'a', hasDefault: false },
        { name: 'b', hasDefault: true },
        { name: 'c', hasDefault: true },
      ],
      varargs: true,
      kwargs: true,
    })
  })

  test('moduleFromPython describes a driver like api.json', () => {
    const mod = moduleFromPython(
      'import x\n_s = None\n\ndef init(pin, count=8):\n  def nested(a):\n    pass\n\ndef show():\n  pass\n',
    )
    expect(mod).toEqual({
      functions: {
        init: { params: [{ name: 'pin' }, { name: 'count' }], required: 1, varargs: false, kwargs: false },
        show: { params: [], required: 0, varargs: false, kwargs: false },
      },
      constants: ['_s'],
    })
  })
})

describe('extractCalls', () => {
  test('every scope of a block: code, item texts, definitions, hat condition', () => {
    const blocks = {
      categories: [
        {
          id: 'x',
          name: 'X',
          color1: '#000000',
          color2: '#000000',
          color3: '#000000',
          blocks: [
            {
              opcode: 'btn',
              blockType: 'boolean',
              text: '[KEY]',
              arguments: { KEY: { type: 'string', menu: 'keys' } },
              python: {
                code: 'get_button(${KEY:item})',
                definitions: { helper: 'def helper(a):\n  return sleep(a)\n' },
              },
            },
          ],
          menus: {
            keys: {
              items: [
                { text: 'A', value: 'a', python: '1' },
                { text: 'AB', value: 'ab', python: 'both(1, 2)' },
              ],
            },
          },
        },
      ],
      hats: [
        {
          opcode: 'event_whenxbutton',
          blockType: 'hat',
          text: 'when [K]',
          arguments: { K: { type: 'menu', options: [{ text: 'A', value: 'a', python: 'get_button(1)' }] } },
          python: { hat: { kind: 'poll', name: 'on_${K:field}', condition: '${K:item}' } },
        },
      ],
    }
    const calls = extractCalls(blocks)
    expect([...calls.keys()]).toEqual(['btn', 'event_whenxbutton'])
    expect(calls.get('btn').map((c) => [c.name, c.scope])).toEqual([
      ['get_button', 'code'],
      ['both', 'item:KEY=ab'],
      ['sleep', 'definition:helper'],
    ])
    expect(calls.get('event_whenxbutton').map((c) => [c.name, c.scope])).toEqual([['get_button', 'item:K=a']])
  })
})

describe('validateBoardApi', () => {
  test('accepts the hand-made API and extra documentation keys', () => {
    expect(validateBoardApi(API).ok).toBe(true)
    expect(validateBoardApi({ ...API, generatedFrom: 'x' }).ok).toBe(true)
  })

  test('reports bad shapes with their path', () => {
    const bad = JSON.parse(JSON.stringify(API))
    bad.modules.spotpear.functions.set_pin.required = 5
    bad.modules.power.functions.reset.varargs = 'no'
    const result = validateBoardApi(bad)
    expect(result.ok).toBe(false)
    expect(result.errors.map((e) => e.path)).toEqual([
      'api.modules.spotpear.functions.set_pin.required',
      'api.modules.power.functions.reset.varargs',
    ])
    expect(validateBoardApi({ apiVersion: 'one', modules: {} }).errors[0].path).toBe('api.apiVersion')
    expect(() => auditBlocks(cat([]), { modules: {} })).toThrow(/invalid board api/)
  })
})

describe('auditBlocks', () => {
  const audit = (blocks, options) => auditBlocks(blocks, API, options)
  const kinds = (problems) => problems.map((p) => [p.opcode, p.call, p.kind])

  test('a clean catalogue has no problems', () => {
    const blocks = cat(
      [
        command('a', 'set_pin(${PIN}, ${LEVEL=0})\n'),
        command('b', 'set_pwm(${PIN}, ${OUT}, freq=500)\n'),
        command('c', 'radio_on()\n'),
        command('d', 'power.reset()\n'),
        command('e', 'log(1, 2, 3)\n'),
        command('f', 'configure(1, anything=2)\n'),
        command('g', 't = Timer(100)\n'),
        command('h', 'Plain(1, 2, 3)\n'),
        command('i', 'print(str(SCREEN_WIDTH))\n'),
        command('j', 'machine.reset()\ngc.collect()\n'),
        command('k', 'set_pin(level=1, pin=2)\n'),
      ],
      {},
    )
    expect(audit(blocks)).toEqual([])
  })

  test('missing: unknown function, unknown module, missing class, templated callee', () => {
    const blocks = cat([
      command('a', 'set_pins(1, 2)\n'),
      command('b', 'radio.on()\n'),
      command('c', 'power.Nope.go()\n'),
      command('d', 'pin${PIN:field}.write_digital(1)\n'),
      command('e', 'power.off()\n'),
    ])
    const problems = audit(blocks)
    expect(kinds(problems)).toEqual([
      ['a', 'set_pins', 'missing'],
      ['b', 'radio.on', 'missing'],
      ['c', 'power.Nope.go', 'missing'],
      ['d', 'pin${PIN:field}.write_digital', 'missing'],
      ['e', 'power.off', 'missing'],
    ])
    expect(problems[0].detail).toContain('not a function of module "spotpear"')
    expect(problems[1].detail).toContain('unknown module "radio"')
    expect(problems[1].detail).toContain('api.json has: spotpear, power')
    expect(problems[3].detail).toContain('placeholder')
    expect(formatProblems(problems).split('\n')[0]).toMatch(/^a: set_pins: missing: /)
  })

  test('too-many-positional, unknown-keyword, missing-required', () => {
    const blocks = cat([
      command('a', 'set_pin(1, 2, 3)\n'),
      command('b', 'set_pwm(1, 2, frequency=3)\n'),
      command('c', 'set_pin(1)\n'),
      command('d', 'power.lightsleep()\n'),
      command('e', 'Timer()\n'),
      command('f', 'Timer(1, 2, 3)\n'),
      command('g', 'set_pin(1, pin=2)\n'),
    ])
    expect(kinds(audit(blocks))).toEqual([
      ['a', 'set_pin', 'too-many-positional'],
      ['b', 'set_pwm', 'unknown-keyword'],
      ['c', 'set_pin', 'missing-required'],
      ['d', 'power.lightsleep', 'missing-required'],
      ['e', 'Timer', 'missing-required'],
      ['f', 'Timer', 'too-many-positional'],
      ['g', 'set_pin', 'missing-required'],
    ])
    expect(audit(blocks)[0].detail).toBe('3 positional argument(s) for 2 parameter(s) (pin, level) in code')
    expect(audit(blocks)[2].detail).toBe('missing required argument(s) level in code')
  })

  test('helpers: calls to a helper use its def line, calls inside it are checked, locals are not', () => {
    const helper = {
      definitions: {
        blink:
          'def blink(pin, times=1):\n  obj = Timer(10)\n  obj.start()\n  for i in range(times):\n    set_pin(pin, 1)\n    sleep(100)\n  return obj\n',
      },
    }
    const good = cat([
      command('a', 'blink(${PIN})\nblink(1, times=2)\n', {
        python: { code: 'blink(${PIN})\nblink(1, times=2)\n', ...helper },
      }),
    ])
    expect(audit(good)).toEqual([])

    const bad = cat([
      command('a', 'blink(1, 2, 3)\nblink(count=1)\n', {
        python: {
          code: 'blink(1, 2, 3)\nblink(count=1)\n',
          definitions: { blink: 'def blink(pin):\n  set_pin(pin)\n  nope(1)\n' },
        },
      }),
      // A helper another block declares is not in this block's scope.
      command('b', 'blink(1)\n'),
    ])
    const problems = audit(bad)
    expect(kinds(problems)).toEqual([
      ['a', 'blink', 'too-many-positional'],
      ['a', 'blink', 'unknown-keyword'],
      ['a', 'blink', 'missing-required'],
      ['a', 'set_pin', 'missing-required'],
      ['a', 'nope', 'missing'],
      ['b', 'blink', 'missing'],
    ])
    expect(problems[3].detail).toContain('in definition:blink')
    expect(problems[5].detail).toContain('a helper of this block')
  })

  test('names bound by any definition of the block are visible to the others', () => {
    const blocks = cat([
      command('a', 'shape_x(1)\n', {
        python: {
          code: 'shape_x(1)\n',
          definitions: {
            shapes: '_shapes = {}\n',
            shape_x:
              'def shape_x(name):\n  obj = _shapes.get(str(name))\n  return obj.get_x() if obj is not None else 0\n',
          },
        },
      }),
    ])
    expect(audit(blocks)).toEqual([])
  })

  test('hat conditions, item texts, preambles and extra Python are audited', () => {
    const blocks = {
      categories: [
        {
          id: 'x',
          name: 'X',
          color1: '#000000',
          color2: '#000000',
          color3: '#000000',
          blocks: [
            {
              opcode: 'btn',
              blockType: 'boolean',
              text: '[KEY]',
              arguments: { KEY: { type: 'string', menu: 'keys' } },
              python: { code: 'get_button(${KEY:item})' },
            },
          ],
          menus: { keys: { items: [{ text: 'A', value: 'a', python: 'no_such()' }] } },
        },
      ],
      hats: [
        {
          opcode: 'event_whenxbutton',
          blockType: 'hat',
          text: 'when [K]',
          arguments: { K: { type: 'menu', options: [{ text: 'A', value: 'a', python: 'get_button(1, 2)' }] } },
          python: { hat: { kind: 'poll', name: 'on_${K:field}', condition: '${K:item}' } },
        },
        {
          opcode: 'event_whenxbegin',
          blockType: 'hat',
          text: 'begin',
          python: { hat: { kind: 'begin', preamble: 'boot()\n' } },
        },
      ],
    }
    expect(kinds(audit(blocks, { extra: { 'manifest.python.setup': 'init()\nsleep(1)\n' } }))).toEqual([
      ['btn', 'no_such', 'missing'],
      ['event_whenxbutton', 'get_button', 'too-many-positional'],
      ['event_whenxbegin', 'boot', 'missing'],
      ['manifest.python.setup', 'init', 'missing'],
    ])
  })

  test('options: another main module, external modules, extra modules from a driver', () => {
    const blocks = cat([command('a', 'strip.init(1, 2)\nreset()\nlv.obj()\n')])
    expect(kinds(audit(blocks))).toEqual([
      ['a', 'strip.init', 'missing'],
      ['a', 'reset', 'missing'],
    ])
    const driver = moduleFromPython('def init(pin, count):\n  pass\n')
    expect(audit(blocks, { module: 'power', modules: { strip: driver } })).toEqual([])
    expect(kinds(audit(blocks, { module: 'power', modules: { strip: driver }, externalModules: [] }))).toEqual([
      ['a', 'lv.obj', 'missing'],
    ])
  })
})
