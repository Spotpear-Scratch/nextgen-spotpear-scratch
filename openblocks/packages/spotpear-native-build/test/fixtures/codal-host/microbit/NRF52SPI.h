// Host stand-in for CODAL's NRF52SPI: each object has a number and prints what is asked of it.
#pragma once
#include "pxt.h"

#define NRF_SPIM2 ((NRF_SPIM_Type *)2)
struct NRF_SPIM_Type;

namespace codal {
class NRF52SPI : public SPI {
  public:
    static int made;
    int id;
    NRF52SPI(Pin &mosi, Pin &miso, Pin &sck, NRF_SPIM_Type *device) : id(++made) {
        printf("new #%d(%d, %d, %d) on SPIM%d\n", id, mosi.name, miso.name, sck.name, (int)(intptr_t)device);
    }
    ~NRF52SPI() { printf("delete #%d\n", id); }
    int setFrequency(uint32_t frequency) {
        printf("#%d setFrequency(%u)\n", id, (unsigned)frequency);
        return 0;
    }
    int setMode(int mode, int bits = 8) {
        printf("#%d setMode(%d, %d)\n", id, mode, bits);
        return bits == 8 ? 0 : -1001;
    }
    int write(int data) {
        printf("#%d write(%02x)\n", id, data);
        return data ^ 0xff;
    }
    int transfer(const uint8_t *tx, uint32_t txSize, uint8_t *rx, uint32_t rxSize) {
        printf("#%d transfer(%s, %u, %s, %u)\n", id, tx ? "tx" : "NULL", (unsigned)txSize, rx ? "rx" : "NULL",
               (unsigned)rxSize);
        return 0;
    }
};
} // namespace codal
