// system_timer_wait_cycles: CODAL's busy loop on the micro:bit V2 runs about 10.7 iterations per microsecond, which
// is how the DS18B20 extensions (dstemp: 10 * 500 * us / 470 cycles) calibrated their 1-wire timing.
#include "stubs.h"

int main() {
    system_timer_wait_cycles(5319); // dstemp's 500 us reset pulse
    system_timer_wait_cycles(160);  // dstemp's 15 us recovery time
    system_timer_wait_cycles(10);   // dstemp's 1 us read start
    system_timer_wait_cycles(1);    // dstemp's "0 us": the shortest wait
    system_timer_wait_cycles(5000); // naturalscience's 500 us (10 * us)
}
