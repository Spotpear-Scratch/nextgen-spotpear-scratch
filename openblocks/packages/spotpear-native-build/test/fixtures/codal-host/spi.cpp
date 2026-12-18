// CODAL's NRF52SPI, mbed's SPI on it (SPI is NRF52SPI) and MakeCode's pins::digitalWritePin, in the module: each
// transfer gives the engine the object's pins, clock and mode first.
#include "stubs.h"
#include "SPI.h"

namespace pxt {
codal::MicroBit uBit;
}

int main() {
    // CODAL: pins as objects (WSLCD1in8's SPI lcd_spi(MOSI, MISO, SCK), with codal_constants.h's names)
    SPI lcd(MOSI, MISO, SCK);
    lcd.format(8, 3);
    lcd.frequency(4000000);
    printf("in=%02x\n", lcd.write(0x2c));
    printf("bits=%d\n", lcd.setMode(0, 16));
    // mbed: pin numbers, NC for no MISO
    NRF52SPI out(MICROBIT_PIN_P2, NC, MICROBIT_PIN_P1);
    uint8_t tx[3] = {1, 2, 3}, rx[2];
    out.transfer(tx, 3, rx, 2);
    printf("rx=%02x %02x\n", rx[0], rx[1]);
    pins::digitalWritePin(MICROBIT_ID_IO_P0 + 8, 1);
}
