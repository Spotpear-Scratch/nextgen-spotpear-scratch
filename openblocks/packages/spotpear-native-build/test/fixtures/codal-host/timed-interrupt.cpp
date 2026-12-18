// The DAL's TimedInterruptIn (TimedInterruptIn.h): the time of the pin's last edge, from its events.
#include "stubs.h"
#include "TimedInterruptIn.h"

int main() {
    {
        TimedInterruptIn in(MICROBIT_PIN_P1);
        printf("timestamp=%llu\n", (unsigned long long)in.read_timestamp());
        // The message bus calls the listener with the edge's time.
        listener_call(listener_handler, listener_arg, DEVICE_ID_IO_P0 + 1, MICROBIT_PIN_EVT_FALL, 123456);
        printf("timestamp=%llu\n", (unsigned long long)in.read_timestamp());
        in.setTimestamp(42);
        printf("timestamp=%llu read=%d\n", (unsigned long long)in.read_timestamp(), in.read());
    }
    printf("gone\n");
}
