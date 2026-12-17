#include "shared.h"
// Out of line, so counterA and counterB need their static constructors.
Counter::Counter(int start) : n(start) {}
