// SpotPear ESP32 firmware: CODAL's configuration for MakeCode extension modules (the CODAL-shaped runtime,
// spotpear_codal.h). CODAL_CONFIG_H is defined as in CODAL, so MakeCode's pxtcore.h takes the CODAL (micro:bit V2)
// side, which these headers follow.
// SPDX-License-Identifier: MIT
#ifndef CODAL_CONFIG_H
#define CODAL_CONFIG_H

#define CONFIG_ENABLED(X) (X == 1)
#define CONFIG_DISABLED(X) (X != 1)

#define SPOTPEAR_CODAL_ESP 1
#define MICROBIT_CODAL 1
#define DEVICE_BLE 0
#define MICROBIT_BLE_ENABLED 0
#define CONFIG_MICROBIT_BLE_ENABLED 0
#define DEVICE_DMESG_BUFFER_SIZE 0
#define CODAL_SERIAL_DEFAULT_BUFFER_SIZE 20
#define CODAL_I2C_DEFAULT_FREQUENCY 100000
#define MICROBIT_DEFAULT_PULLMODE PullMode::Down
#define DEVICE_DEFAULT_PULLMODE PullMode::Down
#define DEVICE_DEFAULT_SERIAL_MODE SYNC_SLEEP
#define EVENT_LISTENER_DEFAULT_FLAGS MESSAGE_BUS_LISTENER_QUEUE_IF_BUSY
#define MICROBIT_PIN_DEFAULT_SERVO_RANGE 2000
#define MICROBIT_PIN_DEFAULT_SERVO_CENTER 1500
#define MICROBIT_PIN_MAX_OUTPUT 1023
#define DEVICE_PIN_DEFAULT_SERVO_RANGE 2000
#define DEVICE_PIN_DEFAULT_SERVO_CENTER 1500
#define DEVICE_PIN_MAX_OUTPUT 1023
#define MICROBIT_DISPLAY_WIDTH 5
#define MICROBIT_DISPLAY_HEIGHT 5
#define MICROBIT_DEFAULT_SCROLL_SPEED 120
#define MICROBIT_DEFAULT_PRINT_SPEED 400
// The mbed polyfill's event sources (CODAL defines them in its build).
#define MICROBIT_ID_MBED_INTERRUPT_IN 80
#define MICROBIT_ID_MBED_PWM 81
#define MICROBIT_ID_MBED_TIMEOUT 82
#define MICROBIT_ID_MBED_TICKER 83
// The event source of a module's component ticks (CodalComponent, MicroBit.h).
#define SPCODAL_ID_COMPONENT_TICK 84

#endif // CODAL_CONFIG_H
