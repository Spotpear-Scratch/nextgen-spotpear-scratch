// SpotPear compatibility layer, the micro:bit: one animation at a time on the LED display. MicroPython's display
// (drv_display.c, patched by microbit-v2.1.2-spotpear.patch) animates in its own tick, and an extension's
// uBit.display.scroll / print / animate run CODAL's AnimatedDisplay; both draw into uBit.display.image. The one that
// starts last keeps the display: MicroPython's tick stops its animation while CODAL's runs, and MicroPython stops
// CODAL's when it shows, scrolls or animates something itself (and at a soft reset). build.sh copies this file to
// src/codal_app.
//
// SPDX-License-Identifier: MIT
#include "main.h"

namespace {
// AnimatedDisplay keeps its animation state private. An explicit instantiation may name private members: get(Mode)
// gives animationMode's pointer to member.
template <typename Tag, typename Tag::type M> struct Steal {
    friend typename Tag::type get(Tag) { return M; }
};
struct Mode {
    typedef volatile codal::AnimationMode codal::AnimatedDisplay::*type;
    friend type get(Mode);
};
template struct Steal<Mode, &codal::AnimatedDisplay::animationMode>;

bool busy() {
    codal::AnimatedDisplay &d = uBit.display;
    return d.*get(Mode()) != codal::ANIMATION_MODE_NONE;
}
} // namespace

extern "C" int spotpear_codal_display_busy(void) {
    return busy();
}

extern "C" void spotpear_codal_display_stop(void) {
    if (busy())
        uBit.display.stopAnimation();
}
