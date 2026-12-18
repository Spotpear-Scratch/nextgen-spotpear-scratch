// CODAL's Bluetooth API (board-firmware/compat/include/spotpear_compat_ble.h and the ESP32 boards' MicroBitBLEManager)
// over recording firmware functions: the UART service's modes and return codes both board families share, and what
// reaches the firmware.
#include "stubs.h"

static char rx[64] = "hello,world";
static int rx_len = 11;
static int connected = 1;
static int waits;

extern "C" {
void spcompat_ble_start(void) { printf("start\n"); }
int spcompat_ble_status(int what) {
    switch (what) {
        case 0: return 1;
        case 1: return connected;
        case 2: return rx_len;
        default: return 0;
    }
}
int spcompat_ble_uart_send(const uint8_t *buf, int len) {
    if (!connected)
        return DEVICE_NOT_SUPPORTED;
    int n = len < 4 ? len : 4; // a TX buffer of 4 bytes
    printf("send(%.*s)\n", n, (const char *)buf);
    return n;
}
int spcompat_ble_uart_read(uint8_t *buf, int len, const char *delims, int dlen) {
    int n = len < rx_len ? len : rx_len, take = n;
    if (delims) {
        n = -1;
        for (int i = 0; i < rx_len && n < 0; i++)
            if (memchr(delims, rx[i], dlen))
                n = i, take = i + 1;
        if (n < 0)
            return -1;
        printf("read until(%.*s)\n", dlen, delims);
    }
    memcpy(buf, rx, n < len ? n : len);
    memmove(rx, rx + take, rx_len - take);
    rx_len -= take;
    return n;
}
int spcompat_ble_uart_event(const char *delims, int len, int after) {
    printf("event(%.*s, %d)\n", delims ? len : 4, delims ? delims : "NULL", after);
    return DEVICE_OK;
}
int spcompat_ble_advertise(int on) { printf("advertise(%d)\n", on); return DEVICE_OK; }
void spcompat_ble_wait(void) {
    if (++waits == 2) { // the central writes while the extension waits
        memcpy(rx + rx_len, "!x", 2);
        rx_len += 2;
    }
}
}

int main() {
    MicroBit &u = *new MicroBit;
    printf("running=%d connected=%d\n", ble_running(), u.bleManager.getConnected());
    u.bleManager.init(ManagedString("name"), ManagedString("serial"), u.messageBus, u.storage, true);
    u.ble->stopAdvertising();
    (*u.ble).advertise();
    int power8 = u.bleManager.setTransmitPower(8);
    printf("power=%d %d bonds=%d\n", power8, u.bleManager.setTransmitPower(7), u.bleManager.getBondCount());
    MicroBitUARTService *uart = new MicroBitUARTService(*u.ble, 61, 60);
    printf("readable=%d rx=%d tx=%d\n", uart->isReadable(), uart->rxBufferedSize(), uart->txBufferedSize());
    printf("until=[%s]\n", uart->readUntil(",").toCharArray());
    printf("getc=%c\n", uart->getc(ASYNC));
    printf("read=[%s]\n", uart->read(3, ASYNC).toCharArray());
    printf("until(async)=[%s]\n", uart->readUntil("!", ASYNC).toCharArray());
    ManagedString line = uart->readUntil("!");
    printf("until(sleep)=[%s] waits=%d\n", line.toCharArray(), waits);
    int left = uart->rxBufferedSize();
    printf("left=%d getc=%d\n", left, uart->getc(ASYNC));
    int spin = uart->getc(SYNC_SPINWAIT);
    printf("spin=%d %d\n", spin, uart->send((const uint8_t *)"x", 1, SYNC_SPINWAIT));
    printf("send=%d\n", uart->send(ManagedString("abcdef"), ASYNC));
    printf("send(sleep)=%d\n", uart->send(ManagedString("abcdef")));
    int on = uart->eventOn(";");
    printf("eventOn=%d eventAfter=%d\n", on, uart->eventAfter(5));
    connected = 0;
    printf("not connected: send=%d connected=%d\n", uart->send(ManagedString("z")), uart->getConnected());
    new MicroBitIOPinService(*u.ble, u.io);
    return 0;
}
