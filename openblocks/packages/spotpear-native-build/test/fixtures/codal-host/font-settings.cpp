// BitmapFont (CODAL's 5x5 system font), the kept settings (sample periods, display rotation) and mbed's AnalogIn.
#include "stubs.h"

int main() {
    BitmapFont font = BitmapFont::getSystemFont();
    const uint8_t *a = font.get('A');
    printf("A=%02x %02x %02x %02x %02x\n", a[0], a[1], a[2], a[3], a[4]);
    printf("outside=%d\n", font.get(31) == NULL && font.get(127) == NULL);
    unsigned sum = 0;
    for (int i = 0; i < 475; i++)
        sum += MicroBitFont::getSystemFont().characters[i];
    printf("sum=%u\n", sum);
    MicroBit &u = *new MicroBit;
    printf("periods=%d %d\n", u.accelerometer.getPeriod(), u.compass.getPeriod());
    u.compass.setPeriod(50);
    u.accelerometer.setPeriod(80);
    printf("periods=%d %d\n", u.accelerometer.getPeriod(), u.compass.getPeriod());
    u.display.rotateTo(MATRIX_DISPLAY_ROTATION_180);
    printf("rotation=%d\n", (int)u.display.getRotation());
    AnalogIn in(MICROBIT_PIN_P1);
    printf("analog=%.3f %u NC=%d\n", in.read(), in.read_u16(), (int)NC);
}
