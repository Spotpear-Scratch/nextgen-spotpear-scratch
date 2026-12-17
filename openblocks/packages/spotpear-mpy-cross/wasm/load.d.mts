/** A MicroPython version with an mpy-cross build here. */
export type MicroPythonVersion = '1.18' | '1.24' | '1.29'

/** The parts of an Emscripten module that src/index.ts uses. */
export interface MpyCrossModule {
  FS: {
    mkdirTree(path: string): void
    writeFile(path: string, data: string | Uint8Array): void
    readFile(path: string): Uint8Array
  }
  callMain(args: string[]): number
}

export interface MpyCrossModuleOptions {
  thisProgram: string
  print: (line: string) => void
  printErr: (line: string) => void
  instantiateWasm: (
    imports: WebAssembly.Imports,
    receiveInstance: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
  ) => object
}

export type MpyCrossFactory = (options: MpyCrossModuleOptions) => Promise<MpyCrossModule>

export declare const factories: Record<MicroPythonVersion, () => Promise<MpyCrossFactory>>
export declare const wasmUrls: Record<MicroPythonVersion, () => URL>
export declare function compileWasm(url: URL): Promise<WebAssembly.Module>
