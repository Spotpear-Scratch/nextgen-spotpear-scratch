// SpotPear ESP32 firmware: the nRF5 SDK's GPIO functions (hal/nrf_gpio.h) on the nRF register layer of nrf.h. A pin
// number is the port * 32 + the bit, as in the SDK; bit n of port 0 is the micro:bit's pin Pn (nrf.h says why), and
// a pin number that is no micro:bit pin is left alone.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_NRF_GPIO_H
#define SPOTPEAR_NRF_GPIO_H

#include "nrf.h"

typedef enum { NRF_GPIO_PIN_DIR_INPUT = 0, NRF_GPIO_PIN_DIR_OUTPUT = 1 } nrf_gpio_pin_dir_t;
typedef enum { NRF_GPIO_PIN_INPUT_CONNECT = 0, NRF_GPIO_PIN_INPUT_DISCONNECT = 1 } nrf_gpio_pin_input_t;
typedef enum { NRF_GPIO_PIN_NOPULL = 0, NRF_GPIO_PIN_PULLDOWN = 1, NRF_GPIO_PIN_PULLUP = 3 } nrf_gpio_pin_pull_t;
typedef enum {
    NRF_GPIO_PIN_S0S1 = 0,
    NRF_GPIO_PIN_H0S1 = 1,
    NRF_GPIO_PIN_S0H1 = 2,
    NRF_GPIO_PIN_H0H1 = 3,
    NRF_GPIO_PIN_D0S1 = 4,
    NRF_GPIO_PIN_D0H1 = 5,
    NRF_GPIO_PIN_S0D1 = 6,
    NRF_GPIO_PIN_H0D1 = 7,
} nrf_gpio_pin_drive_t;
typedef enum { NRF_GPIO_PIN_NOSENSE = 0, NRF_GPIO_PIN_SENSE_LOW = 3, NRF_GPIO_PIN_SENSE_HIGH = 2 } nrf_gpio_pin_sense_t;

static inline NRF_GPIO_Type *nrf_gpio_pin_port_decode(uint32_t *pin) {
    NRF_GPIO_Type *port = *pin < 32 ? NRF_P0 : NRF_P1;
    *pin &= 31;
    return port;
}

static inline void nrf_gpio_cfg(uint32_t pin_number, nrf_gpio_pin_dir_t dir, nrf_gpio_pin_input_t input,
                                nrf_gpio_pin_pull_t pull, nrf_gpio_pin_drive_t drive, nrf_gpio_pin_sense_t sense) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    port->PIN_CNF[pin_number] = ((uint32_t)dir << GPIO_PIN_CNF_DIR_Pos) | ((uint32_t)input << GPIO_PIN_CNF_INPUT_Pos) |
                                ((uint32_t)pull << GPIO_PIN_CNF_PULL_Pos) | ((uint32_t)drive << GPIO_PIN_CNF_DRIVE_Pos) |
                                ((uint32_t)sense << GPIO_PIN_CNF_SENSE_Pos);
}
static inline void nrf_gpio_cfg_output(uint32_t pin_number) {
    nrf_gpio_cfg(pin_number, NRF_GPIO_PIN_DIR_OUTPUT, NRF_GPIO_PIN_INPUT_DISCONNECT, NRF_GPIO_PIN_NOPULL,
                 NRF_GPIO_PIN_S0S1, NRF_GPIO_PIN_NOSENSE);
}
static inline void nrf_gpio_cfg_input(uint32_t pin_number, nrf_gpio_pin_pull_t pull_config) {
    nrf_gpio_cfg(pin_number, NRF_GPIO_PIN_DIR_INPUT, NRF_GPIO_PIN_INPUT_CONNECT, pull_config, NRF_GPIO_PIN_S0S1,
                 NRF_GPIO_PIN_NOSENSE);
}
static inline void nrf_gpio_cfg_default(uint32_t pin_number) {
    nrf_gpio_cfg(pin_number, NRF_GPIO_PIN_DIR_INPUT, NRF_GPIO_PIN_INPUT_DISCONNECT, NRF_GPIO_PIN_NOPULL,
                 NRF_GPIO_PIN_S0S1, NRF_GPIO_PIN_NOSENSE);
}
static inline void nrf_gpio_cfg_watcher(uint32_t pin_number) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    port->PIN_CNF[pin_number] = port->PIN_CNF[pin_number] & ~GPIO_PIN_CNF_INPUT_Msk;
}
static inline void nrf_gpio_input_disconnect(uint32_t pin_number) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    port->PIN_CNF[pin_number] = port->PIN_CNF[pin_number] | GPIO_PIN_CNF_INPUT_Msk;
}
static inline void nrf_gpio_cfg_sense_input(uint32_t pin_number, nrf_gpio_pin_pull_t pull_config,
                                            nrf_gpio_pin_sense_t sense_config) {
    nrf_gpio_cfg(pin_number, NRF_GPIO_PIN_DIR_INPUT, NRF_GPIO_PIN_INPUT_CONNECT, pull_config, NRF_GPIO_PIN_S0S1,
                 sense_config);
}
static inline void nrf_gpio_cfg_sense_set(uint32_t pin_number, nrf_gpio_pin_sense_t sense_config) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    port->PIN_CNF[pin_number] =
        (port->PIN_CNF[pin_number] & ~GPIO_PIN_CNF_SENSE_Msk) | ((uint32_t)sense_config << GPIO_PIN_CNF_SENSE_Pos);
}
static inline void nrf_gpio_pin_dir_set(uint32_t pin_number, nrf_gpio_pin_dir_t direction) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    if (direction == NRF_GPIO_PIN_DIR_OUTPUT)
        port->DIRSET = 1u << pin_number;
    else
        port->DIRCLR = 1u << pin_number;
}
static inline nrf_gpio_pin_dir_t nrf_gpio_pin_dir_get(uint32_t pin_number) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    return (nrf_gpio_pin_dir_t)(((uint32_t)port->DIR >> pin_number) & 1u);
}
static inline nrf_gpio_pin_pull_t nrf_gpio_pin_pull_get(uint32_t pin_number) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    return (nrf_gpio_pin_pull_t)(((uint32_t)port->PIN_CNF[pin_number] & GPIO_PIN_CNF_PULL_Msk) >> GPIO_PIN_CNF_PULL_Pos);
}
static inline void nrf_gpio_pin_set(uint32_t pin_number) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    port->OUTSET = 1u << pin_number;
}
static inline void nrf_gpio_pin_clear(uint32_t pin_number) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    port->OUTCLR = 1u << pin_number;
}
static inline void nrf_gpio_pin_write(uint32_t pin_number, uint32_t value) {
    if (value)
        nrf_gpio_pin_set(pin_number);
    else
        nrf_gpio_pin_clear(pin_number);
}
static inline uint32_t nrf_gpio_pin_read(uint32_t pin_number) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    return ((uint32_t)port->IN >> pin_number) & 1u;
}
static inline uint32_t nrf_gpio_pin_out_read(uint32_t pin_number) {
    NRF_GPIO_Type *port = nrf_gpio_pin_port_decode(&pin_number);
    return ((uint32_t)port->OUT >> pin_number) & 1u;
}
static inline void nrf_gpio_pin_toggle(uint32_t pin_number) {
    nrf_gpio_pin_write(pin_number, !nrf_gpio_pin_out_read(pin_number));
}
static inline void nrf_gpio_range_cfg_output(uint32_t pin_range_start, uint32_t pin_range_end) {
    for (uint32_t pin = pin_range_start; pin <= pin_range_end; pin++)
        nrf_gpio_cfg_output(pin);
}
static inline void nrf_gpio_range_cfg_input(uint32_t pin_range_start, uint32_t pin_range_end,
                                            nrf_gpio_pin_pull_t pull_config) {
    for (uint32_t pin = pin_range_start; pin <= pin_range_end; pin++)
        nrf_gpio_cfg_input(pin, pull_config);
}
static inline uint32_t nrf_gpio_port_in_read(NRF_GPIO_Type *p_reg) { return p_reg->IN; }
static inline uint32_t nrf_gpio_port_out_read(NRF_GPIO_Type *p_reg) { return p_reg->OUT; }
static inline void nrf_gpio_port_out_set(NRF_GPIO_Type *p_reg, uint32_t set_mask) { p_reg->OUTSET = set_mask; }
static inline void nrf_gpio_port_out_clear(NRF_GPIO_Type *p_reg, uint32_t clr_mask) { p_reg->OUTCLR = clr_mask; }
static inline void nrf_gpio_port_out_write(NRF_GPIO_Type *p_reg, uint32_t value) { p_reg->OUT = value; }
static inline void nrf_gpio_port_dir_output_set(NRF_GPIO_Type *p_reg, uint32_t out_mask) { p_reg->DIRSET = out_mask; }
static inline void nrf_gpio_port_dir_input_set(NRF_GPIO_Type *p_reg, uint32_t in_mask) { p_reg->DIRCLR = in_mask; }
static inline uint32_t nrf_gpio_port_dir_read(NRF_GPIO_Type *p_reg) { return p_reg->DIR; }

#endif // SPOTPEAR_NRF_GPIO_H
