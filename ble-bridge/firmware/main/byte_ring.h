/*
 * Small byte FIFO shared between tasks. Every operation runs inside a
 * critical section, so any task may produce, consume, peek or flush.
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "freertos/FreeRTOS.h"

typedef struct {
    uint8_t *buf;
    size_t size;      /* capacity in bytes */
    size_t head;      /* next write index */
    size_t tail;      /* next read index */
    size_t used;      /* bytes currently stored */
    portMUX_TYPE lock;
} byte_ring_t;

/* Allocates the backing store. Returns false when out of memory. */
bool byte_ring_init(byte_ring_t *r, size_t size);

size_t byte_ring_used(byte_ring_t *r);
size_t byte_ring_free(byte_ring_t *r);
size_t byte_ring_size(const byte_ring_t *r);

/* Copies up to n bytes in; returns the number accepted (0..n). */
size_t byte_ring_write(byte_ring_t *r, const uint8_t *src, size_t n);

/* Removes and returns up to n bytes. */
size_t byte_ring_read(byte_ring_t *r, uint8_t *dst, size_t n);

/* Copies up to n bytes out without removing them. */
size_t byte_ring_peek(byte_ring_t *r, uint8_t *dst, size_t n);

/* Drops up to n bytes; returns the number dropped. */
size_t byte_ring_skip(byte_ring_t *r, size_t n);

void byte_ring_flush(byte_ring_t *r);
