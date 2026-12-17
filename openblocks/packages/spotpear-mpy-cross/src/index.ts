import { compileWasm, factories, wasmUrls } from '../wasm/load.mjs'
import type { CompileOptions, CompileResult, MicroPythonVersion, NativeArch } from './types'

export type { CompileOptions, CompileResult, Emitter, MicroPythonVersion, NativeArch } from './types'

/** The `-march` values each mpy-cross build accepts. */
export const NATIVE_ARCHS: Readonly<Record<MicroPythonVersion, readonly NativeArch[]>> = {
  '1.18': ['x86', 'x64', 'armv6', 'armv7m', 'armv7em', 'armv7emsp', 'armv7emdp', 'xtensa', 'xtensawin'],
  '1.24': [
    'x86',
    'x64',
    'armv6',
    'armv6m',
    'armv7m',
    'armv7em',
    'armv7emsp',
    'armv7emdp',
    'xtensa',
    'xtensawin',
    'rv32imc',
  ],
  // mpy-cross 1.29 also takes rv64imc (it has no emitter for it: "invalid arch"), debug (a text listing, no
  // .mpy file) and host (the machine running it, which WebAssembly is not).
  '1.29': [
    'x86',
    'x64',
    'armv6',
    'armv6m',
    'armv7m',
    'armv7em',
    'armv7emsp',
    'armv7emdp',
    'xtensa',
    'xtensawin',
    'rv32imc',
  ],
}

/** The `.mpy` format version each build writes (the second byte of the file). */
export const MPY_VERSIONS: Readonly<Record<MicroPythonVersion, number>> = { '1.18': 5, '1.24': 6, '1.29': 6 }

/** A compile that mpy-cross rejected: a Python error in the source (SyntaxError, ViperTypeError, ...). */
export class MpyCrossError extends Error {
  /** The Python exception name, e.g. `SyntaxError`; `Error` when mpy-cross printed no exception. */
  readonly kind: string
  /** The line the error is on, if mpy-cross gave one. */
  readonly line?: number
  /** Everything mpy-cross printed. */
  readonly stderr: string

  constructor(stderr: string) {
    const lines = stderr.trim().split('\n')
    const last = lines[lines.length - 1] ?? ''
    const exception = /^(\w+): ?(.*)$/.exec(last)
    let line: number | undefined
    for (const text of lines) {
      const where = /^\s*File "[^"]*", line (\d+)/.exec(text)
      if (where) line = Number(where[1])
    }
    const kind = exception ? exception[1] : 'Error'
    const detail = exception ? exception[2] : last
    super(line === undefined ? `${kind}: ${detail}` : `${kind} on line ${line}: ${detail}`)
    this.name = 'MpyCrossError'
    this.kind = kind
    this.line = line
    this.stderr = stderr
  }
}

const VERSIONS = Object.keys(NATIVE_ARCHS) as MicroPythonVersion[]

// The compiled WebAssembly module of each version; each compile instantiates it afresh.
const wasmModules = new Map<MicroPythonVersion, Promise<WebAssembly.Module>>()

const loadWasm = (version: MicroPythonVersion): Promise<WebAssembly.Module> => {
  let module = wasmModules.get(version)
  if (!module) {
    module = compileWasm(wasmUrls[version]())
    // A failed load (offline, say) is retried by the next compile.
    module.catch(() => wasmModules.delete(version))
    wasmModules.set(version, module)
  }
  return module
}

/**
 * Load one version's mpy-cross ahead of the first compile. Nothing is loaded until this or `compile` is called.
 * @param version the MicroPython version
 */
export const preload = async (version: MicroPythonVersion): Promise<void> => {
  checkVersion(version)
  await Promise.all([factories[version](), loadWasm(version)])
}

const checkVersion = (version: MicroPythonVersion) => {
  if (!VERSIONS.includes(version)) {
    throw new Error(`mpy-cross: unknown MicroPython version ${String(version)} (use one of ${VERSIONS.join(', ')})`)
  }
}

// The GC of the WebAssembly builds never collects (see scripts/gccollect-wasm.c), so the heap has to hold
// everything one compile allocates: up to 7 bytes per byte of source, measured on sources of 14 kB to 1 MB.
// The builds' memory stops at 256 MiB (scripts/build-wasm.sh), and mpy-cross does not check that its heap
// was allocated, hence the upper bound; a larger source fails with a MemoryError.
const heapSize = (sourceBytes: number) => Math.min(192 * 1024 * 1024, Math.max(1024 * 1024, 16 * sourceBytes))

// Emscripten's file system starts with an empty /tmp; the source goes in / at its own name.
const OUT_PATH = '/tmp/output.mpy'

/**
 * Compile Python source to a `.mpy` file, as MicroPython's `mpy-cross` does.
 * @param source the Python source (text, or UTF-8 bytes)
 * @param options the MicroPython version and mpy-cross options
 * @returns the `.mpy` file and what mpy-cross printed
 * @throws {MpyCrossError} when the source does not compile
 */
export const compile = async (source: string | Uint8Array, options: CompileOptions): Promise<CompileResult> => {
  const { micropython: version, file = 'main.py', march, emit = 'bytecode', optimize = 0 } = options
  checkVersion(version)
  if (march !== undefined && !NATIVE_ARCHS[version].includes(march)) {
    throw new Error(`mpy-cross: MicroPython ${version} has no native emitter for ${march}`)
  }
  if (emit !== 'bytecode' && march === undefined) {
    throw new Error(`mpy-cross: emit '${emit}' needs a march`)
  }

  const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source
  const args = [`-X`, `heapsize=${heapSize(bytes.length)}`, `-O${optimize}`, '-s', file]
  if (march) args.push(`-march=${march}`)
  if (emit !== 'bytecode') args.push('-X', `emit=${emit}`)
  // Errors found while parsing name the input path rather than the -s name, so the input is at `file`.
  const inPath = `/${file.replace(/^\/+/, '')}`
  args.push('-o', OUT_PATH, inPath.slice(1))

  const [factory, wasmModule] = await Promise.all([factories[version](), loadWasm(version)])
  const output: string[] = []
  // The factory's promise never settles if instantiation fails, so a failure rejects this one instead.
  let instantiateFailed: (error: unknown) => void = () => {}
  const failure = new Promise<never>((_resolve, reject) => {
    instantiateFailed = reject
  })
  const instance = await Promise.race([
    factory({
      thisProgram: 'mpy-cross',
      print: (line) => output.push(line),
      printErr: (line) => output.push(line),
      instantiateWasm: (imports, receiveInstance) => {
        WebAssembly.instantiate(wasmModule, imports).then(
          (wasmInstance) => receiveInstance(wasmInstance, wasmModule),
          instantiateFailed,
        )
        return {}
      },
    }),
    failure,
  ])
  instance.FS.mkdirTree(inPath.slice(0, inPath.lastIndexOf('/')) || '/')
  instance.FS.writeFile(inPath, bytes)
  const status = instance.callMain(args)
  const stderr = output.length ? `${output.join('\n')}\n` : ''
  if (status !== 0) {
    throw new MpyCrossError(stderr)
  }
  return { mpy: instance.FS.readFile(OUT_PATH), stderr }
}
