// micro:bit V1 (DAL and mbed) code: NC, AnalogIn, DigitalInOut and error() with pxt.h alone, the byte-level I2C,
// a DAL component, and settings of sensors the board lacks.
#include "pxt.h"

class Probe : public MicroBitComponent {
  public:
    int ticks = 0;
    void systemTick() { ticks++; }
};

namespace shims {
//%
int analog(int p) {
    AnalogIn in(p);
    DigitalInOut power(NC == p ? MICROBIT_PIN_P1 : p);
    power.output();
    power.write(1);
    if (in.read() < 0)
        error("negative reading on P%d\n", p);
    return in.read_u16();
}

//%
int i2cWrite(int address, int reg, int value) {
    MicroBitI2C i2c(I2C_SDA0, I2C_SCL0);
    i2c.start();
    i2c.write(address << 1);
    i2c.write(reg);
    i2c.write(value);
    i2c.stop();
    return i2c.readRegister(address << 1, reg);
}

//%
int tick() {
    static Probe probe;
    system_timer_add_component(&probe);
    uBit.compass.setPeriod(50);
    uBit.display.rotateTo(MATRIX_DISPLAY_ROTATION_90);
    return probe.ticks + uBit.compass.getPeriod() + uBit.accelerometer.getPeriod();
}
}
