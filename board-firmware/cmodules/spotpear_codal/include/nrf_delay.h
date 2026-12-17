// SpotPear ESP32 firmware: the nRF5 SDK's nrf_delay.h: busy waits.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_NRF_DELAY_H
#define SPOTPEAR_NRF_DELAY_H

#include "nrf.h"

static inline void nrf_delay_us(uint32_t us) { spcodal_wait_us(us); }
static inline void nrf_delay_ms(uint32_t ms) {
    while (ms--)
        spcodal_wait_us(1000);
}

#endif // SPOTPEAR_NRF_DELAY_H
