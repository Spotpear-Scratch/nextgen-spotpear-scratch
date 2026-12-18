// What a linked module would refuse when it runs, on the ESP32 boards: the CODAL-shaped headers there compile what
// a board does not have (`Missing{"the LED matrix"}.fail()`, `spcodal_unsupported("touch pins")`) into a call that
// raises "<what>: not on this board". The call and its C string are in the module only when its code uses them
// (they are inline), so a module whose code holds the string reaches that refusal (scripts/coverage.ts, "runs").

const decoder = new TextDecoder()
const REFUSAL = /(?:Missing(?:\s+\w+)?\{|spcodal_unsupported\()"([^"\\]+)"/g

/**
 * The refusals the header bundle's headers can raise, by name.
 * @param headers the bundle's files, by path
 * @returns the names, sorted
 */
export function refusalNames(headers: Map<string, Uint8Array>): string[] {
  const names = new Set<string>()
  for (const [path, bytes] of headers) {
    if (!/\.(h|hpp|inc)$/.test(path)) continue
    for (const m of decoder.decode(bytes).matchAll(REFUSAL)) names.add(m[1])
  }
  return [...names].sort()
}

/**
 * The refusals a linked module holds as C strings.
 * @param mpy the module
 * @param names the refusals (refusalNames)
 * @returns those the module holds, in the order of names
 */
export function refusalsIn(mpy: Uint8Array, names: string[]): string[] {
  const text = decoder.decode(mpy)
  return names.filter((n) => text.includes(`${n}\0`))
}
