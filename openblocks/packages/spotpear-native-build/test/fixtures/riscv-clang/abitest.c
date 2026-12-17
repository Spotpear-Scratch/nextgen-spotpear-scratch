// ABI checks for native modules: floats across the firmware boundary, 64-bit maths (from a library),
// a jump table, varargs, bss, function pointers and deep calls. (mp_obj_get_int is unsigned in
// dynruntime.h: cast it.)
#include "py/dynruntime.h"

int abitest_counter; // .bss (not static: on RISC-V code reaches static .bss by its own address, which a .mpy cannot)

static mp_obj_t fmul(mp_obj_t a_in, mp_obj_t b_in) {
    float a = mp_obj_get_float(a_in);
    float b = mp_obj_get_float(b_in);
    return mp_obj_new_float(a * b + 0.5f);
}
static MP_DEFINE_CONST_FUN_OBJ_2(fmul_obj, fmul);

static mp_obj_t div64(mp_obj_t a_in, mp_obj_t b_in) {
    long long a = (long long)(mp_int_t)mp_obj_get_int(a_in) * 1000000007LL;
    long long b = (mp_int_t)mp_obj_get_int(b_in);
    long long q = a / b;
    return mp_obj_new_int((mp_int_t)(q % 1000003));
}
static MP_DEFINE_CONST_FUN_OBJ_2(div64_obj, div64);

static __attribute__((noinline)) int pick(int x) {
    switch (x) {
        case 0: return 11;
        case 1: return 23;
        case 2: return 37;
        case 3: return 41;
        case 4: return 59;
        case 5: return 67;
        case 6: return 73;
        case 7: return 89;
        default: return -1;
    }
}
static mp_obj_t sw(mp_obj_t x_in) {
    return mp_obj_new_int(pick((mp_int_t)mp_obj_get_int(x_in)));
}
static MP_DEFINE_CONST_FUN_OBJ_1(sw_obj, sw);

static int twice(int x) { return 2 * x; }
static int square(int x) { return x * x; }
static int (*const ops[])(int) = { twice, square };

static mp_obj_t apply(mp_obj_t i_in, mp_obj_t x_in) {
    abitest_counter++;
    return mp_obj_new_int(ops[(mp_int_t)mp_obj_get_int(i_in) & 1]((mp_int_t)mp_obj_get_int(x_in)));
}
static MP_DEFINE_CONST_FUN_OBJ_2(apply_obj, apply);

static __attribute__((noinline)) int deep(int n, int a, int b, int c, int d, int e, int f, int g) {
    if (n == 0) return a + b + c + d + e + f + g;
    return deep(n - 1, b, c, d, e, f, g, a + 1) + 1;
}
static mp_obj_t deep_fn(mp_obj_t n_in) {
    return mp_obj_new_int(deep((mp_int_t)mp_obj_get_int(n_in), 1, 2, 3, 4, 5, 6, 7));
}
static MP_DEFINE_CONST_FUN_OBJ_1(deep_obj, deep_fn);

static mp_obj_t report(void) {
    mp_printf(&mp_plat_print, "counter=%d name=%s hex=%x\n", abitest_counter, "abitest", 0xbeef);
    return mp_obj_new_int(abitest_counter);
}
static MP_DEFINE_CONST_FUN_OBJ_0(report_obj, report);

static mp_obj_t fail(mp_obj_t x_in) {
    if ((mp_int_t)mp_obj_get_int(x_in) < 0) mp_raise_ValueError(MP_ERROR_TEXT("negative"));
    return x_in;
}
static MP_DEFINE_CONST_FUN_OBJ_1(fail_obj, fail);

mp_obj_t mpy_init(mp_obj_fun_bc_t *self, size_t n_args, size_t n_kw, mp_obj_t *args) {
    MP_DYNRUNTIME_INIT_ENTRY
    mp_store_global(MP_QSTR_fmul, MP_OBJ_FROM_PTR(&fmul_obj));
    mp_store_global(MP_QSTR_div64, MP_OBJ_FROM_PTR(&div64_obj));
    mp_store_global(MP_QSTR_sw, MP_OBJ_FROM_PTR(&sw_obj));
    mp_store_global(MP_QSTR_apply, MP_OBJ_FROM_PTR(&apply_obj));
    mp_store_global(MP_QSTR_deep, MP_OBJ_FROM_PTR(&deep_obj));
    mp_store_global(MP_QSTR_report, MP_OBJ_FROM_PTR(&report_obj));
    mp_store_global(MP_QSTR_fail, MP_OBJ_FROM_PTR(&fail_obj));
    MP_DYNRUNTIME_INIT_EXIT
}
