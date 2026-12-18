// SpotPear compatibility layer (spotpear_compat.h), the micro:bit: CODAL's MicroBit.h, then the shared layer. This
// folder comes before CODAL's in the header bundle's search order, so pxt.h's #include "MicroBit.h" lands here.
// SPDX-License-Identifier: MIT
#include_next "MicroBit.h"
#include "spotpear_compat.h"
