/*
 * Python literal helpers shared by the host side (`files.ts`) and the fake board.
 */

/**
 * Render bytes as a Python `b'...'` literal.
 * @param bytes Binary data.
 * @returns Source text for the literal.
 */
export function pyBytes(bytes: Uint8Array): string {
  let out = "b'"
  for (const b of bytes) {
    if (b === 0x5c) out += '\\\\'
    else if (b === 0x27) out += "\\'"
    else if (b === 0x0a) out += '\\n'
    else if (b === 0x0d) out += '\\r'
    else if (b === 0x09) out += '\\t'
    else if (b >= 0x20 && b < 0x7f) out += String.fromCharCode(b)
    else out += `\\x${b.toString(16).padStart(2, '0')}`
  }
  return `${out}'`
}

/**
 * Render text as a Python `'...'` literal (UTF-8 passes through; controls are escaped).
 * @param text What to quote.
 * @returns Source text for the literal.
 */
export function pyStr(text: string): string {
  let out = "'"
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\\') out += '\\\\'
    else if (ch === "'") out += "\\'"
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (code < 0x20 || code === 0x7f) out += `\\x${code.toString(16).padStart(2, '0')}`
    else out += ch
  }
  return `${out}'`
}

/**
 * Decode the body of a `'...'` / `b'...'` literal (the escapes `pyBytes` / `pyStr` emit, plus `\"` and `\0`).
 * @param body The text between the quotes.
 * @returns The decoded string, one char per byte for bytes literals.
 */
export function unescapePy(body: string): string {
  let out = ''
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch !== '\\') {
      out += ch
      continue
    }
    const next = body[++i]
    switch (next) {
      case 'n':
        out += '\n'
        break
      case 'r':
        out += '\r'
        break
      case 't':
        out += '\t'
        break
      case '0':
        out += '\0'
        break
      case 'x':
        out += String.fromCharCode(parseInt(body.substr(i + 1, 2), 16))
        i += 2
        break
      default:
        out += next
    }
  }
  return out
}

/**
 * Parse the arguments of a helper call such as `_dl_w(b'..', 'x', 12)`: string, bytes and integer literals.
 * @param text The argument list without the parentheses.
 * @returns The parsed values (bytes literals become `Uint8Array`).
 */
export function parsePyArgs(text: string): (string | number | Uint8Array)[] {
  const args: (string | number | Uint8Array)[] = []
  let i = 0
  const skipSpaces = () => {
    while (i < text.length && (text[i] === ' ' || text[i] === ',')) i++
  }
  skipSpaces()
  while (i < text.length) {
    const isBytes = text[i] === 'b' && (text[i + 1] === "'" || text[i + 1] === '"')
    if (isBytes) i++
    const quote = text[i]
    if (quote === "'" || quote === '"') {
      let j = i + 1
      let body = ''
      while (j < text.length && text[j] !== quote) {
        if (text[j] === '\\') {
          body += text[j] + text[j + 1]
          j += 2
        } else {
          body += text[j++]
        }
      }
      const decoded = unescapePy(body)
      args.push(isBytes ? Uint8Array.from(decoded, (c) => c.charCodeAt(0)) : decoded)
      i = j + 1
    } else {
      const match = /^-?\d+/.exec(text.slice(i))
      if (!match) throw new SyntaxError(`invalid syntax near ${text.slice(i, i + 10)}`)
      args.push(parseInt(match[0], 10))
      i += match[0].length
    }
    skipSpaces()
  }
  return args
}
