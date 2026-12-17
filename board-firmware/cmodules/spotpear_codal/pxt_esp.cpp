// SpotPear ESP32 firmware: the MakeCode runtime functions (namespace pxt and a few others) that the surveyed
// extensions call, so they can be entries of the function table, and the MicroBit object `uBit` of the CODAL-shaped
// runtime (include/MicroBit.h). Compiled against MakeCode's own pxt.h, so the names, types and object layouts are
// MakeCode's. Ported from the SpotPear micro:bit firmware (tools/makecode-import/firmware/spotpear/spotpear_pxt.cpp).
//
// pxt::getPin, sleep_ms, sleep_us and current_time_ms follow microsoft/pxt-microbit libs/core/pins.cpp and codal.cpp
// (MIT, Copyright (c) Microsoft Corporation). The rest is SpotPear's: MakeCode's objects (strings, buffers, boxed
// numbers) live on MicroPython's heap, and an Action is a Python callable, run through spotpear_pxtmp.c
// (spotpear_pxtrt.h).
//
// SPDX-License-Identifier: MIT
// MakeCode objects derive from RefObject; their layouts are fixed by MakeCode and checked below.
#pragma GCC diagnostic ignored "-Winvalid-offsetof"

#include "pxt.h"
#include "spotpear_pxtrt.h"

// The board as a micro:bit (pxt.h declares it): its members hold no state but the pins' numbers.
namespace pxt {
MicroBit uBit;
}

// MakeCode's object layouts, which spotpear_pxtmp.c reads through spotpear_pxt_kind only, and
// which extensions compiled against the same pxt.h read inline.
static_assert(offsetof(BoxedString, ascii.data) == 6, "BoxedString layout");
static_assert(offsetof(RefCollection, head) == 4 && sizeof(RefCollection) == 12, "RefCollection layout");
static_assert(offsetof(BoxedBuffer, data) == 8, "BoxedBuffer layout");
static_assert(sizeof(BoxedNumber) == 12, "BoxedNumber layout");

static TValue spotpear_run_action3(Action a, TValue a0, TValue a1, TValue a2);

namespace pxt {

MicroBitPin *getPin(int id) {
    // MICROBIT_ID_IO_P0 + n, as MakeCode's pins.cpp; the pin itself checks that the board has it when used
    if (id >= MICROBIT_ID_IO_P0 && id <= MICROBIT_ID_IO_P0 + 20)
        return &uBit.io.P0 + (id - MICROBIT_ID_IO_P0);
    return NULL;
}

void sleep_ms(unsigned ms) {
    fiber_sleep(ms);
}

void sleep_us(uint64_t us) {
    spcodal_wait_us(us);
}

int current_time_ms() {
    return system_timer_current_time();
}

// The vtables that mark MakeCode's built-in objects; methods are not used (no UTF-8 strings).
const VTable string_inline_ascii_vt = {0, ValType::String, VTABLE_MAGIC, 0, BuiltInType::BoxedString, 0, 0, {0}};
const VTable buffer_vt = {0, ValType::Object, VTABLE_MAGIC, 0, BuiltInType::BoxedBuffer, 0, 0, {0}};
const VTable number_vt = {0, ValType::Number, VTABLE_MAGIC, 0, BuiltInType::BoxedNumber, 0, 0, {0}};
static const VTable collection_vt = {0, ValType::Object, VTABLE_MAGIC, 0, BuiltInType::RefCollection, 0, 0, {0}};

// MakeCode's arrays (pxtbase.h's RefCollection, Segment and Array_, as pxt-common-packages' core does them): the
// collection and its items' block are on MicroPython's heap, so the collector keeps the items while the collection
// is reachable. An index past the end reads undefined; setting one grows the array.
RefCollection::RefCollection() : RefObject(&collection_vt) {}

void Segment::ensure(ramint_t newSize) {
    if (newSize <= size)
        return;
    TValue *grown = (TValue *)gcAllocateArray(newSize * sizeof(TValue));
    if (length)
        memcpy(grown, data, length * sizeof(TValue));
    memset(grown + length, 0, (newSize - length) * sizeof(TValue)); // TAG_UNDEFINED is 0
    data = grown;
    size = newSize;
}

void Segment::growByMin(ramint_t minSize) {
    unsigned grown = size < 4 ? 4 : size + size / 2;
    ensure(grown < minSize ? minSize : grown > MaxSize ? MaxSize : grown);
}

void Segment::set(unsigned i, TValue value) {
    if (i >= MaxSize)
        spcodal_panic(PANIC_SIZE);
    if (i >= size)
        growByMin(i + 1);
    if (i >= length)
        length = i + 1;
    data[i] = value;
}

void Segment::setLength(unsigned newLength) {
    if (newLength > MaxSize)
        spcodal_panic(PANIC_SIZE);
    ensure(newLength);
    if (newLength < length)
        memset(data + newLength, 0, (length - newLength) * sizeof(TValue));
    length = newLength;
}

TValue Segment::pop() {
    if (length == 0)
        return DefaultValue;
    TValue value = data[--length];
    data[length] = DefaultValue;
    return value;
}

TValue Segment::remove(unsigned i) {
    if (i >= length)
        return DefaultValue;
    TValue value = data[i];
    memmove(data + i, data + i + 1, (length - i - 1) * sizeof(TValue));
    data[--length] = DefaultValue;
    return value;
}

void Segment::insert(unsigned i, TValue value) {
    if (i >= length) {
        set(i, value);
        return;
    }
    if (length + 1u > MaxSize)
        spcodal_panic(PANIC_SIZE);
    if (length >= size)
        growByMin(length + 1);
    memmove(data + i + 1, data + i, (length - i) * sizeof(TValue));
    data[i] = value;
    length++;
}

// runAction0..3 call entry 12 of the table bytecode points at; nothing else of it is used.
static const uintptr_t spotpear_bytecode[13] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
                                                (uintptr_t)&spotpear_run_action3};
uint16_t *bytecode = (uint16_t *)spotpear_bytecode;

MicroBitEvent lastEvent;

// runInParallel: the Action in a fiber of its own (kept from the garbage collector for good).
static void run_in_fiber(void *a) {
    spotpear_pxt_run_action(a, NULL, NULL, NULL, 1);
}

void runInParallel(Action a) {
    registerGCPtr(a);
    spcodal_create_fiber(run_in_fiber, a, 1);
}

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

// Whether a pointer is one of MakeCode's objects, not a Python object.
static bool isMakeCodeObject(TValue v) {
    return isMakeCode(v, &string_inline_ascii_vt) || isMakeCode(v, &buffer_vt) || isMakeCode(v, &number_vt) ||
           isMakeCode(v, &collection_vt);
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
    if (isPointer(v) && !isMakeCodeObject(v))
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
    if (isPointer(v) && !isMakeCodeObject(v) && spotpear_mp_is_callable(v))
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

static void spotpear_dal_event(void *handler, void *arg, int source, int value, uint64_t timestamp) {
    (void)handler;
    (void)arg;
    spotpear_pxt_event(source, value, timestamp);
}

// As in MakeCode, one Action per (id, event): a new one replaces the old. The listener queues the call.
void registerWithDal(int id, int event, Action a, int flags) {
    (void)flags;
    spotpear_pxt_bind(id, event, a);
    spcodal_listen(id, event, spotpear_dal_event, (void *)spotpear_dal_event, NULL);
}

} // namespace pxt

namespace Array_ {
RefCollection *mk() {
    return NEW_GC(RefCollection);
}

int length(RefCollection *c) {
    return c->length();
}

void setLength(RefCollection *c, int newLength) {
    if (newLength >= 0)
        c->setLength(newLength);
}

void push(RefCollection *c, TValue x) {
    c->head.push(x);
}

TValue pop(RefCollection *c) {
    return c->head.pop();
}

TValue getAt(RefCollection *c, int x) {
    return x < 0 ? TAG_UNDEFINED : c->head.get(x);
}

void setAt(RefCollection *c, int x, TValue y) {
    if (x >= 0)
        c->head.set(x, y);
}

TValue removeAt(RefCollection *c, int x) {
    return x < 0 ? TAG_UNDEFINED : c->head.remove(x);
}

void insertAt(RefCollection *c, int x, TValue value) {
    if (x >= 0)
        c->head.insert(x, value);
}

// JavaScript's ===: the same object, the same number or a string with the same text.
static bool same(TValue a, TValue b) {
    if (a == b)
        return true;
    ValType t = valType(a);
    if (t != valType(b))
        return false;
    if (t == ValType::Number)
        return toDouble(a) == toDouble(b);
    if (t == ValType::String) {
        BoxedString *x = (BoxedString *)a, *y = (BoxedString *)b;
        return x->ascii.length == y->ascii.length && memcmp(x->ascii.data, y->ascii.data, x->ascii.length) == 0;
    }
    return false;
}

int indexOf(RefCollection *c, TValue x, int start) {
    for (unsigned i = start < 0 ? 0 : start; i < c->length(); i++)
        if (same(c->getAt(i), x))
            return i;
    return -1;
}
} // namespace Array_

namespace numops {
String toString(TValue v) {
    return (String)spotpear_pxt_to_string(v);
}
} // namespace numops

namespace pins {
Buffer createBuffer(int size) {
    return mkBuffer(NULL, size);
}

// MakeCode's SPI (pxt-microbit libs/core/pins.cpp): one NRF52SPI, on P15 (MOSI), P14 (MISO) and P13 (SCK) until
// spiPins(), 1 MHz, mode 0; back to those at a soft reset. The pins are DigitalPin ids or pin numbers.
static NRF52SPI spi(MICROBIT_PIN_P15, MICROBIT_PIN_P14, MICROBIT_PIN_P13);

NRF52SPI *allocSPI() {
    return &spi;
}

void spiPins(int mosi, int miso, int sck) {
    spi = NRF52SPI((PinName)mosi, (PinName)miso, (PinName)sck);
}

void spiFrequency(int frequency) {
    spi.frequency(frequency);
}

void spiFormat(int bits, int mode) {
    spi.format(bits, mode);
}

int spiWrite(int value) {
    return spi.write(value);
}

void spiTransfer(Buffer command, Buffer response) {
    if (!command && !response)
        return;
    if (command && response && command->length != response->length)
        spcodal_panic(PANIC_INVALID_ARGUMENT);
    spi.transfer(command ? command->data : NULL, command ? command->length : 0, response ? response->data : NULL,
                 response ? response->length : 0);
}
} // namespace pins

namespace light {
// NeoPixels: machine.bitstream on the pin's GPIO, as MicroPython's neopixel module does (spotpear_codal.c).
void sendWS2812Buffer(Buffer buf, int pin) {
    MicroBitPin *p = getPin(pin);
    if (p && buf)
        spcodal_ws2812(p->number(), buf->data, buf->length);
}
} // namespace light

extern "C" void *app_alloc(int numbytes) {
    return spotpear_mp_alloc(numbytes);
}

// Module code runs in MicroPython's threads only, so an Action is always called at once.
static TValue spotpear_run_action3(Action a, TValue a0, TValue a1, TValue a2) {
    return (TValue)spotpear_pxt_run_action(a, a0, a1, a2, 1);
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
    if (isMakeCode(v, &collection_vt)) {
        *data = ((RefCollection *)v)->getData();
        *len = ((RefCollection *)v)->length();
        return SPOTPEAR_PXT_ARRAY;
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

void *spotpear_pxt_new_array(void) {
    return Array_::mk();
}

void spotpear_pxt_array_push(void *array, void *value) {
    Array_::push((RefCollection *)array, (TValue)value);
}

void spotpear_pxt_set_last_event(int source, int value, uint64_t timestamp) {
    lastEvent = MicroBitEvent(source, value, timestamp ? timestamp : spcodal_time_us(), CREATE_ONLY);
}

void spotpear_pxt_boot(void) {}

void spotpear_pxt_soft_reset(void) {
    pins::spi = NRF52SPI(MICROBIT_PIN_P15, MICROBIT_PIN_P14, MICROBIT_PIN_P13);
}

} // extern "C"
