// SpotPear ESP32 firmware: the function table and the native .mpy relocations that use it (the same design as the
// SpotPear micro:bit firmware, tools/makecode-import/firmware/spotpear/spotpear_abi.h).
//
// A native module (a MakeCode extension's C++ built by @spotpear/native-build) never holds a firmware address. Each
// firmware symbol it uses is an entry of this table, found by its index: the table is append-only
// (function-table.txt next to this file), so a module keeps loading on every later firmware with the same ABI. The
// ESP32 boards have a table of their own ("SpotPear ESP ABI", in os.uname().machine), with the same entries on the
// three boards; a module is built per board for its architecture (rv32imc for the C3, xtensawin for the S3 boards).
//
// Relocation ops, read by mp_native_relocate (py/persistentcode.c, patch 0007) from a module's relocation stream,
// beyond MicroPython 1.29's ops 0-8 and 9+n (entry n of mp_fun_table):
//   op 125  uint abi    the ABI the module was built for; another ABI raises ImportError
//   op 126  uint index  add entry `index` of the table; an index past the end raises ImportError
// As in MicroPython, the byte is op << 1, plus 1 when a new location follows it.
#ifndef SPOTPEAR_ABI_H
#define SPOTPEAR_ABI_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "spotpear_table.h"

// "SPFT", in a little-endian word: tools find the table in an image by it.
#define SPOTPEAR_TABLE_MAGIC (0x54465053)

#define SPOTPEAR_RELOC_ABI (125)
#define SPOTPEAR_RELOC_ENTRY (126)

typedef struct _spotpear_table_t {
    uint32_t magic;
    uint16_t abi;
    uint16_t count;
    const void *const *entries;
} spotpear_table_t;

extern const spotpear_table_t spotpear_table;

// Handles a SpotPear op of the relocation stream. Returns true with the address to add in *dest, or false when the
// op adjusts nothing (the ABI check); raises ImportError on a bad op or value.
bool spotpear_native_reloc(unsigned int op, size_t arg, uintptr_t *dest);

// ports/esp32/main.c calls it at a soft reset (spotpear_codal.c).
void spotpear_codal_soft_reset(void);

#endif // SPOTPEAR_ABI_H
