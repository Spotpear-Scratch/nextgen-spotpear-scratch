#ifndef SHARED_H
#define SHARED_H
// Inline: every unit that calls it emits it, in a COMDAT group, with its static variable.
__attribute__((noinline)) inline int scaled(int x) {
    static int calls = 0;
    calls++;
    return x * 3 + calls;
}
struct Counter {
    int n;
    Counter(int start);
    int next() { return ++n; }
};
int hook();
#endif
