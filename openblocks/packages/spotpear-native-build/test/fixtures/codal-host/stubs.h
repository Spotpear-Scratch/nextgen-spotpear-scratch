// The firmware's C interface (spotpear_codal.h) as recording stubs, for compiling the CODAL-shaped headers into a
// host program: each call is printed, so a test compares what a header did with what the firmware would be asked.
// The ESP32's GPIO registers are an array (SPNRF_GPIO_REG), and micro:bit pin n is GPIO PIN_GPIO[n].
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <stdarg.h>

uint32_t fake_gpio[0x140 / 4];
#define SPNRF_GPIO_REG(offset) (fake_gpio[(offset) / 4])

#include "MicroBit.h"

int PIN_GPIO[21] = {2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 21, 33, 12, 13, 14, 15, 16, -1, -1, 40, 41};
uint64_t now_us = 1000;

extern "C" {
int spcodal_pin_gpio(int n) {
    printf("gpio(%d)\n", n);
    if (PIN_GPIO[n] < 0) {
        printf("raise: no pin P%d\n", n);
        exit(0);
    }
    return PIN_GPIO[n];
}
int spcodal_pin_get_digital(int n) { printf("get_digital(%d)\n", n); return 0; }
int spcodal_pin_set_digital(int n, int v) { printf("set_digital(%d, %d)\n", n, v); return 0; }
int spcodal_pin_get_analog(int n) { printf("get_analog(%d)\n", n); return 1023; }
int spcodal_pin_set_pull(int n, int pull) { printf("set_pull(%d, %d)\n", n, pull); return 0; }
void spcodal_wait_us(uint32_t us) { printf("wait_us(%u)\n", (unsigned)us); now_us += us; }
uint64_t spcodal_time_us(void) { return now_us; }
int spcodal_i2c_write(int address, const uint8_t *data, int len, int repeated) {
    printf("i2c_write(0x%02x, [", address);
    for (int i = 0; i < len; i++) printf(i ? " %02x" : "%02x", data[i]);
    printf("], %d)\n", repeated);
    return 0;
}
int spcodal_i2c_read(int address, uint8_t *data, int len, int repeated) {
    printf("i2c_read(0x%02x, %d, %d)\n", address, len, repeated);
    for (int i = 0; i < len; i++) data[i] = 0x40 + i;
    return 0;
}
int spcodal_i2c_redirect(int sda, int scl) { printf("i2c_redirect(%d, %d)\n", sda, scl); return 0; }
void spcodal_event_fire(int source, int value) { printf("event_fire(%d, %d)\n", source, value); }
int spcodal_serial_vprintf(const char *format, va_list args) { return vprintf(format, args); }
void spcodal_unsupported(const char *what) { printf("raise: %s: not on this board\n", what); exit(0); }
void spcodal_panic(int code) { printf("raise: panic %d\n", code); exit(0); }
// The last listener: a test calls it as the message bus would.
spcodal_call_t listener_call;
void *listener_handler, *listener_arg;
int spcodal_listen(int source, int value, spcodal_call_t call, void *handler, void *arg) {
    printf("listen(%d, %d)\n", source, value);
    listener_call = call;
    listener_handler = handler;
    listener_arg = arg;
    return 0;
}
int spcodal_ignore(int source, int value, void *handler) {
    printf("ignore(%d, %d, %s)\n", source, value, handler == listener_handler ? "the listener" : "another");
    return 0;
}
int spcodal_timer_event(int source, int value, uint64_t period_us, int repeat) {
    printf("timer_event(%d, %d, %u, %d)\n", source, value, (unsigned)period_us, repeat);
    return 0;
}
int spcodal_timer_cancel(int source, int value) { printf("timer_cancel(%d, %d)\n", source, value); return 0; }
void spcodal_irq_off(void) { printf("irq_off\n"); }
void spcodal_irq_on(void) { printf("irq_on\n"); }
int spcodal_irq_is_off(void) { return 0; }
}
