// Host stand-in for CODAL's peripheral_alloc.h.
#pragma once
#include <cstdio>
namespace codal {
inline void free_alloc_peri(void *device) {
    printf("free SPIM%d\n", (int)(intptr_t)device);
}
} // namespace codal
