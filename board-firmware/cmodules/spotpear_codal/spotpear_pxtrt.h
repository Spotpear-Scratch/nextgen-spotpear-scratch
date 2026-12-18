// SpotPear ESP32 firmware: MakeCode's runtime helpers for C++ extension modules, the C interface between their
// two halves (the micro:bit firmware's, tools/makecode-import/firmware/spotpear/spotpear_pxtrt.h, with timestamps on
// events and the CODAL-shaped runtime's fibers).
//
// pxt_esp.cpp (C++, compiled against MakeCode's own pxt.h) defines the MakeCode functions
// an extension calls (pxt::mkString, pxt::mkBuffer, pxt::registerWithDal, the runAction entry of
// pxt::bytecode, ...) and owns the layout of MakeCode's objects. spotpear_pxtmp.c (C, compiled
// against MicroPython) turns them into Python objects and back, keeps them alive for MicroPython's
// garbage collector, and runs Python callables for MakeCode's Actions through mp_sched_schedule.
//
// How MakeCode values map to Python:
//   number (tagged int or BoxedNumber)  <-> int or float
//   String (BoxedString, ASCII layout)   <-> str (copied; UTF-8 bytes)
//   Buffer (BoxedBuffer)                 <-> bytes, bytearray or memoryview in, bytearray out
//                                            (copied; a bytearray argument gets the changes back)
//   Action                               <-> any Python callable (the object itself)
//   RefCollection (a TypeScript array)    <-> list (a tuple in too; each item converted; a list argument gets the
//                                            changes back)
//   true/false, undefined/null           <-> True/False, None
#ifndef SPOTPEAR_PXTRT_H
#define SPOTPEAR_PXTRT_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// What a MakeCode value (TValue) is, for spotpear_pxt_kind.
enum {
    SPOTPEAR_PXT_UNDEFINED, // undefined or null
    SPOTPEAR_PXT_FALSE,
    SPOTPEAR_PXT_TRUE,
    SPOTPEAR_PXT_INT,       // *num holds it
    SPOTPEAR_PXT_NUMBER,    // a boxed number; *num holds it
    SPOTPEAR_PXT_STRING,    // *data, *len
    SPOTPEAR_PXT_BUFFER,    // *data, *len
    SPOTPEAR_PXT_OTHER,     // not a MakeCode object: a Python object (an Action, for one)
    SPOTPEAR_PXT_ARRAY,     // a RefCollection: *data its TValue items, *len how many
};

// What a Python argument is turned into, for spotpear_pxt_from_mp (the generated glue's types).
enum {
    SPOTPEAR_ARG_ANY,       // TValue
    SPOTPEAR_ARG_STRING,    // String
    SPOTPEAR_ARG_BUFFER,    // Buffer
    SPOTPEAR_ARG_ACTION,    // Action
    SPOTPEAR_ARG_NUMBER,    // TNumber
};

// pxt_esp.cpp
int spotpear_pxt_kind(void *v, const void **data, size_t *len, double *num);
void *spotpear_pxt_new_string(const char *data, size_t len);
void *spotpear_pxt_new_buffer(const void *data, size_t len);
void *spotpear_pxt_new_number(double num);
void *spotpear_pxt_new_bool(int b);
void *spotpear_pxt_new_array(void);
void spotpear_pxt_array_push(void *array, void *value);
void spotpear_pxt_set_last_event(int source, int value, uint64_t timestamp);
void spotpear_pxt_boot(void);
void spotpear_pxt_soft_reset(void); // MakeCode's state in the firmware back to its start (SPI's pins)

// spotpear_pxtmp.c
void *spotpear_mp_alloc(size_t size);
void *spotpear_pxt_run_action(void *action, void *a0, void *a1, void *a2, int direct);
void spotpear_pxt_bind(int source, int value, void *action);
void spotpear_pxt_event(int source, int value, uint64_t timestamp);
void spotpear_pxt_keep(void *ptr, int keep);
double spotpear_mp_to_double(void *obj);
int spotpear_mp_is_callable(void *obj);
void *spotpear_pxt_to_string(void *v);
void spotpear_pxt_deinit(void);
// The generated glue's conversions (function table entries).
void *spotpear_pxt_to_mp(void *v);
void *spotpear_pxt_from_mp(void *obj, int kind);
void spotpear_pxt_buffer_back(void *obj, void *buffer);
void *spotpear_pxt_array_from_mp(void *obj);
void spotpear_pxt_array_back(void *obj, void *array);

#ifdef __cplusplus
}
#endif

#endif // SPOTPEAR_PXTRT_H
