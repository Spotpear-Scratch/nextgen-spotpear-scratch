// spotpear_pdm: sampled sound and sine tones on one header pin through the I2S PDM transmitter
// (docs/design-engines-and-packs.md decisions 12, 13, 15; TODO 64/68). The peripheral takes 16-bit
// mono PCM from a DMA ring, upsamples it and runs a hardware sigma-delta modulator; the pin carries
// a 1-bit stream at a few MHz whose pulse density is the waveform. No decoder chip: a piezo or an
// RC low-pass into an analogue amplifier averages it back to audio. With a clock pin the codec
// line mode is used (Fpdm = 128 x rate, for PDM-input amplifiers such as the MAX98358); without
// one the DAC line mode at Fpdm = 128 x 48 kHz, which suits a passive filter best.
//
//   start(dout, rate, clk=-1, port=0)   claim I2S <port>, PDM TX mono 16-bit at <rate> Hz
//   write(buf, timeout_ms=0) -> int     bytes taken into the DMA ring (partial when it is full)
//   irq(handler)                        Python callable scheduled (micropython.schedule) when a
//                                       DMA buffer frees; None to clear. The player's pump.
//   tone_start(freq) / tone_stop()      a sine generated here, fed from the same callback
//   set_volume(percent)                 linear gain of the tone (the decoder scales samples)
//   queued() -> int                     bytes written but not yet sent (0 = the ring is empty)
//   stop()                              release the controller and the pins, drop what is queued
//   active() -> bool
//
// The DMA ring is 8 buffers of 256 frames (128 ms at 16 kHz), auto-cleared: when nothing feeds it
// the pin goes quiet instead of repeating the last buffer. The tone keeps at most TONE_AHEAD
// buffers in flight so tone_stop() tails off within ~50 ms. Nothing Python runs in interrupt
// context: the I2S "sent" callback only counts and schedules (the session-6 guard).
#include <math.h>
#include <string.h>
#include "py/runtime.h"
#include "py/mphal.h"
#include "py/mpthread.h"
#include "mphalport.h"
#include "driver/i2s_pdm.h"
#include "esp_err.h"

// ESP-IDF v6 removed SOC_I2S_NUM from soc_caps.h and the i2s_port_t type: count the controllers
// with the I2S LL driver there (as MicroPython's machine_i2s.c does) and pass the port as an int.
#ifndef SOC_I2S_NUM
#include "hal/i2s_periph.h"
#define SOC_I2S_NUM I2S_LL_GET(INST_NUM)
#endif

#define PDM_BUF_FRAMES 256
#define PDM_DESC_NUM 8
#define PDM_BUF_BYTES (PDM_BUF_FRAMES * 2)
#define TONE_AHEAD 3
#define SINE_N 256

static i2s_chan_handle_t spotpear_pdm_tx = NULL;
// Bytes handed to the ring and not yet sent. The driver hands out the oldest finished buffer, so
// every "sent" event consumes one buffer of ours while any are queued; the counter saturates at 0
// while the DMA idles (absolute counters drifted there and "until done" returned early).
static volatile uint32_t pdm_unsent = 0;
static volatile bool pdm_sched_pending = false;
static bool tone_on = false;
static uint32_t tone_phase = 0;
static uint32_t tone_inc = 0;
static int pdm_volume = 100;
static uint32_t pdm_rate = 16000;
static int16_t sine_table[SINE_N];
static bool sine_ready = false;
static int16_t tone_buf[PDM_BUF_FRAMES];

static mp_obj_t spotpear_pdm_dispatch(mp_obj_t arg);
static MP_DEFINE_CONST_FUN_OBJ_1(spotpear_pdm_dispatch_obj, spotpear_pdm_dispatch);

static inline uint32_t pdm_queued_bytes(void) {
    return pdm_unsent;
}

// The root pointer starts as MP_OBJ_NULL (zeroed state), not None: both mean "no handler".
static inline bool pdm_has_handler(void) {
    mp_obj_t h = MP_STATE_VM(spotpear_pdm_handler);
    return h != MP_OBJ_NULL && h != mp_const_none;
}

static bool pdm_on_sent(i2s_chan_handle_t handle, i2s_event_data_t *event, void *user_ctx) {
    uint32_t unsent = pdm_unsent;
    pdm_unsent = unsent > PDM_BUF_BYTES ? unsent - PDM_BUF_BYTES : 0;
    if (!pdm_sched_pending && (tone_on || pdm_has_handler())) {
        pdm_sched_pending = true;
        if (!mp_sched_schedule(MP_OBJ_FROM_PTR(&spotpear_pdm_dispatch_obj), mp_const_none)) {
            pdm_sched_pending = false;
        }
    }
    return false;
}

static size_t pdm_write_bytes(const void *buf, size_t len, uint32_t timeout_ms) {
    size_t written = 0;
    esp_err_t err = i2s_channel_write(spotpear_pdm_tx, buf, len, &written, timeout_ms);
    if (err != ESP_OK && err != ESP_ERR_TIMEOUT) {
        check_esp_err(err);
    }
    mp_uint_t state = MICROPY_BEGIN_ATOMIC_SECTION();
    pdm_unsent += written;
    MICROPY_END_ATOMIC_SECTION(state);
    return written;
}

static void tone_fill(void) {
    if (!tone_on || spotpear_pdm_tx == NULL) {
        return;
    }
    int amp = 30000 * pdm_volume / 100;
    while (pdm_queued_bytes() < TONE_AHEAD * PDM_BUF_BYTES) {
        for (int i = 0; i < PDM_BUF_FRAMES; i++) {
            tone_buf[i] = (int16_t)(((int32_t)sine_table[tone_phase >> 24] * amp) >> 15);
            tone_phase += tone_inc;
        }
        if (pdm_write_bytes(tone_buf, PDM_BUF_BYTES, 0) < PDM_BUF_BYTES) {
            break;  // the ring is full (someone else is feeding it)
        }
    }
}

static mp_obj_t spotpear_pdm_dispatch(mp_obj_t arg) {
    pdm_sched_pending = false;
    tone_fill();
    if (pdm_has_handler() && spotpear_pdm_tx != NULL) {
        mp_call_function_1_protected(MP_STATE_VM(spotpear_pdm_handler), mp_const_none);
    }
    return mp_const_none;
}

static void spotpear_pdm_release(void) {
    tone_on = false;
    if (spotpear_pdm_tx != NULL) {
        i2s_channel_disable(spotpear_pdm_tx);  // ESP_ERR_INVALID_STATE when never enabled: fine
        i2s_del_channel(spotpear_pdm_tx);
        spotpear_pdm_tx = NULL;
    }
    pdm_unsent = 0;
    pdm_sched_pending = false;
}

// Called by the port on a soft reset (patches/0003-esp32-spotpear-soft-reset.patch), before the new
// VM starts: the I2S channel and its ISR would otherwise outlive the heap, and the handler root
// pointer (not cleared by mp_init) would point into swept memory; the first DMA callback after the
// reset then rebooted the board in the middle of the next upload (session 9).
void spotpear_pdm_soft_reset(void) {
    spotpear_pdm_release();
    MP_STATE_VM(spotpear_pdm_handler) = MP_OBJ_NULL;
}

static mp_obj_t spotpear_pdm_start(size_t n_args, const mp_obj_t *pos_args, mp_map_t *kw_args) {
    enum { ARG_dout, ARG_rate, ARG_clk, ARG_port };
    static const mp_arg_t allowed_args[] = {
        { MP_QSTR_dout, MP_ARG_REQUIRED | MP_ARG_INT, {.u_int = 0} },
        { MP_QSTR_rate, MP_ARG_REQUIRED | MP_ARG_INT, {.u_int = 16000} },
        { MP_QSTR_clk, MP_ARG_INT, {.u_int = -1} },
        { MP_QSTR_port, MP_ARG_INT, {.u_int = 0} },
    };
    mp_arg_val_t args[MP_ARRAY_SIZE(allowed_args)];
    mp_arg_parse_all(n_args, pos_args, kw_args, MP_ARRAY_SIZE(allowed_args), allowed_args, args);

    int dout = args[ARG_dout].u_int;
    int rate = args[ARG_rate].u_int;
    int clk = args[ARG_clk].u_int;
    int port = args[ARG_port].u_int;
    if (rate < 8000 || rate > 48000) {
        mp_raise_ValueError(MP_ERROR_TEXT("rate must be 8000..48000 Hz"));
    }
    if (port < 0 || port >= SOC_I2S_NUM) {
        mp_raise_ValueError(MP_ERROR_TEXT("no such I2S port"));
    }
    if (!sine_ready) {
        for (int i = 0; i < SINE_N; i++) {
            sine_table[i] = (int16_t)lrintf(32767.0f * sinf(2.0f * (float)M_PI * (float)i / (float)SINE_N));
        }
        sine_ready = true;
    }
    spotpear_pdm_release();

    i2s_chan_config_t chan_cfg = I2S_CHANNEL_DEFAULT_CONFIG(port, I2S_ROLE_MASTER);
    chan_cfg.dma_desc_num = PDM_DESC_NUM;
    chan_cfg.dma_frame_num = PDM_BUF_FRAMES;
    chan_cfg.auto_clear = true;
    check_esp_err(i2s_new_channel(&chan_cfg, &spotpear_pdm_tx, NULL));

    i2s_pdm_tx_config_t cfg;
    if (clk >= 0) {
        i2s_pdm_tx_clk_config_t clk_cfg = I2S_PDM_TX_CLK_DEFAULT_CONFIG((uint32_t)rate);
        i2s_pdm_tx_slot_config_t slot_cfg = I2S_PDM_TX_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO);
        cfg.clk_cfg = clk_cfg;
        cfg.slot_cfg = slot_cfg;
    } else {
        i2s_pdm_tx_clk_config_t clk_cfg = I2S_PDM_TX_CLK_DAC_DEFAULT_CONFIG((uint32_t)rate);
        i2s_pdm_tx_slot_config_t slot_cfg = I2S_PDM_TX_SLOT_DAC_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO);
        cfg.clk_cfg = clk_cfg;
        cfg.slot_cfg = slot_cfg;
    }
    cfg.gpio_cfg.clk = clk >= 0 ? (gpio_num_t)clk : I2S_GPIO_UNUSED;
    cfg.gpio_cfg.dout = (gpio_num_t)dout;
#if SOC_I2S_PDM_MAX_TX_LINES > 1
    cfg.gpio_cfg.dout2 = I2S_GPIO_UNUSED;
#endif
    cfg.gpio_cfg.invert_flags.clk_inv = 0;

    esp_err_t err = i2s_channel_init_pdm_tx_mode(spotpear_pdm_tx, &cfg);
    if (err == ESP_OK) {
        i2s_event_callbacks_t cbs = { .on_recv = NULL, .on_recv_q_ovf = NULL, .on_sent = pdm_on_sent, .on_send_q_ovf = NULL };
        err = i2s_channel_register_event_callback(spotpear_pdm_tx, &cbs, NULL);
    }
    if (err == ESP_OK) {
        err = i2s_channel_enable(spotpear_pdm_tx);
    }
    if (err != ESP_OK) {
        spotpear_pdm_release();
        check_esp_err(err);
    }
    pdm_rate = (uint32_t)rate;
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_KW(spotpear_pdm_start_obj, 2, spotpear_pdm_start);

static mp_obj_t spotpear_pdm_write(size_t n_args, const mp_obj_t *args) {
    if (spotpear_pdm_tx == NULL) {
        mp_raise_msg(&mp_type_OSError, MP_ERROR_TEXT("pdm not started"));
    }
    mp_buffer_info_t bufinfo;
    mp_get_buffer_raise(args[0], &bufinfo, MP_BUFFER_READ);
    uint32_t timeout_ms = n_args > 1 ? (uint32_t)mp_obj_get_int(args[1]) : 0;
    size_t written;
    if (timeout_ms == 0) {
        written = pdm_write_bytes(bufinfo.buf, bufinfo.len, 0);
    } else {
        MP_THREAD_GIL_EXIT();
        written = pdm_write_bytes(bufinfo.buf, bufinfo.len, timeout_ms);
        MP_THREAD_GIL_ENTER();
    }
    return MP_OBJ_NEW_SMALL_INT(written);
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(spotpear_pdm_write_obj, 1, 2, spotpear_pdm_write);

static mp_obj_t spotpear_pdm_irq(mp_obj_t handler) {
    if (handler != mp_const_none && !mp_obj_is_callable(handler)) {
        mp_raise_TypeError(MP_ERROR_TEXT("handler must be callable or None"));
    }
    MP_STATE_VM(spotpear_pdm_handler) = handler;
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(spotpear_pdm_irq_obj, spotpear_pdm_irq);

static mp_obj_t spotpear_pdm_tone_start(mp_obj_t freq_in) {
    if (spotpear_pdm_tx == NULL) {
        mp_raise_msg(&mp_type_OSError, MP_ERROR_TEXT("pdm not started"));
    }
    int freq = mp_obj_get_int(freq_in);
    if (freq <= 0) {
        tone_on = false;
        return mp_const_none;
    }
    tone_inc = (uint32_t)(((uint64_t)freq << 32) / pdm_rate);
    if (!tone_on) {
        tone_phase = 0;
        tone_on = true;
    }
    tone_fill();
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(spotpear_pdm_tone_start_obj, spotpear_pdm_tone_start);

static mp_obj_t spotpear_pdm_tone_stop(void) {
    tone_on = false;
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_0(spotpear_pdm_tone_stop_obj, spotpear_pdm_tone_stop);

static mp_obj_t spotpear_pdm_set_volume(mp_obj_t percent) {
    int v = mp_obj_get_int(percent);
    pdm_volume = v < 0 ? 0 : (v > 100 ? 100 : v);
    return MP_OBJ_NEW_SMALL_INT(pdm_volume);
}
static MP_DEFINE_CONST_FUN_OBJ_1(spotpear_pdm_set_volume_obj, spotpear_pdm_set_volume);

static mp_obj_t spotpear_pdm_queued(void) {
    return MP_OBJ_NEW_SMALL_INT(spotpear_pdm_tx == NULL ? 0 : pdm_queued_bytes());
}
static MP_DEFINE_CONST_FUN_OBJ_0(spotpear_pdm_queued_obj, spotpear_pdm_queued);

static mp_obj_t spotpear_pdm_stop(void) {
    spotpear_pdm_release();
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_0(spotpear_pdm_stop_obj, spotpear_pdm_stop);

static mp_obj_t spotpear_pdm_active(void) {
    return mp_obj_new_bool(spotpear_pdm_tx != NULL);
}
static MP_DEFINE_CONST_FUN_OBJ_0(spotpear_pdm_active_obj, spotpear_pdm_active);

static const mp_rom_map_elem_t spotpear_pdm_module_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR_spotpear_pdm) },
    { MP_ROM_QSTR(MP_QSTR_start), MP_ROM_PTR(&spotpear_pdm_start_obj) },
    { MP_ROM_QSTR(MP_QSTR_write), MP_ROM_PTR(&spotpear_pdm_write_obj) },
    { MP_ROM_QSTR(MP_QSTR_irq), MP_ROM_PTR(&spotpear_pdm_irq_obj) },
    { MP_ROM_QSTR(MP_QSTR_tone_start), MP_ROM_PTR(&spotpear_pdm_tone_start_obj) },
    { MP_ROM_QSTR(MP_QSTR_tone_stop), MP_ROM_PTR(&spotpear_pdm_tone_stop_obj) },
    { MP_ROM_QSTR(MP_QSTR_set_volume), MP_ROM_PTR(&spotpear_pdm_set_volume_obj) },
    { MP_ROM_QSTR(MP_QSTR_queued), MP_ROM_PTR(&spotpear_pdm_queued_obj) },
    { MP_ROM_QSTR(MP_QSTR_stop), MP_ROM_PTR(&spotpear_pdm_stop_obj) },
    { MP_ROM_QSTR(MP_QSTR_active), MP_ROM_PTR(&spotpear_pdm_active_obj) },
    { MP_ROM_QSTR(MP_QSTR_BUF_BYTES), MP_ROM_INT(PDM_BUF_BYTES) },
    { MP_ROM_QSTR(MP_QSTR_RING_BYTES), MP_ROM_INT(PDM_BUF_BYTES * PDM_DESC_NUM) },
};
static MP_DEFINE_CONST_DICT(spotpear_pdm_module_globals, spotpear_pdm_module_globals_table);

const mp_obj_module_t spotpear_pdm_user_cmodule = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&spotpear_pdm_module_globals,
};
MP_REGISTER_MODULE(MP_QSTR_spotpear_pdm, spotpear_pdm_user_cmodule);
MP_REGISTER_ROOT_POINTER(mp_obj_t spotpear_pdm_handler);
