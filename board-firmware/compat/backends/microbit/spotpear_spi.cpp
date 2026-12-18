// SpotPear compatibility layer, the micro:bit: MakeCode's SPI (pxt-microbit libs/core/pins.cpp: pins::allocSPI,
// spiWrite, spiTransfer, spiFrequency, spiFormat and spiPins, MIT, Copyright (c) Microsoft Corporation) on SPIM2, the
// SPI peripheral MicroPython's microbit.spi uses (microbithal.cpp, patched by microbit-v2.1.2-spotpear.patch to come
// here). SPIM0 and SPIM1 share their hardware with the two I2C buses, so both users stay on SPIM2. build.sh copies
// this file to src/codal_app.
//
// Each user has its own NRF52SPI with its pins, frequency and mode. CODAL hands a peripheral out once, so a user's
// object is made after marking SPIM2 free again. The user who transfers last owns the peripheral: before a transfer,
// a user that is not the owner clears its object's configured state (setMode), so the transfer sets its pins,
// frequency and mode again. The completion interrupt goes to the object made last; it raises CODAL's SPI event when
// no handler is set, which wakes either user (neither sets one).
//
// SPDX-License-Identifier: MIT
#include "pxt.h"
#include "NRF52SPI.h"
#include "peripheral_alloc.h"

extern "C" void mp_raise_ValueError(const char *msg);

namespace {
struct User {
    codal::NRF52SPI *spi;
    int mode;
};
User python, makecode = {NULL, 0};
codal::NRF52SPI *owner;

codal::NRF52SPI *make(User &u, codal::Pin &mosi, codal::Pin &miso, codal::Pin &sck) {
    delete u.spi;
    codal::free_alloc_peri(NRF_SPIM2);
    u.spi = new codal::NRF52SPI(mosi, miso, sck, NRF_SPIM2);
    u.mode = 0;
    owner = u.spi; // not configured yet: its first transfer sets SPIM2 up
    return u.spi;
}

codal::NRF52SPI *claim(User &u) {
    if (owner != u.spi) {
        u.spi->setMode(u.mode);
        owner = u.spi;
    }
    return u.spi;
}

// A pin id (MICROBIT_ID_IO_P0 + n, MakeCode's DigitalPin) or, as on the ESP32 boards, a pin number n.
codal::Pin &pin(int id) {
    codal::Pin *p = pxt::getPin(id < MICROBIT_ID_IO_P0 ? MICROBIT_ID_IO_P0 + id : id);
    if (!p)
        mp_raise_ValueError("not a micro:bit pin");
    return *p;
}

// MakeCode's SPI: P15 (MOSI), P14 (MISO) and P13 (SCK), 1 MHz, mode 0, until spiPins().
codal::NRF52SPI *makecodeSPI() {
    if (!makecode.spi)
        make(makecode, pin(MICROBIT_ID_IO_P15), pin(MICROBIT_ID_IO_P14), pin(MICROBIT_ID_IO_P13));
    return claim(makecode);
}
} // namespace

// microbit.spi.init() and its transfers (microbithal.cpp, whose functions have C linkage).
extern "C" int spotpear_spi_python_init(codal::Pin &mosi, codal::Pin &miso, codal::Pin &sck, int frequency, int bits, int mode) {
    codal::NRF52SPI *spi = make(python, mosi, miso, sck);
    spi->setFrequency(frequency);
    python.mode = mode;
    return spi->setMode(mode, bits);
}

extern "C" codal::NRF52SPI *spotpear_spi_python() {
    return python.spi ? claim(python) : NULL;
}

namespace pins {
SPI *allocSPI() {
    return makecodeSPI();
}

void spiPins(int mosi, int miso, int sck) {
    make(makecode, pin(mosi), pin(miso), pin(sck));
}

void spiFrequency(int frequency) {
    makecodeSPI()->setFrequency(frequency);
}

void spiFormat(int bits, int mode) {
    codal::NRF52SPI *spi = makecodeSPI();
    makecode.mode = mode;
    spi->setMode(mode, bits);
}

int spiWrite(int value) {
    return makecodeSPI()->write(value);
}

void spiTransfer(Buffer command, Buffer response) {
    if (!command && !response)
        return;
    if (command && response && command->length != response->length)
        mp_raise_ValueError("SPI buffers differ in length");
    unsigned len = command ? command->length : response->length;
    makecodeSPI()->transfer(command ? command->data : NULL, command ? len : 0, response ? response->data : NULL,
                            response ? len : 0);
}
} // namespace pins
