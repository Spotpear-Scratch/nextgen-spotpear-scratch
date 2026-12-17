// Included first (-include) when clang compiles extension C++ and the MicroPython glue for the
// micro:bit firmware, which ARM GCC 10.3 (arm-none-eabi) builds.
//
// 1. GCC's integer types. clang's thumbv7em-none-eabi target makes int32_t an `int`; GCC makes it a
//    `long int`. Same size, but C++ mangles them differently (`i` against `l`), so a call to
//    `codal::...(uint32_t)` would ask the firmware for a symbol it does not have. The fast types
//    differ in size too (GCC: 32 bits; clang: 8 and 16). These are GCC's predefined values
//    (`arm-none-eabi-gcc -mcpu=cortex-m4 -dM -E`); newlib's <stdint.h> builds its types from them.
#undef __INT32_TYPE__
#define __INT32_TYPE__ long int
#undef __UINT32_TYPE__
#define __UINT32_TYPE__ long unsigned int
#undef __INT32_MAX__
#define __INT32_MAX__ 0x7fffffffL
#undef __UINT32_MAX__
#define __UINT32_MAX__ 0xffffffffUL
#undef __INT32_C
#define __INT32_C(c) c##L
#undef __UINT32_C
#define __UINT32_C(c) c##UL
#undef __INT_LEAST32_TYPE__
#define __INT_LEAST32_TYPE__ long int
#undef __UINT_LEAST32_TYPE__
#define __UINT_LEAST32_TYPE__ long unsigned int
#undef __INT_LEAST32_MAX__
#define __INT_LEAST32_MAX__ 0x7fffffffL
#undef __UINT_LEAST32_MAX__
#define __UINT_LEAST32_MAX__ 0xffffffffUL
#undef __INT_FAST8_TYPE__
#define __INT_FAST8_TYPE__ int
#undef __UINT_FAST8_TYPE__
#define __UINT_FAST8_TYPE__ unsigned int
#undef __INT_FAST16_TYPE__
#define __INT_FAST16_TYPE__ int
#undef __UINT_FAST16_TYPE__
#define __UINT_FAST16_TYPE__ unsigned int
#undef __INT_FAST8_MAX__
#define __INT_FAST8_MAX__ 0x7fffffff
#undef __UINT_FAST8_MAX__
#define __UINT_FAST8_MAX__ 0xffffffffU
#undef __INT_FAST16_MAX__
#define __INT_FAST16_MAX__ 0x7fffffff
#undef __UINT_FAST16_MAX__
#define __UINT_FAST16_MAX__ 0xffffffffU
#undef __INT_FAST8_WIDTH__
#define __INT_FAST8_WIDTH__ 32
#undef __INT_FAST16_WIDTH__
#define __INT_FAST16_WIDTH__ 32
#undef __WINT_TYPE__
#define __WINT_TYPE__ unsigned int
#undef __WINT_MAX__
#define __WINT_MAX__ 0xffffffffU
#undef __WINT_MIN__
#define __WINT_MIN__ 0U
#undef __CHAR32_TYPE__
#define __CHAR32_TYPE__ long unsigned int

// 2. CODAL's codal_target_hal.h declares __sync_fetch_and_add_2, which clang treats as a builtin
//    that cannot be redeclared, so the declaration gets another name. None of the 195 surveyed
//    extensions calls it, and the firmware does not export it.
#define __sync_fetch_and_add_2 __codal_sync_fetch_and_add_2_decl

// 3. CODAL v0.2.43's mbed compatibility headers (compat/Ticker.h, compat/InterruptIn.h, reached
//    through "mbed.h") use event ids it never defines; later CODAL defines them in
//    compat/MicroBitCompat.h with these values. Without them every extension that includes
//    "mbed.h" fails to compile, with GCC as with clang.
#define MICROBIT_ID_MBED_INTERRUPT_IN 80
#define MICROBIT_ID_MBED_PWM 81
#define MICROBIT_ID_MBED_TIMEOUT 82
#define MICROBIT_ID_MBED_TICKER 83
