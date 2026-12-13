// co5300: MicroPython user C module driving the CO5300 466x466 AMOLED of the SpotPear / Waveshare
// ESP32-S3-Touch-AMOLED-1.43C over QSPI, using ESP-IDF's esp_lcd_panel_io_spi in quad mode.
//
// Why C: machine.SPI cannot drive a 4-line QSPI panel. This module owns SPI2_HOST and exposes a
// small object that modules/amoled.py wraps into an LVGL 9 display.
//
// Framing (SH8601 convention, the same the vendor's esp_lcd_sh8601 component uses with
// lcd_cmd_bits = 32, lcd_param_bits = 8):
//   parameters:  32-bit command word  0x02 << 24 | cmd << 8   (single-line command, params on 1 line)
//   pixel data:  32-bit command word  0x32 << 24 | cmd << 8   (cmd 0x2C RAMWR / 0x3C RAMWRC, data on 4 lines)
// Init table, window offsets and brightness command are from docs/amoled-143c-hardware.md.
//
//   import co5300
//   d = co5300.Display(sclk=14, d0=9, d1=10, d2=11, d3=12, cs=15, rst=13, te=8, freq=40_000_000)
//   d.init(); d.brightness(200)
//   buf = d.alloc_buffer(466 * 24 * 2)           # DMA-capable draw buffer (internal RAM, else PSRAM)
//   d.flush(0, 0, 465, 23, buf, swap=True)       # blocking; swap converts LVGL RGB565 to big-endian
//
// The window gap defaults to 8 columns: every vendor demo calls esp_lcd_panel_set_gap(panel, 0x08, 0)
// and the runtime CASET overrides the init table's 6..471 before the first pixel. Pass x_gap=6 if
// the picture is two columns off. Still to confirm on a board: the 2-pixel alignment of windows and
// whether RAMWRC (0x3C) continues a chunked write as on the SH8601.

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

// portYIELD_FROM_ISR() expands to this trace hook; FreeRTOS.h only supplies the empty default
// under ESP_PLATFORM, which the IDF defines for its components but not for a user C module.
#ifndef traceISR_EXIT_TO_SCHEDULER
#define traceISR_EXIT_TO_SCHEDULER()
#endif

#define CO5300_WIDTH  466
#define CO5300_HEIGHT 466
// Column offset of the visible area in the CO5300's RAM (vendor esp_lcd_panel_set_gap(panel, 0x08, 0)).
#define CO5300_X_GAP  8

#define CO5300_OPCODE_WRITE_CMD   0x02UL
#define CO5300_OPCODE_READ_CMD    0x03UL
#define CO5300_OPCODE_WRITE_COLOR 0x32UL

#define CO5300_CMD_SLPIN   0x10
#define CO5300_CMD_SLPOUT  0x11
#define CO5300_CMD_DISPOFF 0x28
#define CO5300_CMD_DISPON  0x29
#define CO5300_CMD_CASET   0x2A
#define CO5300_CMD_RASET   0x2B
#define CO5300_CMD_RAMWR   0x2C
#define CO5300_CMD_RAMWRC  0x3C
#define CO5300_CMD_WRDISBV 0x51

typedef struct _co5300_display_obj_t {
    mp_obj_base_t base;
    esp_lcd_panel_io_handle_t io;
    esp_lcd_panel_io_handle_t io_rd;   // 3-wire (half-duplex, data on SIO0) device for register reads
    SemaphoreHandle_t done;
    volatile int pending;
    spi_host_device_t host;
    int sclk, d0, d1, d2, d3, cs, rst, te;
    uint32_t freq;
    int queue_depth;
    int x_gap, y_gap;
    int width, height;
    size_t chunk;        // max bytes per queued transaction for non-DMA (PSRAM) buffers
    bool bus_ready;
    bool io_ready;
    bool inited;
    uint8_t brightness;
} co5300_display_obj_t;

// Init table from docs/amoled-143c-hardware.md (cmd, params, nparams, delay ms).
typedef struct {
    uint8_t cmd;
    uint8_t data[4];
    uint8_t len;
    uint16_t delay_ms;
} co5300_init_cmd_t;

static const co5300_init_cmd_t co5300_init_cmds[] = {
    {0xFE, {0x00}, 1, 0},                    // page select
    {0xC4, {0x80}, 1, 0},                    // SPI mode: QSPI data on 4 lines
    {0x3A, {0x55}, 1, 0},                    // COLMOD: RGB565
    {0x35, {0x00}, 1, 0},                    // TE on (v-blank only)
    {0x53, {0x20}, 1, 0},                    // WRCTRLD: brightness control block on
    {0x51, {0xFF}, 1, 0},                    // WRDISBV: full brightness
    {0x36, {0xC0}, 1, 0},                    // MADCTL: MY|MX (vendor value, RGB order)
    {0x63, {0xFF}, 1, 0},                    // HBM brightness
    {0x2A, {0x00, 0x06, 0x01, 0xD7}, 4, 0},  // CASET columns 6..471 (vendor table; set_window uses x_gap)
    {0x2B, {0x00, 0x00, 0x01, 0xD1}, 4, 0},  // RASET rows 0..465
    {0x11, {0x00}, 0, 100},                  // SLPOUT, wait 100 ms
    {0x29, {0x00}, 0, 0},                    // DISPON
};

static void co5300_check_err(esp_err_t err, const char *what) {
    if (err != ESP_OK) {
        mp_raise_msg_varg(&mp_type_OSError, MP_ERROR_TEXT("co5300 %s failed: %d"), what, (int)err);
    }
}

static void co5300_check_io(co5300_display_obj_t *self) {
    if (!self->io_ready) {
        mp_raise_msg(&mp_type_OSError, MP_ERROR_TEXT("co5300: bus not initialised (deinit called?)"));
    }
}

static bool IRAM_ATTR co5300_on_color_done(esp_lcd_panel_io_handle_t io, esp_lcd_panel_io_event_data_t *edata, void *user_ctx) {
    co5300_display_obj_t *self = (co5300_display_obj_t *)user_ctx;
    BaseType_t woken = pdFALSE;
    if (self->pending > 0) {
        self->pending--;
    }
    if (self->pending == 0) {
        xSemaphoreGiveFromISR(self->done, &woken);
    }
    // esp_lcd ignores this callback's return value, so ask for the context switch here: without
    // it the MicroPython task blocked in co5300_wait_done() only wakes at the next FreeRTOS tick
    // (10 ms at CONFIG_FREERTOS_HZ=100), measured as 588 ms per 466x466 frame of 8-row flushes.
    if (woken == pdTRUE) {
        portYIELD_FROM_ISR();
    }
    return woken == pdTRUE;
}

static void co5300_wait_done(co5300_display_obj_t *self) {
    // A stale token from an earlier give only makes the first take return early; the loop
    // re-checks pending, so the second take blocks until the ISR really signals.
    while (self->pending > 0) {
        if (xSemaphoreTake(self->done, pdMS_TO_TICKS(500)) == pdFALSE && self->pending > 0) {
            self->pending = 0;
            mp_raise_msg(&mp_type_OSError, MP_ERROR_TEXT("co5300: flush timeout"));
        }
    }
}

static void co5300_tx_param(co5300_display_obj_t *self, uint8_t cmd, const uint8_t *data, size_t len) {
    int word = (int)((CO5300_OPCODE_WRITE_CMD << 24) | ((uint32_t)cmd << 8));
    co5300_wait_done(self);
    co5300_check_err(esp_lcd_panel_io_tx_param(self->io, word, len ? data : NULL, len), "tx_param");
}

static void co5300_tx_color(co5300_display_obj_t *self, uint8_t cmd, const void *data, size_t len) {
    int word = (int)((CO5300_OPCODE_WRITE_COLOR << 24) | ((uint32_t)cmd << 8));
    self->pending++;
    esp_err_t err = esp_lcd_panel_io_tx_color(self->io, word, data, len);
    if (err != ESP_OK) {
        self->pending--;
        co5300_check_err(err, "tx_color");
    }
}

static void co5300_set_window_raw(co5300_display_obj_t *self, int x0, int y0, int x1, int y1) {
    x0 += self->x_gap; x1 += self->x_gap;
    y0 += self->y_gap; y1 += self->y_gap;
    uint8_t c[4] = { (uint8_t)(x0 >> 8), (uint8_t)x0, (uint8_t)(x1 >> 8), (uint8_t)x1 };
    uint8_t r[4] = { (uint8_t)(y0 >> 8), (uint8_t)y0, (uint8_t)(y1 >> 8), (uint8_t)y1 };
    co5300_tx_param(self, CO5300_CMD_CASET, c, 4);
    co5300_tx_param(self, CO5300_CMD_RASET, r, 4);
}

static void co5300_bus_init(co5300_display_obj_t *self) {
    if (self->bus_ready) {
        return;
    }
    spi_bus_config_t buscfg = {0};
    buscfg.sclk_io_num = self->sclk;
    buscfg.data0_io_num = self->d0;
    buscfg.data1_io_num = self->d1;
    buscfg.data2_io_num = self->d2;
    buscfg.data3_io_num = self->d3;
    buscfg.max_transfer_sz = self->width * self->height * 2;
    buscfg.flags = SPICOMMON_BUSFLAG_MASTER | SPICOMMON_BUSFLAG_QUAD;
    co5300_check_err(spi_bus_initialize(self->host, &buscfg, SPI_DMA_CH_AUTO), "spi_bus_initialize");
    self->bus_ready = true;

    esp_lcd_panel_io_spi_config_t io_config = {0};
    io_config.cs_gpio_num = self->cs;
    io_config.dc_gpio_num = -1;
    io_config.spi_mode = 0;
    io_config.pclk_hz = self->freq;
    io_config.trans_queue_depth = self->queue_depth;
    io_config.on_color_trans_done = co5300_on_color_done;
    io_config.user_ctx = self;
    io_config.lcd_cmd_bits = 32;
    io_config.lcd_param_bits = 8;
    io_config.flags.quad_mode = 1;
    esp_err_t err = esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)self->host, &io_config, &self->io);
    if (err != ESP_OK) {
        spi_bus_free(self->host);
        self->bus_ready = false;
        co5300_check_err(err, "esp_lcd_new_panel_io_spi");
    }
    self->io_ready = true;

    // Reads: the CO5300 answers on SIO0 (the MOSI line) in single-line mode, so a second device on
    // the same CS reads in 3-wire mode; a failure here only disables read_cmd(..., sio=True).
    esp_lcd_panel_io_spi_config_t rd_config = io_config;
    rd_config.on_color_trans_done = NULL;
    rd_config.user_ctx = NULL;
    rd_config.flags.quad_mode = 0;
    rd_config.flags.sio_mode = 1;
    rd_config.pclk_hz = 10000000;
    if (esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)self->host, &rd_config, &self->io_rd) != ESP_OK) {
        self->io_rd = NULL;
    }

    if (self->rst >= 0) {
        gpio_config_t rst_cfg = {
            .pin_bit_mask = 1ULL << self->rst,
            .mode = GPIO_MODE_OUTPUT,
        };
        gpio_config(&rst_cfg);
        gpio_set_level(self->rst, 1);
    }
    if (self->te >= 0) {
        gpio_config_t te_cfg = {
            .pin_bit_mask = 1ULL << self->te,
            .mode = GPIO_MODE_INPUT,
        };
        gpio_config(&te_cfg);
    }
}

// ---------------------------------------------------------------------------------------------
// Display(sclk=14, d0=9, d1=10, d2=11, d3=12, cs=15, rst=13, te=8, freq=40_000_000,
//         host=2, queue=2, x_gap=8, y_gap=0, chunk=16384)
static mp_obj_t co5300_display_make_new(const mp_obj_type_t *type, size_t n_args, size_t n_kw, const mp_obj_t *all_args) {
    enum { ARG_sclk, ARG_d0, ARG_d1, ARG_d2, ARG_d3, ARG_cs, ARG_rst, ARG_te, ARG_freq, ARG_host,
           ARG_queue, ARG_x_gap, ARG_y_gap, ARG_chunk };
    static const mp_arg_t allowed_args[] = {
        { MP_QSTR_sclk,  MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 14} },
        { MP_QSTR_d0,    MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 9} },
        { MP_QSTR_d1,    MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 10} },
        { MP_QSTR_d2,    MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 11} },
        { MP_QSTR_d3,    MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 12} },
        { MP_QSTR_cs,    MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 15} },
        { MP_QSTR_rst,   MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 13} },
        { MP_QSTR_te,    MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 8} },
        { MP_QSTR_freq,  MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 40000000} },
        { MP_QSTR_host,  MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 2} },
        { MP_QSTR_queue, MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 2} },
        { MP_QSTR_x_gap, MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = CO5300_X_GAP} },
        { MP_QSTR_y_gap, MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 0} },
        { MP_QSTR_chunk, MP_ARG_KW_ONLY | MP_ARG_INT, {.u_int = 16384} },
    };
    mp_arg_val_t args[MP_ARRAY_SIZE(allowed_args)];
    mp_arg_parse_all_kw_array(n_args, n_kw, all_args, MP_ARRAY_SIZE(allowed_args), allowed_args, args);

    co5300_display_obj_t *self = mp_obj_malloc_with_finaliser(co5300_display_obj_t, type);
    self->io = NULL;
    self->io_rd = NULL;
    self->pending = 0;
    self->sclk = args[ARG_sclk].u_int;
    self->d0 = args[ARG_d0].u_int;
    self->d1 = args[ARG_d1].u_int;
    self->d2 = args[ARG_d2].u_int;
    self->d3 = args[ARG_d3].u_int;
    self->cs = args[ARG_cs].u_int;
    self->rst = args[ARG_rst].u_int;
    self->te = args[ARG_te].u_int;
    self->freq = args[ARG_freq].u_int;
    int host = args[ARG_host].u_int;
    if (host != 1 && host != 2) {
        mp_raise_ValueError(MP_ERROR_TEXT("host must be 1 or 2"));
    }
    self->host = (host == 1) ? SPI1_HOST : SPI2_HOST;
    self->queue_depth = args[ARG_queue].u_int > 0 ? args[ARG_queue].u_int : 1;
    self->x_gap = args[ARG_x_gap].u_int;
    self->y_gap = args[ARG_y_gap].u_int;
    self->width = CO5300_WIDTH;
    self->height = CO5300_HEIGHT;
    self->chunk = args[ARG_chunk].u_int > 0 ? (size_t)args[ARG_chunk].u_int : 16384;
    self->bus_ready = false;
    self->io_ready = false;
    self->inited = false;
    self->brightness = 0xFF;
    self->done = xSemaphoreCreateBinary();
    if (self->done == NULL) {
        mp_raise_msg(&mp_type_MemoryError, MP_ERROR_TEXT("co5300: no semaphore"));
    }
    co5300_bus_init(self);
    return MP_OBJ_FROM_PTR(self);
}

static mp_obj_t co5300_display_deinit(mp_obj_t self_in) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    if (self->io_ready) {
        co5300_wait_done(self);
        esp_lcd_panel_io_del(self->io);
        self->io = NULL;
        if (self->io_rd) {
            esp_lcd_panel_io_del(self->io_rd);
            self->io_rd = NULL;
        }
        self->io_ready = false;
    }
    if (self->bus_ready) {
        spi_bus_free(self->host);
        self->bus_ready = false;
    }
    self->inited = false;
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(co5300_display_deinit_obj, co5300_display_deinit);

static mp_obj_t co5300_display_del(mp_obj_t self_in) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    co5300_display_deinit(self_in);
    if (self->done) {
        vSemaphoreDelete(self->done);
        self->done = NULL;
    }
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(co5300_display_del_obj, co5300_display_del);

// init(): hardware reset, then the init table.
static mp_obj_t co5300_display_init(mp_obj_t self_in) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    co5300_check_io(self);
    if (self->rst >= 0) {
        gpio_set_level(self->rst, 1);
        mp_hal_delay_ms(10);
        gpio_set_level(self->rst, 0);
        mp_hal_delay_ms(10);
        gpio_set_level(self->rst, 1);
        mp_hal_delay_ms(150);
    }
    for (size_t i = 0; i < MP_ARRAY_SIZE(co5300_init_cmds); i++) {
        const co5300_init_cmd_t *c = &co5300_init_cmds[i];
        co5300_tx_param(self, c->cmd, c->data, c->len);
        if (c->delay_ms) {
            mp_hal_delay_ms(c->delay_ms);
        }
    }
    self->inited = true;
    self->brightness = 0xFF;
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(co5300_display_init_obj, co5300_display_init);

// write_cmd(cmd, data=None): raw parameter write with the 0x02 framing.
static mp_obj_t co5300_display_write_cmd(size_t n_args, const mp_obj_t *args) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(args[0]);
    co5300_check_io(self);
    uint8_t cmd = (uint8_t)mp_obj_get_int(args[1]);
    if (n_args > 2 && args[2] != mp_const_none) {
        mp_buffer_info_t bufinfo;
        mp_get_buffer_raise(args[2], &bufinfo, MP_BUFFER_READ);
        co5300_tx_param(self, cmd, bufinfo.buf, bufinfo.len);
    } else {
        co5300_tx_param(self, cmd, NULL, 0);
    }
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(co5300_display_write_cmd_obj, 2, 3, co5300_display_write_cmd);

// read_cmd(cmd, n, sio=True) -> bytes: register read with the 0x03 opcode. sio=True reads on
// SIO0 through the 3-wire device (the CO5300's single-line read line), sio=False on SIO1 (MISO).
// A bring-up probe: 0x0C RDDCOLMOD should read 0x55 after init, 0x0A RDDPM the power mode, 0x04
// RDDID three id bytes. Dummy cycles are not known: read a byte more and look at the shift.
static mp_obj_t co5300_display_read_cmd(size_t n_args, const mp_obj_t *args) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(args[0]);
    co5300_check_io(self);
    uint8_t cmd = (uint8_t)mp_obj_get_int(args[1]);
    mp_int_t n = mp_obj_get_int(args[2]);
    bool sio = n_args > 3 ? mp_obj_is_true(args[3]) : true;
    if (n < 1 || n > 32) {
        mp_raise_ValueError(MP_ERROR_TEXT("n must be 1..32"));
    }
    esp_lcd_panel_io_handle_t io = sio ? self->io_rd : self->io;
    if (io == NULL) {
        mp_raise_msg(&mp_type_OSError, MP_ERROR_TEXT("co5300: no 3-wire read device"));
    }
    uint8_t buf[32];
    memset(buf, 0, sizeof(buf));
    int word = (int)((CO5300_OPCODE_READ_CMD << 24) | ((uint32_t)cmd << 8));
    co5300_wait_done(self);
    co5300_check_err(esp_lcd_panel_io_rx_param(io, word, buf, (size_t)n), "rx_param");
    return mp_obj_new_bytes(buf, (size_t)n);
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(co5300_display_read_cmd_obj, 3, 4, co5300_display_read_cmd);

// brightness(0..255) -> None; brightness() -> current value
static mp_obj_t co5300_display_brightness(size_t n_args, const mp_obj_t *args) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(args[0]);
    if (n_args == 1) {
        return MP_OBJ_NEW_SMALL_INT(self->brightness);
    }
    co5300_check_io(self);
    mp_int_t v = mp_obj_get_int(args[1]);
    if (v < 0 || v > 255) {
        mp_raise_ValueError(MP_ERROR_TEXT("brightness must be 0..255"));
    }
    uint8_t b = (uint8_t)v;
    co5300_tx_param(self, CO5300_CMD_WRDISBV, &b, 1);
    self->brightness = b;
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(co5300_display_brightness_obj, 1, 2, co5300_display_brightness);

// set_window(x0, y0, x1, y1): inclusive panel coordinates before the gap offsets.
static mp_obj_t co5300_display_set_window(size_t n_args, const mp_obj_t *args) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(args[0]);
    co5300_check_io(self);
    int x0 = mp_obj_get_int(args[1]), y0 = mp_obj_get_int(args[2]);
    int x1 = mp_obj_get_int(args[3]), y1 = mp_obj_get_int(args[4]);
    if (x0 < 0 || y0 < 0 || x1 < x0 || y1 < y0 || x1 >= self->width || y1 >= self->height) {
        mp_raise_ValueError(MP_ERROR_TEXT("window out of range"));
    }
    co5300_set_window_raw(self, x0, y0, x1, y1);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(co5300_display_set_window_obj, 5, 5, co5300_display_set_window);

// flush(x0, y0, x1, y1, buf, swap=False, wait=True)
// Sends (x1-x0+1)*(y1-y0+1)*2 bytes of RGB565 from buf. swap=True byte-swaps buf in place first
// (LVGL renders little-endian words, the panel takes MSB first). DMA-capable buffers go out as one
// queued transaction; other (PSRAM) buffers are split into <= chunk-byte pieces, RAMWR then RAMWRC,
// because the IDF SPI driver copies non-DMA memory into a temporary internal buffer per transaction.
static mp_obj_t co5300_display_flush(size_t n_args, const mp_obj_t *pos_args, mp_map_t *kw_args) {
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
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(pos_args[0]);
    mp_arg_val_t args[MP_ARRAY_SIZE(allowed_args)];
    mp_arg_parse_all(n_args - 1, pos_args + 1, kw_args, MP_ARRAY_SIZE(allowed_args), allowed_args, args);
    co5300_check_io(self);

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

    co5300_set_window_raw(self, x0, y0, x1, y1);

    if (esp_ptr_dma_capable(data) || need <= self->chunk) {
        co5300_tx_color(self, CO5300_CMD_RAMWR, data, need);
    } else {
        // Split on whole rows so each piece is a clean continuation of the window.
        size_t row_bytes = w * 2;
        size_t rows_per_chunk = self->chunk / row_bytes;
        if (rows_per_chunk == 0) {
            rows_per_chunk = 1;
        }
        size_t offset = 0;
        uint8_t cmd = CO5300_CMD_RAMWR;
        while (offset < need) {
            size_t len = rows_per_chunk * row_bytes;
            if (len > need - offset) {
                len = need - offset;
            }
            co5300_tx_color(self, cmd, data + offset, len);
            // Keep at most queue_depth transactions in flight so the driver's temporary DMA
            // copies stay bounded.
            while (self->pending >= self->queue_depth) {
                xSemaphoreTake(self->done, pdMS_TO_TICKS(500));
                if (self->pending >= self->queue_depth) {
                    self->pending = 0;
                    mp_raise_msg(&mp_type_OSError, MP_ERROR_TEXT("co5300: flush timeout"));
                }
            }
            offset += len;
            cmd = CO5300_CMD_RAMWRC;
        }
    }
    if (args[ARG_wait].u_bool) {
        co5300_wait_done(self);
    }
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_KW(co5300_display_flush_obj, 6, co5300_display_flush);

static mp_obj_t co5300_display_wait(mp_obj_t self_in) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    co5300_wait_done(self);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(co5300_display_wait_obj, co5300_display_wait);

static mp_obj_t co5300_display_done(mp_obj_t self_in) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    return mp_obj_new_bool(self->pending == 0);
}
static MP_DEFINE_CONST_FUN_OBJ_1(co5300_display_done_obj, co5300_display_done);

static mp_obj_t co5300_display_sleep(mp_obj_t self_in) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    co5300_check_io(self);
    co5300_tx_param(self, CO5300_CMD_DISPOFF, NULL, 0);
    co5300_tx_param(self, CO5300_CMD_SLPIN, NULL, 0);
    mp_hal_delay_ms(120);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(co5300_display_sleep_obj, co5300_display_sleep);

static mp_obj_t co5300_display_wake(mp_obj_t self_in) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    co5300_check_io(self);
    co5300_tx_param(self, CO5300_CMD_SLPOUT, NULL, 0);
    mp_hal_delay_ms(120);
    co5300_tx_param(self, CO5300_CMD_DISPON, NULL, 0);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(co5300_display_wake_obj, co5300_display_wake);

// alloc_buffer(nbytes, internal=True) -> memoryview over DMA-capable RAM.
// internal=True tries internal DMA memory first (single transaction per flush) and falls back to
// PSRAM; internal=False allocates in PSRAM directly (flush then chunks). The memory is never
// freed (the buffers live as long as the display).
static mp_obj_t co5300_display_alloc_buffer(size_t n_args, const mp_obj_t *args) {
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
        mp_raise_msg(&mp_type_MemoryError, MP_ERROR_TEXT("co5300: buffer allocation failed"));
    }
    memset(p, 0, (size_t)n);
    return mp_obj_new_memoryview('B' | MP_OBJ_ARRAY_TYPECODE_FLAG_RW, (size_t)n, p);
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(co5300_display_alloc_buffer_obj, 2, 3, co5300_display_alloc_buffer);

static mp_obj_t co5300_display_is_dma(mp_obj_t self_in, mp_obj_t buf_in) {
    mp_buffer_info_t bufinfo;
    mp_get_buffer_raise(buf_in, &bufinfo, MP_BUFFER_READ);
    return mp_obj_new_bool(esp_ptr_dma_capable(bufinfo.buf));
}
static MP_DEFINE_CONST_FUN_OBJ_2(co5300_display_is_dma_obj, co5300_display_is_dma);

static mp_obj_t co5300_display_size(mp_obj_t self_in) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    mp_obj_t t[2] = { MP_OBJ_NEW_SMALL_INT(self->width), MP_OBJ_NEW_SMALL_INT(self->height) };
    return mp_obj_new_tuple(2, t);
}
static MP_DEFINE_CONST_FUN_OBJ_1(co5300_display_size_obj, co5300_display_size);

static void co5300_display_print(const mp_print_t *print, mp_obj_t self_in, mp_print_kind_t kind) {
    co5300_display_obj_t *self = MP_OBJ_TO_PTR(self_in);
    mp_printf(print, "co5300.Display(%dx%d, sclk=%d, d0..d3=%d,%d,%d,%d, cs=%d, rst=%d, te=%d, freq=%u, gap=%d,%d, %s)",
        self->width, self->height, self->sclk, self->d0, self->d1, self->d2, self->d3, self->cs, self->rst,
        self->te, (unsigned)self->freq, self->x_gap, self->y_gap, self->inited ? "on" : "off");
}

static const mp_rom_map_elem_t co5300_display_locals_dict_table[] = {
    { MP_ROM_QSTR(MP_QSTR___del__), MP_ROM_PTR(&co5300_display_del_obj) },
    { MP_ROM_QSTR(MP_QSTR_deinit), MP_ROM_PTR(&co5300_display_deinit_obj) },
    { MP_ROM_QSTR(MP_QSTR_init), MP_ROM_PTR(&co5300_display_init_obj) },
    { MP_ROM_QSTR(MP_QSTR_write_cmd), MP_ROM_PTR(&co5300_display_write_cmd_obj) },
    { MP_ROM_QSTR(MP_QSTR_read_cmd), MP_ROM_PTR(&co5300_display_read_cmd_obj) },
    { MP_ROM_QSTR(MP_QSTR_brightness), MP_ROM_PTR(&co5300_display_brightness_obj) },
    { MP_ROM_QSTR(MP_QSTR_set_window), MP_ROM_PTR(&co5300_display_set_window_obj) },
    { MP_ROM_QSTR(MP_QSTR_flush), MP_ROM_PTR(&co5300_display_flush_obj) },
    { MP_ROM_QSTR(MP_QSTR_wait), MP_ROM_PTR(&co5300_display_wait_obj) },
    { MP_ROM_QSTR(MP_QSTR_done), MP_ROM_PTR(&co5300_display_done_obj) },
    { MP_ROM_QSTR(MP_QSTR_sleep), MP_ROM_PTR(&co5300_display_sleep_obj) },
    { MP_ROM_QSTR(MP_QSTR_wake), MP_ROM_PTR(&co5300_display_wake_obj) },
    { MP_ROM_QSTR(MP_QSTR_alloc_buffer), MP_ROM_PTR(&co5300_display_alloc_buffer_obj) },
    { MP_ROM_QSTR(MP_QSTR_is_dma), MP_ROM_PTR(&co5300_display_is_dma_obj) },
    { MP_ROM_QSTR(MP_QSTR_size), MP_ROM_PTR(&co5300_display_size_obj) },
};
static MP_DEFINE_CONST_DICT(co5300_display_locals_dict, co5300_display_locals_dict_table);

MP_DEFINE_CONST_OBJ_TYPE(
    co5300_display_type,
    MP_QSTR_Display,
    MP_TYPE_FLAG_NONE,
    make_new, co5300_display_make_new,
    print, co5300_display_print,
    locals_dict, &co5300_display_locals_dict
    );

static const mp_rom_map_elem_t co5300_module_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR_co5300) },
    { MP_ROM_QSTR(MP_QSTR_Display), MP_ROM_PTR(&co5300_display_type) },
    { MP_ROM_QSTR(MP_QSTR_WIDTH), MP_ROM_INT(CO5300_WIDTH) },
    { MP_ROM_QSTR(MP_QSTR_HEIGHT), MP_ROM_INT(CO5300_HEIGHT) },
    { MP_ROM_QSTR(MP_QSTR_X_GAP), MP_ROM_INT(CO5300_X_GAP) },
    { MP_ROM_QSTR(MP_QSTR_Y_GAP), MP_ROM_INT(0) },
};
static MP_DEFINE_CONST_DICT(co5300_module_globals, co5300_module_globals_table);

const mp_obj_module_t co5300_user_cmodule = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&co5300_module_globals,
};

MP_REGISTER_MODULE(MP_QSTR_co5300, co5300_user_cmodule);
