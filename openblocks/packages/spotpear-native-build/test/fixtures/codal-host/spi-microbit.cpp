// The micro:bit's MakeCode SPI and microbit.spi sharing SPIM2 (board-firmware/compat/backends/microbit/spotpear_spi.cpp)
// with recording stand-ins for CODAL's NRF52SPI.
#include "NRF52SPI.h"
#include <stdexcept>

int codal::NRF52SPI::made;

namespace pins {
SPI *allocSPI();
void spiPins(int mosi, int miso, int sck);
void spiFrequency(int frequency);
void spiFormat(int bits, int mode);
int spiWrite(int value);
void spiTransfer(Buffer command, Buffer response);
} // namespace pins
extern "C" int spotpear_spi_python_init(Pin &mosi, Pin &miso, Pin &sck, int frequency, int bits, int mode);
extern "C" NRF52SPI *spotpear_spi_python();

static Pin pins_[21];
Pin *pxt::getPin(int id) {
    int n = id - MICROBIT_ID_IO_P0;
    if (n < 0 || n > 20 || n == 17 || n == 18)
        return NULL;
    pins_[n].name = n;
    return &pins_[n];
}
extern "C" void mp_raise_ValueError(const char *msg) {
    printf("raise: %s\n", msg);
    throw std::runtime_error(msg);
}

#define TRY(x)                                                                                                       \
    try {                                                                                                            \
        x;                                                                                                           \
    } catch (std::exception &) {                                                                                     \
    }

int main() {
    printf("-- MakeCode's default SPI\n");
    printf("got %02x\n", pins::spiWrite(0x12));
    printf("-- Python's\n");
    Pin mosi = {0}, miso = {1}, sck = {2};
    printf("init %d\n", spotpear_spi_python_init(mosi, miso, sck, 2000000, 8, 1));
    printf("python #%d\n", ((codal::NRF52SPI *)spotpear_spi_python())->id);
    printf("-- each takes SPIM2 back\n");
    pins::spiWrite(0x34);
    pins::spiWrite(0x56);
    printf("python #%d\n", ((codal::NRF52SPI *)spotpear_spi_python())->id);
    pins::spiFormat(8, 3);
    pins::spiFrequency(4000000);
    spotpear_spi_python();
    pins::spiWrite(0x78);
    printf("-- spiPins, by pin number and by id\n");
    pins::spiPins(MICROBIT_ID_IO_P0 + 8, 1, 2);
    TRY(pins::spiPins(17, 1, 2));
    pins::spiWrite(0x9a);
    printf("-- spiTransfer\n");
    pxt::BoxedBuffer cmd = {3, {1, 2, 3}}, resp = {2, {0}};
    TRY(pins::spiTransfer(&cmd, &resp));
    resp.length = 3;
    pins::spiTransfer(&cmd, &resp);
    pins::spiTransfer(&cmd, NULL);
    pins::spiTransfer(NULL, &resp);
    pins::spiTransfer(NULL, NULL);
    printf("allocSPI #%d\n", ((codal::NRF52SPI *)pins::allocSPI())->id);
    printf("-- Python's init again, 16 bits\n");
    printf("init %d\n", spotpear_spi_python_init(mosi, miso, sck, 1000000, 16, 0));
}
