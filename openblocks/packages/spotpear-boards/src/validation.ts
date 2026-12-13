import type { ValidationError, ValidationResult } from './types'

/** Thrown by the `assert*` helpers; `errors` lists every problem found. */
export class BoardValidationError extends Error {
  readonly errors: ValidationError[]

  constructor(what: string, errors: ValidationError[]) {
    super(`${what}: ${errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`)
    this.name = 'BoardValidationError'
    this.errors = errors
  }
}

export type JsonObject = Record<string, unknown>

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Accumulates errors with JSON paths (`manifest.connection.baudRate`). */
export class Checker {
  readonly errors: ValidationError[] = []
  readonly root: string

  constructor(root: string) {
    this.root = root
  }

  fail(path: string, message: string): void {
    this.errors.push({ path, message })
  }

  /**
   * Reports keys that are not in `allowed` (typos and unsupported features are errors, not silently ignored).
   * @param path - JSON path of `obj`
   * @param obj - the object to check
   * @param allowed - the property names the schema knows
   */
  onlyKeys(path: string, obj: JsonObject, allowed: readonly string[]): void {
    for (const key of Object.keys(obj)) {
      if (!allowed.includes(key)) this.fail(`${path}.${key}`, `unknown property (allowed: ${allowed.join(', ')})`)
    }
  }

  object(path: string, value: unknown, required = true): JsonObject | null {
    if (value === undefined) {
      if (required) this.fail(path, 'required')
      return null
    }
    if (!isObject(value)) {
      this.fail(path, 'expected an object')
      return null
    }
    return value
  }

  string(path: string, value: unknown, required = true, pattern?: RegExp, patternText?: string): string | null {
    if (value === undefined) {
      if (required) this.fail(path, 'required')
      return null
    }
    if (typeof value !== 'string') {
      this.fail(path, 'expected a string')
      return null
    }
    if (required && value === '') {
      this.fail(path, 'must not be empty')
      return null
    }
    if (pattern && !pattern.test(value)) {
      this.fail(path, patternText ?? `must match ${pattern}`)
      return null
    }
    return value
  }

  boolean(path: string, value: unknown, required = true): boolean | null {
    if (value === undefined) {
      if (required) this.fail(path, 'required')
      return null
    }
    if (typeof value !== 'boolean') {
      this.fail(path, 'expected a boolean')
      return null
    }
    return value
  }

  number(
    path: string,
    value: unknown,
    required = true,
    opts: { integer?: boolean; min?: number } = {},
  ): number | null {
    if (value === undefined) {
      if (required) this.fail(path, 'required')
      return null
    }
    if (typeof value !== 'number' || Number.isNaN(value)) {
      this.fail(path, 'expected a number')
      return null
    }
    if (opts.integer && !Number.isInteger(value)) {
      this.fail(path, 'expected an integer')
      return null
    }
    if (opts.min !== undefined && value < opts.min) {
      this.fail(path, `must be >= ${opts.min}`)
      return null
    }
    return value
  }

  array(path: string, value: unknown, required = true, nonEmpty = false): unknown[] | null {
    if (value === undefined) {
      if (required) this.fail(path, 'required')
      return null
    }
    if (!Array.isArray(value)) {
      this.fail(path, 'expected an array')
      return null
    }
    if (nonEmpty && value.length === 0) {
      this.fail(path, 'must not be empty')
      return null
    }
    return value as unknown[]
  }

  stringArray(path: string, value: unknown, required = true, nonEmpty = false): string[] | null {
    const arr = this.array(path, value, required, nonEmpty)
    if (!arr) return null
    const strings: string[] = []
    arr.forEach((item, i) => {
      if (typeof item === 'string') strings.push(item)
      else this.fail(`${path}[${i}]`, 'expected a string')
    })
    return strings.length === arr.length ? strings : null
  }

  oneOf<T extends string>(path: string, value: unknown, allowed: readonly T[], required = true): T | null {
    if (value === undefined) {
      if (required) this.fail(path, 'required')
      return null
    }
    if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
      this.fail(path, `expected one of ${allowed.join(', ')}`)
      return null
    }
    return value as T
  }

  result<T>(value: T): ValidationResult<T> {
    if (this.errors.length) return { ok: false, value: null, errors: this.errors }
    return { ok: true, value, errors: [] }
  }
}

/** kebab-case ids: `spotpear-c3-minitv-144`. */
export const KEBAB_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** Device ids become the opcode prefix; the VM splits vendor prefixes on `_`, so none allowed here. */
export const DEVICE_ID = /^[a-z][a-z0-9]*$/
/** Category ids: the VM requires `[a-z0-9]+` (case-insensitive). */
export const CATEGORY_ID = /^[a-z0-9]+$/i
/** Opcodes and argument names. */
export const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/
export const HEX_COLOUR = /^#[0-9a-fA-F]{6}$/
