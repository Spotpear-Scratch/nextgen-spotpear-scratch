// Helpers of the header bundle scripts (make-headers.ts, make-esp.ts): the headers a compile reaches,
// a small worker pool, and the bundle's tar format.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export async function deps(compiler: string, flags: string[], source: string): Promise<string[]> {
  try {
    const { stdout } = await run(compiler, [...flags, '-M', '-MG', source], { maxBuffer: 1 << 26 })
    return stdout
      .replace(/\\\n/g, ' ')
      .split(/\s+/)
      .filter((f) => f.startsWith('/') && !f.endsWith(':'))
  } catch {
    return []
  }
}

export async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  await Promise.all(
    Array.from({ length: n }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item)
    }),
  )
}

export function tar(files: Map<string, Uint8Array>): Uint8Array {
  const chunks: Uint8Array[] = []
  const enc = new TextEncoder()
  for (const [path, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const header = new Uint8Array(512)
    const put = (s: string, o: number) => header.set(enc.encode(s), o)
    let name = path.replace(/^\//, '')
    let prefix = ''
    if (name.length > 100) {
      const cut = name.lastIndexOf('/', 155)
      prefix = name.slice(0, cut)
      name = name.slice(cut + 1)
    }
    put(name, 0)
    put('0000644\0', 100)
    put('0000000\0', 108)
    put('0000000\0', 116)
    put(`${data.length.toString(8).padStart(11, '0')}\0`, 124)
    put('00000000000\0', 136)
    put('        ', 148)
    put('0', 156)
    put('ustar\0' + '00', 257)
    put(prefix, 345)
    const sum = header.reduce((a, b) => a + b, 0)
    put(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
    chunks.push(header, data, new Uint8Array((512 - (data.length % 512)) % 512))
  }
  chunks.push(new Uint8Array(1024))
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}
