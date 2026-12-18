// SpotPear ESP32 firmware: the C interface of the CODAL-shaped runtime for MakeCode extension modules.
//
// A MakeCode extension's C++ is compiled for an ESP32 board against the headers next to this one: MicroBit.h and
// friends give CODAL's class and method names (uBit.io.P0.setDigitalValue, uBit.i2c.write, MicroBitEvent,
// fiber_sleep, ...) as inline C++ that calls the functions below. Only these functions, MakeCode's runtime helpers
// (pxt::mkString, ...) and the C library are entries of the firmware's function table (spotpear_esp_abi.h), so a
// module depends on a small C interface, not on the layout of C++ objects in the firmware.
//
// Pins: `n` is a micro:bit pin number (P0..P20 are 0..20) or a CODAL pin id (MICROBIT_ID_IO_P0 + n). It is the
// board's pin n of spotpear.PIN_MAP, the pin ids the editor's pin menus give on that board; a pin the board does
// not have raises "the micro:bit's pin P<n>: not on this board".
//
// Contexts: MicroPython's own thread and the fibers (create_fiber: MicroPython threads that hold the GIL while they
// run, so fibers take turns as in CODAL) may call everything. An interrupt or a timer callback may only fire an
// event (spcodal_event_fire) and touch pins; handlers and Actions run later, in MicroPython's thread.
//
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_CODAL_H
#define SPOTPEAR_CODAL_H

#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// The CODAL pull modes (codal::PullMode): 0 none, 1 down, 2 up.
int spcodal_pin_get_digital(int n);
int spcodal_pin_set_digital(int n, int value);
int spcodal_pin_get_analog(int n);                 // 0..1023
int spcodal_pin_set_analog(int n, int value);      // PWM duty 0..1023
int spcodal_pin_set_analog_period_us(int n, int period_us);
int spcodal_pin_get_analog_period_us(int n);
int spcodal_pin_set_pull(int n, int pull);
int spcodal_pin_set_servo(int n, int angle, int range, int center);
int spcodal_pin_set_servo_pulse_us(int n, int pulse_us);
// MICROBIT_PIN_EVENT_*: edges fire MICROBIT_PIN_EVT_RISE/FALL, pulses MICROBIT_PIN_EVT_PULSE_HI/LO (value: the
// pulse in microseconds) from `source` (the pin's CODAL id: MICROBIT_ID_IO_P0 + n for uBit.io.Pn).
int spcodal_pin_event_on(int n, int type, int source);
int spcodal_pin_gpio(int n);                       // the board's GPIO; raises if there is none
// WS2812 (NeoPixel) bytes out of pin n, as MicroPython's neopixel module sends them (machine.bitstream).
void spcodal_ws2812(int n, const uint8_t *data, int len);

// CODAL's I2C on the board's I2C engine (spotpear_engines.i2c()): addresses are 8-bit (the 7-bit address << 1).
// 0 or MICROBIT_I2C_ERROR (-1010).
int spcodal_i2c_write(int address, const uint8_t *data, int len, int repeated);
int spcodal_i2c_read(int address, uint8_t *data, int len, int repeated);
int spcodal_i2c_set_frequency(int hz);
int spcodal_i2c_redirect(int sda, int scl);

// SPI on the board's SPI engine #1 (spotpear_engines.enable_spi: software SPI on these boards, whose hardware SPI
// drives the display). configure() gives the pins (miso < 0: none), the clock in Hz and the SPI mode (0..3); the
// engine is made again only when they change. A transfer clocks max(txlen, rxlen) bytes: tx then zeros out, the
// first rxlen bytes in. 0, or DEVICE_SPI_ERROR (-1014) before configure().
int spcodal_spi_configure(int mosi, int miso, int sck, int hz, int mode);
int spcodal_spi_transfer(const uint8_t *tx, int txlen, uint8_t *rx, int rxlen);

// Files on the board's filesystem (MicroPython's), for CODAL's data logger and key-value storage. size and read
// return -1 for a missing file; write (append or replace) and remove return a negative errno when the
// filesystem refuses (-28: full).
int spcodal_file_size(const char *path);
int spcodal_file_read(const char *path, int offset, uint8_t *data, int len);
int spcodal_file_write(const char *path, const uint8_t *data, int len, int append);
int spcodal_file_remove(const char *path);

// uBit.serial: the board's console until redirect() puts it on two pins (a UART).
int spcodal_serial_write(const uint8_t *data, int len);
int spcodal_serial_read(uint8_t *data, int len, int mode); // mode: CODAL SerialMode (ASYNC 0, SYNC_SPINWAIT 1, SYNC_SLEEP 2)
int spcodal_serial_readable(void);
int spcodal_serial_redirect(int tx, int rx);
int spcodal_serial_baud(int baud);
int spcodal_serial_vprintf(const char *format, va_list args);

uint64_t spcodal_time_us(void);
void spcodal_wait_us(uint32_t us);   // busy wait
void spcodal_sleep_ms(uint32_t ms);  // fiber_sleep: lets fibers and MicroPython's callbacks run
int spcodal_random(int max);         // 0..max-1

// CODAL's system_timer_event_every_us / _after_us: the event (source, value) after period_us, again and again when
// repeat. One timer per (source, value): a new one replaces it. cancel stops it.
int spcodal_timer_event(int source, int value, uint64_t period_us, int repeat);
int spcodal_timer_cancel(int source, int value);

// create_fiber(fn) or create_fiber(fn, arg): fn runs in a fiber of its own.
int spcodal_create_fiber(void (*fn)(void *), void *arg, int with_arg);

// The message bus. MICROBIT_ID_ANY and MICROBIT_EVT_ANY (0) match every source or value. A listener is
// (call, handler, arg): the bus calls call(handler, arg, source, value, timestamp), a function of the module (MicroBit.h
// has one per kind of CODAL handler), so no C++ object crosses the interface. listen() with the same handler and arg
// again does nothing; ignore() removes the listeners with that handler.
typedef void (*spcodal_call_t)(void *handler, void *arg, int source, int value, uint64_t timestamp);
void spcodal_event_fire(int source, int value);
int spcodal_listen(int source, int value, spcodal_call_t call, void *handler, void *arg);
int spcodal_ignore(int source, int value, void *handler);

// The micro:bit's LED matrix (uBit.display, spotpear_display.cpp): a 5x5 grid of LEDs drawn on LVGL's top layer
// (modules-common/spotpear_microbit.py) from the first call on, over what the program draws and without touching
// it, until the program ends. CODAL's AnimatedDisplay runs there: an animation steps in LVGL's loop; a blocking
// call (async 0) waits for the display and for its animation in fiber_sleep() as CODAL's do; an async call while
// an animation runs returns DEVICE_BUSY; DISPLAY_EVT_ANIMATION_COMPLETE comes from DEVICE_ID_DISPLAY. Images are
// passed as their ImageData (MicroBit.h) and copied. The returns are CODAL's (DEVICE_OK, DEVICE_BUSY,
// DEVICE_INVALID_PARAMETER, DEVICE_CANCELLED).
#define SPCODAL_DISPLAY_PRINT 0    // print the image at (a, b), alpha c
#define SPCODAL_DISPLAY_SCROLL 1   // scroll the image by stride a
#define SPCODAL_DISPLAY_ANIMATE 2  // animate the image by stride a from column b (DISPLAY_ANIMATE_DEFAULT_POS), autoClear c
#define SPCODAL_DISPLAY_BRIGHTNESS 0 // spcodal_display_set: 0..255 (CODAL's default 255)
#define SPCODAL_DISPLAY_ENABLED 1    // 1 shown, 0 hidden (enable(), disable())
#define SPCODAL_DISPLAY_ROTATION 2   // DisplayRotation
#define SPCODAL_DISPLAY_MODE 3       // DisplayMode: black and white (CODAL's default) or greyscale
#define SPCODAL_DISPLAY_CLEAR 4      // clear(): every LED off
void *spcodal_display_data(void);                 // uBit.display.image's ImageData: 5x5, reference count 0xffff
void spcodal_display_changed(void *data);         // an Image changed this read-only ImageData: drawn if the display's
int spcodal_display_text(int scroll, const char *text, int len, int delay, int async); // scroll or print a string
int spcodal_display_char(int c, int delay, int async);                                 // printChar
int spcodal_display_image(int kind, const void *data, int a, int b, int c, int delay, int async);
void spcodal_display_stop(void);                  // stopAnimation(): ends the animation and clears the display
int spcodal_display_set(int what, int value);     // SPCODAL_DISPLAY_*; value < 0 reads it

// The micro:bit's buttons (uBit.buttonA, buttonB, buttonAB, uBit.logo) and buttons on pins (MicroBitButton(pin, id,
// ...)), spotpear_buttons.c: CODAL's Button and MultiButton polled every 6 ms, debounced as CODAL does, with CODAL's
// events from the button's id (DOWN, UP, CLICK, LONG_CLICK, HOLD; A+B's from DEVICE_ID_BUTTON_AB). A is the board's
// first button, B its second or the touch screen, the logo the touch screen (spotpear_microbit.py says which); a
// button the board does not have raises.
#define SPCODAL_BUTTON_PRESSED 0       // spcodal_button: isPressed()
#define SPCODAL_BUTTON_WAS_PRESSED 1   // wasPressed(): the presses since the last call
#define SPCODAL_BUTTON_EVENTS 2        // setEventConfiguration(value)
#define SPCODAL_BUTTON_ENABLE 3        // enable() 1, disable() 0
int spcodal_button_add(int id, int pin, int config, int pull, int active_high); // pull: 0 none, 1 down, 2 up
int spcodal_button_remove(int id);
int spcodal_button(intptr_t key, int what, int value); // key: the id, or the text of one of uBit's buttons

// The chip's temperature sensor in degrees Celsius (uBit.thermometer: the micro:bit's is its chip's too).
int spcodal_temperature(void);
// Whether pin n is touched (Pin::isTouched): its GPIO's touch channel; raises on a board without touch pads.
int spcodal_pin_touched(int n);

// Something the board does not have (the display, the accelerometer, the radio, ...): raises in MicroPython.
void spcodal_unsupported(const char *what);
void spcodal_panic(int code);
uint32_t spcodal_disable_irq(void);
void spcodal_enable_irq(uint32_t state);
// CMSIS's __disable_irq / __enable_irq / __get_PRIMASK: interrupts off on this core until on() (they nest).
void spcodal_irq_off(void);
void spcodal_irq_on(void);
int spcodal_irq_is_off(void);
void spcodal_reset(void);

#ifdef __cplusplus
}
#endif

#endif // SPOTPEAR_CODAL_H
