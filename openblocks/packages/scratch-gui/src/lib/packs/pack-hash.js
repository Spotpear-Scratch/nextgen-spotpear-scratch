/**
 * OpenBlock / SpotPear: the content hash recorded for a block pack (`spotpear.packs[].hash` in a project).
 * SHA-256 over the canonical JSON of `{pack, blocks, driver}` (keys sorted, no whitespace), hex encoded; a
 * 64-bit FNV-1a fallback (prefixed `fnv1a64-`) where `crypto.subtle` is unavailable.
 */

/**
 * JSON with object keys sorted at every level, so equal content hashes equally.
 * @param {*} value - any JSON value
 * @returns {string} the canonical text
 */
const canonicalJson = value => {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort()
            .filter(key => typeof value[key] !== 'undefined')
            .map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
            .join(',')}}`;
    }
    return JSON.stringify(value);
};

const toHex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

/**
 * UTF-8 bytes of a string (TextEncoder where available, a manual encoding under jsdom).
 * @param {string} text - the text
 * @returns {Uint8Array} its bytes
 */
const utf8Bytes = text => {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
    const escaped = unescape(encodeURIComponent(text));
    const bytes = new Uint8Array(escaped.length);
    for (let i = 0; i < escaped.length; i++) bytes[i] = escaped.charCodeAt(i);
    return bytes;
};

const fnv1a64 = text => {
    let hash = 0xcbf29ce484222325n;
    const prime = 0x100000001b3n;
    const bytes = utf8Bytes(text);
    for (const byte of bytes) {
        hash ^= BigInt(byte);
        hash = (hash * prime) & 0xffffffffffffffffn;
    }
    return `fnv1a64-${hash.toString(16).padStart(16, '0')}`;
};

/**
 * Hash a pack's content.
 * @param {{pack: object, blocks: object, driver: ?string, targetDrivers: ?object}} content - what the hash covers
 * (the drivers `pack.targets` names, by file, only when there are any: the hash of a pack without is as it was)
 * @returns {Promise<string>} the hex digest
 */
const packHash = content => {
    const targetDrivers = content.targetDrivers && Object.keys(content.targetDrivers).length ?
        {targetDrivers: content.targetDrivers} : {};
    const text = canonicalJson(
        Object.assign({pack: content.pack, blocks: content.blocks, driver: content.driver || null}, targetDrivers));
    const subtle = typeof crypto !== 'undefined' && crypto.subtle;
    if (subtle && typeof subtle.digest === 'function') {
        return subtle.digest('SHA-256', utf8Bytes(text))
            .then(buffer => toHex(new Uint8Array(buffer)))
            .catch(() => fnv1a64(text));
    }
    return Promise.resolve(fnv1a64(text));
};

export {canonicalJson, packHash, fnv1a64};
