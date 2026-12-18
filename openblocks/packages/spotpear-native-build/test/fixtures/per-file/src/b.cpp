// from_b(1) after from_a(1) is 5 + 21 + 2 = 28: the second call of the one scaled(), counterB constructed.
#include "shared.h"
Counter counterB(20);
int hook() { return 2; }
namespace perfile {
//%
int fromB(int x) { return scaled(x) + counterB.next() + hook(); }
}
