// Host stand-in for the micro:bit firmware's main.h: uBit.display as a CODAL AnimatedDisplay whose animation state
// is private, as in CODAL.
#pragma once
#include <cstdio>

namespace codal {
enum AnimationMode { ANIMATION_MODE_NONE, ANIMATION_MODE_STOPPED, ANIMATION_MODE_SCROLL_TEXT };
class AnimatedDisplay {
    volatile AnimationMode animationMode = ANIMATION_MODE_NONE;

  public:
    void scrollAsync() { animationMode = ANIMATION_MODE_SCROLL_TEXT; }
    void stopAnimation() {
        printf("stopAnimation\n");
        animationMode = ANIMATION_MODE_NONE;
    }
};
} // namespace codal

struct MicroBitDisplay : codal::AnimatedDisplay {};
struct MicroBit {
    MicroBitDisplay display;
};
extern MicroBit uBit;
