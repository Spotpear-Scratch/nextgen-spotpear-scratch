#!/usr/bin/env node
// Import a MakeCode micro:bit extension as a draft SpotPear block pack (proof of concept).
//
//   node tools/makecode-import/import.mjs <extension-dir> <out-dir>
//
// <extension-dir> holds the extension's pxt.json and the files it lists. The importer reads
// them as data and never runs them. It writes into <out-dir>:
//   pack.json, blocks.json   the draft pack (checked with @spotpear/boards' validators)
//   <module>.py              the TypeScript translated to MicroPython for the micro:bit V2
//   locales/<lang>.json      the extension's block translations, by opcode
//   report.md                what was translated, and everything that needs a person
//
// See README.MakeCode.md, section 5.2, for where this fits.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const ts = require(path.join(repoRoot, 'openblocks/node_modules/typescript'));

const [extDir, outDir] = process.argv.slice(2);
if (!extDir || !outDir) {
    console.error('usage: import.mjs <extension-dir> <out-dir>');
    process.exit(2);
}

// ---------------------------------------------------------------- reading the extension

const pxt = JSON.parse(fs.readFileSync(path.join(extDir, 'pxt.json'), 'utf8'));
const tsFiles = pxt.files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .map(f => path.join(extDir, f))
    .filter(f => fs.existsSync(f));
const program = ts.createProgram(tsFiles, { noLib: true, target: ts.ScriptTarget.ES2017, noResolve: true });
const checker = program.getTypeChecker();
const sources = tsFiles.map(f => program.getSourceFile(f));

/** The `//%` attributes written just before a node: {block: "...", weight: "80", ...}. */
function annotations(node) {
    const sf = node.getSourceFile();
    const text = sf.getFullText();
    const ranges = ts.getLeadingCommentRanges(text, node.getFullStart()) || [];
    const attrs = {};
    for (const r of ranges) {
        for (const line of text.slice(r.pos, r.end).split('\n')) {
            const m = line.match(/^\s*(?:\/\/|\*)\s*%(.*)$/);
            if (!m) continue;
            const re = /([\w.]+)\s*=\s*("(?:[^"\\]|\\.)*"|\[[^\]]*\]|\S+)|([\w.]+)/g;
            let a;
            while ((a = re.exec(m[1]))) {
                if (a[3]) attrs[a[3]] = 'true';
                else attrs[a[1]] = a[2].startsWith('"') ? a[2].slice(1, -1).replace(/\\\\/g, '\\') : a[2];
            }
        }
    }
    return attrs;
}

// ---------------------------------------------------------------- names

const snake = s => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase();
const PY_RESERVED = new Set(['and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del',
    'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal',
    'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield', 'None', 'True', 'False',
    // builtins and micro:bit names the generated code calls
    'str', 'int', 'float', 'len', 'abs', 'min', 'max', 'round', 'print', 'range', 'list', 'bytes', 'bytearray',
    'ord', 'chr', 'sleep', 'display', 'i2c', 'spi', 'math', 'utime', 'machine', 'ustruct', 'music', 'id', 'type']);
const pyName = n => (PY_RESERVED.has(n) ? n + '_' : n);

// ---------------------------------------------------------------- the micro:bit API map

const PIN = n => {
    const m = n.match(/^(?:DigitalPin|AnalogPin)\.P(\d+)$/);
    return m ? `pin${m[1]}` : null;
};
const PULL = { 'PinPullMode.PullUp': 'PULL_UP', 'PinPullMode.PullDown': 'PULL_DOWN', 'PinPullMode.PullNone': 'NO_PULL' };
const NUMBER_FORMAT = {
    Int8LE: '<b', UInt8LE: '<B', Int16LE: '<h', UInt16LE: '<H', Int32LE: '<i', UInt32LE: '<I', Float32LE: '<f',
    Float64LE: '<d', Int8BE: '>b', UInt8BE: '>B', Int16BE: '>h', UInt16BE: '>H', Int32BE: '>i', UInt32BE: '>I',
    Float32BE: '>f', Float64BE: '>d',
};

// Helpers added to the module when a call needs them.
const HELPERS = {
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
    _todo: `def _todo(what):
    raise NotImplementedError("not translated from MakeCode yet: " + what)`,
};

// ---------------------------------------------------------------- translation state

const report = { translated: [], flagged: [], native: [], events: [], notes: [] };
const used = { imports: new Set(['from microbit import *']), helpers: new Set() };
const enumNames = new Set();
const moduleVars = new Set();
let currentFunction = '';

function flag(node, why) {
    const sf = node.getSourceFile();
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
    report.flagged.push({ fn: currentFunction, where: `${path.basename(sf.fileName)}:${line + 1}`, why, code: node.getText().split('\n')[0].slice(0, 100) });
    used.helpers.add('_todo');
    return `_todo(${JSON.stringify(why)})`;
}
const helper = name => (used.helpers.add(name), name);
const imp = line => used.imports.add(line);

const isString = node => {
    try {
        return (checker.getTypeAtLocation(node).flags & ts.TypeFlags.StringLike) !== 0;
    } catch {
        return false;
    }
};
const pyString = s => JSON.stringify(s);

// ---------------------------------------------------------------- expressions

const BIN = {
    [ts.SyntaxKind.EqualsEqualsEqualsToken]: '==', [ts.SyntaxKind.EqualsEqualsToken]: '==',
    [ts.SyntaxKind.ExclamationEqualsEqualsToken]: '!=', [ts.SyntaxKind.ExclamationEqualsToken]: '!=',
    [ts.SyntaxKind.AmpersandAmpersandToken]: 'and', [ts.SyntaxKind.BarBarToken]: 'or',
    [ts.SyntaxKind.PlusToken]: '+', [ts.SyntaxKind.MinusToken]: '-', [ts.SyntaxKind.AsteriskToken]: '*',
    [ts.SyntaxKind.SlashToken]: '/', [ts.SyntaxKind.PercentToken]: '%', [ts.SyntaxKind.AsteriskAsteriskToken]: '**',
    [ts.SyntaxKind.LessThanToken]: '<', [ts.SyntaxKind.LessThanEqualsToken]: '<=',
    [ts.SyntaxKind.GreaterThanToken]: '>', [ts.SyntaxKind.GreaterThanEqualsToken]: '>=',
    [ts.SyntaxKind.AmpersandToken]: '&', [ts.SyntaxKind.BarToken]: '|', [ts.SyntaxKind.CaretToken]: '^',
    [ts.SyntaxKind.LessThanLessThanToken]: '<<', [ts.SyntaxKind.GreaterThanGreaterThanToken]: '>>',
};
const ASSIGN = {
    [ts.SyntaxKind.EqualsToken]: '=', [ts.SyntaxKind.PlusEqualsToken]: '+=', [ts.SyntaxKind.MinusEqualsToken]: '-=',
    [ts.SyntaxKind.AsteriskEqualsToken]: '*=', [ts.SyntaxKind.SlashEqualsToken]: '/=',
    [ts.SyntaxKind.PercentEqualsToken]: '%=', [ts.SyntaxKind.BarEqualsToken]: '|=',
    [ts.SyntaxKind.AmpersandEqualsToken]: '&=', [ts.SyntaxKind.CaretEqualsToken]: '^=',
    [ts.SyntaxKind.LessThanLessThanEqualsToken]: '<<=', [ts.SyntaxKind.GreaterThanGreaterThanEqualsToken]: '>>=',
};
const strip = s => (s.startsWith('(') && s.endsWith(')') && balanced(s.slice(1, -1)) ? s.slice(1, -1) : s);
function balanced(s) {
    let d = 0;
    for (const c of s) {
        if (c === '(') d++;
        if (c === ')' && --d < 0) return false;
    }
    return d === 0;
}

function expr(node, ns) {
    const e = n => expr(n, ns);
    switch (node.kind) {
    case ts.SyntaxKind.NumericLiteral: return node.getText();
    case ts.SyntaxKind.StringLiteral:
    case ts.SyntaxKind.NoSubstitutionTemplateLiteral: return pyString(node.text);
    case ts.SyntaxKind.TrueKeyword: return 'True';
    case ts.SyntaxKind.FalseKeyword: return 'False';
    case ts.SyntaxKind.NullKeyword: return 'None';
    case ts.SyntaxKind.ThisKeyword: return 'self';
    case ts.SyntaxKind.Identifier:
        if (node.text === 'undefined') return 'None';
        if (node.text === 'NaN') return "float('nan')";
        return pyName(node.text);
    case ts.SyntaxKind.ParenthesizedExpression: return `(${strip(e(node.expression))})`;
    case ts.SyntaxKind.AsExpression:
    case ts.SyntaxKind.TypeAssertionExpression:
    case ts.SyntaxKind.NonNullExpression: return e(node.expression);
    case ts.SyntaxKind.TemplateExpression: {
        const parts = [];
        if (node.head.text) parts.push(pyString(node.head.text));
        for (const span of node.templateSpans) {
            parts.push(`str(${strip(e(span.expression))})`);
            if (span.literal.text) parts.push(pyString(span.literal.text));
        }
        return `(${parts.join(' + ') || '""'})`;
    }
    case ts.SyntaxKind.ArrayLiteralExpression: return `[${node.elements.map(x => strip(e(x))).join(', ')}]`;
    case ts.SyntaxKind.PrefixUnaryExpression: {
        const op = { [ts.SyntaxKind.ExclamationToken]: 'not ', [ts.SyntaxKind.MinusToken]: '-', [ts.SyntaxKind.PlusToken]: '+', [ts.SyntaxKind.TildeToken]: '~' }[node.operator];
        if (!op) return flag(node, '++/-- inside an expression');
        return `(${op}${e(node.operand)})`;
    }
    case ts.SyntaxKind.PostfixUnaryExpression: return flag(node, '++/-- inside an expression');
    case ts.SyntaxKind.ConditionalExpression:
        return `(${strip(e(node.whenTrue))} if ${strip(e(node.condition))} else ${strip(e(node.whenFalse))})`;
    case ts.SyntaxKind.BinaryExpression: {
        const k = node.operatorToken.kind;
        if (ASSIGN[k]) return flag(node, 'assignment inside an expression');
        // `x | 0` is TypeScript's idiom for "to integer".
        if (k === ts.SyntaxKind.BarToken && node.right.getText() === '0') return `int(${strip(e(node.left))})`;
        if (k === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken) {
            report.notes.push(`${currentFunction}: \`>>>\` translated as \`>>\` (same for non-negative numbers)`);
            return `(${e(node.left)} >> ${e(node.right)})`;
        }
        const op = BIN[k];
        if (!op) return flag(node, `operator ${node.operatorToken.getText()}`);
        if (op === '+' && (isString(node.left) || isString(node.right))) {
            const side = n => (isString(n) ? e(n) : `str(${strip(e(n))})`);
            return `(${side(node.left)} + ${side(node.right)})`;
        }
        return `(${e(node.left)} ${op} ${e(node.right)})`;
    }
    case ts.SyntaxKind.ElementAccessExpression: return `${e(node.expression)}[${strip(e(node.argumentExpression))}]`;
    case ts.SyntaxKind.PropertyAccessExpression: return property(node, ns);
    case ts.SyntaxKind.CallExpression: return call(node, ns);
    case ts.SyntaxKind.ArrowFunction:
    case ts.SyntaxKind.FunctionExpression:
        if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) {
            return `(lambda ${node.parameters.map(p => pyName(p.name.getText())).join(', ')}: ${strip(e(node.body))})`;
        }
        return flag(node, 'function value with a body (closure)');
    case ts.SyntaxKind.ObjectLiteralExpression: return flag(node, 'object literal');
    case ts.SyntaxKind.NewExpression: return `${pyName(node.expression.getText())}(${(node.arguments || []).map(a => strip(e(a))).join(', ')})`;
    default: return flag(node, `expression kind ${ts.SyntaxKind[node.kind]}`);
    }
}

function property(node, ns) {
    const full = node.getText();
    if (PIN(full)) return PIN(full);
    if (PULL[full]) return full; // only meaningful inside pins.setPull, handled there
    if (full.startsWith('NumberFormat.')) return pyString(NUMBER_FORMAT[full.slice(13)] || '<B');
    if (full === 'PulseValue.High') return '1';
    if (full === 'PulseValue.Low') return '0';
    if (full === 'Math.PI') return (imp('import math'), 'math.pi');
    if (node.name.text === 'length') return `len(${strip(expr(node.expression, ns))})`;
    const left = node.expression.getText();
    if (left === ns) return pyName(snake(node.name.text)); // own namespace: pybit.foo -> foo
    if (enumNames.has(left)) return `${left}.${node.name.text}`;
    return `${expr(node.expression, ns)}.${node.name.text}`;
}

function call(node, ns) {
    const callee = node.expression;
    const a = node.arguments.map(x => strip(expr(x, ns)));
    const name = callee.getText();
    const pinArg = i => PIN(node.arguments[i]?.getText() || '') || `${a[i]}`;
    const api = {
        'basic.pause': () => `sleep(${a[0]})`,
        'basic.showString': () => `display.scroll(str(${a[0]}))`,
        'basic.showNumber': () => `display.scroll(str(${a[0]}))`,
        'basic.clearScreen': () => 'display.clear()',
        'control.waitMicros': () => (imp('import utime'), `utime.sleep_us(${a[0]})`),
        'control.millis': () => (imp('import utime'), 'utime.ticks_ms()'),
        'control.micros': () => (imp('import utime'), 'utime.ticks_us()'),
        'input.runningTime': () => (imp('import utime'), 'utime.ticks_ms()'),
        'input.runningTimeMicros': () => (imp('import utime'), 'utime.ticks_us()'),
        'input.buttonIsPressed': () => (node.arguments[0].getText() === 'Button.B' ? 'button_b.is_pressed()' : 'button_a.is_pressed()'),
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
            const p = pinArg(0);
            const mode = PULL[node.arguments[1].getText()];
            return mode ? `${p}.set_pull(${p}.${mode})` : flag(node, 'pins.setPull with a computed mode');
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
        'Math.atan2': () => (imp('import math'), `math.atan2(${a[0]}, ${a[1]})`),
        'Math.constrain': () => `min(max(${a[0]}, ${a[1]}), ${a[2]})`,
        'Math.clamp': () => `min(max(${a[2]}, ${a[0]}), ${a[1]})`,
        'Math.randomRange': () => (imp('import random'), `random.randint(${a[0]}, ${a[1]})`),
        'parseInt': () => `int(${a[0]})`,
        'parseFloat': () => `float(${a[0]})`,
        'String.fromCharCode': () => `chr(${a[0]})`,
    };
    if (api[name]) return api[name]();

    if (ts.isPropertyAccessExpression(callee)) {
        const obj = callee.expression.getText();
        const method = callee.name.text;
        if (obj === ns) return `${pyName(snake(method))}(${a.join(', ')})`;
        const target = expr(callee.expression, ns);
        const methods = {
            getNumber: () => (imp('import ustruct'), `${helper('_buf_get')}(${target}, ${a.join(', ')})`),
            setNumber: () => (imp('import ustruct'), `${helper('_buf_set')}(${target}, ${a.join(', ')})`),
            push: () => `${target}.append(${a[0]})`,
            pop: () => `${target}.pop()`,
            shift: () => `${target}.pop(0)`,
            unshift: () => `${target}.insert(0, ${a[0]})`,
            removeAt: () => `${target}.pop(${a[0]})`,
            indexOf: () => (isString(callee.expression) ? `${target}.find(${a[0]})` : `${helper('_index_of')}(${target}, ${a[0]})`),
            charAt: () => `${target}[${a[0]}]`,
            charCodeAt: () => `ord(${target}[${a[0]}])`,
            substr: () => `${target}[${a[0]}:${a[0]} + ${a[1] ?? 'len(' + target + ')'}]`,
            substring: () => `${target}[${a[0]}:${a[1] ?? ''}]`,
            slice: () => `${target}[${a[0] ?? ''}:${a[1] ?? ''}]`,
            split: () => `${target}.split(${a[0]})`,
            toUpperCase: () => `${target}.upper()`,
            toLowerCase: () => `${target}.lower()`,
            includes: () => `(${a[0]} in ${target})`,
            join: () => `${a[0] ?? '","'}.join([str(x) for x in ${target}])`,
            toString: () => `str(${target})`,
        };
        if (methods[method] && !/^(pins|control|basic|serial|input|led|music|radio|bluetooth|game|images)$/.test(obj)) {
            return methods[method]();
        }
        if (/^(pins|control|basic|serial|input|led|music|radio|bluetooth|game|images|Math)$/.test(obj)) {
            return flag(node, `no MicroPython mapping for ${name}`);
        }
    }
    if (ts.isIdentifier(callee)) return `${pyName(snake(callee.text))}(${a.join(', ')})`;
    return flag(node, `call to ${name} (another extension or an unknown API)`);
}

// ---------------------------------------------------------------- statements

function assignedNames(fn) {
    const out = new Set();
    const locals = new Set(fn.parameters.map(p => p.name.getText()));
    const visit = n => {
        if (ts.isVariableDeclaration(n)) locals.add(n.name.getText());
        if (ts.isBinaryExpression(n) && ASSIGN[n.operatorToken.kind] && ts.isIdentifier(n.left)) out.add(n.left.text);
        if ((ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) && ts.isIdentifier(n.operand) &&
            (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) out.add(n.operand.text);
        if (!ts.isFunctionLike(n) || n === fn) ts.forEachChild(n, visit);
    };
    visit(fn);
    return [...out].filter(v => moduleVars.has(v) && !locals.has(v));
}

function stmts(list, ns, ind, out) {
    const before = out.length;
    for (const s of list) stmt(s, ns, ind, out);
    if (out.length === before) out.push(`${ind}pass`);
}

function body(node, ns, ind, out) {
    stmts(ts.isBlock(node) ? node.statements : [node], ns, ind, out);
}

function stmt(s, ns, ind, out) {
    const e = n => strip(expr(n, ns));
    const I = ind + '    ';
    switch (s.kind) {
    case ts.SyntaxKind.Block: stmts(s.statements, ns, ind, out); return;
    case ts.SyntaxKind.EmptyStatement: return;
    case ts.SyntaxKind.VariableStatement:
        for (const d of s.declarationList.declarations) {
            out.push(`${ind}${pyName(d.name.getText())} = ${d.initializer ? e(d.initializer) : 'None'}`);
        }
        return;
    case ts.SyntaxKind.ExpressionStatement: {
        const x = s.expression;
        if (ts.isBinaryExpression(x) && ASSIGN[x.operatorToken.kind]) {
            const target = strip(expr(x.left, ns));
            let value = e(x.right);
            // MakeCode buffers keep the low 8 bits of what is stored; bytearray would raise instead.
            if (ts.isElementAccessExpression(x.left) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken) value = `(${value}) & 0xFF`;
            out.push(`${ind}${target} ${ASSIGN[x.operatorToken.kind]} ${value}`);
            return;
        }
        if ((ts.isPostfixUnaryExpression(x) || ts.isPrefixUnaryExpression(x)) &&
            (x.operator === ts.SyntaxKind.PlusPlusToken || x.operator === ts.SyntaxKind.MinusMinusToken)) {
            out.push(`${ind}${strip(expr(x.operand, ns))} ${x.operator === ts.SyntaxKind.PlusPlusToken ? '+=' : '-='} 1`);
            return;
        }
        out.push(`${ind}${e(x)}`);
        return;
    }
    case ts.SyntaxKind.ReturnStatement: out.push(`${ind}return${s.expression ? ' ' + e(s.expression) : ''}`); return;
    case ts.SyntaxKind.BreakStatement: out.push(`${ind}break`); return;
    case ts.SyntaxKind.ContinueStatement: out.push(`${ind}continue`); return;
    case ts.SyntaxKind.IfStatement: {
        out.push(`${ind}if ${e(s.expression)}:`);
        body(s.thenStatement, ns, I, out);
        let els = s.elseStatement;
        while (els && ts.isIfStatement(els)) {
            out.push(`${ind}elif ${e(els.expression)}:`);
            body(els.thenStatement, ns, I, out);
            els = els.elseStatement;
        }
        if (els) {
            out.push(`${ind}else:`);
            body(els, ns, I, out);
        }
        return;
    }
    case ts.SyntaxKind.WhileStatement:
        out.push(`${ind}while ${e(s.expression)}:`);
        body(s.statement, ns, I, out);
        return;
    case ts.SyntaxKind.DoStatement:
        out.push(`${ind}while True:`);
        body(s.statement, ns, I, out);
        out.push(`${I}if not (${e(s.expression)}):`, `${I}    break`);
        return;
    case ts.SyntaxKind.ForOfStatement:
        out.push(`${ind}for ${pyName(s.initializer.declarations?.[0]?.name.getText() ?? s.initializer.getText())} in ${e(s.expression)}:`);
        body(s.statement, ns, I, out);
        return;
    case ts.SyntaxKind.ForStatement: {
        // for (let i = A; i < B; i++) -> for i in range(A, B)
        const d = s.initializer && ts.isVariableDeclarationList(s.initializer) && s.initializer.declarations[0];
        const v = d && d.name.getText();
        const c = s.condition;
        const inc = s.incrementor && s.incrementor.getText();
        if (v && d.initializer && c && ts.isBinaryExpression(c) && c.left.getText() === v &&
            (c.operatorToken.kind === ts.SyntaxKind.LessThanToken || c.operatorToken.kind === ts.SyntaxKind.LessThanEqualsToken) &&
            (inc === `${v}++` || inc === `++${v}` || inc === `${v} += 1`)) {
            const end = c.operatorToken.kind === ts.SyntaxKind.LessThanToken ? e(c.right) : `${e(c.right)} + 1`;
            out.push(`${ind}for ${pyName(v)} in range(${e(d.initializer)}, ${end}):`);
            body(s.statement, ns, I, out);
            return;
        }
        if (s.initializer) stmt(ts.isVariableDeclarationList(s.initializer) ? ts.factory.createVariableStatement(undefined, s.initializer) : ts.factory.createExpressionStatement(s.initializer), ns, ind, out);
        out.push(`${ind}while ${s.condition ? e(s.condition) : 'True'}:`);
        body(s.statement, ns, I, out);
        if (s.incrementor) stmt(ts.factory.createExpressionStatement(s.incrementor), ns, I, out);
        report.notes.push(`${currentFunction}: a for loop became a while loop; \`continue\` inside it would skip the increment`);
        return;
    }
    case ts.SyntaxKind.SwitchStatement: {
        const subject = e(s.expression);
        let first = true;
        let pending = [];
        for (const clause of s.caseBlock.clauses) {
            if (ts.isCaseClause(clause)) pending.push(`${subject} == ${e(clause.expression)}`);
            const statements = clause.statements.filter(x => !ts.isBreakStatement(x));
            if (!clause.statements.length) continue; // falls through to the next case
            if (ts.isDefaultClause(clause)) out.push(first ? `${ind}if True:` : `${ind}else:`);
            else out.push(`${ind}${first ? 'if' : 'elif'} ${pending.join(' or ')}:`);
            stmts(statements, ns, I, out);
            first = false;
            pending = [];
        }
        return;
    }
    case ts.SyntaxKind.FunctionDeclaration: return func(s, ns, ind, out);
    default:
        out.push(`${ind}${flag(s, `statement kind ${ts.SyntaxKind[s.kind]}`)}`);
    }
}

// ---------------------------------------------------------------- functions, enums, blocks

const blocks = [];
const menus = {};
const translations = {};
let category = null;

function param(p, ns) {
    const n = pyName(p.name.getText());
    if (p.initializer) return `${n}=${strip(expr(p.initializer, ns))}`;
    return p.questionToken ? `${n}=None` : n;
}

function func(fn, ns, ind, out) {
    const name = fn.name.text;
    const py = pyName(snake(name));
    currentFunction = `${ns}.${name}`;
    const attrs = annotations(fn);
    const params = fn.parameters.map(p => param(p, ns)).join(', ');
    out.push('', `${ind}def ${py}(${params}):`);
    const I = ind + '    ';
    const before = report.flagged.length;
    if (attrs.shim) {
        // MakeCode binds this function to C++; here it calls the native module built by the C++ route.
        const [cppNs, cppFn] = attrs.shim.split('::');
        const mod = snake(cppNs);
        out.push(`${I}return __import__(${pyString(mod)}).${snake(cppFn)}(${fn.parameters.map(p => pyName(p.name.getText())).join(', ')})`);
        report.native.push({ fn: currentFunction, shim: attrs.shim, module: `${mod}.${snake(cppFn)}` });
        return;
    }
    const globals = assignedNames(fn);
    if (globals.length) out.push(`${I}global ${globals.map(pyName).join(', ')}`);
    if (fn.body) stmts(fn.body.statements, ns, I, out);
    else out.push(`${I}pass`);
    if (fn.parameters.some(p => p.type && ts.isFunctionTypeNode(p.type))) {
        report.events.push({ fn: currentFunction, block: attrs.block || '' });
    }
    if (report.flagged.length === before) report.translated.push(currentFunction);
    if (attrs.block && ind === '' && !fn.parameters.some(p => p.type && ts.isFunctionTypeNode(p.type))) addBlock(fn, ns, attrs);
}

function addBlock(fn, ns, attrs) {
    const args = {};
    const placeholder = {};
    // MakeCode binds %name to the parameter of that name; a name that matches none takes the
    // next parameter not named in the text (some extensions rely on this).
    const named = [...attrs.block.replace(/\\%/g, '').matchAll(/[%$](\w+)/g)].map(m => m[1]);
    const pnames = fn.parameters.map(p => p.name.getText());
    const free = pnames.filter(n => !named.includes(n));
    const alias = {};
    for (const n of named) if (!pnames.includes(n) && free.length) alias[n] = free.shift();
    const shown = new Set([...named.filter(n => pnames.includes(n)), ...Object.values(alias)]);
    const fixed = {};
    for (const p of fn.parameters) {
        const pname = p.name.getText();
        const key = snake(pname).toUpperCase();
        const type = p.type ? p.type.getText() : 'number';
        const defl = attrs[`${pname}.defl`] ?? (p.initializer ? p.initializer.getText() : undefined);
        if (!shown.has(pname)) {
            // not in the block text: MakeCode passes the default
            fixed[pname] = defl !== undefined ? (menus[type] ? String(enumValue(type, defl)) : strip(expr(p.initializer ?? ts.factory.createIdentifier(defl), ns))) : 'None';
            continue;
        }
        placeholder[pname] = key;
        if (attrs[`${pname}.shadow`] === 'colorNumberPicker') {
            args[key] = { type: 'color', default: '#ff0000' };
        } else if (menus[type]) {
            args[key] = { type: 'string', menu: type, default: defl !== undefined ? String(enumValue(type, defl)) : menus[type].items[0].value };
        } else if (type === 'boolean') {
            args[key] = { type: 'boolean' };
        } else if (type === 'string') {
            args[key] = { type: 'string', default: defl !== undefined ? defl.replace(/^"|"$/g, '') : '' };
        } else {
            args[key] = { type: 'number', default: defl !== undefined ? Number(defl) : 0 };
            const min = Number(attrs[`${pname}.min`]);
            const max = Number(attrs[`${pname}.max`]);
            if (min === 0 && (max === 255 || max === 1023)) Object.assign(args[key], { min, max });
        }
    }
    for (const [n, p] of Object.entries(alias)) placeholder[n] = placeholder[p];
    const text = blockText(attrs.block, placeholder);
    const ret = fn.type ? fn.type.getText() : 'void';
    const call = `${ns}.${snake(fn.name.text)}(${fn.parameters.map(p => {
        const pname = p.name.getText();
        if (pname in fixed) return fixed[pname];
        const key = placeholder[pname];
        if (args[key].type === 'color') return `\${${key}|hex}`;
        return menus[p.type?.getText()] ? `\${${key}:field}` : `\${${key}}`;
    }).join(', ')})`;
    const block = {
        opcode: fn.name.text,
        blockType: ret === 'boolean' ? 'boolean' : ret === 'void' ? 'command' : 'reporter',
        text,
        python: { code: call, imports: [`import ${ns}`] },
    };
    if (block.blockType !== 'command') block.python.order = 'FUNCTION_CALL';
    if (Object.keys(args).length) block.arguments = args;
    blocks.push({ block, group: attrs.group || '', weight: Number(attrs.weight || 0) });
    translations[fn.name.text] = { key: `${ns}.${fn.name.text}|block`, placeholder };
}

function blockText(text, placeholder) {
    return text.replace(/\\%/g, '\u0000').replace(/\|/g, ' ')
        .replace(/[%$](\w+)(=[\w.]+)?/g, (m, n) => (placeholder[n] ? `[${placeholder[n]}]` : m))
        .replace(/\u0000/g, '%').replace(/\s+/g, ' ').trim();
}

const enumValues = {};
function enumValue(type, defl) {
    const member = defl.split('.').pop();
    return enumValues[type]?.[member] ?? defl;
}

function enumDecl(en, ns, out) {
    enumNames.add(en.name.text);
    const values = {};
    let next = 0;
    const items = [];
    out.push('', `class ${en.name.text}:`);
    for (const m of en.members) {
        const v = m.initializer ? Number(eval(m.initializer.getText().replace(/[^0-9a-fA-Fx<>|&+\-*() ]/g, ''))) : next;
        next = v + 1;
        values[m.name.getText()] = v;
        out.push(`    ${m.name.getText()} = ${v}`);
        items.push({ text: annotations(m).block || m.name.getText(), value: String(v) });
    }
    enumValues[en.name.text] = values;
    menus[en.name.text] = { items };
}

function hueToHex(h) {
    // Blockly's hue colours: saturation 0.45, value 0.65.
    const s = 0.45, v = 0.65;
    const f = (n, k = (n + h / 60) % 6) => v - v * s * Math.max(Math.min(k, 4 - k, 1), 0);
    return '#' + [f(5), f(3), f(1)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}
function shade(hex, factor) {
    return '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * factor).toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- walk the extension

const body_ = [];
let mainNs = null;
for (const sf of sources) {
    for (const st of sf.statements) {
        if (!ts.isModuleDeclaration(st) || !st.body || !ts.isModuleBlock(st.body)) continue;
        const ns = st.name.text;
        if (!mainNs) {
            mainNs = ns;
            const a = annotations(st);
            const c = a.color ? (a.color.startsWith('#') ? a.color : hueToHex(Number(a.color))) : '#0fbd8c';
            category = { id: ns.replace(/[^A-Za-z0-9]/g, ''), name: a.block || ns, color1: c, color2: shade(c, 0.9), color3: shade(c, 0.8) };
        } else if (ns !== mainNs) {
            report.notes.push(`namespace ${ns} is not translated (only ${mainNs} is)`);
            continue;
        }
        // enums and module variables first, so functions know them
        for (const s of st.body.statements) if (ts.isEnumDeclaration(s)) enumDecl(s, ns, body_);
        for (const s of st.body.statements) {
            if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) moduleVars.add(d.name.getText());
        }
        body_.push('');
        for (const s of st.body.statements) {
            currentFunction = `${ns} (module level)`;
            if (ts.isEnumDeclaration(s)) continue;
            if (ts.isFunctionDeclaration(s)) func(s, ns, '', body_);
            else if (ts.isVariableStatement(s)) stmt(s, ns, '', body_);
            else if (ts.isClassDeclaration(s)) body_.push(flag(s, `class ${s.name?.text} (classes are not translated yet)`));
            else if (!ts.isInterfaceDeclaration(s) && !ts.isTypeAliasDeclaration(s)) stmt(s, ns, '', body_);
        }
    }
}
if (!mainNs) {
    console.error('no namespace found in', tsFiles.join(', '));
    process.exit(1);
}

// ---------------------------------------------------------------- write the pack

fs.mkdirSync(path.join(outDir, 'locales'), { recursive: true });
const moduleName = mainNs;

const header = [
    `# ${moduleName}: MicroPython translation of the MakeCode extension "${pxt.name}" ${pxt.version || ''}`.trimEnd(),
    `# for the BBC micro:bit V2. Generated by tools/makecode-import/import.mjs (proof of concept); see report.md.`,
    `# Original: ${pxt.license || 'licence not stated'} licence, ${pxt.description || ''}`.trimEnd(),
];
const py = [...header, '', ...[...used.imports].sort()];
for (const h of Object.keys(HELPERS)) if (used.helpers.has(h)) py.push('', '', HELPERS[h]);
py.push(...body_);
fs.writeFileSync(path.join(outDir, `${moduleName}.py`), py.join('\n').replace(/\n{3,}/g, '\n\n\n') + '\n');

// group blocks as MakeCode does: by weight, high first, with a separator between groups
blocks.sort((x, y) => y.weight - x.weight);
const groups = [];
for (const b of blocks) {
    let g = groups.find(x => x.name === b.group);
    if (!g) groups.push(g = { name: b.group, blocks: [] });
    g.blocks.push(b.block);
}
const usedMenus = Object.fromEntries(Object.entries(menus).filter(([k]) =>
    blocks.some(b => Object.values(b.block.arguments || {}).some(a => a.menu === k))));
const blocksJson = { categories: [{ ...category, blocks: groups.flatMap((g, i) => (i ? ['---', ...g.blocks] : g.blocks)), menus: usedMenus }] };
fs.writeFileSync(path.join(outDir, 'blocks.json'), JSON.stringify(blocksJson, null, 2) + '\n');

const features = [];
const pySource = py.join('\n');
if (/\bi2c\./.test(pySource)) features.push('i2c');
const packJson = {
    packVersion: 2,
    id: `makecode-${pxt.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
    name: `${pxt.name} (imported from MakeCode)`,
    description: (pxt.description || pxt.name) + ' Imported from MakeCode; draft, needs review.',
    version: pxt.version || '0.0.0',
    boards: ['bbc-microbit'],
    requires: { api: '>=1.0', features },
    driver: `${moduleName}.py`,
    blocks: 'blocks.json',
};
fs.writeFileSync(path.join(outDir, 'pack.json'), JSON.stringify(packJson, null, 2) + '\n');

// translations: MakeCode's _locales/<lang>/<name>-strings.json -> locales/<lang>.json by opcode
const localeDir = path.join(extDir, '_locales');
const langs = [];
if (fs.existsSync(localeDir)) {
    for (const lang of fs.readdirSync(localeDir)) {
        for (const f of fs.readdirSync(path.join(localeDir, lang)).filter(x => x.endsWith('-strings.json'))) {
            const strings = JSON.parse(fs.readFileSync(path.join(localeDir, lang, f), 'utf8'));
            const out = {};
            for (const [opcode, t] of Object.entries(translations)) {
                if (strings[t.key]) out[opcode] = blockText(strings[t.key], t.placeholder);
            }
            for (const [en, m] of Object.entries(menus)) {
                for (const [member] of Object.entries(enumValues[en] || {})) {
                    const k = `${mainNs}.${en}.${member}|block`;
                    if (strings[k]) out[`${en}.${member}`] = strings[k];
                }
            }
            fs.writeFileSync(path.join(outDir, 'locales', `${lang.toLowerCase()}.json`), JSON.stringify(out, null, 2) + '\n');
            langs.push(lang);
        }
    }
}

// check the draft with the real validators
const boards = await import(path.join(repoRoot, 'openblocks/packages/spotpear-boards/dist/index.js'));
const packCheck = boards.validatePack(packJson);
const blocksCheck = boards.validateBlocks(blocksJson);
const problems = r => (r.ok ? [] : (r.errors || []).map(x => (typeof x === 'string' ? x : JSON.stringify(x))));

const md = [];
md.push(`# Import report: ${pxt.name} ${pxt.version || ''}`.trimEnd(), '');
md.push(`- Functions translated cleanly: ${report.translated.length}`);
md.push(`- Items needing a person: ${report.flagged.length}`);
md.push(`- Functions bound to C++ (C++ route): ${report.native.length}`);
md.push(`- Event blocks (need a hat mapping): ${report.events.length}`);
md.push(`- Blocks: ${blocks.length}, menus: ${Object.keys(usedMenus).length}, translations: ${langs.join(', ') || 'none'}`);
md.push(`- pack.json check: ${packCheck.ok ? 'passes' : 'fails'}; blocks.json check: ${blocksCheck.ok ? 'passes' : 'fails'}`, '');
if (!packCheck.ok || !blocksCheck.ok) {
    md.push('## Validator messages', '', ...[...problems(packCheck), ...problems(blocksCheck)].map(x => `- ${x}`), '');
}
if (report.native.length) {
    md.push('## Functions bound to C++', '', '| Function | MakeCode shim | Calls native module |', '|---|---|---|');
    for (const n of report.native) md.push(`| ${n.fn} | \`${n.shim}\` | \`${n.module}\` |`);
    md.push('');
}
if (report.events.length) {
    md.push('## Event blocks', '', 'Functions that take a handler become hats in SpotPear Blocks. Not generated yet:', '');
    for (const ev of report.events) md.push(`- ${ev.fn}: \`${ev.block}\``);
    md.push('');
}
if (report.flagged.length) {
    md.push('## Needs a person', '', '| Function | Where | Why | Code |', '|---|---|---|---|');
    for (const f of report.flagged) md.push(`| ${f.fn} | ${f.where} | ${f.why} | \`${f.code.replace(/\|/g, '\\|').replace(/`/g, "'")}\` |`);
    md.push('');
}
if (report.notes.length) md.push('## Notes', '', ...[...new Set(report.notes)].map(n => `- ${n}`), '');
fs.writeFileSync(path.join(outDir, 'report.md'), md.join('\n'));
console.log(md.slice(0, 8).join('\n'));
