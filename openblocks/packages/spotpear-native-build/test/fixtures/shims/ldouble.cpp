// long double arithmetic and maths (calliope-oled-ssd1306): quad precision builtins on RISC-V, sinl and roundl.
#include "pxt.h"
#include <math.h>

namespace shims {
//%
int wave(int step) {
    long double angle = step * 3.14159265358979L / 180.0L;
    return (int)roundl(sinl(angle) * 1000.0L);
}
}
