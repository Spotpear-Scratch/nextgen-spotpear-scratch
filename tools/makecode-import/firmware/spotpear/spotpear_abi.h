// SpotPear micro:bit firmware: the function table and the native .mpy relocations that use it.
//
// A native module (a MakeCode extension's C++ built by @spotpear/native-build) never holds a
// firmware address. Each firmware symbol it uses is an entry of this table, found by its index:
// the table is append-only (tools/makecode-import/firmware/function-table.txt), so a module keeps
// loading on every later firmware with the same ABI.
//
// Relocation ops, read by mp_native_relocate (py/persistentcode.c) from a module's relocation
// stream, beyond MicroPython 1.18's ops 0-6 and 7+n (entry n of mp_fun_table, 81 entries):
//   op 125  uint abi    the ABI the module was built for; another ABI raises ImportError
//   op 126  uint index  add entry `index` of the table; an index past the end raises ImportError
// As in MicroPython, the byte is op << 1, plus 1 when a new location follows it.
#ifndef SPOTPEAR_ABI_H
#define SPOTPEAR_ABI_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "spotpear_table.h"

// "SPFT", in a little-endian word: tools find the table in a hex by it.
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

// Handles a SpotPear op of the relocation stream. Returns true with the address to add in *dest,
// or false when the op adjusts nothing (the ABI check); raises ImportError on a bad op or value.
bool spotpear_native_reloc(unsigned int op, size_t arg, uintptr_t *dest);

#endif // SPOTPEAR_ABI_H
