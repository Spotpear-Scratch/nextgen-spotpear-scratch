# Fake of cmodules/spotpear_adpcm: the same IMA ADPCM block decoder in Python, plus an encoder the
# tests (and the device-link golden fixtures) use to build sound files.
import struct

INDEX_TABLE = (-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8)
STEP_TABLE = (
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
    50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307,
    337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066,
    2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899,
    15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767)


def _clamp(v):
    return 32767 if v > 32767 else (-32768 if v < -32768 else v)


def samples_per_block(block_align):
    if block_align < 4:
        raise ValueError("block_align must be at least 4")
    return (block_align - 4) * 2 + 1


def _gain(v, gain):
    return _clamp(v * gain // 100) if gain != 100 else v


def decode_block(src, dst, gain=100):
    gain = max(0, min(100, int(gain)))
    if len(src) < 4:
        raise ValueError("ADPCM block shorter than its header")
    samples = (len(src) - 4) * 2 + 1
    if len(dst) < samples * 2:
        raise ValueError("dst too small for the block")
    predictor = struct.unpack_from("<h", src, 0)[0]
    index = min(src[2], 88)
    struct.pack_into("<h", dst, 0, _gain(predictor, gain))
    pos = 2
    for i in range(4, len(src)):
        byte = src[i]
        for nibble in (byte & 0x0F, byte >> 4):
            step = STEP_TABLE[index]
            diff = step >> 3
            if nibble & 4:
                diff += step
            if nibble & 2:
                diff += step >> 1
            if nibble & 1:
                diff += step >> 2
            predictor = _clamp(predictor - diff if nibble & 8 else predictor + diff)
            index = max(0, min(88, index + INDEX_TABLE[nibble]))
            struct.pack_into("<h", dst, pos, _gain(predictor, gain))
            pos += 2
    return samples


def scale(buf, gain):
    gain = max(0, min(100, int(gain)))
    for i in range(0, len(buf) - 1, 2):
        v = struct.unpack_from("<h", buf, i)[0]
        struct.pack_into("<h", buf, i, _clamp(v * gain // 100))
    return buf


# ---- encoder (tests only; the editor has its own in TypeScript, both must agree) ----------------

def encode_block(samples, index=0):
    """One IMA ADPCM block from int16 samples (the first goes in the header); returns (bytes, index)."""
    predictor = _clamp(int(samples[0]))
    out = bytearray(struct.pack("<hBB", predictor, index, 0))
    nibbles = []
    for s in samples[1:]:
        step = STEP_TABLE[index]
        diff = int(s) - predictor
        nibble = 0
        if diff < 0:
            nibble = 8
            diff = -diff
        delta = step >> 3
        if diff >= step:
            nibble |= 4
            diff -= step
            delta += step
        if diff >= step >> 1:
            nibble |= 2
            diff -= step >> 1
            delta += step >> 1
        if diff >= step >> 2:
            nibble |= 1
            delta += step >> 2
        predictor = _clamp(predictor - delta if nibble & 8 else predictor + delta)
        index = max(0, min(88, index + INDEX_TABLE[nibble]))
        nibbles.append(nibble)
    if len(nibbles) % 2:
        nibbles.append(0)
    for i in range(0, len(nibbles), 2):
        out.append(nibbles[i] | (nibbles[i + 1] << 4))
    return bytes(out), index


def encode_wav(samples, rate, block_align=256):
    """A complete mono IMA ADPCM WAV (format 0x11) from int16 samples, padded to whole blocks."""
    per_block = samples_per_block(block_align)
    total = len(samples)
    blocks = []
    index = 0
    for start in range(0, total, per_block):
        chunk = list(samples[start:start + per_block])
        chunk += [chunk[-1] if chunk else 0] * (per_block - len(chunk))
        block, index = encode_block(chunk, index)
        blocks.append(block)
    data = b"".join(blocks)
    avg = rate * block_align // per_block
    fmt = struct.pack("<HHIIHHHH", 0x11, 1, rate, avg, block_align, 4, 2, per_block)
    fact = struct.pack("<I", total)
    body = b"WAVE" + b"fmt " + struct.pack("<I", len(fmt)) + fmt + b"fact" + struct.pack("<I", 4) + fact \
        + b"data" + struct.pack("<I", len(data)) + data
    return b"RIFF" + struct.pack("<I", len(body)) + body
