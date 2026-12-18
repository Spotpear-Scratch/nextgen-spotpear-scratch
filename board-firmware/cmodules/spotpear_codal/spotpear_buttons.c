// SpotPear ESP32 firmware: the micro:bit's buttons for MakeCode extension modules (spotpear_codal.h,
// spcodal_button*): uBit.buttonA, buttonB, buttonAB, uBit.logo and MicroBitButton(pin, id, ...).
//
// Each button is codal-core's Button (source/drivers/Button.cpp): polled every 6 ms (CODAL's system tick), a
// counter that follows the input (sigma, 0..12) makes the state change at 8 up and 2 down, so bounces of a few
// milliseconds never show; DOWN and UP, then CLICK or LONG_CLICK (1 s) with all events, and HOLD after 1.5 s, from
// the button's id. A+B is codal-core's MultiButton (source/drivers/MultiButton.cpp) over A's and B's events: once
// something listens to DEVICE_ID_BUTTON_AB, A and B send only DOWN and UP and A+B decides the clicks, as on the
// micro:bit (codal-microbit-v2 MicroBit.cpp).
//
// The inputs: a GPIO, active low unless said otherwise (the boards' buttons and the pins), or the touch screen,
// which MicroPython's thread reports (spotpear_microbit.py, from LVGL's touch reading). The poll runs in ESP-IDF's
// timer task and only fires events (spcodal_event_fire); the members read the state.
//
// codal-core carries this notice:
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
#include <stdbool.h>
#include <stdint.h>
#include <string.h>

#include "spotpear_codal.h"
#include "spotpear_display.h"

// CODAL's numbers (codal_constants.h is C++ only through MicroBit.h).
#define ID_BUTTON_A (1)
#define ID_BUTTON_B (2)
#define ID_BUTTON_AB (3)
#define ID_LOGO (121)
#define EVT_DOWN (1)
#define EVT_UP (2)
#define EVT_CLICK (3)
#define EVT_LONG_CLICK (4)
#define EVT_HOLD (5)
#define SIMPLE_EVENTS (0)
#define ALL_EVENTS (1)
#define SIGMA_MIN (0)
#define SIGMA_MAX (12)
#define SIGMA_THRESH_HI (8)
#define SIGMA_THRESH_LO (2)
#define LONG_CLICK_MS (1000)
#define HOLD_MS (1500)
#define DEVICE_OK (0)
#define DEVICE_INVALID_PARAMETER (-1001)
#define DEVICE_NO_RESOURCES (-1005)

#define BUTTONS (16)
// A+B's sub-buttons' state (MultiButton's status bits).
#define AB_STATE_1 (0x01)
#define AB_STATE_2 (0x02)
#define AB_HOLD_1 (0x04)
#define AB_HOLD_2 (0x08)
#define AB_SUPPRESSED_1 (0x10)
#define AB_SUPPRESSED_2 (0x20)

typedef struct {
    uint16_t id;     // 0: free
    int8_t gpio;     // or SPOTPEAR_BUTTON_TOUCH
    uint8_t active_high, config, enabled, sigma, pressed, held;
    uint16_t clicks;
    uint64_t down_ms;
} button_t;

static button_t buttons[BUTTONS];
static spotpear_board_buttons_t board;
static bool board_known, running;
static volatile uint8_t touch_pressed;
// A+B (MultiButton): its status bits, its presses, its events' configuration.
static uint8_t ab_status, ab_config = SIMPLE_EVENTS;
static uint16_t ab_clicks;
static bool ab_listened;

static uint64_t now_ms(void) {
    return spcodal_time_us() / 1000;
}

static button_t *find(int id) {
    for (int i = 0; i < BUTTONS; i++) {
        if (buttons[i].id == id) {
            return &buttons[i];
        }
    }
    return NULL;
}

static void event(int id, int value) {
    spcodal_event_fire(id, value);
}

static int ab_bit(int id, int bit1) {
    return id == ID_BUTTON_A ? bit1 : bit1 << 1;
}

// codal-core MultiButton::onButtonEvent, for A's and B's DOWN, HOLD and UP.
static void ab_event(button_t *b, int value) {
    int id = b->id, other = id == ID_BUTTON_A ? ID_BUTTON_B : ID_BUTTON_A;
    switch (value) {
        case EVT_DOWN:
            ab_status |= ab_bit(id, AB_STATE_1);
            if (ab_status & ab_bit(other, AB_STATE_1)) {
                event(ID_BUTTON_AB, EVT_DOWN);
                ab_clicks++;
            }
            break;
        case EVT_HOLD:
            ab_status |= ab_bit(id, AB_HOLD_1);
            if (ab_status & ab_bit(other, AB_HOLD_1)) {
                event(ID_BUTTON_AB, EVT_HOLD);
            }
            break;
        case EVT_UP:
            if (ab_status & ab_bit(other, AB_STATE_1)) {
                event(ID_BUTTON_AB, EVT_UP);
                if ((ab_status & ab_bit(id, AB_HOLD_1)) && (ab_status & ab_bit(other, AB_HOLD_1))) {
                    event(ID_BUTTON_AB, EVT_LONG_CLICK);
                } else {
                    event(ID_BUTTON_AB, EVT_CLICK);
                }
                ab_status |= ab_bit(other, AB_SUPPRESSED_1);
            } else if (!(ab_status & ab_bit(id, AB_SUPPRESSED_1)) && ab_config == ALL_EVENTS) {
                event(id, (ab_status & ab_bit(id, AB_HOLD_1)) ? EVT_LONG_CLICK : EVT_CLICK);
            }
            ab_status &= ~(ab_bit(id, AB_STATE_1) | ab_bit(id, AB_HOLD_1) | ab_bit(id, AB_SUPPRESSED_1));
            break;
    }
}

static int active(button_t *b) {
    if (b->gpio == SPOTPEAR_BUTTON_TOUCH) {
        return touch_pressed;
    }
    return spotpear_gpio_level(b->gpio) == b->active_high;
}

static void send(button_t *b, int value) {
    event(b->id, value);
    if (b->id == ID_BUTTON_A || b->id == ID_BUTTON_B) {
        ab_event(b, value);
    }
}

// codal-core Button::periodicCallback.
static void poll(button_t *b) {
    if (active(b)) {
        if (b->sigma < SIGMA_MAX) {
            b->sigma++;
        }
    } else if (b->sigma > SIGMA_MIN) {
        b->sigma--;
    }
    uint64_t t = now_ms();
    if (b->sigma > SIGMA_THRESH_HI && !b->pressed) {
        b->pressed = 1;
        b->clicks++;
        b->down_ms = t;
        send(b, EVT_DOWN);
    }
    if (b->sigma < SIGMA_THRESH_LO && b->pressed) {
        b->pressed = 0;
        b->held = 0;
        send(b, EVT_UP);
        if (b->config == ALL_EVENTS) {
            event(b->id, t - b->down_ms >= LONG_CLICK_MS ? EVT_LONG_CLICK : EVT_CLICK);
        }
    }
    if (b->pressed && !b->held && t - b->down_ms >= HOLD_MS) {
        b->held = 1;
        send(b, EVT_HOLD);
    }
}

void spotpear_buttons_poll(void) {
    for (int i = 0; i < BUTTONS; i++) {
        if (buttons[i].id && buttons[i].enabled) {
            poll(&buttons[i]);
        }
    }
}

static button_t *add(int id, int gpio, int config, int active_high) {
    button_t *b = find(id);
    if (b == NULL) {
        b = find(0);
    }
    if (b == NULL) {
        return NULL;
    }
    memset(b, 0, sizeof(*b));
    b->id = id;
    b->gpio = gpio;
    b->active_high = active_high;
    b->config = config;
    b->enabled = 1;
    // Already held: pressed from the start, without events (CODAL's would have sent them at boot).
    if (active(b)) {
        b->sigma = SIGMA_MAX;
        b->pressed = 1;
        b->down_ms = now_ms();
    }
    if (!running) {
        running = true;
        spotpear_buttons_timer(1);
    }
    return b;
}

// The board's buttons, the first time a module asks for one.
static void board_buttons(void) {
    if (board_known) {
        return;
    }
    board_known = true;
    spotpear_board_buttons(&board);
    int a_b_config = ab_listened ? SIMPLE_EVENTS : ALL_EVENTS;
    if (board.a != SPOTPEAR_BUTTON_NONE) {
        if (board.a >= 0) {
            spotpear_gpio_input(board.a, 2);
        }
        add(ID_BUTTON_A, board.a, a_b_config, 0);
    }
    if (board.b != SPOTPEAR_BUTTON_NONE) {
        if (board.b >= 0) {
            spotpear_gpio_input(board.b, 2);
        }
        add(ID_BUTTON_B, board.b, a_b_config, 0);
    }
    if (board.logo != SPOTPEAR_BUTTON_NONE) {
        add(ID_LOGO, board.logo, ALL_EVENTS, 0);
    }
}

void spotpear_buttons_touch(int pressed) {
    touch_pressed = pressed != 0;
}

void spotpear_buttons_listened(int id) {
    if (id == ID_BUTTON_AB && !ab_listened) {
        ab_listened = true;
        ab_config = ALL_EVENTS;
        button_t *a = find(ID_BUTTON_A), *b = find(ID_BUTTON_B);
        if (a) {
            a->config = SIMPLE_EVENTS;
        }
        if (b) {
            b->config = SIMPLE_EVENTS;
        }
    }
    if (id == ID_BUTTON_A || id == ID_BUTTON_B || id == ID_BUTTON_AB || id == ID_LOGO) {
        board_buttons();
    }
}

int spcodal_button_add(int id, int pin, int config, int pull, int active_high) {
    int gpio = spcodal_pin_gpio(pin);
    spotpear_gpio_input(gpio, pull);
    return add(id, gpio, config, active_high) ? DEVICE_OK : DEVICE_NO_RESOURCES;
}

int spcodal_button_remove(int id) {
    button_t *b = find(id);
    if (b) {
        b->id = 0;
    }
    return DEVICE_OK;
}

// uBit's buttons tell themselves by their text (MicroBit.h); a button on a pin by its id.
static int id_of(intptr_t key) {
    if ((uintptr_t)key < 0x10000) {
        return (int)key;
    }
    const char *what = (const char *)(uintptr_t)key;
    static const char *const names[] = {
        "the micro:bit's button A", "the micro:bit's button B", "the micro:bit's buttons A and B", "the touch logo",
    };
    static const int ids[] = {ID_BUTTON_A, ID_BUTTON_B, ID_BUTTON_AB, ID_LOGO};
    for (int i = 0; i < 4; i++) {
        if (strcmp(what, names[i]) == 0) {
            board_buttons();
            if (ids[i] != ID_BUTTON_AB && find(ids[i]) == NULL) {
                spcodal_unsupported(names[i]);
            }
            return ids[i];
        }
    }
    spcodal_unsupported(what);
    return 0;
}

int spcodal_button(intptr_t key, int what, int value) {
    int id = id_of(key);
    if (id == ID_BUTTON_AB) {
        if (find(ID_BUTTON_A) == NULL || find(ID_BUTTON_B) == NULL) {
            spcodal_unsupported("the micro:bit's buttons A and B");
        }
        switch (what) {
            case SPCODAL_BUTTON_PRESSED:
                return (ab_status & (AB_STATE_1 | AB_STATE_2)) == (AB_STATE_1 | AB_STATE_2);
            case SPCODAL_BUTTON_WAS_PRESSED: {
                uint32_t irq = spcodal_disable_irq();
                int n = ab_clicks;
                ab_clicks = 0;
                spcodal_enable_irq(irq);
                return n;
            }
            case SPCODAL_BUTTON_EVENTS:
                ab_config = value;
                return DEVICE_OK;
            default:
                return DEVICE_OK;
        }
    }
    button_t *b = find(id);
    if (b == NULL) {
        return DEVICE_INVALID_PARAMETER;
    }
    switch (what) {
        case SPCODAL_BUTTON_PRESSED:
            return b->pressed;
        case SPCODAL_BUTTON_WAS_PRESSED: {
            uint32_t irq = spcodal_disable_irq();
            int n = b->clicks;
            b->clicks = 0;
            spcodal_enable_irq(irq);
            return n;
        }
        case SPCODAL_BUTTON_EVENTS:
            b->config = value;
            return DEVICE_OK;
        case SPCODAL_BUTTON_ENABLE:
            b->enabled = value != 0;
            return DEVICE_OK;
        default:
            return DEVICE_INVALID_PARAMETER;
    }
}

void spotpear_buttons_soft_reset(void) {
    if (running) {
        spotpear_buttons_timer(0);
    }
    memset(buttons, 0, sizeof(buttons));
    memset(&board, 0, sizeof(board));
    board_known = running = ab_listened = false;
    touch_pressed = 0;
    ab_status = 0;
    ab_clicks = 0;
    ab_config = SIMPLE_EVENTS;
}
