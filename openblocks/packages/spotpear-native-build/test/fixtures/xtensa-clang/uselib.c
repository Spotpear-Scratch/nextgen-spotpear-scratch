// A native module that takes two functions from a static library (libtwo.a: lib_a.c, lib_b.c).
#include "py/dynruntime.h"

int lib_scale(int x);

static mp_obj_t scale(mp_obj_t x_in) {
    return mp_obj_new_int(lib_scale((mp_int_t)mp_obj_get_int(x_in)));
}
static MP_DEFINE_CONST_FUN_OBJ_1(scale_obj, scale);

mp_obj_t mpy_init(mp_obj_fun_bc_t *self, size_t n_args, size_t n_kw, mp_obj_t *args) {
    MP_DYNRUNTIME_INIT_ENTRY
    mp_store_global(MP_QSTR_scale, MP_OBJ_FROM_PTR(&scale_obj));
    MP_DYNRUNTIME_INIT_EXIT
}
