// Test probe for the hw-tests abi suite (module shimprobe): CODAL pin objects through the function
// table (pick/gpname) and float arithmetic in a module (conv: the DFRobot ds18b20 formula; fmul; neg).
#include "pxt.h"
namespace shimprobe {
MicroBitPin *gp = &uBit.io.P13;
//%
int ubit() { return (int)&uBit; }
//%
int p1addr() { return (int)&uBit.io.P1; }
//%
int p1name() { return uBit.io.P1.name; }
//%
int gpaddr() { return (int)gp; }
//%
int gpname() { return gp->name; }
//%
int pick(int p) {
    switch (p) {
      case 0: gp = &uBit.io.P0; break;
      case 1: gp = &uBit.io.P1; break;
      case 2: gp = &uBit.io.P2; break;
      case 5: gp = &uBit.io.P5; break;
      case 8: gp = &uBit.io.P8; break;
      case 11: gp = &uBit.io.P11; break;
      default: gp = &uBit.io.P0;
    }
    return (int)gp;
}
}
namespace shimprobe {
//%
int conv(int temp) {
    float value;
    if ((temp & 0xf800) == 0xf800) {
        temp = (~temp) + 1;
        value = temp * (-0.0625);
    } else {
        value = temp * 0.0625;
    }
    return value * 10;
}
//%
int fmul(int t) { float v = t * 0.0625; return v * 10; }
//%
int neg(int t) { float v = t * (-0.0625); return v * 1000; }
}
