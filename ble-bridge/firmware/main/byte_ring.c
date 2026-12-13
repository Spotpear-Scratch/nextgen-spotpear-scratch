#include "byte_ring.h"

#include <stdlib.h>
#include <string.h>

bool byte_ring_init(byte_ring_t *r, size_t size)
{
    r->buf = malloc(size);
    if (r->buf == NULL) {
        return false;
    }
    r->size = size;
    r->head = 0;
    r->tail = 0;
    r->used = 0;
    portMUX_INITIALIZE(&r->lock);
    return true;
}

size_t byte_ring_used(byte_ring_t *r)
{
    portENTER_CRITICAL(&r->lock);
    size_t used = r->used;
    portEXIT_CRITICAL(&r->lock);
    return used;
}

size_t byte_ring_free(byte_ring_t *r)
{
    portENTER_CRITICAL(&r->lock);
    size_t free_bytes = r->size - r->used;
    portEXIT_CRITICAL(&r->lock);
    return free_bytes;
}

size_t byte_ring_size(const byte_ring_t *r)
{
    return r->size;
}

size_t byte_ring_write(byte_ring_t *r, const uint8_t *src, size_t n)
{
    portENTER_CRITICAL(&r->lock);
    size_t free_bytes = r->size - r->used;
    if (n > free_bytes) {
        n = free_bytes;
    }
    size_t first = r->size - r->head;
    if (first > n) {
        first = n;
    }
    memcpy(r->buf + r->head, src, first);
    if (n > first) {
        memcpy(r->buf, src + first, n - first);
    }
    r->head = (r->head + n) % r->size;
    r->used += n;
    portEXIT_CRITICAL(&r->lock);
    return n;
}

/* Copy-out helper; the caller holds the lock. */
static size_t copy_out(const byte_ring_t *r, uint8_t *dst, size_t n)
{
    if (n > r->used) {
        n = r->used;
    }
    size_t first = r->size - r->tail;
    if (first > n) {
        first = n;
    }
    memcpy(dst, r->buf + r->tail, first);
    if (n > first) {
        memcpy(dst + first, r->buf, n - first);
    }
    return n;
}

size_t byte_ring_read(byte_ring_t *r, uint8_t *dst, size_t n)
{
    portENTER_CRITICAL(&r->lock);
    n = copy_out(r, dst, n);
    r->tail = (r->tail + n) % r->size;
    r->used -= n;
    portEXIT_CRITICAL(&r->lock);
    return n;
}

size_t byte_ring_peek(byte_ring_t *r, uint8_t *dst, size_t n)
{
    portENTER_CRITICAL(&r->lock);
    n = copy_out(r, dst, n);
    portEXIT_CRITICAL(&r->lock);
    return n;
}

size_t byte_ring_skip(byte_ring_t *r, size_t n)
{
    portENTER_CRITICAL(&r->lock);
    if (n > r->used) {
        n = r->used;
    }
    r->tail = (r->tail + n) % r->size;
    r->used -= n;
    portEXIT_CRITICAL(&r->lock);
    return n;
}

void byte_ring_flush(byte_ring_t *r)
{
    portENTER_CRITICAL(&r->lock);
    r->head = 0;
    r->tail = 0;
    r->used = 0;
    portEXIT_CRITICAL(&r->lock);
}
