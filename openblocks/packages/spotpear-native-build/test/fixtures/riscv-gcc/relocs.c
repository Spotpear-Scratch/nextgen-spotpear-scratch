// Relocation checks for native modules: memset/memcpy/memmove (mp_fun_table stubs), a dense switch
// (a jump table), tables of pointers to functions and strings, a global reached through the GOT,
// static data and loops.
#include "py/dynruntime.h"

int relocs_total; // .bss, global: through the GOT
int relocs_calls; // .bss, global too (static .bss is out of reach on RISC-V)

static int add1(int x) { return x + 1; }
static int twice(int x) { return 2 * x; }
static int square(int x) { return x * x; }
static int (*const ops[])(int) = { add1, twice, square };
static const char *const names[] = { "add1", "twice", "square" };
static const size_t lens[] = { 4, 5, 6 };
static const int primes[] = { 2, 3, 5, 7, 11, 13, 17, 19 };

static int pick(int k, int x) {
    switch (k) {
        case 0: return x + 100;
        case 1: return x * 3;
        case 2: return x - 7;
        case 3: return x ^ 0x55;
        case 4: return x << 2;
        case 5: return x / 3;
        case 6: return -x;
        case 7: return x % 10;
        default: return 0;
    }
}

static mp_obj_t sw(mp_obj_t k_in, mp_obj_t x_in) {
    relocs_calls++;
    return mp_obj_new_int(pick((mp_int_t)mp_obj_get_int(k_in), (mp_int_t)mp_obj_get_int(x_in)));
}
static MP_DEFINE_CONST_FUN_OBJ_2(sw_obj, sw);

static mp_obj_t op(mp_obj_t i_in, mp_obj_t x_in) {
    mp_int_t i = (mp_int_t)mp_obj_get_int(i_in) % 3;
    relocs_calls++;
    mp_obj_t t[2] = { mp_obj_new_str(names[i], lens[i]), mp_obj_new_int(ops[i]((mp_int_t)mp_obj_get_int(x_in))) };
    return mp_obj_new_tuple(2, t);
}
static MP_DEFINE_CONST_FUN_OBJ_2(op_obj, op);

static mp_obj_t mem(mp_obj_t n_in) {
    mp_int_t n = (mp_int_t)mp_obj_get_int(n_in);
    uint8_t buf[64];
    uint8_t out[64];
    if (n > 64) n = 64;
    memset(buf, 0xa5, sizeof(buf));
    for (mp_int_t i = 0; i < n; i++) buf[i] = (uint8_t)(i * 7);
    memcpy(out, buf, sizeof(out));
    memmove(out + 1, out, 32);
    relocs_calls++;
    return mp_obj_new_bytes(out, 40);
}
static MP_DEFINE_CONST_FUN_OBJ_1(mem_obj, mem);

static mp_obj_t sum(void) {
    int s = 0;
    for (size_t i = 0; i < sizeof(primes) / sizeof(primes[0]); i++) s += primes[i];
    relocs_total += s;
    relocs_calls++;
    mp_obj_t t[2] = { mp_obj_new_int(relocs_total), mp_obj_new_int(relocs_calls) };
    return mp_obj_new_tuple(2, t);
}
static MP_DEFINE_CONST_FUN_OBJ_0(sum_obj, sum);

mp_obj_t mpy_init(mp_obj_fun_bc_t *self, size_t n_args, size_t n_kw, mp_obj_t *args) {
    MP_DYNRUNTIME_INIT_ENTRY
    mp_store_global(MP_QSTR_sw, MP_OBJ_FROM_PTR(&sw_obj));
    mp_store_global(MP_QSTR_op, MP_OBJ_FROM_PTR(&op_obj));
    mp_store_global(MP_QSTR_mem, MP_OBJ_FROM_PTR(&mem_obj));
    mp_store_global(MP_QSTR_sum, MP_OBJ_FROM_PTR(&sum_obj));
    MP_DYNRUNTIME_INIT_EXIT
}
