// gc9a01: MicroPython user C module driving the GC9A01A 240x240 round LCD of the SpotPear
// ESP32-S3-LCD-1.28-BOX over 4-wire SPI (SCLK, MOSI, CS, D/C, RESET) with ESP-IDF's
// esp_lcd_panel_io_spi: DMA transfers with a completion interrupt, the same shape as cmodules/co5300
// (docs/design-lcd-128-box.md decision 1). The init table is the vendor's (espressif__esp_lcd_gc9a01
// vendor_specific_init_default, the component the xiaozhi firmware for this board uses), preceded by
// SLPOUT / MADCTL / COLMOD as esp_lcd_gc9a01 sends them and followed by INVON and DISPON as the
// xiaozhi board code asks for (invert_color(true), mirror(true, false)).
//
//   import gc9a01
//   d = gc9a01.Display(sclk=4, mosi=2, cs=5, dc=47, rst=38, freq=40_000_000)
//   d.init()
//   buf = d.alloc_buffer(240 * 24 * 2)            # DMA-capable draw buffer (internal RAM, else PSRAM)
//   d.flush(0, 0, 239, 23, buf, swap=True)        # blocking; swap converts LVGL RGB565 to big-endian
//
// The backlight (GPIO42, active low) is a plain LEDC PWM driven from modules/lcd128.py.

#include <string.h>

#include "py/runtime.h"
#include "py/objarray.h"
#include "py/mphal.h"

#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "driver/gpio.h"
#include "driver/spi_master.h"
#include "esp_heap_caps.h"
#include "esp_memory_utils.h"
#include "esp_lcd_panel_io.h"

#ifndef traceISR_EXIT_TO_SCHEDULER
#define traceISR_EXIT_TO_SCHEDULER()
#endif

#define GC9A01_WIDTH  240
#define GC9A01_HEIGHT 240

#define GC9A01_CMD_SLPIN   0x10
#define GC9A01_CMD_SLPOUT  0x11
#define GC9A01_CMD_INVOFF  0x20
#define GC9A01_CMD_INVON   0x21
#define GC9A01_CMD_DISPOFF 0x28
#define GC9A01_CMD_DISPON  0x29
#define GC9A01_CMD_CASET   0x2A
#define GC9A01_CMD_RASET   0x2B
#define GC9A01_CMD_RAMWR   0x2C
#define GC9A01_CMD_MADCTL  0x36
#define GC9A01_CMD_COLMOD  0x3A
#define GC9A01_CMD_RAMWRC  0x3C

// MADCTL: BGR colour order (bit 3) and mirror X (bit 6), the xiaozhi settings for this panel.
#define GC9A01_MADCTL_DEFAULT 0x48
// COLMOD: 16 bits per pixel.
#define GC9A01_COLMOD_RGB565 0x55

typedef struct _gc9a01_display_obj_t {
    mp_obj_base_t base;
    esp_lcd_panel_io_handle_t io;
    SemaphoreHandle_t done;
    volatile int pending;
    spi_host_device_t host;
    int sclk, mosi, cs, dc, rst;
    uint32_t freq;
    int queue_depth;
    int x_gap, y_gap;
    int width, height;
    size_t chunk;
    uint8_t madctl;
    bool invert;
    bool bus_ready;
    bool io_ready;
    bool inited;
} gc9a01_display_obj_t;

typedef struct {
    uint8_t cmd;
    uint8_t data[12];
    uint8_t len;
    uint16_t delay_ms;
} gc9a01_init_cmd_t;

// espressif__esp_lcd_gc9a01 vendor_specific_init_default, verbatim.
static const gc9a01_init_cmd_t gc9a01_init_cmds[] = {
    {0xfe, {0}, 0, 0},                          // inter register enable 1
    {0xef, {0}, 0, 0},                          // inter register enable 2
    {0xeb, {0x14}, 1, 0},
    {0x84, {0x60}, 1, 0},
    {0x85, {0xff}, 1, 0},
    {0x86, {0xff}, 1, 0},
    {0x87, {0xff}, 1, 0},
    {0x8e, {0xff}, 1, 0},
    {0x8f, {0xff}, 1, 0},
    {0x88, {0x0a}, 1, 0},
    {0x89, {0x23}, 1, 0},
    {0x8a, {0x00}, 1, 0},
    {0x8b, {0x80}, 1, 0},
    {0x8c, {0x01}, 1, 0},
    {0x8d, {0x03}, 1, 0},
    {0x90, {0x08, 0x08, 0x08, 0x08}, 4, 0},
    {0xff, {0x60, 0x01, 0x04}, 3, 0},
    {0xC3, {0x13}, 1, 0},
    {0xC4, {0x13}, 1, 0},
    {0xC9, {0x30}, 1, 0},
    {0xbe, {0x11}, 1, 0},
    {0xe1, {0x10, 0x0e}, 2, 0},
    {0xdf, {0x21, 0x0c, 0x02}, 3, 0},
    {0xF0, {0x45, 0x09, 0x08, 0x08, 0x26, 0x2a}, 6, 0},   // gamma
    {0xF1, {0x43, 0x70, 0x72, 0x36, 0x37, 0x6f}, 6, 0},
    {0xF2, {0x45, 0x09, 0x08, 0x08, 0x26, 0x2a}, 6, 0},
    {0xF3, {0x43, 0x70, 0x72, 0x36, 0x37, 0x6f}, 6, 0},
    {0xed, {0x1b, 0x0b}, 2, 0},
    {0xae, {0x77}, 1, 0},
    {0xcd, {0x63}, 1, 0},
    {0x70, {0x07, 0x07, 0x04, 0x0e, 0x0f, 0x09, 0x07, 0x08, 0x03}, 9, 0},
    {0xE8, {0x34}, 1, 0},                       // 4 dot inversion
    {0x60, {0x38, 0x0b, 0x6D, 0x6D, 0x39, 0xf0, 0x6D, 0x6D}, 8, 0},
    {0x61, {0x38, 0xf4, 0x6D, 0x6D, 0x38, 0xf7, 0x6D, 0x6D}, 8, 0},
    {0x62, {0x38, 0x0D, 0x71, 0xED, 0x70, 0x70, 0x38, 0x0F, 0x71, 0xEF, 0x70, 0x70}, 12, 0},
    {0x63, {0x38, 0x11, 0x71, 0xF1, 0x70, 0x70, 0x38, 0x13, 0x71, 0xF3, 0x70, 0x70}, 12, 0},
    {0x64, {0x28, 0x29, 0xF1, 0x01, 0xF1, 0x00, 0x07}, 7, 0},
    {0x66, {0x3C, 0x00, 0xCD, 0x67, 0x45, 0x45, 0x10, 0x00, 0x00, 0x00}, 10, 0},
    {0x67, {0x00, 0x3C, 0x00, 0x00, 0x00, 0x01, 0x54, 0x10, 0x32, 0x98}, 10, 0},
    {0x74, {0x10, 0x45, 0x80, 0x00, 0x00, 0x4E, 0x00}, 7, 0},
    {0x98, {0x3e, 0x07}, 2, 0},
    {0x99, {0x3e, 0x07}, 2, 0},
};

static void gc9a01_check_err(esp_err_t err, const char *what) {
    if (err != ESP_OK) {
        mp_raise_msg_varg(&mp_type_OSError, MP_ERROR_TEXT("gc9a01 %s failed: %d"), what, (int)err);
    }
}

static void gc9a01_check_io(gc9a01_display_obj_t *self) {
    if (!self->io_ready) {
        mp_raise_msg(&mp_type_OSError, MP_ERROR_TEXT("gc9a01: bus not initialised (deinit called?)"));
    }
}

static bool IRAM_ATTR gc9a01_on_color_done(esp_lcd_panel_io_handle_t io, esp_lcd_panel_io_event_data_t *edata, void *user_ctx) {
    gc9a01_display_obj_t *self = (gc9a01_display_obj_t *)user_ctx;
    BaseType_t woken = pdFALSE;
    if (self->pending > 0) {
        self->pending--;
    }
    if (self->pending == 0) {
        xSemaphoreGiveFromISR(self->done, &woken);
    }
    // esp_lcd ignores the return value: ask for the context switch here, or the MicroPython task
    // blocked in gc9a01_wait_done() only wakes at the next FreeRTOS tick (see co5300.c).
    if (woken == pdTRUE) {
        portYIELD_FROM_ISR();
    }
    return woken == pdTRUE;
}

static void gc9a01_wait_done(gc9a01_display_obj_t *self) {
    while (self->pending > 0) {
        if (xSemaphoreTake(self->done, pdMS_TO_TICKS(500)) == pdFALSE && self->pending > 0) {
            self->pending = 0;
            mp_raise_msg(&mp_type_OSError, MP_ERROR_TEXT("gc9a01: flush timeout"));
        }
    }
}

static void gc9a01_tx_param(gc9a01_display_obj_t *self, uint8_t cmd, const uint8_t *data, size_t len) {
    gc9a01_wait_done(self);
    gc9a01_check_err(esp_lcd_panel_io_tx_param(self->io, cmd, len ? data : NULL, len), "tx_param");
}

static void gc9a01_tx_color(gc9a01_display_obj_t *self, uint8_t cmd, const void *data, size_t len) {
    self->pending++;
    esp_err_t err = esp_lcd_panel_io_tx_color(self->io, cmd, data, len);
    if (err != ESP_OK) {
        self->pending--;
        gc9a01_check_err(err, "tx_color");
    }
}

static void gc9a01_set_window_raw(gc9a01_display_obj_t *self, int x0, int y0, int x1, int y1) {
    x0 += self->x_gap; x1 += self->x_gap;
    y0 += self->y_gap; y1 += self->y_gap;
    uint8_t c[4] = { (uint8_t)(x0 >> 8), (uint8_t)x0, (uint8_t)(x1 >> 8), (uint8_t)x1 };
    uint8_t r[4] = { (uint8_t)(y0 >> 8), (uint8_t)y0, (uint8_t)(y1 >> 8), (uint8_t)y1 };
    gc9a01_tx_param(self, GC9A01_CMD_CASET, c, 4);
    gc9a01_tx_param(self, GC9A01_CMD_RASET, r, 4);
}

static void gc9a01_bus_init(gc9a01_display_obj_t *self) {
    if (self->bus_ready) {
        return;
    }
    spi_bus_config_t buscfg = {0};
    buscfg.sclk_io_num = self->sclk;
    buscfg.mosi_io_num = self->mosi;
    buscfg.miso_io_num = -1;
    buscfg.quadwp_io_num = -1;
    buscfg.quadhd_io_num = -1;
    buscfg.max_transfer_sz = self->width * self->height * 2;
    buscfg.flags = SPICOMMON_BUSFLAG_MASTER;
    gc9a01_check_err(spi_bus_initialize(self->host, &buscfg, SPI_DMA_CH_AUTO), "spi_bus_initialize");
    self->bus_ready = true;

    esp_lcd_panel_io_spi_config_t io_config = {0};
    io_config.cs_gpio_num = self->cs;
    io_config.dc_gpio_num = self->dc;
    io_config.spi_mode = 0;
    io_config.pclk_hz = self->freq;
    io_config.trans_queue_depth = self->queue_depth;
    io_config.on_color_trans_done = gc9a01_on_color_done;
    io_config.user_ctx = self;
    io_config.lcd_cmd_bits = 8;
    io_config.lcd_param_bits = 8;
    esp_err_t err = esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)self->host, &io_config, &self->io);
    if (err != ESP_OK) {
        spi_bus_free(self->host);
        self->bus_ready = false;
        gc9a01_check_err(err, "esp_lcd_new_panel_io_spi");
    }
    self->io_ready = true;

    if (self->rst >= 0) {
        gpio_config_t rst_cfg = {
            .pin_bit_mask = 1ULL << self->rst,
            .mode = GPIO_MODE_OUTPUT,
        };
        gpio_config(&rst_cfg);
        gpio_set_level(self->rst, 1);
    }
}

// ---------------------------------------------------------------------------------------------
// Display(sclk=4, mosi=2, cs=5, dc=47, rst=38, freq=40_000_000, host=2, queue=2, x_gap=0, y_gap=0,
//         chunk=16384, madctl=0x48, invert=True)
static mp_obj_t gc9a01_display_make_new(const mp_obj_type_t *type, size_t n_args, size_t n_kw, const mp_obj_t *all_args) {
    enum { ARG_sclk, ARG_mosi, ARG_cs, ARG_dc, ARG_rst, ARG_freq, ARG_host, ARG_queue, ARG_x_gap, ARG_y_gap,
           ARG_chunk, ARG_madctl, ARG_invert };
    static const mp_arg_t allowed_args[] = {
        { MP_QSTR_sclk,   MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 4} },
        { MP_QSTR_mosi,   MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 2} },
        { MP_QSTR_cs,     MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 5} },
        { MP_QSTR_dc,     MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 47} },
        { MP_QSTR_rst,    MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 38} },
        { MP_QSTR_freq,   MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 40000000} },
        { MP_QSTR_host,   MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 2} },
        { MP_QSTR_queue,  MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 2} },
        { MP_QSTR_x_gap,  MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 0} },
        { MP_QSTR_y_gap,  MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 0} },
        { MP_QSTR_chunk,  MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 16384} },
        { MP_QSTR_madctl, MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = GC9A01_MADCTL_DEFAULT} },
        { MP_QSTR_invert, MP_ARG_KW_ONLY | MP_ARG_BOOL, {.u_bool = true} },
    };
    mp_arg_val_t args[MP_ARRAY_SIZE(allowed_args)];
    mp_arg_parse_all_kw_array(n_args, n_kw, all_args, MP_ARRAY_SIZE(allowed_args), allowed_args, args);

    gc9a01_display_obj_t *self = mp_obj_malloc_with_finaliser(gc9a01_display_obj_t, type);
    self->io = NULL;
    self->pending = 0;
    self->sclk = args[ARG_sclk].u_int;
    self->mosi = args[ARG_mosi].u_int;
    self->cs = args[ARG_cs].u_int;
    self->dc = args[ARG_dc].u_int;
    self->rst = args[ARG_rst].u_int;
    self->freq = args[ARG_freq].u_int;
    int host = args[ARG_host].u_int;
    if (host != 1 && host != 2) {
        mp_raise_ValueError(MP_ERROR_TEXT("host must be 1 or 2"));
    }
    self->host = (host == 1) ? SPI1_HOST : SPI2_HOST;
    self->queue_depth = args[ARG_queue].u_int > 0 ? args[ARG_queue].u_int : 1;
    self->x_gap = args[ARG_x_gap].u_int;
    self->y_gap = args[ARG_y_gap].u_int;
    self->width = GC9A01_WIDTH;
    self->height = GC9A01_HEIGHT;
    self->chunk = args[ARG_chunk].u_int > 0 ? (size_t)args[ARG_chunk].u_int : 16384;
    self->madctl = (uint8_t)args[ARG_madctl].u_int;
    self->invert = args[ARG_invert].u_bool;
    self->bus_ready = false;
    self->io_ready = false;
    self->inited = false;
    self->done = xSemaphoreCreateBinary();
    if (self->done == NULL) {
        mp_raise_msg(&mp_type_MemoryError, MP_ERROR_TEXT("gc9a01: no semaphore"));
    }
    gc9a01_bus_init(self);
    return MP_OBJ_FROM_PTR(self);
}

static mp_obj_t gc9a01_display_deinit(mp_obj_t self_in) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    if (self->io_ready) {
        gc9a01_wait_done(self);
        esp_lcd_panel_io_del(self->io);
        self->io = NULL;
        self->io_ready = false;
    }
    if (self->bus_ready) {
        spi_bus_free(self->host);
        self->bus_ready = false;
    }
    self->inited = false;
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(gc9a01_display_deinit_obj, gc9a01_display_deinit);

static mp_obj_t gc9a01_display_del(mp_obj_t self_in) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    gc9a01_display_deinit(self_in);
    if (self->done) {
        vSemaphoreDelete(self->done);
        self->done = NULL;
    }
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(gc9a01_display_del_obj, gc9a01_display_del);

// init(): hardware reset (esp_lcd_gc9a01 timing), SLPOUT, MADCTL, COLMOD, the vendor table, INVON, DISPON.
static mp_obj_t gc9a01_display_init(mp_obj_t self_in) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    gc9a01_check_io(self);
    if (self->rst >= 0) {
        gpio_set_level(self->rst, 1);
        mp_hal_delay_ms(10);
        gpio_set_level(self->rst, 0);
        mp_hal_delay_ms(10);
        gpio_set_level(self->rst, 1);
        mp_hal_delay_ms(20);
    }
    gc9a01_tx_param(self, GC9A01_CMD_SLPOUT, NULL, 0);
    mp_hal_delay_ms(100);
    gc9a01_tx_param(self, GC9A01_CMD_MADCTL, &self->madctl, 1);
    uint8_t colmod = GC9A01_COLMOD_RGB565;
    gc9a01_tx_param(self, GC9A01_CMD_COLMOD, &colmod, 1);
    for (size_t i = 0; i < MP_ARRAY_SIZE(gc9a01_init_cmds); i++) {
        const gc9a01_init_cmd_t *c = &gc9a01_init_cmds[i];
        gc9a01_tx_param(self, c->cmd, c->data, c->len);
        if (c->delay_ms) {
            mp_hal_delay_ms(c->delay_ms);
        }
    }
    gc9a01_tx_param(self, self->invert ? GC9A01_CMD_INVON : GC9A01_CMD_INVOFF, NULL, 0);
    gc9a01_tx_param(self, GC9A01_CMD_DISPON, NULL, 0);
    mp_hal_delay_ms(20);
    self->inited = true;
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(gc9a01_display_init_obj, gc9a01_display_init);

// write_cmd(cmd, data=None): raw parameter write.
static mp_obj_t gc9a01_display_write_cmd(size_t n_args, const mp_obj_t *args) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(args[0]);
    gc9a01_check_io(self);
    uint8_t cmd = (uint8_t)mp_obj_get_int(args[1]);
    if (n_args > 2 && args[2] != mp_const_none) {
        mp_buffer_info_t bufinfo;
        mp_get_buffer_raise(args[2], &bufinfo, MP_BUFFER_READ);
        gc9a01_tx_param(self, cmd, bufinfo.buf, bufinfo.len);
    } else {
        gc9a01_tx_param(self, cmd, NULL, 0);
    }
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(gc9a01_display_write_cmd_obj, 2, 3, gc9a01_display_write_cmd);

// madctl(value): rewrite the memory access control (orientation / colour order) after init.
static mp_obj_t gc9a01_display_madctl(size_t n_args, const mp_obj_t *args) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(args[0]);
    if (n_args == 1) {
        return MP_OBJ_NEW_SMALL_INT(self->madctl);
    }
    gc9a01_check_io(self);
    self->madctl = (uint8_t)mp_obj_get_int(args[1]);
    gc9a01_tx_param(self, GC9A01_CMD_MADCTL, &self->madctl, 1);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(gc9a01_display_madctl_obj, 1, 2, gc9a01_display_madctl);

// invert(on): colour inversion after init.
static mp_obj_t gc9a01_display_invert(mp_obj_t self_in, mp_obj_t on_in) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    gc9a01_check_io(self);
    self->invert = mp_obj_is_true(on_in);
    gc9a01_tx_param(self, self->invert ? GC9A01_CMD_INVON : GC9A01_CMD_INVOFF, NULL, 0);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_2(gc9a01_display_invert_obj, gc9a01_display_invert);

// set_window(x0, y0, x1, y1): inclusive panel coordinates.
static mp_obj_t gc9a01_display_set_window(size_t n_args, const mp_obj_t *args) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(args[0]);
    gc9a01_check_io(self);
    int x0 = mp_obj_get_int(args[1]), y0 = mp_obj_get_int(args[2]);
    int x1 = mp_obj_get_int(args[3]), y1 = mp_obj_get_int(args[4]);
    if (x0 < 0 || y0 < 0 || x1 < x0 || y1 < y0 || x1 >= self->width || y1 >= self->height) {
        mp_raise_ValueError(MP_ERROR_TEXT("window out of range"));
    }
    gc9a01_set_window_raw(self, x0, y0, x1, y1);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(gc9a01_display_set_window_obj, 5, 5, gc9a01_display_set_window);

// flush(x0, y0, x1, y1, buf, swap=False, wait=True): see co5300.c; RAMWR then RAMWRC for chunked
// (PSRAM) buffers, one queued transaction for DMA-capable ones.
static mp_obj_t gc9a01_display_flush(size_t n_args, const mp_obj_t *pos_args, mp_map_t *kw_args) {
    enum { ARG_x0, ARG_y0, ARG_x1, ARG_y1, ARG_buf, ARG_swap, ARG_wait };
    static const mp_arg_t allowed_args[] = {
        { MP_QSTR_x0,   MP_ARG_REQUIRED | MP_ARG_INT, {.u_int = 0} },
        { MP_QSTR_y0,   MP_ARG_REQUIRED | MP_ARG_INT, {.u_int = 0} },
        { MP_QSTR_x1,   MP_ARG_REQUIRED | MP_ARG_INT, {.u_int = 0} },
        { MP_QSTR_y1,   MP_ARG_REQUIRED | MP_ARG_INT, {.u_int = 0} },
        { MP_QSTR_buf,  MP_ARG_REQUIRED | MP_ARG_OBJ, {.u_obj = MP_OBJ_NULL} },
        { MP_QSTR_swap, MP_ARG_KW_ONLY | MP_ARG_BOOL, {.u_bool = false} },
        { MP_QSTR_wait, MP_ARG_KW_ONLY | MP_ARG_BOOL, {.u_bool = true} },
    };
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(pos_args[0]);
    mp_arg_val_t args[MP_ARRAY_SIZE(allowed_args)];
    mp_arg_parse_all(n_args - 1, pos_args + 1, kw_args, MP_ARRAY_SIZE(allowed_args), allowed_args, args);
    gc9a01_check_io(self);

    int x0 = args[ARG_x0].u_int, y0 = args[ARG_y0].u_int;
    int x1 = args[ARG_x1].u_int, y1 = args[ARG_y1].u_int;
    if (x0 < 0 || y0 < 0 || x1 < x0 || y1 < y0 || x1 >= self->width || y1 >= self->height) {
        mp_raise_ValueError(MP_ERROR_TEXT("window out of range"));
    }
    size_t w = (size_t)(x1 - x0 + 1), h = (size_t)(y1 - y0 + 1);
    size_t need = w * h * 2;

    mp_buffer_info_t bufinfo;
    mp_get_buffer_raise(args[ARG_buf].u_obj, &bufinfo, MP_BUFFER_READ);
    if (bufinfo.len < need) {
        mp_raise_ValueError(MP_ERROR_TEXT("buffer too small for window"));
    }
    uint8_t *data = (uint8_t *)bufinfo.buf;

    if (args[ARG_swap].u_bool) {
        uint16_t *p = (uint16_t *)data;
        for (size_t i = 0; i < need / 2; i++) {
            p[i] = (uint16_t)((p[i] << 8) | (p[i] >> 8));
        }
    }

    gc9a01_set_window_raw(self, x0, y0, x1, y1);

    if (esp_ptr_dma_capable(data) || need <= self->chunk) {
        gc9a01_tx_color(self, GC9A01_CMD_RAMWR, data, need);
    } else {
        size_t row_bytes = w * 2;
        size_t rows_per_chunk = self->chunk / row_bytes;
        if (rows_per_chunk == 0) {
            rows_per_chunk = 1;
        }
        size_t offset = 0;
        uint8_t cmd = GC9A01_CMD_RAMWR;
        while (offset < need) {
            size_t len = rows_per_chunk * row_bytes;
            if (len > need - offset) {
                len = need - offset;
            }
            gc9a01_tx_color(self, cmd, data + offset, len);
            while (self->pending >= self->queue_depth) {
                xSemaphoreTake(self->done, pdMS_TO_TICKS(500));
                if (self->pending >= self->queue_depth) {
                    self->pending = 0;
                    mp_raise_msg(&mp_type_OSError, MP_ERROR_TEXT("gc9a01: flush timeout"));
                }
            }
            offset += len;
            cmd = GC9A01_CMD_RAMWRC;
        }
    }
    if (args[ARG_wait].u_bool) {
        gc9a01_wait_done(self);
    }
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_KW(gc9a01_display_flush_obj, 6, gc9a01_display_flush);

static mp_obj_t gc9a01_display_wait(mp_obj_t self_in) {
    gc9a01_wait_done(MP_OBJ_TO_PTR(self_in));
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(gc9a01_display_wait_obj, gc9a01_display_wait);

static mp_obj_t gc9a01_display_done(mp_obj_t self_in) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    return mp_obj_new_bool(self->pending == 0);
}
static MP_DEFINE_CONST_FUN_OBJ_1(gc9a01_display_done_obj, gc9a01_display_done);

static mp_obj_t gc9a01_display_sleep(mp_obj_t self_in) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    gc9a01_check_io(self);
    gc9a01_tx_param(self, GC9A01_CMD_DISPOFF, NULL, 0);
    gc9a01_tx_param(self, GC9A01_CMD_SLPIN, NULL, 0);
    mp_hal_delay_ms(120);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(gc9a01_display_sleep_obj, gc9a01_display_sleep);

static mp_obj_t gc9a01_display_wake(mp_obj_t self_in) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    gc9a01_check_io(self);
    gc9a01_tx_param(self, GC9A01_CMD_SLPOUT, NULL, 0);
    mp_hal_delay_ms(120);
    gc9a01_tx_param(self, GC9A01_CMD_DISPON, NULL, 0);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(gc9a01_display_wake_obj, gc9a01_display_wake);

// alloc_buffer(nbytes, internal=True) -> memoryview over DMA-capable RAM (see co5300.c).
static mp_obj_t gc9a01_display_alloc_buffer(size_t n_args, const mp_obj_t *args) {
    mp_int_t n = mp_obj_get_int(args[1]);
    bool internal = n_args > 2 ? mp_obj_is_true(args[2]) : true;
    if (n <= 0) {
        mp_raise_ValueError(MP_ERROR_TEXT("size must be > 0"));
    }
    void *p = NULL;
    if (internal) {
        p = heap_caps_aligned_alloc(64, (size_t)n, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    }
    if (p == NULL) {
        p = heap_caps_aligned_alloc(64, (size_t)n, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    }
    if (p == NULL) {
        mp_raise_msg(&mp_type_MemoryError, MP_ERROR_TEXT("gc9a01: buffer allocation failed"));
    }
    memset(p, 0, (size_t)n);
    return mp_obj_new_memoryview('B' | MP_OBJ_ARRAY_TYPECODE_FLAG_RW, (size_t)n, p);
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(gc9a01_display_alloc_buffer_obj, 2, 3, gc9a01_display_alloc_buffer);

static mp_obj_t gc9a01_display_is_dma(mp_obj_t self_in, mp_obj_t buf_in) {
    mp_buffer_info_t bufinfo;
    mp_get_buffer_raise(buf_in, &bufinfo, MP_BUFFER_READ);
    return mp_obj_new_bool(esp_ptr_dma_capable(bufinfo.buf));
}
static MP_DEFINE_CONST_FUN_OBJ_2(gc9a01_display_is_dma_obj, gc9a01_display_is_dma);

static mp_obj_t gc9a01_display_size(mp_obj_t self_in) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    mp_obj_t t[2] = { MP_OBJ_NEW_SMALL_INT(self->width), MP_OBJ_NEW_SMALL_INT(self->height) };
    return mp_obj_new_tuple(2, t);
}
static MP_DEFINE_CONST_FUN_OBJ_1(gc9a01_display_size_obj, gc9a01_display_size);

static void gc9a01_display_print(const mp_print_t *print, mp_obj_t self_in, mp_print_kind_t kind) {
    gc9a01_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    mp_printf(print, "gc9a01.Display(%dx%d, sclk=%d, mosi=%d, cs=%d, dc=%d, rst=%d, freq=%u, madctl=0x%02x, %s, %s)",
        self->width, self->height, self->sclk, self->mosi, self->cs, self->dc, self->rst, (unsigned)self->freq,
        self->madctl, self->invert ? "inverted" : "normal", self->inited ? "on" : "off");
}

static const mp_rom_map_elem_t gc9a01_display_locals_dict_table[] = {
    { MP_ROM_QSTR(MP_QSTR___del__), MP_ROM_PTR(&gc9a01_display_del_obj) },
    { MP_ROM_QSTR(MP_QSTR_deinit), MP_ROM_PTR(&gc9a01_display_deinit_obj) },
    { MP_ROM_QSTR(MP_QSTR_init), MP_ROM_PTR(&gc9a01_display_init_obj) },
    { MP_ROM_QSTR(MP_QSTR_write_cmd), MP_ROM_PTR(&gc9a01_display_write_cmd_obj) },
    { MP_ROM_QSTR(MP_QSTR_madctl), MP_ROM_PTR(&gc9a01_display_madctl_obj) },
    { MP_ROM_QSTR(MP_QSTR_invert), MP_ROM_PTR(&gc9a01_display_invert_obj) },
    { MP_ROM_QSTR(MP_QSTR_set_window), MP_ROM_PTR(&gc9a01_display_set_window_obj) },
    { MP_ROM_QSTR(MP_QSTR_flush), MP_ROM_PTR(&gc9a01_display_flush_obj) },
    { MP_ROM_QSTR(MP_QSTR_wait), MP_ROM_PTR(&gc9a01_display_wait_obj) },
    { MP_ROM_QSTR(MP_QSTR_done), MP_ROM_PTR(&gc9a01_display_done_obj) },
    { MP_ROM_QSTR(MP_QSTR_sleep), MP_ROM_PTR(&gc9a01_display_sleep_obj) },
    { MP_ROM_QSTR(MP_QSTR_wake), MP_ROM_PTR(&gc9a01_display_wake_obj) },
    { MP_ROM_QSTR(MP_QSTR_alloc_buffer), MP_ROM_PTR(&gc9a01_display_alloc_buffer_obj) },
    { MP_ROM_QSTR(MP_QSTR_is_dma), MP_ROM_PTR(&gc9a01_display_is_dma_obj) },
    { MP_ROM_QSTR(MP_QSTR_size), MP_ROM_PTR(&gc9a01_display_size_obj) },
};
static MP_DEFINE_CONST_DICT(gc9a01_display_locals_dict, gc9a01_display_locals_dict_table);

MP_DEFINE_CONST_OBJ_TYPE(
    gc9a01_display_type,
    MP_QSTR_Display,
    MP_TYPE_FLAG_NONE,
    make_new, gc9a01_display_make_new,
    print, gc9a01_display_print,
    locals_dict, &gc9a01_display_locals_dict
    );

static const mp_rom_map_elem_t gc9a01_module_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR_gc9a01) },
    { MP_ROM_QSTR(MP_QSTR_Display), MP_ROM_PTR(&gc9a01_display_type) },
    { MP_ROM_QSTR(MP_QSTR_WIDTH), MP_ROM_INT(GC9A01_WIDTH) },
    { MP_ROM_QSTR(MP_QSTR_HEIGHT), MP_ROM_INT(GC9A01_HEIGHT) },
    { MP_ROM_QSTR(MP_QSTR_MADCTL_DEFAULT), MP_ROM_INT(GC9A01_MADCTL_DEFAULT) },
};
static MP_DEFINE_CONST_DICT(gc9a01_module_globals, gc9a01_module_globals_table);

const mp_obj_module_t gc9a01_user_cmodule = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&gc9a01_module_globals,
};

MP_REGISTER_MODULE(MP_QSTR_gc9a01, gc9a01_user_cmodule);
