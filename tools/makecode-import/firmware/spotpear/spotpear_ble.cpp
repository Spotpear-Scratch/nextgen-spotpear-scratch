// SpotPear micro:bit firmware, spotpear-ble build: CODAL's Bluetooth, started when a program asks
// for it rather than at boot, and the flash writes of MicroPython's filesystem. See spotpear_ble.h.
//
// SPDX-License-Identifier: MIT
#include "main.h"
#include "MicroBitUARTService.h"
#include "nrf_sdh_soc.h"
#include "nrf_sdm.h"
#include "nrf_soc.h"
#include "nrfx_nvmc.h"
#include "peer_manager.h"
#include "spotpear_ble.h"

// The security mode MicroBitBLEManager::init chose (codal-microbit-v2-0.2.43-ble-security.patch).
extern int microbit_ble_security_mode;

// CODAL's heap regions (CodalHeapAllocator.cpp).
extern HeapDefinition heap[];
extern uint8_t heap_count;

bool spotpear_radio_used;

// The RADIO vector CODAL set up: the SoftDevice's, through the MBR. MicroPython's radio handler
// replaces it at boot, and the SoftDevice needs it back.
static uint32_t radio_vector_codal;
static MicroBitUARTService *uart;

void spotpear_ble_boot(void) {
    radio_vector_codal = NVIC_GetVector(RADIO_IRQn);
}

int spotpear_ble_start(void) {
    if (ble_running()) {
        return SPOTPEAR_BLE_OK;
    }
    if (spotpear_radio_used) {
        return SPOTPEAR_BLE_RADIO_USED;
    }
    NVIC_DisableIRQ(RADIO_IRQn);
    NVIC_SetVector(RADIO_IRQn, radio_vector_codal);
    // As MicroBit::init does with MICROBIT_BLE_ENABLED.
    MicroBitVersion version = uBit.power.getVersion();
    uBit.bleManager.init(ManagedString(microbit_friendly_name()), uBit.getSerial(), uBit.messageBus,
        uBit.storage, false, version.board);
    if (!ble_running()) {
        return SPOTPEAR_BLE_FAILED;
    }
    // The buffer sizes MakeCode's bluetooth.startUartService uses.
    uart = new MicroBitUARTService(*uBit.ble, 61, 60);
    return SPOTPEAR_BLE_OK;
}

bool spotpear_ble_running(void) {
    return ble_running();
}

// The UART service, for the compatibility layer's MicroBitUARTService (board-firmware/compat/backends/microbit).
MicroBitUARTService *spotpear_ble_uart_service() {
    return uart;
}

bool spotpear_ble_connected(void) {
    return ble_running() && uBit.bleManager.getConnected();
}

int spotpear_ble_uart_write(const uint8_t *buf, size_t len) {
    if (uart == NULL) {
        return -1;
    }
    int n = uart->send(buf, (int)len, ASYNC);
    return n < 0 ? -1 : n;
}

int spotpear_ble_uart_read(uint8_t *buf, size_t len) {
    if (uart == NULL) {
        return 0;
    }
    int n = uart->read(buf, (int)len, ASYNC);
    return n < 0 ? 0 : n;
}

int spotpear_ble_stored_security(void) {
    KeyValuePair *pair = uBit.storage.get("BLESecurity");
    int mode = pair ? pair->value[0] : 0;
    delete pair;
    return mode;
}

void spotpear_ble_store_security(int mode) {
    if (mode == spotpear_ble_stored_security()) {
        return;
    }
    if (mode == 0) {
        uBit.storage.remove("BLESecurity");
    } else {
        uint8_t value = mode;
        uBit.storage.put("BLESecurity", &value, sizeof(value));
    }
}

int spotpear_ble_security(void) {
    if (ble_running()) {
        return microbit_ble_security_mode;
    }
    int mode = spotpear_ble_stored_security();
    return mode ? mode : MICROBIT_BLE_SECURITY_MODE;
}

static char passkey[BLE_GAP_PASSKEY_LEN + 1];

const char *spotpear_ble_passkey(void) {
    return passkey;
}

// CODAL calls this (from the SoftDevice's event handler) when a passkey pairing starts, in pairing
// mode before MicroPython runs too: nobody may be watching the LEDs, so the key also goes out on
// the serial port. An ASYNC send keeps only what fits in CODAL's 20-byte serial buffer, so the
// line is 18 bytes.
extern "C" void microbit_ble_passkey_hook(const char *key) {
    memcpy(passkey, key, BLE_GAP_PASSKEY_LEN);
    passkey[BLE_GAP_PASSKEY_LEN] = 0;
    static char line[] = "\r\npasskey 000000\r\n";
    memcpy(line + 10, passkey, BLE_GAP_PASSKEY_LEN);
    uBit.serial.send((uint8_t *)line, sizeof(line) - 1, ASYNC);
}

void spotpear_ble_pairing_mode(void) {
    // MicroBit::init enters pairing mode, and removes the key, when "RebootMode" is set; the value
    // is the one MicroBitBLEManager::restartInBLEMode stores.
    uint8_t mode = MICROBIT_MODE_PAIRING;
    uBit.storage.put("RebootMode", &mode, sizeof(mode));
    microbit_reset();
}

int spotpear_ble_bonds(void) {
    return ble_running() ? uBit.bleManager.getBondCount() : -1;
}

bool spotpear_ble_erase_bonds(void) {
    return ble_running() && pm_peers_delete() == NRF_SUCCESS;
}

void spotpear_ble_heap(uint32_t stats[4]) {
    uint32_t total = 0, used = 0, free = 0, largest = 0;
    target_disable_irq();
    for (int i = 0; i < heap_count; i++) {
        total += (uint8_t *)heap[i].heap_end - (uint8_t *)heap[i].heap_start;
        for (PROCESSOR_WORD_TYPE *block = heap[i].heap_start; block < heap[i].heap_end;) {
            uint32_t size = (*block & ~DEVICE_HEAP_BLOCK_FREE) * DEVICE_HEAP_BLOCK_SIZE;
            if (*block & DEVICE_HEAP_BLOCK_FREE) {
                free += size;
                largest = size > largest ? size : largest;
            } else {
                used += size;
            }
            block += size / DEVICE_HEAP_BLOCK_SIZE;
        }
    }
    target_enable_irq();
    stats[0] = total;
    stats[1] = used;
    stats[2] = free;
    stats[3] = largest;
}

// Flash through the SoftDevice: it runs one operation at a time, between its radio events, and
// reports the end of each as a SoC event. An operation it could not fit in is tried again.

enum { FLASH_BUSY, FLASH_DONE, FLASH_FAILED };
static volatile int flash_state;

static void spotpear_flash_soc_evt(uint32_t evt, void *context) {
    (void)context;
    if (evt == NRF_EVT_FLASH_OPERATION_SUCCESS) {
        flash_state = FLASH_DONE;
    } else if (evt == NRF_EVT_FLASH_OPERATION_ERROR) {
        flash_state = FLASH_FAILED;
    }
}

NRF_SDH_SOC_OBSERVER(spotpear_flash_soc_observer, 0, spotpear_flash_soc_evt, NULL);

static bool softdevice_enabled(void) {
    uint8_t enabled = 0;
    sd_softdevice_is_enabled(&enabled);
    return enabled;
}

// Runs a SoftDevice flash operation (erase when words is 0) until it succeeds.
static void sd_flash(uint32_t addr, const uint32_t *words, uint32_t count) {
    for (;;) {
        flash_state = FLASH_BUSY;
        uint32_t err = count ? sd_flash_write((uint32_t *)addr, words, count)
                             : sd_flash_page_erase(addr / MICROBIT_CODEPAGESIZE);
        if (err == NRF_SUCCESS) {
            while (flash_state == FLASH_BUSY) {
            }
            if (flash_state == FLASH_DONE) {
                return;
            }
        }
        // NRF_ERROR_BUSY: another module's operation is running.
    }
}

// One word of flash where only the bytes [addr, addr + len) of src change (len <= 4 - addr % 4).
static void sd_flash_partial_word(uint32_t addr, const uint8_t *src, uint32_t len) {
    uint32_t word = 0xFFFFFFFF;
    memcpy((uint8_t *)&word + addr % 4, src, len);
    sd_flash(addr & ~3, &word, 1);
}

void spotpear_flash_page_erase(uint32_t page_addr) {
    if (softdevice_enabled()) {
        sd_flash(page_addr, NULL, 0);
    } else {
        nrfx_nvmc_page_erase(page_addr);
    }
}

void spotpear_flash_write_byte(uint32_t addr, uint8_t value) {
    if (softdevice_enabled()) {
        sd_flash_partial_word(addr, &value, 1);
    } else {
        nrfx_nvmc_byte_write(addr, value);
    }
}

void spotpear_flash_write_bytes(uint32_t addr, const uint8_t *src, uint32_t len) {
    if (!softdevice_enabled()) {
        nrfx_nvmc_bytes_write(addr, src, len);
        return;
    }
    if (addr % 4) {
        uint32_t n = 4 - addr % 4;
        n = n < len ? n : len;
        sd_flash_partial_word(addr, src, n);
        addr += n, src += n, len -= n;
    }
    // Whole words, through a word-aligned RAM buffer: the SoftDevice reads it while it writes.
    uint32_t buf[32];
    while (len >= 4) {
        uint32_t n = len / 4 < 32 ? len / 4 : 32;
        memcpy(buf, src, n * 4);
        sd_flash(addr, buf, n);
        addr += n * 4, src += n * 4, len -= n * 4;
    }
    if (len) {
        sd_flash_partial_word(addr, src, len);
    }
}
