// CODAL's radio API (board-firmware/compat/include/spotpear_compat_radio.h) over recording firmware functions: the
// checks and return codes both board families share, and what reaches the firmware.
#include "stubs.h"

static const uint8_t queued[] = {'h', 'i', 0xff};
static int queued_left = 1;

extern "C" {
int spcompat_radio_enable(void) { printf("enable\n"); return DEVICE_OK; }
int spcompat_radio_disable(void) { printf("disable\n"); return DEVICE_OK; }
int spcompat_radio_config(int group, int power, int band) {
    printf("config(%d, %d, %d)\n", group, power, band);
    return DEVICE_OK;
}
int spcompat_radio_send(const uint8_t *data, int len) {
    printf("send(%d:", len);
    for (int i = 0; i < len; i++)
        printf(" %02x", data[i]);
    printf(")\n");
    return DEVICE_OK;
}
int spcompat_radio_recv(uint8_t *buf, int len) {
    if (!queued_left)
        return -1;
    queued_left--;
    int n = len < 3 ? len : 3;
    memcpy(buf, queued, n);
    return n;
}
int spcompat_radio_rssi(void) { return -42; }
}

int main() {
    MicroBit &u = *new MicroBit;
    MicroBitRadio &radio = u.radio;
    printf("enable=%d\n", radio.enable());
    printf("group=%d\n", radio.setGroup(7));
    printf("power=%d %d %d\n", radio.setTransmitPower(9), radio.setTransmitPower(10), radio.setTransmitPower(-1));
    printf("band=%d %d\n", radio.setFrequencyBand(83), radio.setFrequencyBand(84));
    uint8_t big[33] = {1, 2};
    printf("send=%d %d\n", radio.datagram.send(big, 2), radio.datagram.send(big, 33));
    printf("string=%d\n", radio.datagram.send(ManagedString("ok")));
    PacketBuffer p = radio.datagram.recv();
    printf("recv=%d [%02x %02x %02x] rssi=%d %d\n", p.length(), p[0], p[1], p[2], p.getRSSI(), radio.getRSSI());
    printf("empty=%d\n", radio.datagram.recv() == PacketBuffer::EmptyPacket);
    uint8_t buf[4];
    printf("recv(buf)=%d\n", radio.datagram.recv(buf, sizeof(buf)));
    printf("event=%d\n", radio.event.listen(1, 2));
    printf("disable=%d\n", radio.disable());
    return 0;
}
