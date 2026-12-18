// SpotPear ESP32 firmware: the micro:bit's display for MakeCode extension modules (spotpear_codal.h,
// spcodal_display_*): CODAL's AnimatedDisplay over a 5x5 image, drawn as a grid of LEDs on the screen.
//
// The animations are codal-core's (source/drivers/AnimatedDisplay.cpp): scrolling text a column at a time in CODAL's
// 5x5 font with one blank column between characters, printing text a character at a time, scrolling and animating
// images, with CODAL's checks and returns. CODAL steps them in its 6 ms system tick; here spotpear_display_tick()
// steps them, called by an LVGL timer in the loop that draws the screen (spotpear_microbit.py), so nothing runs in
// another thread and an animation's step lands on the next frame the loop draws. A blocking call waits as CODAL's
// do (for a free display, then for its own animation to end), in fiber_sleep(), which lets the loop run.
//
// The LEDs are drawn by spotpear_matrix_* (spotpear_codal.c, over spotpear_microbit.py): nothing at all until the
// first display call, then the grid on LVGL's top layer until the program ends; each LED's level is its pixel
// (any pixel lit in black and white mode, CODAL's default) times the brightness, after the rotation.
//
// codal-core's AnimatedDisplay carries this notice:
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
//
// The rest SPDX-License-Identifier: MIT.
#include "MicroBit.h"
#include "spotpear_display.h"

using namespace codal;

namespace {

const int WIDTH = 5;

// uBit.display.image's data: the firmware's, never counted or freed.
struct {
    uint16_t refCount, width, height;
    uint8_t data[WIDTH * WIDTH];
} frame = {0xffff, WIDTH, WIDTH, {0}};

struct State {
    AnimationMode mode;
    int delay, tick;
    // Text: a copy of the string (malloc), the character and column being scrolled or printed.
    char *text;
    int length, scrollingChar, scrollingPosition, printingChar;
    // An image being scrolled or animated: a copy.
    Image *image;
    int position, stride;
    bool rendered;
    // The LEDs: CODAL's defaults once ready.
    bool ready, started, enabled;
    uint8_t brightness, rotation, displayMode;
    uint64_t last;
    uint8_t drawn[WIDTH * WIDTH];
    bool drawnValid;
} s;

Image screen() { return Image((ImageData *)(void *)&frame); }

void reset() {
    free(s.text);
    delete s.image;
    memset(&s, 0, sizeof(s));
    memset(frame.data, 0, sizeof(frame.data));
}

void ready() {
    if (!s.ready) {
        s.ready = true;
        s.enabled = true;
        s.brightness = 255;
    }
}

// The first display call shows the grid.
void start() {
    ready();
    if (!s.started) {
        s.started = true;
        s.drawnValid = false;
        s.last = spcodal_time_us() / 1000;
        spotpear_matrix_start(s.enabled);
    }
}

int charAt(int i) { return i < s.length ? (unsigned char)s.text[i] : ' '; }

bool free_display() { return s.mode == ANIMATION_MODE_NONE || s.mode == ANIMATION_MODE_STOPPED; }

void complete() {
    s.mode = ANIMATION_MODE_NONE;
    spcodal_event_fire(DEVICE_ID_DISPLAY, DISPLAY_EVT_ANIMATION_COMPLETE);
}

// CODAL waits for DISPLAY_EVT_FREE, then for its own DISPLAY_EVT_ANIMATION_COMPLETE; here the same in fiber_sleep(),
// in which LVGL's loop steps the animation.
void wait() {
    while (!free_display())
        spcodal_sleep_ms(10);
}

void updateScrollText() {
    Image d = screen();
    d.shiftLeft(1);
    if (s.scrollingPosition < BITMAP_FONT_WIDTH && s.scrollingChar < s.length) {
        BitmapFont font = BitmapFont::getSystemFont();
        const uint8_t *v = font.get(charAt(s.scrollingChar));
        if (v != NULL) {
            uint8_t mask = 1 << (BITMAP_FONT_WIDTH - s.scrollingPosition - 1);
            for (int y = 0; y < BITMAP_FONT_HEIGHT; y++, v++)
                if (*v & mask)
                    d.setPixelValue(WIDTH - 1, y, 255);
        }
    }
    s.scrollingPosition++;
    if (s.scrollingPosition == WIDTH + DISPLAY_SPACING) {
        s.scrollingPosition = 0;
        if (s.scrollingChar >= s.length) {
            complete();
            return;
        }
        s.scrollingChar++;
    }
}

void updatePrintText() {
    screen().print(charAt(s.printingChar), 0, 0);
    if (s.printingChar > s.length) {
        complete();
        return;
    }
    s.printingChar++;
}

void updateScrollImage() {
    Image d = screen();
    d.clear();
    if ((d.paste(*s.image, s.position, 0, 0) == 0 && s.rendered) || s.stride == 0) {
        complete();
        return;
    }
    s.position += s.stride;
    s.rendered = true;
}

void updateAnimateImage() {
    Image d = screen();
    if (s.position <= -s.image->getWidth() + (WIDTH + s.stride) && s.rendered) {
        if (s.mode == ANIMATION_MODE_ANIMATE_IMAGE_WITH_CLEAR)
            d.clear();
        complete();
        return;
    }
    if (s.position > 0)
        d.shiftLeft(-s.stride);
    d.paste(*s.image, s.position, 0, 0);
    if (s.stride == 0) {
        complete();
    }
    s.rendered = true;
    s.position += s.stride;
}

void update() {
    switch (s.mode) {
    case ANIMATION_MODE_SCROLL_TEXT:
        updateScrollText();
        break;
    case ANIMATION_MODE_PRINT_TEXT:
        updatePrintText();
        break;
    case ANIMATION_MODE_SCROLL_IMAGE:
        updateScrollImage();
        break;
    case ANIMATION_MODE_ANIMATE_IMAGE:
    case ANIMATION_MODE_ANIMATE_IMAGE_WITH_CLEAR:
        updateAnimateImage();
        break;
    case ANIMATION_MODE_PRINT_CHARACTER:
        complete();
        break;
    default:
        break;
    }
}

// The image at cell (x, y) of the grid, after the rotation.
int pixel(int x, int y) {
    switch (s.rotation) {
    case MATRIX_DISPLAY_ROTATION_90:
        return frame.data[(WIDTH - 1 - x) * WIDTH + y];
    case MATRIX_DISPLAY_ROTATION_180:
        return frame.data[(WIDTH - 1 - y) * WIDTH + (WIDTH - 1 - x)];
    case MATRIX_DISPLAY_ROTATION_270:
        return frame.data[x * WIDTH + (WIDTH - 1 - y)];
    default:
        return frame.data[y * WIDTH + x];
    }
}

void redraw() {
    if (!s.started)
        return;
    uint8_t levels[WIDTH * WIDTH];
    bool grey = s.displayMode == DISPLAY_MODE_GREYSCALE || s.displayMode == DISPLAY_MODE_GREYSCALE_LIGHT_SENSE;
    for (int y = 0; y < WIDTH; y++)
        for (int x = 0; x < WIDTH; x++) {
            int p = pixel(x, y);
            p = grey ? p : (p ? 255 : 0);
            levels[y * WIDTH + x] = (uint8_t)((p * s.brightness + 127) / 255);
        }
    if (s.drawnValid && memcmp(levels, s.drawn, sizeof(levels)) == 0)
        return;
    memcpy(s.drawn, levels, sizeof(levels));
    s.drawnValid = true;
    spotpear_matrix_draw(levels);
}

// An image the animation keeps: a copy (the module may free its own).
void keep(const ImageData *data) {
    delete s.image;
    s.image = data ? new Image(data->width, data->height, data->data) : new Image();
}

// CODAL's members (AnimatedDisplay.cpp), with `display.image` the frame.

int printCharAsync(char c, int delay) {
    if (delay < 0)
        return DEVICE_INVALID_PARAMETER;
    if (!free_display())
        return DEVICE_BUSY;
    screen().print(c, 0, 0);
    if (delay > 0) {
        s.delay = delay;
        s.tick = 0;
        s.mode = ANIMATION_MODE_PRINT_CHARACTER;
    }
    return DEVICE_OK;
}

int printAsync(const char *text, int len, int delay) {
    if (len == 1)
        return printCharAsync(text[0], 0);
    if (delay <= 0)
        return DEVICE_INVALID_PARAMETER;
    if (!free_display())
        return DEVICE_BUSY;
    free(s.text);
    s.text = (char *)malloc(len + 1);
    if (s.text == NULL)
        return DEVICE_NO_RESOURCES;
    memcpy(s.text, text, len);
    s.length = len;
    s.printingChar = 0;
    s.delay = delay;
    s.tick = 0;
    s.mode = ANIMATION_MODE_PRINT_TEXT;
    return DEVICE_OK;
}

int printImageAsync(const ImageData *data, int x, int y, int alpha, int delay) {
    if (delay < 0)
        return DEVICE_INVALID_PARAMETER;
    if (!free_display())
        return DEVICE_BUSY;
    Image i((ImageData *)data);
    screen().paste(i, x, y, alpha);
    if (delay > 0) {
        s.delay = delay;
        s.tick = 0;
        s.mode = ANIMATION_MODE_PRINT_CHARACTER;
    }
    return DEVICE_OK;
}

int scrollAsync(const char *text, int len, int delay) {
    if (delay <= 0)
        return DEVICE_INVALID_PARAMETER;
    if (!free_display())
        return DEVICE_BUSY;
    free(s.text);
    s.text = (char *)malloc(len + 1);
    if (s.text == NULL)
        return DEVICE_NO_RESOURCES;
    memcpy(s.text, text, len);
    s.length = len;
    s.scrollingPosition = 0;
    s.scrollingChar = 0;
    s.delay = delay;
    s.tick = 0;
    s.mode = ANIMATION_MODE_SCROLL_TEXT;
    return DEVICE_OK;
}

int scrollImageAsync(const ImageData *data, int delay, int stride) {
    if (delay <= 0)
        return DEVICE_INVALID_PARAMETER;
    if (!free_display())
        return DEVICE_BUSY;
    keep(data);
    s.position = stride < 0 ? WIDTH : -s.image->getWidth();
    s.stride = stride;
    s.rendered = false;
    s.delay = stride == 0 ? 0 : delay;
    s.tick = 0;
    s.mode = ANIMATION_MODE_SCROLL_IMAGE;
    return DEVICE_OK;
}

int animateAsync(const ImageData *data, int delay, int stride, int startingPosition, int autoClear) {
    if (delay <= 0)
        return DEVICE_INVALID_PARAMETER;
    if (!free_display())
        return DEVICE_BUSY;
    keep(data);
    // Right to left, as scrolling text goes.
    stride = -stride;
    s.position = startingPosition == DISPLAY_ANIMATE_DEFAULT_POS ? WIDTH + stride : startingPosition;
    s.stride = stride;
    s.rendered = false;
    s.delay = stride == 0 ? 0 : delay;
    s.tick = delay - 1;
    s.mode = autoClear ? ANIMATION_MODE_ANIMATE_IMAGE_WITH_CLEAR : ANIMATION_MODE_ANIMATE_IMAGE;
    return DEVICE_OK;
}

// A blocking member: CODAL's checks, then wait for a free display, start the animation, wait for it to end.
template <typename Start> int blocking(bool bad, Start startIt, bool waitForIt = true) {
    if (bad)
        return DEVICE_INVALID_PARAMETER;
    wait();
    if (s.mode != ANIMATION_MODE_NONE)
        return DEVICE_CANCELLED;
    int r = startIt();
    if (r == DEVICE_OK && waitForIt)
        wait();
    return r;
}

} // namespace

extern "C" {

void *spcodal_display_data(void) { return &frame; }

void spcodal_display_changed(void *data) {
    if (data == &frame) {
        start();
    }
}

int spcodal_display_text(int scroll, const char *text, int len, int delay, int async) {
    start();
    if (scroll) {
        if (async)
            return scrollAsync(text, len, delay);
        return blocking(delay <= 0, [&] { return scrollAsync(text, len, delay); });
    }
    if (async)
        return printAsync(text, len, delay);
    if (delay <= 0)
        return DEVICE_INVALID_PARAMETER;
    if (len == 1) {
        wait();
        return s.mode != ANIMATION_MODE_NONE ? DEVICE_CANCELLED : printCharAsync(text[0], 0);
    }
    return blocking(false, [&] { return printAsync(text, len, delay); });
}

int spcodal_display_char(int c, int delay, int async) {
    start();
    if (async)
        return printCharAsync((char)c, delay);
    return blocking(delay < 0, [&] { return printCharAsync((char)c, delay); }, delay > 0);
}

int spcodal_display_image(int kind, const void *data, int a, int b, int c, int delay, int async) {
    start();
    const ImageData *i = (const ImageData *)data;
    switch (kind) {
    case SPCODAL_DISPLAY_PRINT:
        if (async)
            return printImageAsync(i, a, b, c, delay);
        return blocking(delay < 0, [&] { return printImageAsync(i, a, b, c, delay); }, delay > 0);
    case SPCODAL_DISPLAY_SCROLL:
        if (async)
            return scrollImageAsync(i, delay, a);
        return blocking(delay <= 0, [&] { return scrollImageAsync(i, delay, a); });
    case SPCODAL_DISPLAY_ANIMATE:
        if (async)
            return animateAsync(i, delay, a, b, c);
        return blocking(delay <= 0, [&] { return animateAsync(i, delay, a, b, c); });
    default:
        return DEVICE_INVALID_PARAMETER;
    }
}

void spcodal_display_stop(void) {
    start();
    if (s.mode != ANIMATION_MODE_NONE)
        complete();
    screen().clear();
}

int spcodal_display_set(int what, int value) {
    ready();
    switch (what) {
    case SPCODAL_DISPLAY_BRIGHTNESS:
        if (value >= 0) {
            start();
            s.brightness = value > 255 ? 255 : value;
        }
        return s.brightness;
    case SPCODAL_DISPLAY_ENABLED:
        if (value >= 0) {
            start();
            if (s.enabled != (value != 0)) {
                s.enabled = value != 0;
                spotpear_matrix_enable(s.enabled);
            }
        }
        return s.enabled;
    case SPCODAL_DISPLAY_ROTATION:
        if (value >= 0)
            s.rotation = value & 3;
        return s.rotation;
    case SPCODAL_DISPLAY_MODE:
        if (value >= 0)
            s.displayMode = value & 3;
        return s.displayMode;
    case SPCODAL_DISPLAY_CLEAR:
        start();
        screen().clear();
        return DEVICE_OK;
    default:
        return DEVICE_INVALID_PARAMETER;
    }
}

// The LVGL timer: one step of the animation when its delay is up, then the LEDs that changed.
void spotpear_display_tick(void) {
    uint64_t now = spcodal_time_us() / 1000;
    int elapsed = (int)(now - s.last);
    s.last = now;
    if (s.mode != ANIMATION_MODE_NONE && s.mode != ANIMATION_MODE_STOPPED) {
        s.tick += elapsed;
        if (s.tick >= s.delay) {
            s.tick = 0;
            update();
        }
    }
    redraw();
}

void spotpear_display_soft_reset(void) {
    reset();
}

} // extern "C"
