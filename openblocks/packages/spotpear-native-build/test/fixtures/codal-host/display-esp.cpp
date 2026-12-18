// CODAL's display and buttons on the ESP32 boards (spotpear_display.cpp, spotpear_buttons.c): the firmware's files
// with the screen, the clock, the GPIOs and the poll timer faked. fiber_sleep() moves the clock on and runs LVGL's
// loop (the display's tick) every 40 ms, as the boards' 25 Hz loop does; the buttons are polled every 6 ms.
#include "stubs.h"
#include "../../../../../../board-firmware/cmodules/spotpear_codal/spotpear_display.h"

namespace pxt {
codal::MicroBit uBit;
}
static int loop_ms, poll_ms;
static bool polling;
static int levels[64]; // a GPIO's level

extern "C" {
// The LEDs: '.' off, '#' full, else the level's top hex digit.
void spotpear_matrix_start(int shown) { printf("matrix start shown=%d\n", shown); }
void spotpear_matrix_enable(int shown) { printf("matrix shown=%d\n", shown); }
void spotpear_matrix_draw(const uint8_t *l) {
    char text[31];
    int n = 0;
    for (int i = 0; i < 25; i++) {
        text[n++] = l[i] == 0 ? '.' : l[i] == 255 ? '#' : "0123456789abcdef"[l[i] >> 4];
        if (i % 5 == 4 && i < 24)
            text[n++] = '|';
    }
    text[n] = 0;
    printf("%d ms: %s\n", (int)(now_us / 1000 - 1), text);
}
void spcodal_sleep_ms(uint32_t ms) {
    for (uint32_t i = 0; i < ms; i++) {
        now_us += 1000;
        if (++loop_ms == 40) {
            loop_ms = 0;
            spotpear_display_tick();
        }
        if (polling && ++poll_ms == 6) {
            poll_ms = 0;
            spotpear_buttons_poll();
        }
    }
}
uint32_t spcodal_disable_irq(void) { return 0; }
void spcodal_enable_irq(uint32_t state) { (void)state; }
// A C3-like board: A on GPIO 8, B on GPIO 10, no logo.
int board_logo = SPOTPEAR_BUTTON_NONE;
void spotpear_board_buttons(spotpear_board_buttons_t *b) {
    printf("board buttons\n");
    b->a = 8;
    b->b = 10;
    b->logo = board_logo;
}
int spotpear_gpio_level(int gpio) { return levels[gpio]; }
void spotpear_gpio_input(int gpio, int pull) {
    printf("gpio %d in, pull %d\n", gpio, pull);
    levels[gpio] = pull == 2;
}
void spotpear_buttons_timer(int on) {
    printf("poll timer %d\n", on);
    polling = on;
}
}

static void wait(int ms) { fiber_sleep(ms); }


int main() {
    MicroBitDisplay &d = uBit.display;
    printf("-- nothing on the screen before the first call\n");
    wait(100);
    printf("-- scrollAsync\n");
    printf("r=%d\n", d.scrollAsync(ManagedString("I"), 40));
    printf("busy=%d\n", d.scrollAsync("X", 40));
    printf("busy=%d\n", d.printAsync(Image("1,1\n"), 0, 0, 0, 0));
    wait(600);
    printf("-- print a string, blocking: a character per delay, then blank\n");
    printf("r=%d\n", d.print(ManagedString("AB"), 80));
    printf("-- printChar, a single character and print(char): shown at once and kept\n");
    printf("r=%d\n", d.printChar('1'));
    printf("r=%d\n", d.print(ManagedString("2")));
    wait(40);
    printf("-- an image with alpha over what is shown, then the bad delays\n");
    Image cross("255,0,255\n0,255,0\n255,0,255\n");
    printf("r=%d\n", d.print(cross, 1, 1, 1));
    wait(40);
    printf("bad=%d %d %d %d\n", d.scroll(ManagedString("x"), 0), d.print(ManagedString("xy"), 0),
           d.printChar('x', -1), d.animate(cross, 0, 1));
    printf("-- the image, brightness, greyscale, rotation\n");
    d.clear();
    d.image.setPixelValue(0, 0, 255);
    d.image.setPixelValue(4, 0, 64);
    wait(40);
    d.setBrightness(128);
    wait(40);
    d.setDisplayMode(DISPLAY_MODE_GREYSCALE);
    d.setBrightness(255);
    wait(40);
    d.rotateTo(MATRIX_DISPLAY_ROTATION_90);
    wait(40);
    printf("brightness=%d mode=%d rotation=%d pixel=%d\n", d.getBrightness(), (int)d.getDisplayMode(),
           (int)d.getRotation(), d.image.getPixelValue(4, 0));
    d.rotateTo(MATRIX_DISPLAY_ROTATION_0);
    d.setDisplayMode(DISPLAY_MODE_BLACK_AND_WHITE);
    printf("-- disable, enable\n");
    d.disable();
    d.disable();
    printf("enabled=%d\n", d.isEnabled());
    d.enable();
    printf("-- scroll an image, blocking\n");
    Image bar("255\n255\n255\n255\n255\n");
    printf("r=%d\n", d.scroll(bar, 40, -2));
    printf("-- animate 2 frames, then cleared\n");
    Image frames("255,0,0,0,0,0,0,0,0,255\n");
    printf("r=%d\n", d.animate(frames, 40, 5));
    printf("-- stopAnimation mid-scroll\n");
    d.scrollAsync(ManagedString("HELLO"), 40);
    wait(120);
    d.stopAnimation();
    wait(40);
    printf("free=%d\n", d.printAsync(cross));
    wait(40);

    printf("-- buttons: the board's, polled from the first use\n");
    printf("A=%d B=%d\n", uBit.buttonA.isPressed(), uBit.buttonB.isPressed());
    printf("-- a click with a bounce\n");
    levels[8] = 0;
    wait(3);
    levels[8] = 1;
    wait(10);
    levels[8] = 0;
    wait(100);
    printf("A=%d\n", uBit.buttonA.isPressed());
    levels[8] = 1;
    wait(100);
    printf("A=%d", uBit.buttonA.isPressed());
    printf(" was=%d", uBit.buttonA.wasPressed());
    printf(" was=%d\n", uBit.buttonA.wasPressed());
    printf("-- held: hold, then a long click\n");
    levels[10] = 0;
    wait(1700);
    levels[10] = 1;
    wait(100);
    printf("-- A+B once something listens to it\n");
    spotpear_buttons_listened(DEVICE_ID_BUTTON_AB);
    levels[8] = 0;
    wait(100);
    levels[10] = 0;
    wait(100);
    printf("AB=%d\n", uBit.buttonAB.isPressed());
    levels[8] = 1;
    wait(100);
    levels[10] = 1;
    wait(100);
    printf("AB was=%d\n", uBit.buttonAB.wasPressed());
    printf("-- a button on a pin, active low\n");
    MicroBitButton *up = new MicroBitButton(MICROBIT_PIN_P2, MICROBIT_ID_IO_P2,
                                            MICROBIT_BUTTON_ALL_EVENTS, PullUp);
    levels[PIN_GPIO[2]] = 0;
    wait(100);
    levels[PIN_GPIO[2]] = 1;
    wait(100);
    delete up;
    printf("-- no logo on this board\n");
    uBit.logo.isPressed();
}
