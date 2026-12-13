/*
 * GIF assets: deferred.
 *
 * The store's `format: "gif"` is reserved for animated costumes. Scratch keeps costumes as SVG or PNG, so a
 * GIF only ever comes from a file the user already has; encoding one in the browser needs an LZW encoder and
 * a palette quantiser, which is not trivial enough to carry here yet. Today a GIF is stored verbatim:
 * `isGif()` checks the signature and `gifSize()` reads the logical screen size for the index entry.
 */

/**
 * Whether the bytes start with a GIF87a / GIF89a signature.
 * @param bytes A file.
 * @returns True for a GIF.
 */
export function isGif(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  )
}

/**
 * The logical screen size of a GIF.
 * @param bytes A GIF file.
 * @returns Width and height.
 */
export function gifSize(bytes: Uint8Array): { width: number; height: number } {
  if (!isGif(bytes) || bytes.length < 10) throw new Error('Not a GIF file')
  return { width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8) }
}
