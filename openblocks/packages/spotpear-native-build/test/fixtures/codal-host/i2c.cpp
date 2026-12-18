// The DAL's byte-level I2C (I2C.h, MicroBit.h): one firmware transaction per start()..stop().
#include "stubs.h"

int main() {
    I2C i2c(I2C_SDA0, I2C_SCL0);
    // I2Cdev::writeBytes (gy521)
    i2c.start();
    i2c.write(0x68 << 1);
    i2c.write(0x6B);
    i2c.write(0x00);
    i2c.write(0x01);
    i2c.stop();
    // A register read with a repeated start, a byte at a time.
    i2c.start();
    printf("ack=%d\n", i2c.write(0xD0));
    i2c.write(0x3B);
    i2c.start();
    i2c.write(0xD1);
    printf("byte=%02x\n", i2c.read(0));
    i2c.stop();
    // The DAL's one-byte readRegister (bmp280)
    printf("reg=%02x\n", i2c.readRegister(0xEC, 0xD0));
    // More than the buffer holds: sent in pieces, the first ones with a repeated start.
    i2c.start();
    i2c.write(0xA0);
    for (int i = 0; i < 70; i++)
        i2c.write(i);
    i2c.stop();
}
