// Host stand-in for the micro:bit firmware's main.h, for the display shim (board-firmware/compat/backends/microbit/
// spotpear_display.cpp): CODAL's AnimatedDisplay declared as codal-core declares it (members, defaults, private state),
// an Image whose paste is codal-core's, and recording stubs for what the shim asks of CODAL.
#pragma once
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstring>

#define DEVICE_OK 0
#define DEVICE_INVALID_PARAMETER -1001
#define DEVICE_BUSY -1006
#define DEVICE_COMPONENT_RUNNING 0x1000
#define DEVICE_ID_DISPLAY 6
#define DISPLAY_EVT_ANIMATION_COMPLETE 1
#define DISPLAY_DEFAULT_AUTOCLEAR 1
#define DISPLAY_ANIMATE_DEFAULT_POS -255
#define DISPLAY_DEFAULT_SCROLL_SPEED 120
#define DISPLAY_DEFAULT_SCROLL_STRIDE -1
#define DISPLAY_DEFAULT_PRINT_SPEED 400

void fiber_sleep(unsigned long t);
inline void target_disable_irq() {}
inline void target_enable_irq() {}

namespace codal {
struct Event {
    Event(uint16_t id, uint16_t value) { printf("event %d %d\n", id, value); }
};

// An image of up to 50 pixels, copied by value (CODAL's reference counting left out).
class Image {
    int16_t width = 0, height = 0;
    uint8_t data[50] = {};

  public:
    Image() {}
    Image(int16_t w, int16_t h, const uint8_t *bitmap) : width(w), height(h) { memcpy(data, bitmap, w * h); }
    int16_t getWidth() const { return width; }
    int16_t getHeight() const { return height; }
    uint8_t *getBitmap() { return data; }
    void clear() { memset(data, 0, sizeof(data)); }
    // codal-core's Image::paste
    int paste(const Image &image, int16_t x = 0, int16_t y = 0, uint8_t alpha = 0) {
        if (x >= width || y >= height || x + image.width <= 0 || y + image.height <= 0)
            return 0;
        int cx = x < 0 ? std::min<int>(image.width + x, width) : std::min<int>(image.width, width - x);
        int cy = y < 0 ? std::min<int>(image.height + y, height) : std::min<int>(image.height, height - y);
        const uint8_t *in = image.data + (x < 0 ? -x : 0) + (y < 0 ? -image.width * y : 0);
        uint8_t *out = data + (x > 0 ? x : 0) + (y > 0 ? width * y : 0);
        int written = 0;
        for (int i = 0; i < cy; i++, in += image.width, out += width)
            for (int j = 0; j < cx; j++)
                if (!alpha || in[j]) {
                    out[j] = in[j];
                    written++;
                }
        return written;
    }
};

class ManagedString {
    const char *s = "";

  public:
    ManagedString() {}
    ManagedString(const char *str) : s(str) {}
    int16_t length() const { return strlen(s); }
    char charAt(int16_t i) const { return s[i]; }
    const char *toCharArray() const { return s; }
};

struct BitmapFont {};
struct CodalComponent {
    uint16_t id;
    uint16_t status;
};
struct Display : CodalComponent {
    Image image;
};

enum AnimationMode {
    ANIMATION_MODE_NONE,
    ANIMATION_MODE_STOPPED,
    ANIMATION_MODE_SCROLL_TEXT,
    ANIMATION_MODE_PRINT_TEXT,
    ANIMATION_MODE_SCROLL_IMAGE,
    ANIMATION_MODE_ANIMATE_IMAGE,
    ANIMATION_MODE_ANIMATE_IMAGE_WITH_CLEAR,
    ANIMATION_MODE_PRINT_CHARACTER
};

// codal-core's inc/drivers/AnimatedDisplay.h without its comments
class AnimatedDisplay : public CodalComponent {
    Display &display;
    BitmapFont font;
    volatile AnimationMode animationMode;
    uint16_t animationDelay;
    uint16_t animationTick;
    void stopAnimation(int delay);
    ManagedString scrollingText;
    int16_t scrollingChar;
    int8_t scrollingPosition;
    ManagedString printingText;
    int16_t printingChar;
    Image scrollingImage;
    int16_t scrollingImagePosition;
    int8_t scrollingImageStride;
    bool scrollingImageRendered;

  private:
    void animationUpdate();
    void updateScrollText();
    void updatePrintText();
    void updateScrollImage();
    void updateAnimateImage();
    void sendAnimationCompleteEvent();
    void waitForFreeDisplay();
    void fiberWait();

  public:
    AnimatedDisplay(Display &display, uint16_t id = DEVICE_ID_DISPLAY);
    virtual void periodicCallback();
    void stopAnimation();
    int printCharAsync(char c, int delay = 0);
    int printAsync(ManagedString s, int delay = DISPLAY_DEFAULT_PRINT_SPEED);
    int printAsync(Image i, int x = 0, int y = 0, int alpha = 0, int delay = 0);
    int printChar(char c, int delay = 0);
    int print(ManagedString s, int delay = DISPLAY_DEFAULT_PRINT_SPEED);
    int print(Image i, int x = 0, int y = 0, int alpha = 0, int delay = 0);
    int scrollAsync(ManagedString s, int delay = DISPLAY_DEFAULT_SCROLL_SPEED);
    int scrollAsync(Image image, int delay = DISPLAY_DEFAULT_SCROLL_SPEED, int stride = DISPLAY_DEFAULT_SCROLL_STRIDE);
    int scroll(ManagedString s, int delay = DISPLAY_DEFAULT_SCROLL_SPEED);
    int scroll(Image image, int delay = DISPLAY_DEFAULT_SCROLL_SPEED, int stride = DISPLAY_DEFAULT_SCROLL_STRIDE);
    int animateAsync(Image image, int delay, int stride, int startingPosition = DISPLAY_ANIMATE_DEFAULT_POS,
                     int autoClear = DISPLAY_DEFAULT_AUTOCLEAR);
    int animate(Image image, int delay, int stride, int startingPosition = DISPLAY_ANIMATE_DEFAULT_POS,
                int autoClear = DISPLAY_DEFAULT_AUTOCLEAR);
    virtual ~AnimatedDisplay();
};
} // namespace codal

struct MicroBitDisplay : codal::Display, codal::AnimatedDisplay {
    MicroBitDisplay() : codal::AnimatedDisplay(static_cast<codal::Display &>(*this)) {
        static const uint8_t blank[25] = {};
        image = codal::Image(5, 5, blank);
    }
};
struct MicroBit {
    MicroBitDisplay display;
};
extern MicroBit uBit;
