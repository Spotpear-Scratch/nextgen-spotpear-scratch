#include "pxt.h"
// Test fixture: a pointer table in .rodata (bridge.o), next to the glue's own .rodata (module.o).
namespace probe {
MicroBitPin *gp = &uBit.io.P13;
//%
int pick(int p) {
    switch (p) {
      case 0: gp = &uBit.io.P0; break;
      case 1: gp = &uBit.io.P1; break;
      case 2: gp = &uBit.io.P2; break;
      case 5: gp = &uBit.io.P5; break;
      case 8: gp = &uBit.io.P8; break;
      default: gp = &uBit.io.P0;
    }
    return gp->getDigitalValue();
}
}
