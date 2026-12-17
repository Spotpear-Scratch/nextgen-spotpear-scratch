// clang compiled to WebAssembly (WASI preview 1), run on an in-memory file system. The same code
// runs in the browser and in Node.
import {
  ConsoleStdout,
  Directory,
  File,
  OpenFile,
  PreopenDirectory,
  WASI,
  WASIProcExit,
  type Inode,
} from '@bjorn3/browser_wasi_shim'
import { gunzip, untar } from './tar.ts'

export interface ClangResult {
  exitCode: number
  /** clang's diagnostics. */
  stderr: string
  /** The requested output files that clang wrote. */
  outputs: Record<string, Uint8Array>
}

/** Runs one clang command. Paths are absolute; the header bundle is mounted at /. */
export interface Clang {
  run(args: string[], inputs: Record<string, string | Uint8Array>, outputs: string[]): Promise<ClangResult>
  /** A file of the header bundle (e.g. a static library under /lib), or undefined. */
  bundleFile?(path: string): Promise<Uint8Array | undefined>
}

/**
 * The clang.wasm builds, one back end each (tools/makecode-import/clang-wasm/build.sh): `arm` for the
 * micro:bit (Cortex-M4), `xtensa` for the ESP32-S3 (Espressif's LLVM), `riscv` for the ESP32-C3.
 * Each is its own download.
 */
export type ClangBackend = 'arm' | 'xtensa' | 'riscv'

/**
 * Which clang.wasm compiles for a firmware's native architecture.
 * @param arch MicroPython's native architecture name (armv7em, xtensawin, ...)
 * @returns the back end
 */
export function clangBackend(arch: string): ClangBackend {
  if (/^armv(6m|7m|7em|7emsp|7emdp)$/.test(arch)) return 'arm'
  if (arch === 'xtensawin') return 'xtensa'
  if (arch === 'rv32imc') return 'riscv'
  throw new Error(`no clang.wasm for the native architecture ${arch}`)
}

export interface WasiClangOptions {
  /** Loads clang.wasm (its bytes or a compiled module); called once, on the first compile. */
  wasm: () => Promise<BufferSource | WebAssembly.Module>
  /** Loads the header bundle (.tar.gz); called once, on the first compile. */
  headers: () => Promise<Uint8Array>
}

const encoder = new TextEncoder()

function mkdirs(root: Map<string, Inode>, parts: string[]): Map<string, Inode> {
  let dir = root
  for (const part of parts) {
    let next = dir.get(part)
    if (!next) {
      next = new Directory(new Map())
      dir.set(part, next)
    }
    if (!(next instanceof Directory)) throw new Error(`${parts.join('/')}: ${part} is a file`)
    dir = next.contents
  }
  return dir
}

function insert(root: Map<string, Inode>, path: string, data: Uint8Array): void {
  const parts = path.split('/').filter(Boolean)
  mkdirs(root, parts.slice(0, -1)).set(parts[parts.length - 1], new File(data, { readonly: true }))
}

function lookup(root: Map<string, Inode>, path: string): Inode | undefined {
  let node: Inode | undefined = new Directory(root)
  for (const part of path.split('/').filter(Boolean)) {
    node = node instanceof Directory ? node.contents.get(part) : undefined
  }
  return node
}

/**
 * A clang that loads its WebAssembly and the header bundle lazily, on the first compile.
 * @param options where clang.wasm and the header bundle come from
 * @returns the compiler
 */
export function createWasiClang(options: WasiClangOptions): Clang {
  let ready: Promise<{ module: WebAssembly.Module; headers: Map<string, Inode> }> | undefined
  const load = async () => {
    const [wasm, bundle] = await Promise.all([options.wasm(), options.headers()])
    const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm)
    const headers = new Map<string, Inode>()
    for (const [path, data] of untar(await gunzip(bundle))) insert(headers, path, data)
    return { module, headers }
  }

  return {
    async run(args, inputs, outputs) {
      ready ??= load()
      const { module, headers } = await ready
      // The bundle's directories are shared between runs; each run gets its own root over them.
      const root = new Map(headers)
      for (const [path, content] of Object.entries(inputs)) {
        const top = path.split('/').find(Boolean) ?? ''
        if (headers.has(top)) throw new Error(`input ${path} would hide the header bundle's /${top}`)
        insert(root, path, typeof content === 'string' ? encoder.encode(content) : content)
      }
      for (const path of outputs) mkdirs(root, path.split('/').filter(Boolean).slice(0, -1))

      let stderr = ''
      const decoder = new TextDecoder()
      const write = (b: Uint8Array) => {
        stderr += decoder.decode(b, { stream: true })
      }
      const fds = [
        new OpenFile(new File(new Uint8Array(0))),
        new ConsoleStdout(write),
        new ConsoleStdout(write),
        new PreopenDirectory('/', root),
      ]
      const wasi = new WASI(args, [], fds, { debug: false })
      const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport })
      let exitCode: number
      try {
        exitCode = wasi.start(instance as unknown as Parameters<WASI['start']>[0])
      } catch (e) {
        if (!(e instanceof WASIProcExit)) {
          throw new Error(
            `clang crashed (${e instanceof Error ? e.message : String(e)}): ${args.join(' ')}\n${stderr}`,
          )
        }
        exitCode = e.code
      }

      const result: Record<string, Uint8Array> = {}
      for (const path of outputs) {
        const node = lookup(root, path)
        if (node instanceof File) result[path] = node.data
      }
      return { exitCode, stderr, outputs: result }
    },
    async bundleFile(path) {
      ready ??= load()
      const node = lookup((await ready).headers, path)
      return node instanceof File ? node.data : undefined
    },
  }
}
