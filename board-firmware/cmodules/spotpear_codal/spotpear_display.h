// SpotPear ESP32 firmware: between the micro:bit's display and buttons for MakeCode extension modules
// (spotpear_display.cpp, spotpear_buttons.c) and MicroPython (spotpear_codal.c, which calls spotpear_microbit.py).
//
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_DISPLAY_H
#define SPOTPEAR_DISPLAY_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// The LED grid on the screen (spotpear_microbit.py): shown (or made hidden) from now on, with an LVGL timer calling
// spotpear_display_tick() in the loop that draws the screen; the 25 LEDs' levels (0..255, row by row); hidden or
// shown again.
void spotpear_matrix_start(int shown);
void spotpear_matrix_draw(const uint8_t *levels);
void spotpear_matrix_enable(int shown);
void spotpear_display_tick(void);
void spotpear_display_soft_reset(void);

// The board's buttons for CODAL (spotpear_microbit.buttons()): A's and B's GPIO (active low, pulled up), or
// SPOTPEAR_BUTTON_TOUCH for the touch screen, or SPOTPEAR_BUTTON_NONE; the logo is the touch screen or none.
#define SPOTPEAR_BUTTON_NONE (-1)
#define SPOTPEAR_BUTTON_TOUCH (-2)
typedef struct {
    int a, b, logo;
} spotpear_board_buttons_t;
void spotpear_board_buttons(spotpear_board_buttons_t *buttons);
// The touch screen, from MicroPython's thread (an LVGL timer of spotpear_microbit.py): pressed or not.
void spotpear_buttons_touch(int pressed);
// One poll of every button (the 6 ms timer).
void spotpear_buttons_poll(void);
// A listener for this source: the board's buttons start polling for one of theirs, and for DEVICE_ID_BUTTON_AB A
// and B leave their clicks to A+B, as on the micro:bit.
void spotpear_buttons_listened(int id);
void spotpear_buttons_soft_reset(void);
// The poll timer: started with the first button, stopped at a soft reset.
void spotpear_buttons_timer(int on);
// A GPIO's level, and a pin button's GPIO set up as an input with that pull (0 none, 1 down, 2 up).
int spotpear_gpio_level(int gpio);
void spotpear_gpio_input(int gpio, int pull);

#ifdef __cplusplus
}
#endif

#endif // SPOTPEAR_DISPLAY_H
