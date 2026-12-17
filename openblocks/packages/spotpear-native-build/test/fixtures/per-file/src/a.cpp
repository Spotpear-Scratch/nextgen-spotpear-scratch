// test/fixtures/per-file: one translation unit per .cpp file (mpy-ld*.test.ts, build.test.ts).
// from_a(1) is 4 + 11 + 2 = 17 when the link is right: scaled's one static counter, counterA constructed, b.cpp's hook.
#include "nn.h"
#include "shared.h"
Counter counterA(10);
// A weak default, which b.cpp overrides: every call goes to b.cpp's.
__attribute__((weak)) int hook() { return 1; }
namespace perfile {
//%
int fromA(int x) { return scaled(x) + counterA.next() + hook(); }
//%
int clamp(int x) { return relu(x); }
}
