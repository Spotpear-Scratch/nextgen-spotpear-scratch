// CODAL's AnimatedDisplay as a shim over MicroPython's display code (board-firmware/compat/backends/microbit/
// spotpear_display.cpp), against a stand-in for MicroPython's display driver: its display tick runs one frame per
// tick() (the shim's async animations), and its scroller gives one frame per character and a blank one.
#include "main.h"

MicroBit uBit;
extern "C" int spotpear_codal_display_frame(void);
extern "C" void spotpear_codal_display_done(void);

static bool scroller, engine, ended;
static int scrollLength, scrollAt;
static void (*duringSleep)();

static void show() {
    uint8_t *b = uBit.display.image.getBitmap();
    char rows[30], *p = rows;
    for (int i = 0; i < 25; i++) {
        *p++ = b[i] ? '#' : '.';
        if (i % 5 == 4 && i < 24)
            *p++ = '/';
    }
    *p = 0;
    printf("  %s\n", rows);
}

// drv_display.c and microbit_image.c
extern "C" void microbit_display_stop(void) {
    printf("python: stop\n");
    engine = false;
    spotpear_codal_display_done();
}
extern "C" void *spotpear_display_iter(const char *text, size_t len) {
    scroller = text;
    scrollLength = len;
    scrollAt = 0;
    if (text)
        printf("python: scroller '%.*s'\n", (int)len, text);
    return &scroller;
}
extern "C" bool spotpear_display_step(void *iter) {
    if (iter != &scroller)
        printf("not the shim's iterator\n");
    if (scroller) {
        if (scrollAt > scrollLength)
            return false;
        printf("  scroll frame %d\n", scrollAt++);
        return true;
    }
    int c = spotpear_codal_display_frame();
    if (c < 0)
        return false;
    if (c > 0)
        printf("  char '%c'\n", c);
    else
        show();
    return true;
}
// Ends CODAL's animation (as when Python starts one), shows the first frame, runs the rest in the tick.
extern "C" void microbit_display_animate(void *iter, int delay, bool clear, bool wait) {
    spotpear_codal_display_done();
    printf("python: animate every %d ms%s%s\n", delay, clear ? ", clear" : "", wait ? ", wait" : "");
    engine = true;
    ended = !spotpear_display_step(iter);
}
static void tick() {
    if (!engine)
        return;
    if (ended || !spotpear_display_step(&scroller)) {
        engine = false;
        printf("python: async_stop\n");
        spotpear_codal_display_done();
    }
}
void fiber_sleep(unsigned long t) {
    printf("sleep %lu\n", t);
    if (duringSleep) {
        void (*f)() = duringSleep;
        duringSleep = NULL;
        f();
    }
    tick();
}

#define SAY(what) printf("-- %s\n", what)
#define RESULT(call) printf("%s = %d\n", #call, call)

int main() {
    static const uint8_t two[10] = {9, 0, 0, 9, 9, 9, 0, 9, 9, 0}; // 2 x 5
    static const uint8_t ten[50] = {9, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 9, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 9, 0, 0,
                                    0, 0, 9, 0, 0, 0, 0, 0, 9, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 9, 9, 0, 0, 0, 0};
    codal::Image narrow(2, 5, two), wide(10, 5, ten);
    MicroBitDisplay &d = uBit.display;

    SAY("scrollAsync, in MicroPython's display tick; busy until it ends");
    RESULT(d.scrollAsync("HI", 50));
    RESULT(d.scrollAsync("X"));
    RESULT(d.printAsync(narrow));
    tick();
    tick();
    tick();
    RESULT(d.scrollAsync("X", 30));
    tick();
    tick();

    SAY("bad delays");
    RESULT(d.scrollAsync("A", 0));
    RESULT(d.scroll("A", -1));
    RESULT(d.print("AB", 0));
    RESULT(d.printCharAsync('A', -1));
    RESULT(d.animate(wide, 0, 5));

    SAY("a blocking scroll waits for the async one, then runs here");
    RESULT(d.scrollAsync("A", 30));
    RESULT(d.scroll("B", 20));

    SAY("print a string, a character at a time, then a blank");
    RESULT(d.print("AB", 100));

    SAY("print one character: shown at once, nothing runs");
    RESULT(d.print("Z"));
    RESULT(d.printChar('Y'));
    RESULT(d.printCharAsync('X', 70));
    tick();

    SAY("print an image at (1, 0) with alpha, held 200 ms, async");
    RESULT(d.printAsync(narrow, 1, 0, 1, 200));
    tick();
    SAY("print an image with no delay: pasted, nothing runs");
    RESULT(d.print(narrow, 3));

    SAY("scroll a 2-wide image right to left, blocking");
    RESULT(d.scroll(narrow, 40));

    SAY("scroll it left to right, stride 2, async");
    RESULT(d.scrollAsync(narrow, 40, 2));
    for (int i = 0; i < 5; i++)
        tick();

    SAY("animate a 10-wide image 5 columns at a time, blocking, cleared at the end");
    RESULT(d.animate(wide, 200, 5));

    SAY("animate from column 3, a column at a time, not cleared: what was shown moves left with it");
    RESULT(d.print(narrow));
    RESULT(d.animate(wide, 10, 1, 3, 0));

    SAY("stopAnimation ends an async animation and clears the display");
    RESULT(d.animateAsync(wide, 100, 5));
    d.stopAnimation();
    show();
    RESULT(d.scrollAsync("OK", 10));

    SAY("Python takes the display: CODAL's animation ends");
    microbit_display_stop();
    RESULT(d.printAsync("PY", 10));
    tick();

    SAY("stopAnimation from another fiber ends a blocking scroll");
    microbit_display_stop();
    duringSleep = [] { uBit.display.stopAnimation(); };
    RESULT(d.scroll("ABC", 10));
    RESULT(d.scrollAsync("D", 10));
}
