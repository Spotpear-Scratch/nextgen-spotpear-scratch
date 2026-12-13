// spotpear_stdin: what the LVGL Ctrl-C guard needs from the port's stdin ring buffer
// (modules-common/spotpear_draw.py, docs/design-board-recovery.md). While an LVGL timer pass runs
// with micropython.kbd_intr(-1), a Ctrl-C from the editor is stored as a plain 0x03 byte instead of
// raising KeyboardInterrupt. pending_ctrl_c() removes those bytes and reports how many there were,
// leaving every other byte (the REPL's or the program's input) untouched -- draining stdin from
// Python to look for them ate the raw-REPL traffic whenever a program had ended and the board sat
// at the prompt with the display loop running.
#include "py/runtime.h"
#include "py/ringbuf.h"
#include "py/mphal.h"
#include "mphalport.h"
#include "shared/runtime/interrupt_char.h"

static mp_obj_t spotpear_stdin_pending_ctrl_c(void) {
    ringbuf_t *rb = &stdin_ringbuf;
    int found = 0;
    mp_uint_t state = MICROPY_BEGIN_ATOMIC_SECTION();
    size_t n = ringbuf_avail(rb);
    for (size_t i = 0; i < n; i++) {
        int c = ringbuf_get(rb);
        if (c == 0x03) {
            found++;
        } else if (c >= 0) {
            ringbuf_put(rb, (uint8_t)c);
        }
    }
    MICROPY_END_ATOMIC_SECTION(state);
    return MP_OBJ_NEW_SMALL_INT(found);
}
static MP_DEFINE_CONST_FUN_OBJ_0(spotpear_stdin_pending_ctrl_c_obj, spotpear_stdin_pending_ctrl_c);

static mp_obj_t spotpear_stdin_available(void) {
    return MP_OBJ_NEW_SMALL_INT(ringbuf_avail(&stdin_ringbuf));
}
static MP_DEFINE_CONST_FUN_OBJ_0(spotpear_stdin_available_obj, spotpear_stdin_available);

// The interrupt character in force: 3 while a program runs, -1 while the friendly REPL reads a line
// (readline handles Ctrl-C itself). The guard restores this value after a pass; restoring 3 at the
// prompt made the next Ctrl-C raise inside readline, where nothing catches it ("NLR jump failed",
// reboot).
static mp_obj_t spotpear_stdin_interrupt_char(void) {
    return MP_OBJ_NEW_SMALL_INT(mp_interrupt_char);
}
static MP_DEFINE_CONST_FUN_OBJ_0(spotpear_stdin_interrupt_char_obj, spotpear_stdin_interrupt_char);

static const mp_rom_map_elem_t spotpear_stdin_module_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR_spotpear_stdin) },
    { MP_ROM_QSTR(MP_QSTR_pending_ctrl_c), MP_ROM_PTR(&spotpear_stdin_pending_ctrl_c_obj) },
    { MP_ROM_QSTR(MP_QSTR_available), MP_ROM_PTR(&spotpear_stdin_available_obj) },
    { MP_ROM_QSTR(MP_QSTR_interrupt_char), MP_ROM_PTR(&spotpear_stdin_interrupt_char_obj) },
};
static MP_DEFINE_CONST_DICT(spotpear_stdin_module_globals, spotpear_stdin_module_globals_table);

const mp_obj_module_t spotpear_stdin_user_cmodule = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&spotpear_stdin_module_globals,
};
MP_REGISTER_MODULE(MP_QSTR_spotpear_stdin, spotpear_stdin_user_cmodule);
