// SpotPear compatibility layer (spotpear_compat.h): members of CODAL's I2C bus, included inside it (NRF52I2C of the
// micro:bit's codal-nrf52 in the header bundle, the ESP32 runtime's I2C): the DAL's and mbed's calls over CODAL's
// write(address, data, len, repeated) and read(...). Inline and non-virtual (start() and stop() are templates, so they
// do not override codal::I2C's protected ones): the object's layout and vtable stay as the firmware has them.
// SPDX-License-Identifier: MIT

// The DAL's and mbed's char buffers.
int write(uint16_t address, const char *data, int len, bool repeated = false) {
    return write(address, (uint8_t *)data, len, repeated);
}
int read(uint16_t address, char *data, int len, bool repeated = false) {
    return read(address, (uint8_t *)data, len, repeated);
}
// The DAL's one byte.
int write(int address, char value) { return write((uint16_t)address, (uint8_t *)&value, 1, false); }

// The DAL's one-byte readRegister: the byte, or an error code (negative).
int readRegister(uint16_t address, uint8_t reg) {
    uint8_t value;
    int r = readRegister(address, reg, &value, 1);
    return r != DEVICE_OK ? r : value;
}

// The DAL's and mbed's transaction byte by byte (start(), write(byte), read(ack), stop()) as whole transactions: the
// bytes written after start() are kept here and sent as one write at stop(), or at a repeated start(). One such
// transaction is open at a time in a module, whatever I2C object it goes through. write() returns 1 (acknowledged),
// read() the byte (0xff when the read failed); a read() is a transaction of its own, one byte long.
struct SpcompatBytes {
    int address = -1; // the first byte after start(): the 8-bit address with the read bit
    int len = 0;
    uint8_t data[64];
};
static SpcompatBytes &spcompatBytes() {
    static SpcompatBytes t;
    return t;
}
// Sends the bytes written so far; repeated keeps the bus for a repeated start.
int spcompatFlush(bool repeated) {
    SpcompatBytes &t = spcompatBytes();
    int r = DEVICE_OK;
    if (t.address >= 0 && !(t.address & 1))
        r = write((uint16_t)t.address, t.data, t.len, repeated);
    t.address = -1;
    t.len = 0;
    return r;
}
template <typename = void> void start() { spcompatFlush(true); }
template <typename = void> void stop() { spcompatFlush(false); }
int write(int data) {
    SpcompatBytes &t = spcompatBytes();
    if (t.address < 0) {
        t.address = data & 0xff;
    } else {
        if (t.len == (int)sizeof(t.data)) {
            int address = t.address;
            if (spcompatFlush(true) != DEVICE_OK)
                return 0;
            t.address = address;
        }
        t.data[t.len++] = (uint8_t)data;
    }
    return 1;
}
int read(int ack) {
    SpcompatBytes &t = spcompatBytes();
    uint8_t value = 0;
    if (t.address >= 0 && (t.address & 1) && read((uint16_t)(t.address & ~1), &value, 1, ack != 0) != DEVICE_OK)
        return 0xff;
    return value;
}
