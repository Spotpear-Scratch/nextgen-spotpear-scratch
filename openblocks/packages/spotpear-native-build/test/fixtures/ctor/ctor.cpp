// Global objects with constructors: clang puts a call to each in .init_array. The static one is
// reached PC-relative, so the linker places .bss in the text.
namespace codal { unsigned long system_timer_current_time(); }
struct Counter { int n; Counter(int v) : n(v + (codal::system_timer_current_time() ? 0 : 0)) {} };
static Counter first(40);
Counter second(2);
extern "C" int mpy_init() { return first.n + second.n; }
