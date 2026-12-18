// What the firmware's newer table entries give: MakeCode's arrays (taken and given as lists), MakeCode's SPI and
// CODAL's, the data logger and the key-value storage on files, the DAL's TimedInterruptIn, and stdio's streams,
// time() and tanhf from the C library.
#include "pxt.h"
#include "TimedInterruptIn.h"
#include <time.h>

namespace pins {
void spiPins(int mosi, int miso, int sck);
void spiFormat(int bits, int mode);
int spiWrite(int value);
} // namespace pins

namespace shims {
//%
float sum(RefCollection &values) {
    float total = 0;
    for (unsigned i = 0; i < values.length(); i++)
        total += toFloat(values.getAt(i));
    return total;
}

//%
RefCollection *squares(int n) {
    RefCollection *r = Array_::mk();
    for (int i = 0; i < n; i++)
        Array_::insertAt(r, i, fromInt(i * i));
    return r;
}

//%
void doubleUp(RefCollection *values) {
    for (unsigned i = 0; i < values->length(); i++)
        values->head.set(i, fromFloat(2 * toFloat(values->getAt(i))));
    values->setLength(values->length() + 1);
}

//%
int spi(int value) {
    pins::spiPins(MICROBIT_ID_IO_P0 + 2, -1, MICROBIT_ID_IO_P0 + 1);
    pins::spiFormat(8, 0);
    SPI other(MICROBIT_PIN_P2, NC, MICROBIT_PIN_P1);
    return pins::spiWrite(value) + other.write(value);
}

//%
int logged(int value) {
    uBit.log.logData(ManagedString("value"), ManagedString(value));
    KeyValuePair *kv = uBit.storage.get("count");
    int count = kv ? kv->value[0] : 0;
    delete kv;
    uint8_t next = count + 1;
    uBit.storage.put("count", &next, 1);
    return uBit.log.getNumberOfRows() + count;
}

//%
int edge(int pin) {
    TimedInterruptIn in(pin);
    fprintf(stderr, "edge at %d\n", (int)in.read_timestamp());
    return (int)(tanhf(1.0f) * 1000) + (time(NULL) > 0);
}
} // namespace shims
