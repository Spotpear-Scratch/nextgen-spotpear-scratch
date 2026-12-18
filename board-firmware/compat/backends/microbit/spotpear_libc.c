// SpotPear compatibility layer, the micro:bit: C library functions MakeCode extensions call that the firmware's C
// library leaves out (MicroPython's libm is the float one; the ESP32 firmware has these from its C library). Each is a
// function-table entry. build.sh copies this file to src/codal_port.
// SPDX-License-Identifier: MIT
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include "py/mphal.h"
#include "py/mpprint.h"
#include "py/runtime.h"

// Single precision: the firmware has logf and expf.
double log(double x) {
    return logf((float)x);
}

float exp2f(float x) {
    return expf(x * 0.693147180559945f);
}

// Halfway cases away from zero, exact for every double.
double round(double x) {
    if (!(x > -4503599627370496.0 && x < 4503599627370496.0)) {
        return x; // already whole, infinite or NaN
    }
    double t = (double)(long long)x;
    if (x - t >= 0.5) {
        t += 1;
    } else if (t - x >= 0.5) {
        t -= 1;
    }
    return t;
}

// The micro:bit has no clock: seconds since the board started.
time_t time(time_t *t) {
    time_t now = mp_hal_ticks_ms() / 1000;
    if (t) {
        *t = now;
    }
    return now;
}

// Every stream is the console (MicroPython's stdout).
int fputs(const char *s, FILE *stream) {
    (void)stream;
    mp_hal_stdout_tx_str(s);
    return 0;
}

double exp(double x) {
    return expf((float)x);
}

// The C library's generator (RAND_MAX 0x7fffffff), seeded by srand().
static unsigned long long rand_state = 1;

void srand(unsigned int seed) {
    rand_state = seed;
}

int rand(void) {
    rand_state = rand_state * 6364136223846793005ULL + 1442695040888963407ULL;
    return (int)((rand_state >> 33) & 0x7fffffff);
}

int vfprintf(FILE *stream, const char *format, va_list args) {
    (void)stream;
    return mp_vprintf(&mp_plat_print, format, args);
}

int fprintf(FILE *stream, const char *format, ...) {
    va_list args;
    va_start(args, format);
    int n = vfprintf(stream, format, args);
    va_end(args);
    return n;
}

// The extension stops with a RuntimeError, as on the ESP32 boards (mbed's error() ends with abort()).
void spotpear_abort(void) {
    mp_raise_msg(&mp_type_RuntimeError, MP_ERROR_TEXT("MakeCode extension: abort()"));
}

float tanhf(float x) {
    if (x > 9.0f) {
        return 1.0f;
    }
    if (x < -9.0f) {
        return -1.0f;
    }
    float e = expf(2.0f * x);
    return (e - 1.0f) / (e + 1.0f);
}

int fputc(int c, FILE *stream) {
    (void)stream;
    char ch = (char)c;
    mp_hal_stdout_tx_strn(&ch, 1);
    return (unsigned char)c;
}
