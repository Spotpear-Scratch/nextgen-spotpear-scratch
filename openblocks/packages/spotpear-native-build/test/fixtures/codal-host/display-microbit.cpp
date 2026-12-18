// One animation at a time on the micro:bit's display (board-firmware/compat/backends/microbit/spotpear_display.cpp):
// what MicroPython's display driver asks of CODAL's AnimatedDisplay.
#include "main.h"

MicroBit uBit;
extern "C" int spotpear_codal_display_busy(void);
extern "C" void spotpear_codal_display_stop(void);

int main() {
    printf("idle busy=%d\n", spotpear_codal_display_busy());
    spotpear_codal_display_stop();
    uBit.display.scrollAsync();
    printf("scrolling busy=%d\n", spotpear_codal_display_busy());
    spotpear_codal_display_stop();
    printf("stopped busy=%d\n", spotpear_codal_display_busy());
    spotpear_codal_display_stop();
}
