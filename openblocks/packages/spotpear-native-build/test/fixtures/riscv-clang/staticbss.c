// A static variable in .bss: RISC-V code reaches it by its own address, which a .mpy cannot relocate.
#include "py/dynruntime.h"

static int n;

static mp_obj_t bump(void) {
    return mp_obj_new_int(++n);
}
static MP_DEFINE_CONST_FUN_OBJ_0(bump_obj, bump);

mp_obj_t mpy_init(mp_obj_fun_bc_t *self, size_t n_args, size_t n_kw, mp_obj_t *args) {
    MP_DYNRUNTIME_INIT_ENTRY
    mp_store_global(MP_QSTR_bump, MP_OBJ_FROM_PTR(&bump_obj));
    MP_DYNRUNTIME_INIT_EXIT
}
