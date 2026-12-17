// Built with clang.wasm into bridge.o and module.o (scripts/build-module.ts --module pins).
#include "pxt.h"

namespace pins {
int calls;

//%
int readP9() {
    calls++;
    return uBit.io.P9.getDigitalValue();
}

//%
int nowMs() { return (int)(codal::system_timer_current_time_us() / 1000); }
}
