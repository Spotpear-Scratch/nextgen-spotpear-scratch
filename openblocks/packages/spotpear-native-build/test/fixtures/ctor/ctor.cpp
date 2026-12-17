// A global object with a constructor: clang puts a call to it in .init_array.
int start();
struct Counter { int n; Counter() : n(start()) {} };
Counter counter;
extern "C" int mpy_init() { return counter.n; }
