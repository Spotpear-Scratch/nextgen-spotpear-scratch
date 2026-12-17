// gc_collect for mpy-cross built with Emscripten.
//
// It never frees anything. A conservative collection scans the C stack, but in WebAssembly many
// pointers live in WebAssembly locals, which are not in linear memory, so a collection could free
// objects that are still in use. Each compile runs in a fresh instance whose heap is sized for the
// source (see src/index.ts), so running out of heap ends that compile with a MemoryError.

#include "py/gc.h"

void gc_collect(void) {
}
