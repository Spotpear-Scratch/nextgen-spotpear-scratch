// SpotPear ESP32 firmware: the nRF52833 registers that micro:bit extensions reach for bit-banged protocols (1-wire
// DS18B20 and DHT11 sensors, open-drain I2C pins), on the ESP32's own GPIO registers. Only what those extensions use:
// - NRF_P0 / NRF_P1 / NRF_GPIO (NRF_GPIO_Type): OUT, OUTSET, OUTCLR, IN, DIR, DIRSET, DIRCLR and PIN_CNF[n].
//   Bit n of port P0 is the micro:bit's pin Pn, the pin number CODAL's Pin::name holds here (uBit.io.P0.name is 0),
//   so `NRF_P0->OUTSET = 1 << pin->name` drives that pin. An index that is no micro:bit pin (P1's, or P0 21..31, which
//   are nRF pins with no edge-connector pin) is left alone: writes are dropped, reads give 0. A micro:bit pin the board
//   does not have raises "the micro:bit's pin Pn: not on this board" when first used.
//   The first use of a pin makes it an input through the firmware (as the nRF's reset state); from then on the
//   registers are written directly, without a firmware call, except PIN_CNF's pull, which goes through the firmware.
//   PIN_CNF: DIR (bit 0), PULL (bits 2-3: none, down, up) and DRIVE (bits 8-10: S0D1 and H0D1 are open drain) take
//   effect; INPUT and SENSE are kept but do nothing (the input stays connected). A pin driven through both these
//   registers and CODAL's Pin methods is the extension's to keep consistent, as on the nRF.
// - NRF_TIMER0..4 (NRF_TIMER_Type): TASKS_CAPTURE[n] = 1 puts the count in CC[n], at 16 MHz >> PRESCALER since
//   TASKS_CLEAR (CODAL runs TIMER1 at 1 MHz, PRESCALER 4: the default here); BITMODE sets its width. No events or
//   interrupts: the other registers keep what is written.
// - NRF_CLOCK: the clocks are always running (EVENTS_*STARTED read 1), so a wait for them returns at once.
// - NVIC_*: nothing to do, as the timers raise no interrupts.
// - __NOP, __DSB, __ISB, __DMB.
//
// Timing: these registers are the ESP32's GPIO matrix registers (GPIO_OUT_W1TS and friends), one store or load each,
// so a write to OUTSET or a read of IN takes a few tens of CPU cycles here with the pin lookup (160 MHz on the C3, 240
// MHz on the S3), against a few on the nRF. Loops that time by counting reads of IN therefore run longer here.
//
// The register layout of these chips: soc/gpio_reg.h of ESP-IDF's esp32c3 and esp32s3 (GPIO base 0x60004000).
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_NRF_H
#define SPOTPEAR_NRF_H

#include "MicroBit.h"
// The chip of the header bundle (make-esp.ts writes it): SPOTPEAR_SOC_ESP32C3, SPOTPEAR_SOC_ESP32S3...
#include "spotpear_soc.h"

#if defined(SPOTPEAR_SOC_ESP32C3)
#define SPNRF_GPIO_COUNT 22
#elif defined(SPOTPEAR_SOC_ESP32S3)
#define SPNRF_GPIO_COUNT 49
#else
// Another chip: the layer compiles, and the first pin it is asked for raises.
#define SPNRF_GPIO_COUNT 0
#endif

// One GPIO register (a test may point this elsewhere).
#ifndef SPNRF_GPIO_REG
#define SPNRF_GPIO_REG(offset) (*(volatile uint32_t *)(0x60004000u + (offset)))
#endif

namespace spnrf {

// soc/gpio_reg.h: GPIO 0..31 in the first registers, 32..48 (the S3) in the second ones.
enum : uint32_t {
    GPIO_OUT = 0x04,
    GPIO_OUT_W1TS = 0x08,
    GPIO_OUT_W1TC = 0x0C,
    GPIO_OUT1 = 0x10,
    GPIO_OUT1_W1TS = 0x14,
    GPIO_OUT1_W1TC = 0x18,
    GPIO_ENABLE = 0x20,
    GPIO_ENABLE_W1TS = 0x24,
    GPIO_ENABLE_W1TC = 0x28,
    GPIO_ENABLE1 = 0x2C,
    GPIO_ENABLE1_W1TS = 0x30,
    GPIO_ENABLE1_W1TC = 0x34,
    GPIO_IN = 0x3C,
    GPIO_IN1 = 0x40,
    GPIO_PIN0 = 0x74,         // GPIO_PINn_REG: 0x74 + 4 n
    GPIO_PIN_PAD_DRIVER = 1u << 2, // open drain
};

// The micro:bit pins (P0..P20) that have an nRF register bit here.
enum { PINS = 21, CNF_RESET = 2 };

// The pins this module drives through the registers: each one's GPIO (+1; 0 until first used) and PIN_CNF, and
// the order of first use (IN, OUT and DIR are gathered from these).
struct Pins {
    uint8_t gpio1[PINS];
    uint8_t used[PINS];
    uint8_t count;
    uint32_t cnf[PINS];
};
inline Pins &pins() {
    static Pins p;
    return p;
}

// The ESP32 GPIO of nRF register index k (port * 32 + bit), set up on first use; -1 for an index that is no
// micro:bit pin.
inline int gpio(unsigned k) {
    if (k >= PINS)
        return -1;
    if (SPNRF_GPIO_COUNT == 0) {
        spcodal_unsupported("the nRF GPIO registers");
        return -1;
    }
    Pins &p = pins();
    if (!p.gpio1[k]) {
        int g = spcodal_pin_gpio(k);
        spcodal_pin_get_digital(k);
        p.gpio1[k] = g + 1;
        p.cnf[k] = CNF_RESET;
        p.used[p.count++] = k;
    }
    return p.gpio1[k] - 1;
}

inline void setBit(int g, uint32_t low, uint32_t high) {
    if (g < 32)
        SPNRF_GPIO_REG(low) = 1u << g;
    else
        SPNRF_GPIO_REG(high) = 1u << (g - 32);
}
inline void setOut(int g, bool on) { setBit(g, on ? GPIO_OUT_W1TS : GPIO_OUT_W1TC, on ? GPIO_OUT1_W1TS : GPIO_OUT1_W1TC); }
inline void setDir(int g, bool out) {
    setBit(g, out ? GPIO_ENABLE_W1TS : GPIO_ENABLE_W1TC, out ? GPIO_ENABLE1_W1TS : GPIO_ENABLE1_W1TC);
}

// A port register gathered from the pins in use: bit k is pin k's bit of the GPIO register (low, high).
inline uint32_t gather(unsigned port, uint32_t low, uint32_t high) {
    if (port != 0)
        return 0;
    Pins &p = pins();
    uint32_t lo = SPNRF_GPIO_REG(low);
    uint32_t hi = SPNRF_GPIO_COUNT > 32 ? SPNRF_GPIO_REG(high) : 0;
    uint32_t v = 0;
    for (int i = 0; i < p.count; i++) {
        unsigned k = p.used[i];
        int g = p.gpio1[k] - 1;
        uint32_t bit = g < 32 ? lo >> g : hi >> (g - 32);
        v |= (bit & 1u) << k;
    }
    return v;
}

// PIN_CNF[k] = v: what changed takes effect.
inline void writeCnf(unsigned k, uint32_t v) {
    int g = gpio(k);
    if (g < 0)
        return;
    Pins &p = pins();
    uint32_t old = p.cnf[k];
    p.cnf[k] = v;
    uint32_t changed = old ^ v;
    if (changed & 0x700u) {
        uint32_t drive = (v >> 8) & 7u;
        volatile uint32_t &pin = SPNRF_GPIO_REG(GPIO_PIN0 + 4u * g);
        pin = drive == 6 || drive == 7 ? pin | GPIO_PIN_PAD_DRIVER : pin & ~GPIO_PIN_PAD_DRIVER;
    }
    if (changed & 0xCu) {
        uint32_t pull = (v >> 2) & 3u;
        spcodal_pin_set_pull(k, pull == 3 ? 2 : pull == 1 ? 1 : 0);
    }
    if (changed & 1u)
        setDir(g, v & 1u);
}
inline uint32_t readCnf(unsigned k) { return k < PINS && pins().gpio1[k] ? pins().cnf[k] : CNF_RESET; }

enum Kind : uint8_t { OUT, OUTSET, OUTCLR, IN, DIR, DIRSET, DIRCLR, LATCH, DETECTMODE };

// A port register: reads and writes reach the pins' GPIO registers.
class Reg {
    uint8_t port;
    uint8_t kind;

    // Each pin of mask (on this port): set (on) or cleared, in OUT (out) or DIR.
    void apply(uint32_t mask, bool out, bool on) {
        for (; mask; mask &= mask - 1) {
            unsigned k = port * 32 + __builtin_ctz(mask);
            int g = gpio(k);
            if (g < 0)
                continue;
            if (out) {
                setOut(g, on);
            } else {
                Pins &p = pins();
                p.cnf[k] = on ? p.cnf[k] | 1u : p.cnf[k] & ~1u;
                setDir(g, on);
            }
        }
    }
    // The whole register: the pins in v set, those in use and not in v cleared.
    void assign(uint32_t v, bool out) {
        apply(v, out, true);
        if (port == 0) {
            Pins &p = pins();
            uint32_t used = 0;
            for (int i = 0; i < p.count; i++)
                used |= 1u << p.used[i];
            apply(used & ~v, out, false);
        }
    }

  public:
    constexpr Reg(uint8_t port, uint8_t kind) : port(port), kind(kind) {}
    operator uint32_t() const {
        switch (kind) {
        case OUT:
        case OUTSET:
        case OUTCLR:
            return gather(port, GPIO_OUT, GPIO_OUT1);
        case IN:
            return gather(port, GPIO_IN, GPIO_IN1);
        case DIR:
        case DIRSET:
        case DIRCLR:
            return gather(port, GPIO_ENABLE, GPIO_ENABLE1);
        default:
            return 0;
        }
    }
    Reg &operator=(uint32_t v) {
        switch (kind) {
        case OUT:
            assign(v, true);
            break;
        case OUTSET:
            apply(v, true, true);
            break;
        case OUTCLR:
            apply(v, true, false);
            break;
        case DIR:
            assign(v, false);
            break;
        case DIRSET:
            apply(v, false, true);
            break;
        case DIRCLR:
            apply(v, false, false);
            break;
        default:
            break;
        }
        return *this;
    }
    Reg &operator=(const Reg &r) { return *this = (uint32_t)r; }
    Reg &operator|=(uint32_t v) { return *this = (uint32_t) * this | v; }
    Reg &operator&=(uint32_t v) { return *this = (uint32_t) * this & v; }
    Reg &operator^=(uint32_t v) { return *this = (uint32_t) * this ^ v; }
};

// PIN_CNF[n] of a port.
class Cnf {
    uint8_t index;

  public:
    constexpr explicit Cnf(unsigned index) : index(index) {}
    operator uint32_t() const { return readCnf(index); }
    Cnf &operator=(uint32_t v) {
        writeCnf(index, v);
        return *this;
    }
    Cnf &operator=(const Cnf &c) { return *this = (uint32_t)c; }
    Cnf &operator|=(uint32_t v) { return *this = readCnf(index) | v; }
    Cnf &operator&=(uint32_t v) { return *this = readCnf(index) & v; }
    Cnf &operator^=(uint32_t v) { return *this = readCnf(index) ^ v; }
};
class CnfArray {
    uint8_t port;

  public:
    constexpr explicit CnfArray(uint8_t port) : port(port) {}
    Cnf operator[](unsigned n) const { return Cnf(n < 32 ? port * 32 + n : 255); }
};

// A register that keeps what is written (a timer's settings, its compare registers).
typedef volatile uint32_t Kept;

// A register whose reads are always `value` and whose writes are dropped (the clocks' events and status).
template <uint32_t value> class Fixed {
  public:
    operator uint32_t() const { return value; }
    Fixed &operator=(uint32_t) { return *this; }
};

} // namespace spnrf

struct NRF_GPIO_Type {
    spnrf::Reg OUT, OUTSET, OUTCLR, IN, DIR, DIRSET, DIRCLR, LATCH, DETECTMODE;
    spnrf::CnfArray PIN_CNF;
    constexpr explicit NRF_GPIO_Type(uint8_t port)
        : OUT(port, spnrf::OUT), OUTSET(port, spnrf::OUTSET), OUTCLR(port, spnrf::OUTCLR), IN(port, spnrf::IN),
          DIR(port, spnrf::DIR), DIRSET(port, spnrf::DIRSET), DIRCLR(port, spnrf::DIRCLR), LATCH(port, spnrf::LATCH),
          DETECTMODE(port, spnrf::DETECTMODE), PIN_CNF(port) {}
};

namespace spnrf {
inline NRF_GPIO_Type *port(int n) {
    static NRF_GPIO_Type ports[2] = {NRF_GPIO_Type(0), NRF_GPIO_Type(1)};
    return &ports[n];
}
} // namespace spnrf

#define NRF_P0 (spnrf::port(0))
#define NRF_P1 (spnrf::port(1))
#define NRF_GPIO NRF_P0

// nRF52 GPIO PIN_CNF fields (nrf52833_bitfields.h).
#define GPIO_PIN_CNF_DIR_Pos 0
#define GPIO_PIN_CNF_DIR_Msk (0x1UL << GPIO_PIN_CNF_DIR_Pos)
#define GPIO_PIN_CNF_DIR_Input 0UL
#define GPIO_PIN_CNF_DIR_Output 1UL
#define GPIO_PIN_CNF_INPUT_Pos 1
#define GPIO_PIN_CNF_INPUT_Msk (0x1UL << GPIO_PIN_CNF_INPUT_Pos)
#define GPIO_PIN_CNF_INPUT_Connect 0UL
#define GPIO_PIN_CNF_INPUT_Disconnect 1UL
#define GPIO_PIN_CNF_PULL_Pos 2
#define GPIO_PIN_CNF_PULL_Msk (0x3UL << GPIO_PIN_CNF_PULL_Pos)
#define GPIO_PIN_CNF_PULL_Disabled 0UL
#define GPIO_PIN_CNF_PULL_Pulldown 1UL
#define GPIO_PIN_CNF_PULL_Pullup 3UL
#define GPIO_PIN_CNF_DRIVE_Pos 8
#define GPIO_PIN_CNF_DRIVE_Msk (0x7UL << GPIO_PIN_CNF_DRIVE_Pos)
#define GPIO_PIN_CNF_DRIVE_S0S1 0UL
#define GPIO_PIN_CNF_DRIVE_H0S1 1UL
#define GPIO_PIN_CNF_DRIVE_S0H1 2UL
#define GPIO_PIN_CNF_DRIVE_H0H1 3UL
#define GPIO_PIN_CNF_DRIVE_D0S1 4UL
#define GPIO_PIN_CNF_DRIVE_D0H1 5UL
#define GPIO_PIN_CNF_DRIVE_S0D1 6UL
#define GPIO_PIN_CNF_DRIVE_H0D1 7UL
#define GPIO_PIN_CNF_SENSE_Pos 16
#define GPIO_PIN_CNF_SENSE_Msk (0x3UL << GPIO_PIN_CNF_SENSE_Pos)
#define GPIO_PIN_CNF_SENSE_Disabled 0UL
#define GPIO_PIN_CNF_SENSE_High 2UL
#define GPIO_PIN_CNF_SENSE_Low 3UL

namespace spnrf {
class CaptureTasks;
class ClearTask;
} // namespace spnrf

struct NRF_TIMER_Type;

namespace spnrf {
inline uint32_t timerCount(const NRF_TIMER_Type *t);
// TASKS_CAPTURE[n] = 1: CC[n] gets the count.
class CaptureTask {
    NRF_TIMER_Type *timer;
    uint8_t n;

  public:
    CaptureTask(NRF_TIMER_Type *timer, uint8_t n) : timer(timer), n(n) {}
    inline CaptureTask &operator=(uint32_t v);
    operator uint32_t() const { return 0; }
};
class CaptureTasks {
    NRF_TIMER_Type *timer;

  public:
    constexpr explicit CaptureTasks(NRF_TIMER_Type *timer) : timer(timer) {}
    CaptureTask operator[](unsigned n) const { return CaptureTask(timer, n < 6 ? n : 0); }
};
// TASKS_CLEAR = 1: the count starts again from 0.
class ClearTask {
    NRF_TIMER_Type *timer;

  public:
    constexpr explicit ClearTask(NRF_TIMER_Type *timer) : timer(timer) {}
    inline ClearTask &operator=(uint32_t v);
    operator uint32_t() const { return 0; }
};
} // namespace spnrf

struct NRF_TIMER_Type {
    spnrf::Kept TASKS_START, TASKS_STOP, TASKS_COUNT;
    spnrf::ClearTask TASKS_CLEAR;
    spnrf::Kept TASKS_SHUTDOWN;
    spnrf::CaptureTasks TASKS_CAPTURE;
    spnrf::Kept EVENTS_COMPARE[6];
    spnrf::Kept SHORTS, INTEN, INTENSET, INTENCLR, MODE, BITMODE, PRESCALER;
    spnrf::Kept CC[6];
    uint64_t start_us; // when TASKS_CLEAR was last written

    NRF_TIMER_Type()
        : TASKS_START(0), TASKS_STOP(0), TASKS_COUNT(0), TASKS_CLEAR(this), TASKS_SHUTDOWN(0), TASKS_CAPTURE(this),
          EVENTS_COMPARE(), SHORTS(0), INTEN(0), INTENSET(0), INTENCLR(0), MODE(0), BITMODE(3), PRESCALER(4), CC(),
          start_us(0) {}
};

namespace spnrf {
// The count: 16 MHz >> PRESCALER since TASKS_CLEAR, BITMODE wide (16, 8, 24 or 32 bits).
inline uint32_t timerCount(const NRF_TIMER_Type *t) {
    uint64_t ticks = (spcodal_time_us() - t->start_us) * 16 >> (t->PRESCALER & 15);
    static const uint32_t widths[4] = {0xFFFFu, 0xFFu, 0xFFFFFFu, 0xFFFFFFFFu};
    return (uint32_t)ticks & widths[t->BITMODE & 3];
}
inline CaptureTask &CaptureTask::operator=(uint32_t v) {
    if (v)
        timer->CC[n] = timerCount(timer);
    return *this;
}
inline ClearTask &ClearTask::operator=(uint32_t v) {
    if (v)
        timer->start_us = spcodal_time_us();
    return *this;
}
inline NRF_TIMER_Type *timer(int n) {
    static NRF_TIMER_Type timers[5];
    return &timers[n];
}
} // namespace spnrf

#define NRF_TIMER0 (spnrf::timer(0))
#define NRF_TIMER1 (spnrf::timer(1))
#define NRF_TIMER2 (spnrf::timer(2))
#define NRF_TIMER3 (spnrf::timer(3))
#define NRF_TIMER4 (spnrf::timer(4))

struct NRF_CLOCK_Type {
    spnrf::Fixed<0> TASKS_HFCLKSTART, TASKS_HFCLKSTOP, TASKS_LFCLKSTART, TASKS_LFCLKSTOP, TASKS_CAL, TASKS_CTSTART,
        TASKS_CTSTOP;
    spnrf::Fixed<1> EVENTS_HFCLKSTARTED, EVENTS_LFCLKSTARTED, EVENTS_DONE, EVENTS_CTTO;
    spnrf::Fixed<0> INTENSET, INTENCLR;
    spnrf::Fixed<1> HFCLKRUN, LFCLKRUN;
    // Running, from the crystal.
    spnrf::Fixed<0x10001> HFCLKSTAT, LFCLKSTAT;
    spnrf::Fixed<1> LFCLKSRC, LFCLKSRCCOPY;
};
namespace spnrf {
inline NRF_CLOCK_Type *clock() {
    static NRF_CLOCK_Type c;
    return &c;
}
} // namespace spnrf
#define NRF_CLOCK (spnrf::clock())

// The nRF52833's interrupt numbers (those extensions name).
typedef enum {
    POWER_CLOCK_IRQn = 0,
    RADIO_IRQn = 1,
    UARTE0_UART0_IRQn = 2,
    GPIOTE_IRQn = 6,
    SAADC_IRQn = 7,
    TIMER0_IRQn = 8,
    TIMER1_IRQn = 9,
    TIMER2_IRQn = 10,
    RTC0_IRQn = 11,
    TEMP_IRQn = 12,
    RNG_IRQn = 13,
    RTC1_IRQn = 17,
    TIMER3_IRQn = 26,
    TIMER4_IRQn = 27,
    PWM0_IRQn = 28,
} IRQn_Type;

static inline void NVIC_EnableIRQ(IRQn_Type irq) { (void)irq; }
static inline void NVIC_DisableIRQ(IRQn_Type irq) { (void)irq; }
static inline void NVIC_ClearPendingIRQ(IRQn_Type irq) { (void)irq; }
static inline void NVIC_SetPendingIRQ(IRQn_Type irq) { (void)irq; }
static inline void NVIC_SetPriority(IRQn_Type irq, uint32_t priority) { (void)irq; (void)priority; }
static inline uint32_t NVIC_GetPriority(IRQn_Type irq) { (void)irq; return 0; }

#ifndef __NOP
static inline void __NOP() { __asm__ volatile("nop"); }
#endif
static inline void __DSB() { __sync_synchronize(); }
static inline void __DMB() { __sync_synchronize(); }
static inline void __ISB() { __sync_synchronize(); }

#endif // SPOTPEAR_NRF_H
