// Test probe for the hw-tests abi suite (module strprobe).
#include "pxt.h"
#include <string.h>
// Uses the libc functions appended to the table last in ABI 1 (entries 186-189): strspn, strcspn, strpbrk, strtok.
namespace strprobe {
//%
int spans() {
    const char *s = "123abc";
    return (int)strspn(s, "0123456789") * 100 + (int)strcspn(s, "c") * 10 + (strpbrk(s, "b") ? 1 : 0);
}
//%
int tokens() {
    char buf[] = "a,b,,c;d";
    int n = 0;
    for (char *t = strtok(buf, ",;"); t; t = strtok(NULL, ",;")) n++;
    return n;
}
}
