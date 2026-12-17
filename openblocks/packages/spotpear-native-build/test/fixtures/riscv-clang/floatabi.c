// A float through the firmware: mp_obj_get_float and mp_obj_new_float take and give it in a0 under
// -mabi=ilp32 and in fa0 under ilp32f (the ESP32-P4's firmware).
#include "py/dynruntime.h"

static mp_obj_t half(mp_obj_t x) {
    return mp_obj_new_float(mp_obj_get_float(x) * 0.5f);
}
static MP_DEFINE_CONST_FUN_OBJ_1(half_obj, half);

mp_obj_t mpy_init(mp_obj_fun_bc_t *self, size_t n_args, size_t n_kw, mp_obj_t *args) {
    MP_DYNRUNTIME_INIT_ENTRY
    mp_store_global(MP_QSTR_half, MP_OBJ_FROM_PTR(&half_obj));
    MP_DYNRUNTIME_INIT_EXIT
}
