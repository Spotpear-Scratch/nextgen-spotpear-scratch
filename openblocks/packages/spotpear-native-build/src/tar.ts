// Reads the header bundle: a gzip-compressed ustar archive of regular files.

const decoder = new TextDecoder()

function field(block: Uint8Array, start: number, length: number): string {
  const bytes = block.subarray(start, start + length)
  const end = bytes.indexOf(0)
  return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end))
}

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/**
 * The regular files of a tar archive, by path.
 * @param tar the archive
 * @returns the files
 */
export function untar(tar: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  let o = 0
  while (o + 512 <= tar.length) {
    const header = tar.subarray(o, o + 512)
    if (header.every((b) => b === 0)) break
    const name = field(header, 0, 100)
    const size = parseInt(field(header, 124, 12).trim() || '0', 8)
    const type = header[156]
    const prefix = field(header, 345, 155)
    const path = prefix ? `${prefix}/${name}` : name
    o += 512
    // '0' or NUL: a regular file.
    if (type === 0x30 || type === 0) files.set(path, tar.subarray(o, o + size))
    o += Math.ceil(size / 512) * 512
  }
  return files
}
