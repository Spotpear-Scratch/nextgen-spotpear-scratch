// The second object of twostr: its own string at offset 0 of its .rodata.str1.1.
#include <stddef.h>

size_t other_text(const char **text) {
    *text = "and this one from other.c";
    return 25;
}
