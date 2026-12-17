// SpotPear ESP32 firmware: the nRF5 SDK's app_error.h. An error code other than NRF_SUCCESS stops the extension with
// "MakeCode panic <code>" (a RuntimeError), as CODAL's panic would stop the micro:bit.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_APP_ERROR_H
#define SPOTPEAR_APP_ERROR_H

#include "nrf.h"

typedef uint32_t ret_code_t;
#ifndef NRF_SUCCESS
#define NRF_SUCCESS 0
#endif

static inline void app_error_handler_bare(ret_code_t error_code) { spcodal_panic((int)error_code); }
static inline void app_error_handler(ret_code_t error_code, uint32_t line_num, const uint8_t *p_file_name) {
    (void)line_num;
    (void)p_file_name;
    spcodal_panic((int)error_code);
}
#define APP_ERROR_HANDLER(ERR_CODE) app_error_handler_bare((ERR_CODE))
#define APP_ERROR_CHECK(ERR_CODE)                                                                                      \
    do {                                                                                                               \
        const uint32_t LOCAL_ERR_CODE = (ERR_CODE);                                                                    \
        if (LOCAL_ERR_CODE != NRF_SUCCESS)                                                                             \
            APP_ERROR_HANDLER(LOCAL_ERR_CODE);                                                                         \
    } while (0)
#define APP_ERROR_CHECK_BOOL(BOOLEAN_VALUE)                                                                            \
    do {                                                                                                               \
        if (!(BOOLEAN_VALUE))                                                                                          \
            APP_ERROR_HANDLER(0);                                                                                      \
    } while (0)

#endif // SPOTPEAR_APP_ERROR_H
