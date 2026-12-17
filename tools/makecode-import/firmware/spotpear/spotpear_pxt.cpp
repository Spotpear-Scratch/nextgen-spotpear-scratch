// SpotPear micro:bit firmware: the MakeCode runtime functions (namespace pxt and a few others)
// that the surveyed extensions call, so they can be entries of the function table. Compiled
// against MakeCode's own pxt.h, so the names, types and object layouts are MakeCode's.
//
// pxt::getPin, sleep_ms, sleep_us and current_time_ms are copied from microsoft/pxt-microbit
// libs/core/pins.cpp and codal.cpp (MIT, Copyright (c) Microsoft Corporation). The rest is
// SpotPear's: MakeCode's objects (strings, buffers, boxed numbers) live on MicroPython's heap,
// and an Action is a Python callable, run through spotpear_pxtmp.c (spotpear_pxtrt.h).
//
// SPDX-License-Identifier: MIT
// MakeCode objects derive from RefObject; their layouts are fixed by MakeCode and checked below.
#pragma GCC diagnostic ignored "-Winvalid-offsetof"

#include "pxt.h"
#include "neopixel.h"
#include "spotpear_pxtrt.h"

// The firmware's MicroBit. MakeCode's pxt.h names it pxt::uBit, an alias in the function table.
extern MicroBit uBit;

// The fiber MicroPython runs in: an Action is called there at once, from anywhere else later.
static codal::Fiber *spotpear_mp_fiber;

// MakeCode's object layouts, which spotpear_pxtmp.c reads through spotpear_pxt_kind only, and
// which extensions compiled against the same pxt.h read inline.
static_assert(offsetof(BoxedString, ascii.data) == 6, "BoxedString layout");
static_assert(offsetof(BoxedBuffer, data) == 8, "BoxedBuffer layout");
static_assert(sizeof(BoxedNumber) == 12, "BoxedNumber layout");

static TValue spotpear_run_action3(Action a, TValue a0, TValue a1, TValue a2);

namespace pxt {

MicroBitPin *getPin(int id) {
    switch (id) {
        case MICROBIT_ID_IO_P0: return &::uBit.io.P0;
        case MICROBIT_ID_IO_P1: return &::uBit.io.P1;
        case MICROBIT_ID_IO_P2: return &::uBit.io.P2;
        case MICROBIT_ID_IO_P3: return &::uBit.io.P3;
        case MICROBIT_ID_IO_P4: return &::uBit.io.P4;
        case MICROBIT_ID_IO_P5: return &::uBit.io.P5;
        case MICROBIT_ID_IO_P6: return &::uBit.io.P6;
        case MICROBIT_ID_IO_P7: return &::uBit.io.P7;
        case MICROBIT_ID_IO_P8: return &::uBit.io.P8;
        case MICROBIT_ID_IO_P9: return &::uBit.io.P9;
        case MICROBIT_ID_IO_P10: return &::uBit.io.P10;
        case MICROBIT_ID_IO_P11: return &::uBit.io.P11;
        case MICROBIT_ID_IO_P12: return &::uBit.io.P12;
        case MICROBIT_ID_IO_P13: return &::uBit.io.P13;
        case MICROBIT_ID_IO_P14: return &::uBit.io.P14;
        case MICROBIT_ID_IO_P15: return &::uBit.io.P15;
        case MICROBIT_ID_IO_P16: return &::uBit.io.P16;
        case MICROBIT_ID_IO_P19: return &::uBit.io.P19;
        case MICROBIT_ID_IO_P20: return &::uBit.io.P20;
        case 1001: return &::uBit.io.usbTx;
        case 1002: return &::uBit.io.usbRx;
        default: return NULL;
    }
}

void sleep_ms(unsigned ms) {
    fiber_sleep(ms);
}

void sleep_us(uint64_t us) {
    target_wait_us(us);
}

int current_time_ms() {
    return system_timer_current_time();
}

// The vtables that mark MakeCode's built-in objects; methods are not used (no UTF-8 strings).
const VTable string_inline_ascii_vt = {0, ValType::String, VTABLE_MAGIC, 0, BuiltInType::BoxedString, 0, 0, {0}};
const VTable buffer_vt = {0, ValType::Object, VTABLE_MAGIC, 0, BuiltInType::BoxedBuffer, 0, 0, {0}};
const VTable number_vt = {0, ValType::Number, VTABLE_MAGIC, 0, BuiltInType::BoxedNumber, 0, 0, {0}};

// runAction0..3 call entry 12 of the table bytecode points at; nothing else of it is used.
static const uintptr_t spotpear_bytecode[13] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
                                                (uintptr_t)&spotpear_run_action3};
uint16_t *bytecode = (uint16_t *)spotpear_bytecode;

MicroBitEvent lastEvent;

void *gcAllocate(int numbytes) {
    return spotpear_mp_alloc(numbytes);
}

void *gcAllocateArray(int numbytes) {
    return spotpear_mp_alloc(numbytes);
}

String mkStringCore(const char *data, int len) {
    if (len < 0)
        len = data ? strlen(data) : 0;
    if (len > 0xffff)
        len = 0xffff;
    BoxedString *r = (BoxedString *)gcAllocate(offsetof(BoxedString, ascii.data) + len + 1);
    new (r) BoxedString(&string_inline_ascii_vt);
    r->ascii.length = len;
    if (data)
        memcpy(r->ascii.data, data, len);
    r->ascii.data[len] = 0;
    return r;
}

String mkString(const char *data, int len) {
    return mkStringCore(data, len);
}

Buffer mkBuffer(const void *data, int len) {
    if (len < 0)
        len = 0;
    BoxedBuffer *r = (BoxedBuffer *)gcAllocate(sizeof(BoxedBuffer) + len);
    new (r) BoxedBuffer();
    r->length = len;
    if (data)
        memcpy(r->data, data, len);
    else
        memset(r->data, 0, len);
    return r;
}

TNumber fromDouble(NUMBER r) {
    if (r >= -1073741824.0 && r <= 1073741823.0 && r == (double)(int)r && !(r == 0 && signbit(r)))
        return TAG_NUMBER((int)r);
    BoxedNumber *p = (BoxedNumber *)gcAllocate(sizeof(BoxedNumber));
    new (p) BoxedNumber();
    p->num = r;
    return (TNumber)p;
}

TNumber fromFloat(float r) {
    return fromDouble(r);
}

TNumber fromInt(int v) {
    if (canBeTagged(v))
        return TAG_NUMBER(v);
    return fromDouble(v);
}

TNumber fromUInt(unsigned v) {
    if (v <= 0x3fffffff)
        return TAG_NUMBER(v);
    return fromDouble(v);
}

TValue fromBool(bool v) {
    return v ? TAG_TRUE : TAG_FALSE;
}

static bool isMakeCode(TValue v, const VTable *vt) {
    return isPointer(v) && ((RefObject *)v)->vtable == vt;
}

NUMBER toDouble(TNumber v) {
    if (isInt(v))
        return numValue(v);
    if (v == TAG_TRUE)
        return 1;
    if (v == TAG_FALSE || v == TAG_NULL)
        return 0;
    if (v == TAG_UNDEFINED)
        return NAN;
    if (isMakeCode(v, &number_vt))
        return ((BoxedNumber *)v)->num;
    if (isPointer(v) && !isMakeCode(v, &string_inline_ascii_vt) && !isMakeCode(v, &buffer_vt))
        return spotpear_mp_to_double(v);
    return NAN;
}

float toFloat(TNumber v) {
    return (float)toDouble(v);
}

int toInt(TNumber v) {
    if (isInt(v))
        return numValue(v);
    NUMBER d = toDouble(v);
    if (isnan(d) || isinf(d))
        return 0;
    if (d >= -2147483648.0 && d <= 2147483647.0)
        return (int)d;
    return (int)(uint32_t)(int64_t)fmod(d, 4294967296.0);
}

unsigned toUInt(TNumber v) {
    return (unsigned)toInt(v);
}

ValType valType(TValue v) {
    if (isInt(v) || isMakeCode(v, &number_vt))
        return ValType::Number;
    if (v == TAG_TRUE || v == TAG_FALSE)
        return ValType::Boolean;
    if (v == TAG_UNDEFINED)
        return ValType::Undefined;
    if (isMakeCode(v, &string_inline_ascii_vt))
        return ValType::String;
    if (isPointer(v) && !isMakeCode(v, &buffer_vt) && spotpear_mp_is_callable(v))
        return ValType::Function;
    return ValType::Object;
}

void registerGCPtr(TValue ptr) {
    spotpear_pxt_keep(ptr, 1);
}

void unregisterGCPtr(TValue ptr) {
    spotpear_pxt_keep(ptr, 0);
}

int getConfig(int key, int defl) {
    (void)key;
    return defl;
}

static void spotpear_dal_event(MicroBitEvent e) {
    spotpear_pxt_event(e.source, e.value);
}

// As in MakeCode, one Action per (id, event): a new one replaces the old. The listener only
// queues the call, so it is registered as immediate and may run in an interrupt.
void registerWithDal(int id, int event, Action a, int flags) {
    (void)flags;
    spotpear_pxt_bind(id, event, a);
    ::uBit.messageBus.listen(id, event, spotpear_dal_event, MESSAGE_BUS_LISTENER_IMMEDIATE);
}

} // namespace pxt

namespace numops {
String toString(TValue v) {
    return (String)spotpear_pxt_to_string(v);
}
} // namespace numops

namespace pins {
Buffer createBuffer(int size) {
    return mkBuffer(NULL, size);
}
} // namespace pins

namespace light {
void sendWS2812Buffer(Buffer buf, int pin) {
    MicroBitPin *p = getPin(pin);
    if (p && buf)
        neopixel_send_buffer(*p, buf->data, buf->length);
}
} // namespace light

extern "C" void *app_alloc(int numbytes) {
    return spotpear_mp_alloc(numbytes);
}

static TValue spotpear_run_action3(Action a, TValue a0, TValue a1, TValue a2) {
    bool direct = __get_IPSR() == 0 && codal::currentFiber == spotpear_mp_fiber;
    return (TValue)spotpear_pxt_run_action(a, a0, a1, a2, direct);
}

extern "C" {

int spotpear_pxt_kind(void *p, const void **data, size_t *len, double *num) {
    TValue v = (TValue)p;
    if (v == TAG_UNDEFINED || v == TAG_NULL)
        return SPOTPEAR_PXT_UNDEFINED;
    if (v == TAG_FALSE)
        return SPOTPEAR_PXT_FALSE;
    if (v == TAG_TRUE)
        return SPOTPEAR_PXT_TRUE;
    if (isInt(v)) {
        *num = numValue(v);
        return SPOTPEAR_PXT_INT;
    }
    if (isMakeCode(v, &number_vt)) {
        *num = ((BoxedNumber *)v)->num;
        return SPOTPEAR_PXT_NUMBER;
    }
    if (isMakeCode(v, &string_inline_ascii_vt)) {
        *data = ((BoxedString *)v)->ascii.data;
        *len = ((BoxedString *)v)->ascii.length;
        return SPOTPEAR_PXT_STRING;
    }
    if (isMakeCode(v, &buffer_vt)) {
        *data = ((BoxedBuffer *)v)->data;
        *len = ((BoxedBuffer *)v)->length;
        return SPOTPEAR_PXT_BUFFER;
    }
    return SPOTPEAR_PXT_OTHER;
}

void *spotpear_pxt_new_string(const char *data, size_t len) {
    return mkStringCore(data, (int)len);
}

void *spotpear_pxt_new_buffer(const void *data, size_t len) {
    return mkBuffer(data, (int)len);
}

void *spotpear_pxt_new_number(double num) {
    return fromDouble(num);
}

void *spotpear_pxt_new_bool(int b) {
    return fromBool(b);
}

void spotpear_pxt_set_last_event(int source, int value) {
    lastEvent = MicroBitEvent(source, value, CREATE_ONLY);
}

void spotpear_pxt_boot(void) {
    spotpear_mp_fiber = codal::currentFiber;
}

} // extern "C"
