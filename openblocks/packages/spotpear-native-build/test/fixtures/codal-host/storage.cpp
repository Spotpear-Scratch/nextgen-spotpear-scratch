// CODAL's key-value storage (MicroBitStorage.h) on the firmware's files.
#include "stubs.h"

namespace pxt {
codal::MicroBit uBit;
}

int main() {
    int cal[2] = {7, -3};
    printf("put=%d\n", uBit.storage.put("robot", (uint8_t *)cal, sizeof(cal)));
    printf("put=%d\n", uBit.storage.put(ManagedString("other"), (uint8_t *)"abc", 3));
    cal[0] = 9;
    printf("put=%d\n", uBit.storage.put("robot", (uint8_t *)cal, sizeof(cal)));
    printf("size=%d file=%d\n", uBit.storage.size(), spcodal_file_size("/makecode-storage.bin"));
    KeyValuePair *kv = uBit.storage.get("robot");
    int back[2];
    memcpy(back, kv->value, sizeof(back));
    printf("get=%s %d %d\n", (const char *)kv->key, back[0], back[1]);
    delete kv;
    printf("missing=%s\n", uBit.storage.get("nothing") ? "found" : "NULL");
    printf("long key=%d\n", uBit.storage.put("a key of sixteen", (uint8_t *)"x", 1));
    printf("big=%d\n", uBit.storage.put("k", (uint8_t *)cal, 33));
    printf("remove=%d\n", uBit.storage.remove("robot"));
    printf("again=%d\n", uBit.storage.remove("robot"));
    printf("size=%d\n", uBit.storage.size());
    for (int i = 0; i < 25; i++) {
        char key[8];
        snprintf(key, sizeof(key), "k%d", i);
        int r = uBit.storage.put(key, (uint8_t *)&i, sizeof(i));
        if (r != DEVICE_OK)
            printf("full at %d: %d\n", i, r);
    }
}
