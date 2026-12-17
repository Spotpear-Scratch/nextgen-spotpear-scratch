// SpotPear ESP32 firmware: CODAL's ManagedString (an immutable, reference-counted string), header-only.
// Same API as codal-core's ManagedString (MIT, Copyright (c) 2017 Lancaster University); the text lives on the
// C heap (malloc), as in CODAL.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_MANAGED_STRING_H
#define SPOTPEAR_MANAGED_STRING_H

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace codal {

struct StringData {
    uint16_t init; // reference count
    uint16_t len;
    char data[0];
};

class ManagedString {
    StringData *ptr;

    void initString(const char *str, int len) {
        if (len < 0)
            len = 0;
        if (len > 0xfffe)
            len = 0xfffe;
        ptr = (StringData *)malloc(sizeof(StringData) + len + 1);
        if (!ptr)
            abort();
        ptr->init = 1;
        ptr->len = len;
        if (str)
            memcpy(ptr->data, str, len);
        ptr->data[len] = 0;
    }
    void release() {
        if (ptr && --ptr->init == 0)
            free(ptr);
        ptr = NULL;
    }

  public:
    ManagedString() { initString("", 0); }
    ManagedString(const char *str) { initString(str ? str : "", str ? strlen(str) : 0); }
    ManagedString(const char *str, const int16_t length) { initString(str, length); }
    ManagedString(const int value) {
        char buf[12];
        int n = snprintf(buf, sizeof(buf), "%d", value);
        initString(buf, n);
    }
    ManagedString(const char value) { initString(&value, 1); }
    ManagedString(StringData *p) : ptr(p) { ptr->init++; }
    ManagedString(const ManagedString &s) : ptr(s.ptr) { ptr->init++; }
    ManagedString(const ManagedString &s1, const ManagedString &s2) {
        initString(NULL, s1.length() + s2.length());
        memcpy(ptr->data, s1.toCharArray(), s1.length());
        memcpy(ptr->data + s1.length(), s2.toCharArray(), s2.length());
    }
    ~ManagedString() { release(); }

    ManagedString &operator=(const ManagedString &s) {
        if (this != &s) {
            s.ptr->init++;
            release();
            ptr = s.ptr;
        }
        return *this;
    }
    bool operator==(const ManagedString &s) const {
        return length() == s.length() && memcmp(toCharArray(), s.toCharArray(), length()) == 0;
    }
    bool operator!=(const ManagedString &s) const { return !(*this == s); }
    bool operator<(const ManagedString &s) const { return strcmp(toCharArray(), s.toCharArray()) < 0; }
    bool operator>(const ManagedString &s) const { return strcmp(toCharArray(), s.toCharArray()) > 0; }
    ManagedString substring(int16_t start, int16_t length) const {
        if (start < 0 || start >= this->length() || length <= 0)
            return ManagedString();
        if (start + length > this->length())
            length = this->length() - start;
        return ManagedString(toCharArray() + start, length);
    }
    char charAt(int16_t index) const { return index >= 0 && index < length() ? ptr->data[index] : 0; }
    const char *toCharArray() const { return ptr->data; }
    int16_t length() const { return ptr->len; }
    StringData *leakData() {
        StringData *p = ptr;
        p->init++;
        return p;
    }
    friend ManagedString operator+(const ManagedString &lhs, const ManagedString &rhs) {
        return ManagedString(lhs, rhs);
    }
};

class ManagedBuffer {
    uint8_t *bytes;
    int len;
    int *refs;

  public:
    ManagedBuffer() : ManagedBuffer(0) {}
    ManagedBuffer(int length) : len(length < 0 ? 0 : length) {
        refs = (int *)calloc(1, sizeof(int) + len);
        *refs = 1;
        bytes = (uint8_t *)(refs + 1);
    }
    ManagedBuffer(const uint8_t *data, int length) : ManagedBuffer(length) {
        if (data)
            memcpy(bytes, data, len);
    }
    ManagedBuffer(const ManagedBuffer &b) : bytes(b.bytes), len(b.len), refs(b.refs) { ++*refs; }
    ~ManagedBuffer() {
        if (--*refs == 0)
            free(refs);
    }
    ManagedBuffer &operator=(const ManagedBuffer &b) {
        if (this != &b) {
            ++*b.refs;
            if (--*refs == 0)
                free(refs);
            bytes = b.bytes;
            len = b.len;
            refs = b.refs;
        }
        return *this;
    }
    uint8_t operator[](int i) const { return bytes[i]; }
    uint8_t &operator[](int i) { return bytes[i]; }
    bool operator==(const ManagedBuffer &b) const { return len == b.len && memcmp(bytes, b.bytes, len) == 0; }
    int setByte(int position, uint8_t value) {
        if (position < 0 || position >= len)
            return -1001;
        bytes[position] = value;
        return 0;
    }
    int getByte(int position) const { return position >= 0 && position < len ? bytes[position] : -1001; }
    int length() const { return len; }
    uint8_t *getBytes() { return bytes; }
    void fill(uint8_t value, int offset = 0, int length = -1) {
        if (offset < 0 || offset > len)
            return;
        if (length < 0 || offset + length > len)
            length = len - offset;
        memset(bytes + offset, value, length);
    }
};

} // namespace codal

#endif // SPOTPEAR_MANAGED_STRING_H
