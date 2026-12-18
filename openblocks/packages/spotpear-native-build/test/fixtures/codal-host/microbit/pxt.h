// Host stand-in for MakeCode's pxt.h as the micro:bit firmware sees it: what the compatibility layer's firmware files
// (board-firmware/compat/backends/microbit/spotpear_spi.cpp) use, recording what they ask.
#pragma once
#include <cstddef>
#include <cstdint>
#include <cstdio>

namespace codal {
struct Pin {
    int name;
};
class SPI {
  public:
    virtual ~SPI() {}
};
} // namespace codal
using namespace codal;

#define MICROBIT_ID_IO_P0 100
#define MICROBIT_ID_IO_P13 113
#define MICROBIT_ID_IO_P14 114
#define MICROBIT_ID_IO_P15 115

namespace pxt {
Pin *getPin(int id);
struct BoxedBuffer {
    unsigned length;
    uint8_t data[8];
};
} // namespace pxt
typedef pxt::BoxedBuffer *Buffer;
