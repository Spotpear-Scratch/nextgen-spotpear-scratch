// SpotPear ESP32 firmware: the CODAL-shaped runtime for MakeCode extension modules, the functions of
// include/spotpear_codal.h over ESP-IDF and MicroPython's machine module.
//
// Pins: the micro:bit pin n is the board's pin n of spotpear.PIN_MAP (the editor's pin ids); its GPIO is looked up
// once and cached until the next soft reset. Digital reads and writes go straight to ESP-IDF's GPIO driver (one-wire
// and IR timing need them fast); the pull is left as it is until setPull() (CODAL pulls down by default; on these
// boards a pin may hold a device with a pull-up of its own). Analog in and out, servos, I2C and the serial port use
// MicroPython's machine objects (ADC, PWM, spotpear_engines' I2C and UART).
//
// Events: spcodal_event_fire queues (source, value, timestamp) from any context (a GPIO interrupt, an esp_timer
// callback, a fiber) and mp_sched_schedule runs the listeners in MicroPython's thread, between two bytecodes; an
// exception in a listener is printed and the next ones still run. Fibers are MicroPython threads that hold the GIL
// while they run, so they take turns at fiber_sleep() as CODAL's fibers do.
//
// Memory: malloc/new from a module come from spcodal_malloc, which keeps a list of its blocks; a soft reset frees
// them with the module's code (ports/esp32 frees native code then), stops the timers, pin interrupts and fibers, and
// forgets the listeners.
//
// SPDX-License-Identifier: MIT
#include <stdio.h>
#include <string.h>

#include "py/builtin.h"
#include "py/mphal.h"
#include "py/runtime.h"
#include "py/stream.h"
#include "py/mpthread.h"
#include "py/ringbuf.h"

#include "driver/gpio.h"
#include "esp_random.h"
#include "esp_rom_gpio.h"
#include "esp_rom_sys.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "spotpear_codal.h"
#include "spotpear_abi.h"
#include "spotpear_display.h"
#include "spotpear_pxtrt.h"

#define PINS (21)
#define LISTENERS (32)
#define QUEUE (32)
#define TIMERS (8)
#define FIBERS (8)
#define FIBER_STACK (8 * 1024)
#define SYSTEM_TICK_US (6000) // CODAL's system tick: the buttons' poll

// CODAL's numbers (codal_constants.h is C++ only through MicroBit.h).
#define MICROBIT_ID_IO_P0 (100)
#define MICROBIT_I2C_ERROR (-1010)
#define DEVICE_OK (0)
#define DEVICE_NO_DATA (-1012)
#define DEVICE_SPI_ERROR (-1014)
#define PIN_EVENT_NONE (0)
#define PIN_EVENT_ON_EDGE (2)
#define PIN_EVENT_ON_PULSE (3)
#define PIN_EVT_RISE (2)
#define PIN_EVT_FALL (3)
#define PIN_EVT_PULSE_HI (4)
#define PIN_EVT_PULSE_LO (5)
#define SERIAL_ASYNC (0)

enum { MODE_NONE, MODE_IN, MODE_OUT, MODE_PWM, MODE_EVENT };

typedef struct {
    int8_t gpio;       // -1: not looked up yet
    uint8_t mode;
    uint8_t event;     // PIN_EVENT_*
    uint16_t source;   // the events' source
    int64_t last_edge; // for pulse events
} spcodal_pin_t;

typedef struct {
    int source, value;
    spcodal_call_t call;
    void *handler, *arg;
} spcodal_listener_t;

typedef struct {
    uint16_t source, value;
    uint64_t timestamp;
} spcodal_event_t;

typedef struct {
    esp_timer_handle_t timer;
    uint16_t source, value;
    uint8_t used;
} spcodal_timer_t;

// The block header of spcodal_malloc: a list of every block a module holds.
typedef struct _spcodal_block_t {
    struct _spcodal_block_t *prev, *next;
    size_t size;
    size_t pad; // 16 bytes: the block stays 8-aligned for doubles
} spcodal_block_t;

// What lives on MicroPython's heap (a root pointer): the machine objects in use.
typedef struct _spcodal_state_t {
    mp_obj_t pwm[PINS];
    mp_obj_t i2c;
    mp_obj_t uart;
    mp_obj_t spi;
} spcodal_state_t;

MP_REGISTER_ROOT_POINTER(struct _spcodal_state_t *spcodal_state);

static spcodal_pin_t pins[PINS];
static spcodal_listener_t listeners[LISTENERS];
static spcodal_event_t queue[QUEUE];
static volatile uint8_t queue_head, queue_count, queue_scheduled;
static spcodal_timer_t timers[TIMERS];
static spcodal_block_t blocks = {&blocks, &blocks, 0, 0};
static portMUX_TYPE spcodal_mux = portMUX_INITIALIZER_UNLOCKED;
static int irq_depth;
static int fibers;
static int i2c_sda = -1, i2c_scl = -1, i2c_hz = 100000;
static int uart_tx = -1, uart_rx = -1, uart_baud = 115200;
static int spi_config[5]; // mosi, miso, sck, hz, mode of state()->spi
static bool started;

// ---- helpers ------------------------------------------------------------------------------------------------------

static void start(void) {
    if (started) {
        return;
    }
    for (int i = 0; i < PINS; i++) {
        pins[i].gpio = -1;
    }
    started = true;
}

static spcodal_state_t *state(void) {
    if (MP_STATE_PORT(spcodal_state) == NULL) {
        MP_STATE_PORT(spcodal_state) = m_new0(spcodal_state_t, 1);
    }
    return MP_STATE_PORT(spcodal_state);
}

// module.attr(*args, **kw): args are n positional values then n_kw (name qstr, value) pairs.
static mp_obj_t call(qstr module, qstr attr, size_t n, size_t n_kw, const mp_obj_t *args) {
    mp_obj_t mod = mp_import_name(module, mp_const_none, MP_OBJ_NEW_SMALL_INT(0));
    return mp_call_function_n_kw(mp_load_attr(mod, attr), n, n_kw, args);
}

static mp_obj_t method(mp_obj_t obj, qstr name, size_t n, const mp_obj_t *args) {
    mp_obj_t dest[2 + 4];
    mp_load_method(obj, name, dest);
    for (size_t i = 0; i < n; i++) {
        dest[2 + i] = args[i];
    }
    return mp_call_method_n_kw(n, 0, dest);
}

static int pin_index(int n) {
    if (n >= MICROBIT_ID_IO_P0) {
        n -= MICROBIT_ID_IO_P0;
    }
    if (n < 0 || n >= PINS) {
        mp_raise_msg_varg(&mp_type_ValueError, MP_ERROR_TEXT("the micro:bit has no pin P%d"), n);
    }
    return n;
}

int spcodal_pin_gpio(int n) {
    start();
    n = pin_index(n);
    if (pins[n].gpio < 0) {
        // spotpear.PIN_MAP: the board's pin id -> GPIO
        mp_obj_t map = mp_load_attr(mp_import_name(MP_QSTR_spotpear, mp_const_none, MP_OBJ_NEW_SMALL_INT(0)),
            MP_QSTR_PIN_MAP);
        mp_map_elem_t *e = mp_map_lookup(mp_obj_dict_get_map(map), MP_OBJ_NEW_SMALL_INT(n), MP_MAP_LOOKUP);
        if (e == NULL) {
            mp_raise_msg_varg(&mp_type_RuntimeError, MP_ERROR_TEXT("the micro:bit's pin P%d: not on this board"), n);
        }
        int gpio = mp_obj_get_int(e->value);
        if (!GPIO_IS_VALID_GPIO(gpio)) {
            mp_raise_msg_varg(&mp_type_ValueError, MP_ERROR_TEXT("spotpear.PIN_MAP[%d]: no GPIO %d"), n, gpio);
        }
        esp_rom_gpio_pad_select_gpio(gpio);
        pins[n].gpio = gpio;
        pins[n].mode = MODE_NONE;
    }
    return pins[n].gpio;
}

static mp_obj_t machine_pin(int gpio) {
    mp_obj_t arg = MP_OBJ_NEW_SMALL_INT(gpio);
    return call(MP_QSTR_machine, MP_QSTR_Pin, 1, 0, &arg);
}

static void release(int n) {
    if (pins[n].mode == MODE_PWM) {
        spcodal_state_t *s = state();
        if (s->pwm[n] != MP_OBJ_NULL) {
            method(s->pwm[n], MP_QSTR_deinit, 0, NULL);
            s->pwm[n] = MP_OBJ_NULL;
        }
        esp_rom_gpio_pad_select_gpio(pins[n].gpio);
    } else if (pins[n].mode == MODE_EVENT) {
        gpio_isr_handler_remove(pins[n].gpio);
        gpio_set_intr_type(pins[n].gpio, GPIO_INTR_DISABLE);
        pins[n].event = PIN_EVENT_NONE;
    }
    pins[n].mode = MODE_NONE;
}

// ---- pins ---------------------------------------------------------------------------------------------------------

int spcodal_pin_set_digital(int n, int value) {
    int gpio = spcodal_pin_gpio(n);
    n = pin_index(n);
    if (pins[n].mode != MODE_OUT) {
        release(n);
        // input stays on, so a read after a write sees the pin
        gpio_set_direction(gpio, GPIO_MODE_INPUT_OUTPUT);
        pins[n].mode = MODE_OUT;
    }
    gpio_set_level(gpio, value ? 1 : 0);
    return DEVICE_OK;
}

int spcodal_pin_get_digital(int n) {
    int gpio = spcodal_pin_gpio(n);
    n = pin_index(n);
    if (pins[n].mode != MODE_IN && pins[n].mode != MODE_EVENT) {
        release(n);
        gpio_set_direction(gpio, GPIO_MODE_INPUT);
        pins[n].mode = MODE_IN;
    }
    return gpio_get_level(gpio);
}

int spcodal_pin_set_pull(int n, int pull) {
    int gpio = spcodal_pin_gpio(n);
    gpio_set_pull_mode(gpio, pull == 2 ? GPIO_PULLUP_ONLY : pull == 1 ? GPIO_PULLDOWN_ONLY : GPIO_FLOATING);
    return DEVICE_OK;
}

int spcodal_pin_get_analog(int n) {
    int gpio = spcodal_pin_gpio(n);
    n = pin_index(n);
    release(n);
    mp_obj_t args[3] = {machine_pin(gpio), MP_OBJ_NEW_QSTR(MP_QSTR_atten), MP_OBJ_NEW_SMALL_INT(3)}; // ATTN_11DB
    mp_obj_t adc = call(MP_QSTR_machine, MP_QSTR_ADC, 1, 1, args);
    return mp_obj_get_int(method(adc, MP_QSTR_read_u16, 0, NULL)) >> 6;
}

static int period_us[PINS];

static mp_obj_t pwm(int n) {
    int gpio = spcodal_pin_gpio(n);
    n = pin_index(n);
    spcodal_state_t *s = state();
    if (pins[n].mode != MODE_PWM || s->pwm[n] == MP_OBJ_NULL) {
        release(n);
        int period = period_us[n] ? period_us[n] : 20000;
        mp_obj_t args[5] = {machine_pin(gpio), MP_OBJ_NEW_QSTR(MP_QSTR_freq),
                            MP_OBJ_NEW_SMALL_INT(1000000 / period), MP_OBJ_NEW_QSTR(MP_QSTR_duty_u16),
                            MP_OBJ_NEW_SMALL_INT(0)};
        s->pwm[n] = call(MP_QSTR_machine, MP_QSTR_PWM, 1, 2, args);
        pins[n].mode = MODE_PWM;
    }
    return s->pwm[n];
}

int spcodal_pin_set_analog(int n, int value) {
    value = value < 0 ? 0 : value > 1023 ? 1023 : value;
    mp_obj_t arg = MP_OBJ_NEW_SMALL_INT(value * 65535 / 1023);
    method(pwm(n), MP_QSTR_duty_u16, 1, &arg);
    return DEVICE_OK;
}

int spcodal_pin_set_analog_period_us(int n, int period) {
    if (period <= 0) {
        return -1001; // DEVICE_INVALID_PARAMETER
    }
    int i = pin_index(n);
    period_us[i] = period;
    if (pins[i].mode == MODE_PWM) {
        mp_obj_t arg = MP_OBJ_NEW_SMALL_INT(1000000 / period > 0 ? 1000000 / period : 1);
        method(pwm(n), MP_QSTR_freq, 1, &arg);
    }
    return DEVICE_OK;
}

int spcodal_pin_get_analog_period_us(int n) {
    int i = pin_index(n);
    return period_us[i] ? period_us[i] : 20000;
}

int spcodal_pin_set_servo_pulse_us(int n, int pulse_us) {
    int i = pin_index(n);
    if (period_us[i] != 20000) {
        spcodal_pin_set_analog_period_us(n, 20000);
    }
    mp_obj_t arg = mp_obj_new_int(pulse_us * 1000);
    method(pwm(n), MP_QSTR_duty_ns, 1, &arg);
    return DEVICE_OK;
}

// CODAL's NRF52Pin::setServoValue: value 0..180 over `range` microseconds around `center`.
int spcodal_pin_set_servo(int n, int value, int range, int center) {
    value = value < 0 ? 0 : value > 180 ? 180 : value;
    return spcodal_pin_set_servo_pulse_us(n, center - range / 2 + range * value / 180);
}

static void spcodal_fire_at(int source, int value, uint64_t timestamp);

static void pin_isr(void *arg) {
    int n = (int)(intptr_t)arg;
    spcodal_pin_t *p = &pins[n];
    int level = gpio_get_level(p->gpio);
    int64_t now = esp_timer_get_time();
    if (p->event == PIN_EVENT_ON_EDGE) {
        spcodal_fire_at(p->source, level ? PIN_EVT_RISE : PIN_EVT_FALL, now);
    } else if (p->event == PIN_EVENT_ON_PULSE) {
        // a high pulse ends at a falling edge; its length is the event's timestamp (as in CODAL)
        if (p->last_edge) {
            spcodal_fire_at(p->source, level ? PIN_EVT_PULSE_LO : PIN_EVT_PULSE_HI, now - p->last_edge);
        }
        p->last_edge = now;
    }
}

int spcodal_pin_event_on(int n, int type, int source) {
    int gpio = spcodal_pin_gpio(n);
    n = pin_index(n);
    release(n);
    if (type == PIN_EVENT_NONE) {
        return DEVICE_OK;
    }
    if (type != PIN_EVENT_ON_EDGE && type != PIN_EVENT_ON_PULSE) {
        spcodal_unsupported("touch events on pins");
    }
    gpio_install_isr_service(0); // MicroPython's machine.Pin may have done it already
    gpio_set_direction(gpio, GPIO_MODE_INPUT);
    pins[n].event = type;
    pins[n].source = source;
    pins[n].last_edge = 0;
    pins[n].mode = MODE_EVENT;
    gpio_set_intr_type(gpio, GPIO_INTR_ANYEDGE);
    if (gpio_isr_handler_add(gpio, pin_isr, (void *)(intptr_t)n) != ESP_OK) {
        mp_raise_msg(&mp_type_OSError, MP_ERROR_TEXT("pin events: no GPIO interrupt"));
    }
    gpio_intr_enable(gpio);
    return DEVICE_OK;
}

void spcodal_ws2812(int n, const uint8_t *data, int len) {
    int gpio = spcodal_pin_gpio(n);
    spcodal_pin_set_digital(n, 0);
    mp_obj_t timing[4] = {MP_OBJ_NEW_SMALL_INT(400), MP_OBJ_NEW_SMALL_INT(850), MP_OBJ_NEW_SMALL_INT(800),
                          MP_OBJ_NEW_SMALL_INT(450)};
    mp_obj_t args[4] = {machine_pin(gpio), MP_OBJ_NEW_SMALL_INT(0), mp_obj_new_tuple(4, timing),
                        mp_obj_new_bytearray_by_ref(len, (void *)data)};
    call(MP_QSTR_machine, MP_QSTR_bitstream, 4, 0, args);
}

// ---- I2C ----------------------------------------------------------------------------------------------------------

static mp_obj_t i2c(void) {
    spcodal_state_t *s = state();
    if (s->i2c == MP_OBJ_NULL) {
        if (i2c_sda >= 0) {
            // spotpear_engines takes the board's pin ids (spotpear.PIN_MAP's keys), as the pins here are
            mp_obj_t args[4] = {MP_OBJ_NEW_SMALL_INT(1), MP_OBJ_NEW_SMALL_INT(i2c_sda), MP_OBJ_NEW_SMALL_INT(i2c_scl),
                                MP_OBJ_NEW_SMALL_INT(i2c_hz)};
            call(MP_QSTR_spotpear_engines, MP_QSTR_enable_i2c, 4, 0, args);
        }
        // the board's I2C #1 (spotpear_engines: its default pins when never enabled); raises on a board without one
        mp_obj_t arg = MP_OBJ_NEW_SMALL_INT(1);
        s->i2c = call(MP_QSTR_spotpear_engines, MP_QSTR_i2c, 1, 0, &arg);
    }
    return s->i2c;
}

static int i2c_transfer(qstr name, int address, uint8_t *data, int len, int repeated) {
    mp_obj_t obj = i2c();
    mp_obj_t args[3] = {MP_OBJ_NEW_SMALL_INT((address >> 1) & 0x7f), mp_obj_new_bytearray_by_ref(len, data),
                        mp_obj_new_bool(!repeated)};
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        method(obj, name, 3, args);
        nlr_pop();
        return DEVICE_OK;
    }
    // no device answering (ENODEV / ETIMEDOUT) is CODAL's I2C error; anything else is raised again
    if (mp_obj_is_subclass_fast(MP_OBJ_FROM_PTR(((mp_obj_base_t *)nlr.ret_val)->type), MP_OBJ_FROM_PTR(&mp_type_OSError))) {
        return MICROBIT_I2C_ERROR;
    }
    nlr_jump(nlr.ret_val);
}

int spcodal_i2c_write(int address, const uint8_t *data, int len, int repeated) {
    return i2c_transfer(MP_QSTR_writeto, address, (uint8_t *)data, len, repeated);
}

int spcodal_i2c_read(int address, uint8_t *data, int len, int repeated) {
    return i2c_transfer(MP_QSTR_readfrom_into, address, data, len, repeated);
}

int spcodal_i2c_set_frequency(int hz) {
    i2c_hz = hz;
    if (i2c_sda >= 0) {
        state()->i2c = MP_OBJ_NULL; // enabled again with the new frequency at the next transfer
    }
    return DEVICE_OK;
}

int spcodal_i2c_redirect(int sda, int scl) {
    i2c_sda = pin_index(sda);
    i2c_scl = pin_index(scl);
    state()->i2c = MP_OBJ_NULL;
    return DEVICE_OK;
}

// ---- SPI ----------------------------------------------------------------------------------------------------------

int spcodal_spi_configure(int mosi, int miso, int sck, int hz, int mode) {
    int config[5] = {pin_index(mosi), miso < 0 ? -1 : pin_index(miso), pin_index(sck), hz, mode & 3};
    spcodal_state_t *s = state();
    if (s->spi != MP_OBJ_NULL && memcmp(config, spi_config, sizeof(config)) == 0) {
        return DEVICE_OK;
    }
    s->spi = MP_OBJ_NULL;
    mp_obj_t args[5] = {MP_OBJ_NEW_SMALL_INT(1), MP_OBJ_NEW_SMALL_INT(config[2]), MP_OBJ_NEW_SMALL_INT(config[0]),
                        config[1] < 0 ? mp_const_none : MP_OBJ_NEW_SMALL_INT(config[1]), MP_OBJ_NEW_SMALL_INT(hz)};
    mp_obj_t spi = call(MP_QSTR_spotpear_engines, MP_QSTR_enable_spi, 5, 0, args);
    // spi.init(polarity=, phase=): the mode's clock polarity and phase
    mp_obj_t dest[2 + 4];
    mp_load_method(spi, MP_QSTR_init, dest);
    dest[2] = MP_OBJ_NEW_QSTR(MP_QSTR_polarity);
    dest[3] = MP_OBJ_NEW_SMALL_INT(config[4] >> 1);
    dest[4] = MP_OBJ_NEW_QSTR(MP_QSTR_phase);
    dest[5] = MP_OBJ_NEW_SMALL_INT(config[4] & 1);
    mp_call_method_n_kw(0, 2, dest);
    memcpy(spi_config, config, sizeof(config));
    s->spi = spi;
    return DEVICE_OK;
}

int spcodal_spi_transfer(const uint8_t *tx, int txlen, uint8_t *rx, int rxlen) {
    mp_obj_t spi = state()->spi;
    if (spi == MP_OBJ_NULL) {
        return DEVICE_SPI_ERROR;
    }
    txlen = txlen < 0 || !tx ? 0 : txlen;
    rxlen = rxlen < 0 || !rx ? 0 : rxlen;
    int n = txlen > rxlen ? txlen : rxlen;
    if (n == 0) {
        return DEVICE_OK;
    }
    uint8_t *buf = m_new(uint8_t, 2 * n);
    memset(buf, 0, n);
    memcpy(buf, tx, txlen);
    mp_obj_t args[2] = {mp_obj_new_bytearray_by_ref(n, buf), mp_obj_new_bytearray_by_ref(n, buf + n)};
    method(spi, MP_QSTR_write_readinto, 2, args);
    memcpy(rx, buf + n, rxlen);
    m_del(uint8_t, buf, 2 * n);
    return DEVICE_OK;
}

// ---- files --------------------------------------------------------------------------------------------------------

// An OSError raised by the filesystem as -errno; anything else is raised again.
static int os_error(nlr_buf_t *nlr) {
    mp_obj_t exc = MP_OBJ_FROM_PTR(nlr->ret_val);
    if (!mp_obj_is_subclass_fast(MP_OBJ_FROM_PTR(((mp_obj_base_t *)nlr->ret_val)->type), MP_OBJ_FROM_PTR(&mp_type_OSError))) {
        nlr_jump(nlr->ret_val);
    }
    mp_obj_t value = mp_obj_exception_get_value(exc);
    return mp_obj_is_small_int(value) ? -MP_OBJ_SMALL_INT_VALUE(value) : -MP_EIO;
}

static mp_obj_t file_open(const char *path, const char *mode) {
    mp_obj_t args[2] = {mp_obj_new_str(path, strlen(path)), mp_obj_new_str(mode, strlen(mode))};
    return mp_call_function_n_kw(MP_OBJ_FROM_PTR(&mp_builtin_open_obj), 2, 0, args);
}

static void file_close(mp_obj_t f) {
    if (f != MP_OBJ_NULL) {
        nlr_buf_t nlr;
        if (nlr_push(&nlr) == 0) {
            method(f, MP_QSTR_close, 0, NULL);
            nlr_pop();
        }
    }
}

int spcodal_file_size(const char *path) {
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        mp_obj_t arg = mp_obj_new_str(path, strlen(path));
        mp_obj_t st = call(MP_QSTR_os, MP_QSTR_stat, 1, 0, &arg);
        int size = mp_obj_get_int(mp_obj_subscr(st, MP_OBJ_NEW_SMALL_INT(6), MP_OBJ_SENTINEL));
        nlr_pop();
        return size;
    }
    os_error(&nlr);
    return -1;
}

int spcodal_file_read(const char *path, int offset, uint8_t *data, int len) {
    mp_obj_t f = MP_OBJ_NULL;
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        f = file_open(path, "rb");
        if (offset > 0) {
            mp_obj_t arg = MP_OBJ_NEW_SMALL_INT(offset);
            method(f, MP_QSTR_seek, 1, &arg);
        }
        int got = 0;
        if (len > 0) {
            mp_obj_t arg = mp_obj_new_bytearray_by_ref(len, data);
            mp_obj_t r = method(f, MP_QSTR_readinto, 1, &arg);
            got = r == mp_const_none ? 0 : mp_obj_get_int(r);
        }
        nlr_pop();
        file_close(f);
        return got;
    }
    file_close(f);
    os_error(&nlr);
    return -1;
}

int spcodal_file_write(const char *path, const uint8_t *data, int len, int append) {
    mp_obj_t f = MP_OBJ_NULL;
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        f = file_open(path, append ? "ab" : "wb");
        if (len > 0) {
            mp_obj_t arg = mp_obj_new_bytearray_by_ref(len, (void *)data);
            method(f, MP_QSTR_write, 1, &arg);
        }
        method(f, MP_QSTR_close, 0, NULL);
        nlr_pop();
        return len;
    }
    file_close(f);
    return os_error(&nlr);
}

int spcodal_file_remove(const char *path) {
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        mp_obj_t arg = mp_obj_new_str(path, strlen(path));
        call(MP_QSTR_os, MP_QSTR_remove, 1, 0, &arg);
        nlr_pop();
        return 0;
    }
    return os_error(&nlr);
}

// ---- serial -------------------------------------------------------------------------------------------------------

static mp_obj_t uart(void) {
    spcodal_state_t *s = state();
    if (s->uart == MP_OBJ_NULL) {
        mp_obj_t args[4] = {MP_OBJ_NEW_SMALL_INT(1), MP_OBJ_NEW_SMALL_INT(uart_tx), MP_OBJ_NEW_SMALL_INT(uart_rx),
                            MP_OBJ_NEW_SMALL_INT(uart_baud)};
        call(MP_QSTR_spotpear_engines, MP_QSTR_enable_uart, 4, 0, args);
        mp_obj_t arg = MP_OBJ_NEW_SMALL_INT(1);
        s->uart = call(MP_QSTR_spotpear_engines, MP_QSTR_uart, 1, 0, &arg);
    }
    return s->uart;
}

int spcodal_serial_write(const uint8_t *data, int len) {
    if (len <= 0) {
        return 0;
    }
    if (uart_tx < 0) {
        mp_hal_stdout_tx_strn((const char *)data, len);
        return len;
    }
    mp_obj_t arg = mp_obj_new_bytes(data, len);
    method(uart(), MP_QSTR_write, 1, &arg);
    return len;
}

int spcodal_serial_readable(void) {
    if (uart_tx < 0) {
        return (mp_hal_stdio_poll(MP_STREAM_POLL_RD) & MP_STREAM_POLL_RD) ? 1 : 0;
    }
    return mp_obj_get_int(method(uart(), MP_QSTR_any, 0, NULL));
}

int spcodal_serial_read(uint8_t *data, int len, int mode) {
    int got = 0;
    while (got < len) {
        if (!spcodal_serial_readable()) {
            if (mode == SERIAL_ASYNC) {
                break;
            }
            mp_hal_delay_ms(1);
            continue;
        }
        if (uart_tx < 0) {
            data[got++] = mp_hal_stdin_rx_chr();
        } else {
            mp_obj_t arg = mp_obj_new_bytearray_by_ref(1, data + got);
            mp_obj_t r = method(uart(), MP_QSTR_readinto, 1, &arg);
            got += r == mp_const_none ? 0 : mp_obj_get_int(r);
        }
    }
    return got == 0 && mode == SERIAL_ASYNC && len > 0 ? DEVICE_NO_DATA : got;
}

int spcodal_serial_redirect(int tx, int rx) {
    if (tx < 0 || rx < 0) {
        uart_tx = uart_rx = -1; // USBTX / USBRX: the console
    } else {
        uart_tx = pin_index(tx);
        uart_rx = pin_index(rx);
    }
    state()->uart = MP_OBJ_NULL;
    return DEVICE_OK;
}

int spcodal_serial_baud(int baud) {
    uart_baud = baud;
    state()->uart = MP_OBJ_NULL;
    return DEVICE_OK;
}

int spcodal_serial_vprintf(const char *format, va_list args) {
    char buf[128];
    va_list copy;
    va_copy(copy, args);
    int n = vsnprintf(buf, sizeof(buf), format, args);
    if (n < (int)sizeof(buf)) {
        va_end(copy);
        return n < 0 ? n : spcodal_serial_write((const uint8_t *)buf, n);
    }
    char *big = m_new(char, n + 1);
    vsnprintf(big, n + 1, format, copy);
    va_end(copy);
    spcodal_serial_write((const uint8_t *)big, n);
    m_del(char, big, n + 1);
    return n;
}

int spcodal_printf(const char *format, ...) {
    va_list args;
    va_start(args, format);
    int n = spcodal_serial_vprintf(format, args);
    va_end(args);
    return n;
}

int spcodal_puts(const char *s) {
    spcodal_serial_write((const uint8_t *)s, strlen(s));
    spcodal_serial_write((const uint8_t *)"\r\n", 2);
    return 0;
}

int spcodal_putchar(int c) {
    uint8_t b = c;
    spcodal_serial_write(&b, 1);
    return c;
}

// stdio's streams (stdout, stderr: the C library's FILE *) all write to uBit.serial, as printf does.
int spcodal_fputs(const char *s, void *stream) {
    (void)stream;
    spcodal_serial_write((const uint8_t *)s, strlen(s));
    return 0;
}

int spcodal_fputc(int c, void *stream) {
    (void)stream;
    return spcodal_putchar(c);
}

size_t spcodal_fwrite(const void *data, size_t size, size_t n, void *stream) {
    (void)stream;
    spcodal_serial_write(data, size * n);
    return n;
}

int spcodal_vfprintf(void *stream, const char *format, va_list args) {
    (void)stream;
    return spcodal_serial_vprintf(format, args);
}

int spcodal_fprintf(void *stream, const char *format, ...) {
    va_list args;
    va_start(args, format);
    int n = spcodal_vfprintf(stream, format, args);
    va_end(args);
    return n;
}

// newlib's struct _reent as a module sees it (`stderr` is __getreent()->_stderr): zeros, so its streams are NULL,
// which the functions above take as uBit.serial. The firmware's own C library may differ (picolibc).
void *spcodal_getreent(void) {
    static uint32_t reent[64];
    return reent;
}

// ---- time ---------------------------------------------------------------------------------------------------------

uint64_t spcodal_time_us(void) {
    return esp_timer_get_time();
}

void spcodal_wait_us(uint32_t us) {
    if (us < 10000) {
        esp_rom_delay_us(us);
    } else {
        mp_hal_delay_us(us);
    }
}

void spcodal_sleep_ms(uint32_t ms) {
    // releases the GIL (other fibers run) and runs MicroPython's scheduled callbacks (events)
    mp_hal_delay_ms(ms);
}

int spcodal_random(int max) {
    return max <= 0 ? 0 : (int)(esp_random() % (uint32_t)max);
}

static void timer_cb(void *arg) {
    spcodal_timer_t *t = arg;
    spcodal_fire_at(t->source, t->value, esp_timer_get_time());
}

int spcodal_timer_cancel(int source, int value) {
    for (int i = 0; i < TIMERS; i++) {
        if (timers[i].used && timers[i].source == source && timers[i].value == value) {
            esp_timer_stop(timers[i].timer);
            esp_timer_delete(timers[i].timer);
            timers[i].used = 0;
        }
    }
    return DEVICE_OK;
}

int spcodal_timer_event(int source, int value, uint64_t period_us, int repeat) {
    spcodal_timer_cancel(source, value);
    for (int i = 0; i < TIMERS; i++) {
        if (!timers[i].used) {
            spcodal_timer_t *t = &timers[i];
            esp_timer_create_args_t args = {.callback = timer_cb, .arg = t, .name = "spcodal"};
            if (esp_timer_create(&args, &t->timer) != ESP_OK) {
                break;
            }
            t->source = source;
            t->value = value;
            t->used = 1;
            if (period_us < 100) {
                period_us = 100;
            }
            if (repeat) {
                esp_timer_start_periodic(t->timer, period_us);
            } else {
                esp_timer_start_once(t->timer, period_us);
            }
            return DEVICE_OK;
        }
    }
    mp_raise_msg_varg(&mp_type_RuntimeError, MP_ERROR_TEXT("more than %d timer events"), TIMERS);
}

// ---- fibers -------------------------------------------------------------------------------------------------------

typedef struct {
    void (*fn)(void *);
    void *arg;
    int with_arg;
    size_t stack_size;
} spcodal_fiber_args_t;

static void *fiber_entry(void *args_in) {
    spcodal_fiber_args_t *args = args_in;
    mp_state_thread_t ts;
    mp_thread_init_state(&ts, args->stack_size, NULL, NULL);
    MP_THREAD_GIL_ENTER();
    mp_thread_start();
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        if (args->with_arg) {
            args->fn(args->arg);
        } else {
            ((void (*)(void))args->fn)();
        }
        nlr_pop();
    } else {
        mp_obj_base_t *exc = nlr.ret_val;
        if (!mp_obj_is_subclass_fast(MP_OBJ_FROM_PTR(exc->type), MP_OBJ_FROM_PTR(&mp_type_SystemExit))) {
            mp_printf(MICROPY_ERROR_PRINTER, "Unhandled exception in a MakeCode fiber\n");
            mp_obj_print_exception(MICROPY_ERROR_PRINTER, MP_OBJ_FROM_PTR(exc));
        }
    }
    fibers--;
    mp_thread_finish();
    MP_THREAD_GIL_EXIT();
    return NULL;
}

int spcodal_create_fiber(void (*fn)(void *), void *arg, int with_arg) {
    if (fibers >= FIBERS) {
        mp_raise_msg_varg(&mp_type_RuntimeError, MP_ERROR_TEXT("more than %d MakeCode fibers"), FIBERS);
    }
    // on MicroPython's heap: the thread list keeps it (mp_thread_create's arg) until the fiber has started
    spcodal_fiber_args_t *args = m_new_obj(spcodal_fiber_args_t);
    args->fn = fn;
    args->arg = arg;
    args->with_arg = with_arg;
    args->stack_size = FIBER_STACK;
    fibers++;
    mp_thread_create(fiber_entry, args, &args->stack_size);
    return DEVICE_OK;
}

// ---- events -------------------------------------------------------------------------------------------------------

static mp_obj_t run_events(mp_obj_t unused) {
    (void)unused;
    for (;;) {
        uint32_t s = spcodal_disable_irq();
        if (queue_count == 0) {
            queue_scheduled = 0;
            spcodal_enable_irq(s);
            break;
        }
        spcodal_event_t e = queue[queue_head];
        queue_head = (queue_head + 1) % QUEUE;
        queue_count--;
        spcodal_enable_irq(s);
        for (int i = 0; i < LISTENERS; i++) {
            spcodal_listener_t l = listeners[i];
            if (l.call && (l.source == 0 || l.source == e.source) && (l.value == 0 || l.value == e.value)) {
                nlr_buf_t nlr;
                if (nlr_push(&nlr) == 0) {
                    l.call(l.handler, l.arg, e.source, e.value, e.timestamp);
                    nlr_pop();
                } else {
                    mp_obj_print_exception(&mp_plat_print, MP_OBJ_FROM_PTR(nlr.ret_val));
                }
            }
        }
    }
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(run_events_obj, run_events);

// From any context: no allocation, no MicroPython call but mp_sched_schedule.
static void spcodal_fire_at(int source, int value, uint64_t timestamp) {
    uint32_t s = spcodal_disable_irq();
    if (queue_count == QUEUE) {
        spcodal_enable_irq(s); // full: dropped, as CODAL drops events for a busy listener
        return;
    }
    spcodal_event_t *e = &queue[(queue_head + queue_count) % QUEUE];
    e->source = source;
    e->value = value;
    e->timestamp = timestamp;
    queue_count++;
    bool schedule = !queue_scheduled;
    queue_scheduled = 1;
    spcodal_enable_irq(s);
    if (schedule && !mp_sched_schedule(MP_OBJ_FROM_PTR(&run_events_obj), mp_const_none)) {
        queue_scheduled = 0; // the scheduler is full: the next event tries again
    }
}

void spcodal_event_fire(int source, int value) {
    spcodal_fire_at(source, value, esp_timer_get_time());
}

int spcodal_listen(int source, int value, spcodal_call_t fn, void *handler, void *arg) {
    int free_slot = -1;
    for (int i = 0; i < LISTENERS; i++) {
        spcodal_listener_t *l = &listeners[i];
        if (l->call && l->source == source && l->value == value && l->handler == handler && l->arg == arg) {
            return -1001; // DEVICE_INVALID_PARAMETER: already listening, as CODAL says
        }
        if (!l->call && free_slot < 0) {
            free_slot = i;
        }
    }
    if (free_slot < 0) {
        mp_raise_msg_varg(&mp_type_RuntimeError, MP_ERROR_TEXT("more than %d event listeners"), LISTENERS);
    }
    listeners[free_slot] = (spcodal_listener_t) {source, value, fn, handler, arg};
    spotpear_buttons_listened(source);
    return DEVICE_OK;
}

int spcodal_ignore(int source, int value, void *handler) {
    for (int i = 0; i < LISTENERS; i++) {
        spcodal_listener_t *l = &listeners[i];
        if (l->call && l->source == source && l->value == value && l->handler == handler) {
            l->call = NULL;
        }
    }
    return DEVICE_OK;
}

// ---- the micro:bit's display, buttons, thermometer and touch pins on the board (spotpear_display.cpp,
// spotpear_buttons.c, modules-common/spotpear_microbit.py) ------------------------------------------------------------

static mp_obj_t display_tick(size_t n_args, const mp_obj_t *args) {
    (void)n_args;
    (void)args;
    spotpear_display_tick();
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(display_tick_obj, 0, 1, display_tick);

static mp_obj_t touch_input(mp_obj_t pressed) {
    spotpear_buttons_touch(mp_obj_is_true(pressed));
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(touch_input_obj, touch_input);

void spotpear_matrix_start(int shown) {
    mp_obj_t args[2] = {MP_OBJ_FROM_PTR(&display_tick_obj), mp_obj_new_bool(shown)};
    call(MP_QSTR_spotpear_microbit, MP_QSTR_start_matrix, 2, 0, args);
}

void spotpear_matrix_draw(const uint8_t *levels) {
    mp_obj_t arg = mp_obj_new_bytes(levels, 25);
    call(MP_QSTR_spotpear_microbit, MP_QSTR_draw_matrix, 1, 0, &arg);
}

void spotpear_matrix_enable(int shown) {
    mp_obj_t arg = mp_obj_new_bool(shown);
    call(MP_QSTR_spotpear_microbit, MP_QSTR_show_matrix, 1, 0, &arg);
}

// spotpear_microbit.buttons(touch_input): (A, B, logo), each a GPIO, -1 (none) or -2 (the touch screen).
void spotpear_board_buttons(spotpear_board_buttons_t *b) {
    mp_obj_t arg = MP_OBJ_FROM_PTR(&touch_input_obj);
    mp_obj_t *items;
    mp_obj_get_array_fixed_n(call(MP_QSTR_spotpear_microbit, MP_QSTR_buttons, 1, 0, &arg), 3, &items);
    b->a = mp_obj_get_int(items[0]);
    b->b = mp_obj_get_int(items[1]);
    b->logo = mp_obj_get_int(items[2]);
}

int spotpear_gpio_level(int gpio) {
    return gpio_get_level(gpio);
}

void spotpear_gpio_input(int gpio, int pull) {
    gpio_set_direction(gpio, GPIO_MODE_INPUT);
    gpio_set_pull_mode(gpio, pull == 2 ? GPIO_PULLUP_ONLY : pull == 1 ? GPIO_PULLDOWN_ONLY : GPIO_FLOATING);
}

static esp_timer_handle_t buttons_timer;

static void buttons_poll(void *arg) {
    (void)arg;
    spotpear_buttons_poll();
}

void spotpear_buttons_timer(int on) {
    if (on && buttons_timer == NULL) {
        const esp_timer_create_args_t args = {.callback = buttons_poll, .name = "spcodal_buttons"};
        if (esp_timer_create(&args, &buttons_timer) == ESP_OK) {
            esp_timer_start_periodic(buttons_timer, SYSTEM_TICK_US);
        }
    } else if (!on && buttons_timer != NULL) {
        esp_timer_stop(buttons_timer);
        esp_timer_delete(buttons_timer);
        buttons_timer = NULL;
    }
}

int spcodal_temperature(void) {
    return mp_obj_get_int(call(MP_QSTR_esp32, MP_QSTR_mcu_temperature, 0, 0, NULL));
}

int spcodal_pin_touched(int n) {
    int gpio = spcodal_pin_gpio(n);
    n = pin_index(n);
    // spotpear.TOUCH_GPIOS: the GPIOs with a touch channel (the S3's 1..14; the C3 has none).
    mp_obj_t board = mp_import_name(MP_QSTR_spotpear, mp_const_none, MP_OBJ_NEW_SMALL_INT(0));
    mp_obj_t dest[2];
    mp_load_method_protected(board, MP_QSTR_TOUCH_GPIOS, dest, true);
    if (dest[0] == MP_OBJ_NULL) {
        spcodal_unsupported("touch pins");
    }
    if (mp_binary_op(MP_BINARY_OP_IN, MP_OBJ_NEW_SMALL_INT(gpio), dest[0]) == mp_const_false) {
        mp_raise_msg_varg(&mp_type_RuntimeError, MP_ERROR_TEXT("the micro:bit's pin P%d: no touch on this board"), n);
    }
    release(n);
    mp_obj_t arg = MP_OBJ_NEW_SMALL_INT(n);
    return mp_obj_is_true(call(MP_QSTR_spotpear, MP_QSTR_pin_touched, 1, 0, &arg));
}

// ---- the rest -----------------------------------------------------------------------------------------------------

void spcodal_unsupported(const char *what) {
    mp_raise_msg_varg(&mp_type_RuntimeError, MP_ERROR_TEXT("%s: not on this board"), what);
}

void spcodal_panic(int code) {
    mp_raise_msg_varg(&mp_type_RuntimeError, MP_ERROR_TEXT("MakeCode panic %d"), code);
}

void spcodal_abort(void) {
    mp_raise_msg(&mp_type_RuntimeError, MP_ERROR_TEXT("MakeCode extension: abort()"));
}

void spcodal_pure_virtual(void) {
    mp_raise_msg(&mp_type_RuntimeError, MP_ERROR_TEXT("MakeCode extension: pure virtual call"));
}

// A module's static destructors never run: its code goes at the next soft reset.
int spcodal_atexit(void (*fn)(void)) {
    (void)fn;
    return 0;
}

void spcodal_reset(void) {
    esp_restart();
}

uint32_t spcodal_disable_irq(void) {
    portENTER_CRITICAL_SAFE(&spcodal_mux);
    return 0;
}

void spcodal_enable_irq(uint32_t state) {
    (void)state;
    portEXIT_CRITICAL_SAFE(&spcodal_mux);
}

void spcodal_irq_off(void) {
    if (irq_depth++ == 0) {
        portENTER_CRITICAL_SAFE(&spcodal_mux);
    }
}

void spcodal_irq_on(void) {
    if (irq_depth > 0 && --irq_depth == 0) {
        portEXIT_CRITICAL_SAFE(&spcodal_mux);
    }
}

int spcodal_irq_is_off(void) {
    return irq_depth > 0;
}

// ---- a module's heap ----------------------------------------------------------------------------------------------

void *spcodal_malloc(size_t size) {
    spcodal_block_t *b = malloc(sizeof(spcodal_block_t) + size);
    if (b == NULL) {
        return NULL;
    }
    b->size = size;
    uint32_t s = spcodal_disable_irq();
    b->next = blocks.next;
    b->prev = &blocks;
    blocks.next->prev = b;
    blocks.next = b;
    spcodal_enable_irq(s);
    return b + 1;
}

void spcodal_free(void *p) {
    if (p == NULL) {
        return;
    }
    spcodal_block_t *b = (spcodal_block_t *)p - 1;
    uint32_t s = spcodal_disable_irq();
    b->prev->next = b->next;
    b->next->prev = b->prev;
    spcodal_enable_irq(s);
    free(b);
}

void *spcodal_calloc(size_t n, size_t size) {
    void *p = spcodal_malloc(n * size);
    if (p) {
        memset(p, 0, n * size);
    }
    return p;
}

void *spcodal_realloc(void *p, size_t size) {
    void *q = spcodal_malloc(size);
    if (q && p) {
        size_t old = ((spcodal_block_t *)p - 1)->size;
        memcpy(q, p, old < size ? old : size);
        spcodal_free(p);
    }
    return q;
}

// operator new: never NULL (MakeCode builds without exceptions).
void *spcodal_new(size_t size) {
    void *p = spcodal_malloc(size ? size : 1);
    if (p == NULL) {
        mp_raise_msg_varg(&mp_type_MemoryError, MP_ERROR_TEXT("MakeCode extension: no memory for %u bytes"),
            (unsigned)size);
    }
    return p;
}

// ---- soft reset ---------------------------------------------------------------------------------------------------

// ports/esp32/main.c, after the threads (fibers) are deleted and before the heap is swept (patch 0007).
void spotpear_codal_soft_reset(void) {
    for (int i = 0; i < TIMERS; i++) {
        if (timers[i].used) {
            esp_timer_stop(timers[i].timer);
            esp_timer_delete(timers[i].timer);
            timers[i].used = 0;
        }
    }
    for (int i = 0; i < PINS; i++) {
        if (pins[i].mode == MODE_EVENT) {
            gpio_isr_handler_remove(pins[i].gpio);
            gpio_set_intr_type(pins[i].gpio, GPIO_INTR_DISABLE);
        }
        pins[i].gpio = -1;
        pins[i].mode = MODE_NONE;
        pins[i].event = PIN_EVENT_NONE;
        period_us[i] = 0;
    }
    memset(listeners, 0, sizeof(listeners));
    queue_head = queue_count = queue_scheduled = 0;
    while (blocks.next != &blocks) {
        spcodal_free(blocks.next + 1);
    }
    if (irq_depth > 0) {
        irq_depth = 0;
        portEXIT_CRITICAL_SAFE(&spcodal_mux);
    }
    fibers = 0;
    i2c_sda = i2c_scl = -1;
    i2c_hz = 100000;
    uart_tx = uart_rx = -1;
    uart_baud = 115200;
    memset(spi_config, 0, sizeof(spi_config));
    MP_STATE_PORT(spcodal_state) = NULL;
    spotpear_display_soft_reset();
    spotpear_buttons_soft_reset();
    spotpear_pxt_deinit();
    spotpear_pxt_soft_reset();
}
