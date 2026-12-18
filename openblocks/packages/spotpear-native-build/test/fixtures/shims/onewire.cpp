// A 1-wire reset and presence pulse as the DS18B20 extensions write it for the micro:bit V2: the nRF registers,
// the TIMER1 and clock set-up, and CODAL's cycle-counted waits (nrf.h, app_error.h).
#include "pxt.h"
#include "app_error.h"
#include "nrf.h"
#include "MicroBitSystemTimer.h"

#define PORT (pin < 32 ? NRF_P0 : NRF_P1)
#define PIN ((pin) & 31)
#define wait(us) system_timer_wait_cycles((10 * 500 * (us)) / 470)

namespace shims {
//%
bool presence(int p) {
    NVIC_DisableIRQ(TIMER1_IRQn);
    NRF_CLOCK->TASKS_HFCLKSTART = 1;
    NRF_TIMER1->BITMODE = 3;
    NRF_TIMER1->TASKS_START = 1;
    NVIC_EnableIRQ(TIMER1_IRQn);
    int pin = pxt::getPin(p)->name;
    PORT->PIN_CNF[PIN] |= 3;
    PORT->OUTCLR = 1 << PIN;
    wait(500);
    PORT->OUTSET = 1 << PIN;
    PORT->PIN_CNF[PIN] &= 0xfffffffc;
    wait(10);
    bool seen = false;
    for (int i = 0; i < 3000; i++)
        seen = seen || !(PORT->IN & (1 << PIN));
    APP_ERROR_CHECK(NRF_SUCCESS);
    return seen;
}
}
