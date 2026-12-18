// SpotPear compatibility layer, the micro:bit: CODAL's AnimatedDisplay as a shim over MicroPython's display code.
//
// Its members keep codal-core's declarations (AnimatedDisplay.h: the class layout, and the function table's entries,
// stay), and are defined here instead of in codal-core's AnimatedDisplay.cpp, which the linker then leaves out of the
// firmware. What they do follows that file (codal-core, MIT License, Copyright (c) 2017 Lancaster University):
//  - an async call starts its animation in MicroPython's display tick (drv_display.c, patched by
//    microbit-v2.1.2-spotpear.patch), as Python's display.scroll(wait=False) runs, so the one started last keeps the
//    display; it returns DEVICE_BUSY while another of CODAL's runs.
//  - a blocking call first waits for CODAL's animation, as in CODAL, then runs its own frames in the caller's fiber with
//    fiber_sleep between them, so it also works before MicroPython starts (Bluetooth pairing mode, in MicroBit::init).
//  - text scrolls with MicroPython's scroller (proportional, as Python's display.scroll), characters are drawn in
//    MicroPython's font (which is CODAL's BitmapFont), and images are pasted with CODAL's Image::paste.
//  - DISPLAY_EVT_ANIMATION_COMPLETE is raised when one of CODAL's animations ends or is stopped.
// build.sh copies this file to src/codal_app.
//
// SPDX-License-Identifier: MIT
//
// codal-core's AnimatedDisplay.cpp, from which the frames below are derived, carries this notice:
//
// The MIT License (MIT)
//
// Copyright (c) 2017 Lancaster University.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
// documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
// rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
// Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
// WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
// COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
// OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
#include "main.h"

using namespace codal;

extern "C" {
// drv_display.c and microbit_image.c
void microbit_display_stop(void);
void microbit_display_animate(void *iterable, int delay, bool clear, bool wait);
void *spotpear_display_iter(const char *text, size_t len);
bool spotpear_display_step(void *iter);
// here
int spotpear_codal_display_frame(void);
void spotpear_codal_display_done(void);
}

#define NOINLINE __attribute__((noinline))

namespace {
const int WIDTH = 5;

// CODAL's animation, in one place (smaller code than separate variables).
struct {
    volatile uint8_t mode; // its AnimationMode while it runs, else ANIMATION_MODE_NONE
    uint8_t kind;          // what spotpear_codal_display_frame draws
    char still;            // ANIMATION_MODE_PRINT_CHARACTER: the character to show, or 0 for an image already shown
    bool rendered;         // the moving image has been drawn once
    int8_t stride;         // how far the moving image moves each frame
    int16_t length, frameNo, position;
    const char *text; // ANIMATION_MODE_PRINT_TEXT and ANIMATION_MODE_SCROLL_TEXT
    Image *moving;    // ANIMATION_MODE_SCROLL_IMAGE and ANIMATION_MODE_ANIMATE_IMAGE(_WITH_CLEAR)
} a;

// What every call checks first: its delay, and that CODAL's display is free (async) or, as in CODAL, waits for it
// (blocking).
int ready(int delay, int least, bool async) {
    if (delay < least)
        return DEVICE_INVALID_PARAMETER;
    while (a.mode != ANIMATION_MODE_NONE) {
        if (async)
            return DEVICE_BUSY;
        fiber_sleep(10);
    }
    return DEVICE_OK;
}

// Runs the animation set up above: its first frame now, the rest in MicroPython's display tick (async) or here.
NOINLINE int run(uint8_t m, int delay, bool async) {
    a.kind = m;
    a.frameNo = 0;
    a.rendered = false;
    void *iter = spotpear_display_iter(m == ANIMATION_MODE_SCROLL_TEXT ? a.text : NULL, a.length);
    if (async) {
        target_disable_irq();
        microbit_display_animate(iter, delay, false, false);
        a.mode = m;
        target_enable_irq();
        return DEVICE_OK;
    }
    microbit_display_stop();
    a.mode = m;
    while (a.mode != ANIMATION_MODE_NONE) {
        if (!spotpear_display_step(iter)) {
            spotpear_codal_display_done();
            break;
        }
        fiber_sleep(delay);
    }
    return DEVICE_OK;
}

// A character: shown now when there is no delay (no animation), else held for the delay.
NOINLINE int character(char c, int delay, bool async) {
    if (int r = ready(delay, 0, async))
        return r;
    a.still = c;
    if (delay)
        return run(ANIMATION_MODE_PRINT_CHARACTER, delay, async);
    a.kind = ANIMATION_MODE_PRINT_CHARACTER;
    a.frameNo = 0;
    microbit_display_stop();
    spotpear_display_step(spotpear_display_iter(NULL, 0));
    return DEVICE_OK;
}

NOINLINE int words(ManagedString &kept, ManagedString &s, uint8_t m, int delay, bool async) {
    if (int r = ready(delay, 1, async))
        return r;
    if (m == ANIMATION_MODE_PRINT_TEXT && s.length() == 1)
        return character(s.charAt(0), 0, false);
    kept = s;
    a.text = s.toCharArray();
    a.length = s.length();
    return run(m, delay, async);
}

NOINLINE int pasted(Image &i, int x, int y, int alpha, int delay, bool async) {
    if (int r = ready(delay, 0, async))
        return r;
    microbit_display_stop();
    uBit.display.image.paste(i, x, y, alpha);
    a.still = 0;
    return delay ? run(ANIMATION_MODE_PRINT_CHARACTER, delay, async) : DEVICE_OK;
}

// scrollAsync(Image): from just off the display; animate: from startingPosition, or where its first frame fills it.
NOINLINE int moved(Image &kept, Image &i, int delay, int by, int from, uint8_t m, bool async) {
    if (int r = ready(delay, 1, async))
        return r;
    kept = i;
    a.moving = &kept;
    a.stride = by;
    if (m == ANIMATION_MODE_SCROLL_IMAGE)
        a.position = by < 0 ? WIDTH : -i.getWidth();
    else
        a.position = from == DISPLAY_ANIMATE_DEFAULT_POS ? WIDTH + by : from;
    return run(m, delay, async);
}

uint8_t animation(int autoClear) {
    return autoClear ? ANIMATION_MODE_ANIMATE_IMAGE_WITH_CLEAR : ANIMATION_MODE_ANIMATE_IMAGE;
}
} // namespace

// The next frame of CODAL's animation, for MicroPython's display code (microbit_image.c): -1 at its end, 0 when it is
// drawn on the display already, else a character to show.
int spotpear_codal_display_frame(void) {
    Image &shown = uBit.display.image;
    switch (a.kind) {
    case ANIMATION_MODE_PRINT_CHARACTER:
        return a.frameNo++ ? -1 : (uint8_t)a.still;
    case ANIMATION_MODE_PRINT_TEXT:
        if (a.frameNo < a.length)
            return (uint8_t)a.text[a.frameNo++];
        return a.frameNo++ == a.length ? ' ' : -1;
    case ANIMATION_MODE_SCROLL_IMAGE:
        shown.clear();
        if ((shown.paste(*a.moving, a.position, 0, 0) == 0 && a.rendered) || a.stride == 0)
            return -1;
        break;
    default: // ANIMATION_MODE_ANIMATE_IMAGE and ANIMATION_MODE_ANIMATE_IMAGE_WITH_CLEAR
        if (a.rendered && (a.stride == 0 || a.position <= WIDTH + a.stride - a.moving->getWidth())) {
            if (a.stride != 0 && a.kind == ANIMATION_MODE_ANIMATE_IMAGE_WITH_CLEAR)
                shown.clear();
            return -1;
        }
        if (a.position > 0) {
            // what is shown moves left by the stride (codal-core's Image::shiftLeft, on the 5x5 display)
            uint8_t *row = shown.getBitmap(), was[WIDTH];
            for (int y = 0; y < WIDTH; y++, row += WIDTH) {
                memcpy(was, row, WIDTH);
                for (int x = 0; x < WIDTH; x++)
                    row[x] = (unsigned)(x - a.stride) < WIDTH ? was[x - a.stride] : 0;
            }
        }
        shown.paste(*a.moving, a.position, 0, 0);
    }
    a.position += a.stride;
    a.rendered = true;
    return 0;
}

// CODAL's animation has ended, or MicroPython's display code has stopped or replaced it.
void spotpear_codal_display_done(void) {
    if (a.mode != ANIMATION_MODE_NONE) {
        a.mode = ANIMATION_MODE_NONE;
        Event(DEVICE_ID_DISPLAY, DISPLAY_EVT_ANIMATION_COMPLETE);
    }
}

AnimatedDisplay::AnimatedDisplay(Display &_display, uint16_t id) : display(_display) {
    this->id = id;
    this->status = DEVICE_COMPONENT_RUNNING;
}

// Not called: the animations run in MicroPython's display tick.
void AnimatedDisplay::periodicCallback() {}

AnimatedDisplay::~AnimatedDisplay() {}

void AnimatedDisplay::stopAnimation() {
    microbit_display_stop(); // MicroPython's animation, or CODAL's
    display.image.clear();
}

int AnimatedDisplay::printCharAsync(char c, int delay) {
    return character(c, delay, true);
}

int AnimatedDisplay::printChar(char c, int delay) {
    return character(c, delay, false);
}

int AnimatedDisplay::printAsync(ManagedString s, int delay) {
    if (s.length() == 1)
        return character(s.charAt(0), 0, true);
    return words(printingText, s, ANIMATION_MODE_PRINT_TEXT, delay, true);
}

int AnimatedDisplay::print(ManagedString s, int delay) {
    return words(printingText, s, ANIMATION_MODE_PRINT_TEXT, delay, false);
}

int AnimatedDisplay::printAsync(Image i, int x, int y, int alpha, int delay) {
    return pasted(i, x, y, alpha, delay, true);
}

int AnimatedDisplay::print(Image i, int x, int y, int alpha, int delay) {
    return pasted(i, x, y, alpha, delay, false);
}

int AnimatedDisplay::scrollAsync(ManagedString s, int delay) {
    return words(scrollingText, s, ANIMATION_MODE_SCROLL_TEXT, delay, true);
}

int AnimatedDisplay::scroll(ManagedString s, int delay) {
    return words(scrollingText, s, ANIMATION_MODE_SCROLL_TEXT, delay, false);
}

int AnimatedDisplay::scrollAsync(Image image, int delay, int stride) {
    return moved(scrollingImage, image, delay, stride, 0, ANIMATION_MODE_SCROLL_IMAGE, true);
}

int AnimatedDisplay::scroll(Image image, int delay, int stride) {
    return moved(scrollingImage, image, delay, stride, 0, ANIMATION_MODE_SCROLL_IMAGE, false);
}

// The image moves right to left by stride.
int AnimatedDisplay::animateAsync(Image image, int delay, int stride, int startingPosition, int autoClear) {
    return moved(scrollingImage, image, delay, -stride, startingPosition, animation(autoClear), true);
}

int AnimatedDisplay::animate(Image image, int delay, int stride, int startingPosition, int autoClear) {
    return moved(scrollingImage, image, delay, -stride, startingPosition, animation(autoClear), false);
}
