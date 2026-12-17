// The nRF register layer (nrf.h, nrf_gpio.h): micro:bit pin n's bit of NRF_P0 is GPIO PIN_GPIO[n]'s bit of the
// ESP32's registers (stubs.h). P1 is GPIO 3 and, on the S3, P11 is GPIO 33 (the second registers).
#include "stubs.h"
#include "nrf_gpio.h"

#define REG(name, offset) printf(#name "=%08x\n", (unsigned)fake_gpio[(offset) / 4])

int main() {
    NRF_GPIO_Type *port = NRF_P0;
    // dstemp's setToOutput: the first use makes the pin an input through the firmware, then DIR goes out.
    port->PIN_CNF[1] |= 3;
    REG(ENABLE_W1TS, 0x24);
    printf("PIN_CNF[1]=%u\n", (unsigned)port->PIN_CNF[1]);
    port->OUTSET = 1 << 1;
    REG(OUT_W1TS, 0x08);
    port->OUTCLR = 1 << 1;
    REG(OUT_W1TC, 0x0C);
    // setToInput
    port->PIN_CNF[1] &= 0xfffffffc;
    REG(ENABLE_W1TC, 0x28);
    // IN: bit 1 from GPIO 3
    fake_gpio[0x3C / 4] = 1u << 3;
    printf("IN=%08x\n", (unsigned)port->IN);
    fake_gpio[0x3C / 4] = 0;
    printf("IN=%08x\n", (unsigned)port->IN);
    // a pull-up and open drain (ezmakershield, dfrobot's I2C pins)
    port->PIN_CNF[1] = (port->PIN_CNF[1] & ~GPIO_PIN_CNF_PULL_Msk) | (GPIO_PIN_CNF_PULL_Pullup << GPIO_PIN_CNF_PULL_Pos) |
                       (GPIO_PIN_CNF_DRIVE_S0D1 << GPIO_PIN_CNF_DRIVE_Pos);
    REG(GPIO_PIN3, 0x74 + 4 * 3);
    nrf_gpio_cfg(1, NRF_GPIO_PIN_DIR_INPUT, NRF_GPIO_PIN_INPUT_CONNECT, NRF_GPIO_PIN_NOPULL, NRF_GPIO_PIN_S0S1,
                 NRF_GPIO_PIN_NOSENSE);
    REG(GPIO_PIN3, 0x74 + 4 * 3);
    // No micro:bit pin: P1's bits and nRF pin 32 (dfrobot's nrf_gpio_cfg(32, ...)) are left alone.
    NRF_P1->OUTSET = 1;
    nrf_gpio_cfg(32, NRF_GPIO_PIN_DIR_INPUT, NRF_GPIO_PIN_INPUT_CONNECT, NRF_GPIO_PIN_PULLDOWN, NRF_GPIO_PIN_S0D1,
                 NRF_GPIO_PIN_NOSENSE);
    printf("P1.IN=%08x P1.PIN_CNF[0]=%u\n", (unsigned)NRF_P1->IN, (unsigned)NRF_P1->PIN_CNF[0]);
    nrf_gpio_pin_set(2);
    REG(OUT_W1TS, 0x08);
    // OUT and DIR are gathered from the GPIO registers as IN is: P2 is GPIO 4.
    fake_gpio[0x04 / 4] = 1u << 4;
    fake_gpio[0x20 / 4] = 1u << 3;
    printf("pin 2 out=%u OUT=%08x DIR=%08x\n", (unsigned)nrf_gpio_pin_out_read(2), (unsigned)port->OUT,
           (unsigned)port->DIR);
#ifdef SPOTPEAR_SOC_ESP32S3
    port->DIRSET = 1 << 11;
    REG(ENABLE1_W1TS, 0x30);
    port->OUTSET = (1 << 11) | (1 << 1);
    REG(OUT_W1TS, 0x08);
    REG(OUT1_W1TS, 0x14);
    fake_gpio[0x40 / 4] = 1u << 1;
    fake_gpio[0x3C / 4] = 1u << 3;
    printf("IN=%08x\n", (unsigned)port->IN);
#endif
    // A micro:bit pin the board does not have raises.
    port->OUTSET = 1 << 17;
    printf("not reached\n");
}
