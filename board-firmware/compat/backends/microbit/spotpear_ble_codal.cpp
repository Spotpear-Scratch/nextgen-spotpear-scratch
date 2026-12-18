// SpotPear compatibility layer, the micro:bit: the firmware side of the shared Bluetooth API
// (include/spotpear_compat_ble.h) on CODAL's own Bluetooth: the UART service is the one spotpear_ble.cpp starts (and
// Python's spotpear_ble.uart_* use), and the constructors and calls an extension makes through the function table
// that need the stack start it first (spcompat_ble_start, spotpear_ble_start.c). build.sh copies this file to
// src/codal_app.
// SPDX-License-Identifier: MIT

#include <new>
#include "main.h"
// The standard services' code only in the firmware with Bluetooth (build.sh copies spotpear_ble.h for spotpear-ble):
// in the spotpear firmware their constructors never run (spcompat_ble_start raises), and their code would take
// about 3 KB of its flash.
#if __has_include("spotpear_ble.h")
#define SPCOMPAT_BLE_SERVICES 1
#else
#define SPCOMPAT_BLE_SERVICES 0
#endif

extern "C" void spcompat_ble_start(void);

// CODAL's UART service keeps its receive ring private, and its readUntil(ASYNC) gives the same empty string for "no
// delimeter received yet" and for an empty line: spcompat_ble_uart_read looks in the ring itself (the interrupt that
// fills it only moves the head). An explicit instantiation may name private members: Ring<M>::get gives their
// pointers to members.
template <typename Tag, typename Tag::type M> struct Ring {
    friend typename Tag::type get(Tag) { return M; }
};
#define SPCOMPAT_UART_MEMBER(name, T)                                                                                \
    struct Uart_##name {                                                                                         \
        typedef T MicroBitUARTService::*type;                                                                     \
        friend type get(Uart_##name);                                                                             \
    };                                                                                                            \
    template struct Ring<Uart_##name, &MicroBitUARTService::name>;
SPCOMPAT_UART_MEMBER(rxBuffer, uint8_t *)
SPCOMPAT_UART_MEMBER(rxBufferHead, uint8_t)
SPCOMPAT_UART_MEMBER(rxBufferTail, uint8_t)
SPCOMPAT_UART_MEMBER(rxBufferSize, uint8_t)

// spotpear_ble.cpp's UART service (NULL until Bluetooth started); the spotpear firmware has no Bluetooth.
__attribute__((weak)) MicroBitUARTService *spotpear_ble_uart_service() {
    return NULL;
}

extern "C" int spcompat_ble_status(int what) {
    if (what < 2) {
        return ble_running() && (what == 0 || uBit.bleManager.getConnected());
    }
    MicroBitUARTService *u = spotpear_ble_uart_service();
    return u == NULL ? 0 : what == 2 ? u->rxBufferedSize() : u->txBufferedSize();
}

extern "C" int spcompat_ble_uart_send(const uint8_t *buf, int len) {
    MicroBitUARTService *u = spotpear_ble_uart_service();
    return u == NULL ? DEVICE_NOT_SUPPORTED : u->send(buf, len, ASYNC);
}

extern "C" int spcompat_ble_uart_read(uint8_t *buf, int len, const char *delims, int dlen) {
    MicroBitUARTService *u = spotpear_ble_uart_service();
    if (u == NULL) {
        return delims ? -1 : 0;
    }
    if (delims == NULL) {
        return u->read(buf, len, ASYNC);
    }
    uint8_t *ring = u->*get(Uart_rxBuffer());
    int size = u->*get(Uart_rxBufferSize()), tail = u->*get(Uart_rxBufferTail());
    for (int i = tail, k = 0; i != *(volatile uint8_t *)&(u->*get(Uart_rxBufferHead())); i = (i + 1) % size, k++) {
        if (memchr(delims, ring[i], dlen)) {
            int n = k < len ? k : len;
            for (int j = 0; j < n; j++) {
                buf[j] = ring[(tail + j) % size];
            }
            u->*get(Uart_rxBufferTail()) = (tail + k + 1) % size;
            return n;
        }
    }
    return -1;
}

extern "C" int spcompat_ble_uart_event(const char *delims, int len, int after) {
    MicroBitUARTService *u = spotpear_ble_uart_service();
    if (u == NULL) {
        return DEVICE_NOT_SUPPORTED;
    }
    if (delims) {
        u->eventOn(ManagedString(delims, len), ASYNC);
    }
    return after > 0 ? u->eventAfter(after, ASYNC) : DEVICE_OK;
}

extern "C" int spcompat_ble_advertise(int on) {
    spcompat_ble_start();
    if (on) {
        uBit.bleManager.advertise();
    } else {
        uBit.bleManager.stopAdvertising();
    }
    return DEVICE_OK;
}

// Table entries in place of CODAL's: MicroBitBLEManager::init, advertise and stopAdvertising, and the constructors
// of MicroBitBLEService (an extension's own services) and of the standard services in the table (LED, temperature)
// start Bluetooth first.
extern "C" void spcompat_ble_manager_init(MicroBitBLEManager *self) {
    (void)self;
    spcompat_ble_start(); // with the board's own name, serial number and bonding
}
extern "C" void spcompat_ble_manager_advertise(MicroBitBLEManager *self) {
    (void)self;
    spcompat_ble_advertise(1);
}
extern "C" void spcompat_ble_manager_stop_advertising(MicroBitBLEManager *self) {
    (void)self;
    spcompat_ble_advertise(0);
}

extern "C" void codal_ble_service_base(MicroBitBLEService *self) __asm__("_ZN18MicroBitBLEServiceC2Ev");
extern "C" MicroBitBLEService *spcompat_ble_service(MicroBitBLEService *self) {
    spcompat_ble_start();
    codal_ble_service_base(self);
    return self;
}

extern "C" void *spcompat_ble_led_service(void *self, MicroBitBLEManager &ble, MicroBitDisplay &display) {
    spcompat_ble_start();
#if SPCOMPAT_BLE_SERVICES
    return new (self) MicroBitLEDService(ble, display);
#else
    (void)ble, (void)display;
    return self; // not reached: spcompat_ble_start raised
#endif
}
extern "C" void *spcompat_ble_temperature_service(void *self, MicroBitBLEManager &ble, MicroBitThermometer &t) {
    spcompat_ble_start();
#if SPCOMPAT_BLE_SERVICES
    return new (self) MicroBitTemperatureService(ble, t);
#else
    (void)ble, (void)t;
    return self; // not reached: spcompat_ble_start raised
#endif
}
