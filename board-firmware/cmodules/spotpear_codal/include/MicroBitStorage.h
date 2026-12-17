// SpotPear ESP32 firmware: CODAL's key-value storage, uBit.storage (codal-microbit-v2 MicroBitStorage's API, MIT,
// Copyright (c) 2016 Lancaster University), in /makecode-storage.bin on the board's filesystem: its KeyValuePairs
// one after the other (48 bytes each), read whole and written whole by each change. Keys up to 15 characters,
// values up to 32 bytes, 21 pairs, as in CODAL.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_MICROBIT_STORAGE_H
#define SPOTPEAR_MICROBIT_STORAGE_H

#include "MicroBit.h"

namespace codal {

struct SpcodalStorage {
    static const char *path() { return "/makecode-storage.bin"; }

    KeyValuePair pairs[MICROBIT_STORAGE_MAX_PAIRS];
    int count = 0;

    // The file's pairs (none when there is no file).
    SpcodalStorage() {
        int got = spcodal_file_read(path(), 0, (uint8_t *)pairs, sizeof(pairs));
        count = got > 0 ? got / (int)sizeof(KeyValuePair) : 0;
    }
    int find(const char *key) {
        for (int i = 0; i < count; i++)
            if (strncmp((const char *)pairs[i].key, key, MICROBIT_STORAGE_KEY_SIZE) == 0)
                return i;
        return -1;
    }
    int save() {
        int r = spcodal_file_write(path(), (const uint8_t *)pairs, count * sizeof(KeyValuePair), 0);
        return r < 0 ? DEVICE_NO_RESOURCES : DEVICE_OK;
    }
};

inline int MicroBitStorage::put(const char *key, uint8_t *data, int dataSize) {
    if (!key || strlen(key) >= MICROBIT_STORAGE_KEY_SIZE || dataSize < 0 || dataSize > MICROBIT_STORAGE_VALUE_SIZE ||
        (dataSize && !data))
        return DEVICE_INVALID_PARAMETER;
    SpcodalStorage *s = new SpcodalStorage();
    int i = s->find(key);
    if (i < 0) {
        if (s->count == MICROBIT_STORAGE_MAX_PAIRS) {
            delete s;
            return DEVICE_NO_RESOURCES;
        }
        i = s->count++;
    }
    memset(&s->pairs[i], 0, sizeof(KeyValuePair));
    memcpy(s->pairs[i].key, key, strlen(key));
    if (dataSize)
        memcpy(s->pairs[i].value, data, dataSize);
    int r = s->save();
    delete s;
    return r;
}

inline int MicroBitStorage::put(ManagedString key, uint8_t *data, int dataSize) {
    return put(key.toCharArray(), data, dataSize);
}

inline KeyValuePair *MicroBitStorage::get(const char *key) {
    if (!key)
        return NULL;
    SpcodalStorage *s = new SpcodalStorage();
    int i = s->find(key);
    KeyValuePair *pair = NULL;
    if (i >= 0) {
        pair = new KeyValuePair();
        memcpy(pair, &s->pairs[i], sizeof(KeyValuePair));
    }
    delete s;
    return pair;
}

inline KeyValuePair *MicroBitStorage::get(ManagedString key) {
    return get(key.toCharArray());
}

inline int MicroBitStorage::remove(const char *key) {
    if (!key)
        return DEVICE_INVALID_PARAMETER;
    SpcodalStorage *s = new SpcodalStorage();
    int i = s->find(key);
    int r = DEVICE_NO_DATA;
    if (i >= 0) {
        memmove(&s->pairs[i], &s->pairs[i + 1], (s->count - i - 1) * sizeof(KeyValuePair));
        s->count--;
        r = s->save();
    }
    delete s;
    return r;
}

inline int MicroBitStorage::remove(ManagedString key) {
    return remove(key.toCharArray());
}

inline int MicroBitStorage::size() {
    SpcodalStorage *s = new SpcodalStorage();
    int n = s->count;
    delete s;
    return n;
}

} // namespace codal

#endif // SPOTPEAR_MICROBIT_STORAGE_H
