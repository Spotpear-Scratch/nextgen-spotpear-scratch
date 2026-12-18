// The nRF timers and clock of nrf.h: TIMER1 counts microseconds (CODAL's 1 MHz), the clocks are running.
#include "stubs.h"
#include "nrf.h"

int main() {
    NRF_CLOCK->EVENTS_HFCLKSTARTED = 0;
    NRF_CLOCK->TASKS_HFCLKSTART = 1;
    printf("HFCLKSTARTED=%u HFCLKSTAT=%x\n", (unsigned)NRF_CLOCK->EVENTS_HFCLKSTARTED, (unsigned)NRF_CLOCK->HFCLKSTAT);
    NVIC_DisableIRQ(TIMER1_IRQn);
    NRF_TIMER_Type *timer = NRF_TIMER1;
    timer->TASKS_STOP = 1;
    timer->BITMODE = 3;
    timer->TASKS_START = 1;
    NVIC_EnableIRQ(TIMER1_IRQn);
    timer->TASKS_CAPTURE[3] = 1;
    printf("CC[3]=%u\n", (unsigned)timer->CC[3]);
    spcodal_wait_us(250);
    timer->TASKS_CAPTURE[3] = 1;
    printf("CC[3]=%u\n", (unsigned)timer->CC[3]);
    timer->TASKS_CLEAR = 1;
    spcodal_wait_us(20);
    timer->PRESCALER = 0; // 16 MHz
    timer->TASKS_CAPTURE[0] = 1;
    printf("CC[0]=%u\n", (unsigned)timer->CC[0]);
    timer->BITMODE = 1; // 8 bits
    timer->TASKS_CAPTURE[0] = 1;
    printf("CC[0]=%u\n", (unsigned)timer->CC[0]);
}
