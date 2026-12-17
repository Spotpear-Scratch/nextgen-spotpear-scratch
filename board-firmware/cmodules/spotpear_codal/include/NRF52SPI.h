// SpotPear ESP32 firmware: CODAL's NRF52SPI (codal-nrf52, MIT, Copyright (c) 2017 Lancaster University), which
// codal_constants.h names SPI as CODAL does, with mbed's SPI methods (format, frequency) that micro:bit V1 (DAL)
// extensions call on it. On the board's SPI engine (spcodal_spi_*): each object keeps its pins, clock and mode and
// gives them to the engine at each transfer, so two objects on other pins take turns. A plain class (no virtual
// methods): MakeCode's pins::allocSPI() in the firmware returns one, compiled from this same header.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_NRF52SPI_H
#define SPOTPEAR_NRF52SPI_H

#include "MicroBit.h"

namespace codal {

typedef void (*PVoidCallback)(void *);

class NRF52SPI {
    int mosiPin, misoPin, sckPin; // micro:bit pin numbers; misoPin < 0: none
    int hz = 1000000;
    int spiMode = 0;

  public:
    NRF52SPI(Pin &mosi, Pin &miso, Pin &sclk, void *device = NULL)
        : mosiPin(mosi.number()), misoPin(miso.number()), sckPin(sclk.number()) {
        (void)device;
    }
    // mbed's SPI(mosi, miso, sclk): micro:bit pin numbers (PinName); NC (-1) for no MISO.
    NRF52SPI(PinName mosi, PinName miso, PinName sclk) : mosiPin(mosi), misoPin(miso), sckPin(sclk) {}

    int setFrequency(uint32_t frequency) {
        hz = frequency;
        return DEVICE_OK;
    }
    // Mode 0..3 (clock polarity << 1 | phase); 8-bit words only, as on the nRF52.
    int setMode(int mode, int bits = 8) {
        if (bits != 8)
            return DEVICE_NOT_SUPPORTED;
        spiMode = mode & 3;
        return DEVICE_OK;
    }
    // max(txSize, rxSize) bytes: txBuffer then zeros out, the first rxSize bytes in.
    int transfer(const uint8_t *txBuffer, uint32_t txSize, uint8_t *rxBuffer, uint32_t rxSize) {
        int r = spcodal_spi_configure(mosiPin, misoPin, sckPin, hz, spiMode);
        return r != DEVICE_OK ? r : spcodal_spi_transfer(txBuffer, txSize, rxBuffer, rxSize);
    }
    // At once, then doneHandler(arg).
    int startTransfer(const uint8_t *txBuffer, uint32_t txSize, uint8_t *rxBuffer, uint32_t rxSize,
                      PVoidCallback doneHandler, void *arg) {
        int r = transfer(txBuffer, txSize, rxBuffer, rxSize);
        if (doneHandler)
            doneHandler(arg);
        return r;
    }
    // One byte out, the byte that came in.
    int write(int data) {
        uint8_t out = data, in = 0;
        int r = transfer(&out, 1, &in, 1);
        return r == DEVICE_OK ? in : r;
    }
    int writeRegister(uint8_t reg, uint8_t value) {
        uint8_t out[2] = {reg, value};
        return transfer(out, 2, NULL, 0);
    }

    // mbed's names
    void format(int bits, int mode = 0) { setMode(mode, bits); }
    void frequency(int hz) { setFrequency(hz); }
};

} // namespace codal

#endif // SPOTPEAR_NRF52SPI_H
