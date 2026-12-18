// CODAL's 5x5 font, as the Kitronik ZIP Tile and Pimoroni Scroll:bit extensions read it.
#include "pxt.h"

namespace shims {
//%
int fontByte(int index) {
    auto font = codal::BitmapFont::getSystemFont();
    return index < 0 || index >= 475 ? 0 : font.characters[index];
}
}
