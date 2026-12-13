// spotpear_adpcm: IMA ADPCM (WAV format tag 0x11) block decoder for the boards' sound files
// (docs/design-engines-and-packs.md decisions 10 and 16). The editor encodes every project sound as
// mono IMA ADPCM with 256-byte blocks (505 samples each); a block is self-contained (a 4-byte
// header carries the first sample and the step index), so the player decodes whole blocks into
// a static buffer and needs no state between them.
//
//   decode_block(src, dst, gain=100) -> int   samples written to dst (int16 little-endian);
//                                              dst must hold samples_per_block(len(src)) * 2 bytes
//   samples_per_block(block_align) -> int      (block_align - 4) * 2 + 1
//   scale(buf, gain) -> buf                    in-place linear gain 0..100 of 16-bit PCM
#include "py/runtime.h"

static const int8_t INDEX_TABLE[16] = { -1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8 };
static const int16_t STEP_TABLE[89] = {
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
    50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307,
    337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066,
    2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899,
    15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767
};

static inline int16_t clamp16(int32_t v) {
    return v > 32767 ? 32767 : (v < -32768 ? -32768 : (int16_t)v);
}

static inline void put16(uint8_t *dst, int16_t v) {
    dst[0] = (uint8_t)(v & 0xFF);
    dst[1] = (uint8_t)((v >> 8) & 0xFF);
}

static mp_obj_t spotpear_adpcm_samples_per_block(mp_obj_t block_align) {
    int n = mp_obj_get_int(block_align);
    if (n < 4) {
        mp_raise_ValueError(MP_ERROR_TEXT("block_align must be at least 4"));
    }
    return MP_OBJ_NEW_SMALL_INT((n - 4) * 2 + 1);
}
static MP_DEFINE_CONST_FUN_OBJ_1(spotpear_adpcm_samples_per_block_obj, spotpear_adpcm_samples_per_block);

static mp_obj_t spotpear_adpcm_decode_block(size_t n_args, const mp_obj_t *args) {
    mp_buffer_info_t src, dst;
    mp_get_buffer_raise(args[0], &src, MP_BUFFER_READ);
    mp_get_buffer_raise(args[1], &dst, MP_BUFFER_WRITE);
    int gain = n_args > 2 ? mp_obj_get_int(args[2]) : 100;
    gain = gain < 0 ? 0 : (gain > 100 ? 100 : gain);
    if (src.len < 4) {
        mp_raise_ValueError(MP_ERROR_TEXT("ADPCM block shorter than its header"));
    }
    size_t samples = (src.len - 4) * 2 + 1;
    if (dst.len < samples * 2) {
        mp_raise_ValueError(MP_ERROR_TEXT("dst too small for the block"));
    }
    const uint8_t *in = (const uint8_t *)src.buf;
    uint8_t *out = (uint8_t *)dst.buf;
    int32_t predictor = (int16_t)(in[0] | (in[1] << 8));
    int index = in[2];
    if (index > 88) {
        index = 88;
    }
    put16(out, clamp16(predictor * gain / 100));
    out += 2;
    for (size_t i = 4; i < src.len; i++) {
        uint8_t byte = in[i];
        for (int half = 0; half < 2; half++) {
            int nibble = half ? (byte >> 4) : (byte & 0x0F);
            int step = STEP_TABLE[index];
            int diff = step >> 3;
            if (nibble & 4) diff += step;
            if (nibble & 2) diff += step >> 1;
            if (nibble & 1) diff += step >> 2;
            if (nibble & 8) predictor -= diff; else predictor += diff;
            predictor = clamp16(predictor);
            index += INDEX_TABLE[nibble];
            if (index < 0) index = 0;
            if (index > 88) index = 88;
            put16(out, clamp16(predictor * gain / 100));
            out += 2;
        }
    }
    return MP_OBJ_NEW_SMALL_INT(samples);
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(spotpear_adpcm_decode_block_obj, 2, 3, spotpear_adpcm_decode_block);

static mp_obj_t spotpear_adpcm_scale(mp_obj_t buf_in, mp_obj_t gain_in) {
    mp_buffer_info_t buf;
    mp_get_buffer_raise(buf_in, &buf, MP_BUFFER_RW);
    int gain = mp_obj_get_int(gain_in);
    gain = gain < 0 ? 0 : (gain > 100 ? 100 : gain);
    uint8_t *p = (uint8_t *)buf.buf;
    for (size_t i = 0; i + 1 < buf.len; i += 2) {
        int16_t v = (int16_t)(p[i] | (p[i + 1] << 8));
        put16(p + i, clamp16((int32_t)v * gain / 100));
    }
    return buf_in;
}
static MP_DEFINE_CONST_FUN_OBJ_2(spotpear_adpcm_scale_obj, spotpear_adpcm_scale);

static const mp_rom_map_elem_t spotpear_adpcm_module_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR_spotpear_adpcm) },
    { MP_ROM_QSTR(MP_QSTR_decode_block), MP_ROM_PTR(&spotpear_adpcm_decode_block_obj) },
    { MP_ROM_QSTR(MP_QSTR_samples_per_block), MP_ROM_PTR(&spotpear_adpcm_samples_per_block_obj) },
    { MP_ROM_QSTR(MP_QSTR_scale), MP_ROM_PTR(&spotpear_adpcm_scale_obj) },
};
static MP_DEFINE_CONST_DICT(spotpear_adpcm_module_globals, spotpear_adpcm_module_globals_table);

const mp_obj_module_t spotpear_adpcm_user_cmodule = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&spotpear_adpcm_module_globals,
};
MP_REGISTER_MODULE(MP_QSTR_spotpear_adpcm, spotpear_adpcm_user_cmodule);
