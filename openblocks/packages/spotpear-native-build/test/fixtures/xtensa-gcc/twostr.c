// Two objects whose string literals both sit at offset 0 of their own .rodata.str1.1: Xtensa
// literals reach them as .rodata.str1.1+0x0, so a GOT keyed by section name alone merges them.
#include "py/dynruntime.h"

size_t other_text(const char **text);

static mp_obj_t here(void) {
    return mp_obj_new_str("from twostr.c", 13);
}
static MP_DEFINE_CONST_FUN_OBJ_0(here_obj, here);

static mp_obj_t there(void) {
    const char *text;
    size_t n = other_text(&text);
    return mp_obj_new_str(text, n);
}
static MP_DEFINE_CONST_FUN_OBJ_0(there_obj, there);

mp_obj_t mpy_init(mp_obj_fun_bc_t *self, size_t n_args, size_t n_kw, mp_obj_t *args) {
    MP_DYNRUNTIME_INIT_ENTRY
    mp_store_global(MP_QSTR_here, MP_OBJ_FROM_PTR(&here_obj));
    mp_store_global(MP_QSTR_there, MP_OBJ_FROM_PTR(&there_obj));
    MP_DYNRUNTIME_INIT_EXIT
}
