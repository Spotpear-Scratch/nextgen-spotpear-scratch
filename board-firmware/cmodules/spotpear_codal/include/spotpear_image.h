// SpotPear ESP32 firmware: CODAL's Image (codal-core inc/types/Image.h, source/types/Image.cpp), inline, inside
// namespace codal of MicroBit.h. The same reference-counted bitmap as CODAL's: ImageData has CODAL's layout (a
// reference count, then the width and height as 16-bit numbers, then a byte per pixel, row by row), so an image
// literal written for CODAL ({0xff, 0xff, width, 0, height, 0, pixels...}) is one here too.
//
// What differs: images are allocated with the module's malloc (freed at the next soft reset at the latest), and
// changing uBit.display.image (whose data is the firmware's, reference count 0xffff) tells the firmware
// (spcodal_display_changed), which then shows the LED matrix on the screen: CODAL's display draws whatever is in it.
//
// codal-core's Image carries this notice:
//
// The MIT License (MIT)
//
// Copyright (c) 2017 Lancaster University.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
// documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
// rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
// Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
// WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
// COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
// OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// The rest SPDX-License-Identifier: MIT.

// CODAL's RefCounted: the high 15 bits count the references, the lowest is always 1; 0xffff is an object in flash
// (or the firmware's), never counted or freed.
struct RefCounted {
    volatile uint16_t refCount;
    void init() { refCount = 3; }
    bool isReadOnly() { return refCount == 0xffff; }
    void incr() {
        if (refCount != 0xffff)
            refCount += 2;
    }
    // GCC follows a read-only image (the firmware's frame) into the free() it never reaches.
#if defined(__GNUC__) && !defined(__clang__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wfree-nonheap-object"
#endif
    void decr() {
        if (refCount == 0xffff)
            return;
        refCount -= 2;
        if (refCount == 1)
            free(this);
    }
#if defined(__GNUC__) && !defined(__clang__)
#pragma GCC diagnostic pop
#endif
};

struct ImageData : RefCounted {
    uint16_t width;
    uint16_t height;
    uint8_t data[0];
};

// The empty image: a reference to it is never counted.
inline ImageData *spcodal_empty_image() {
    static uint16_t empty[4] = {0xffff, 1, 1, 0};
    return (ImageData *)(void *)empty;
}

class Image {
    // After a change: the display's image (the firmware's, read-only to the reference count) is drawn.
    void changed() {
        if (ptr->isReadOnly())
            spcodal_display_changed(ptr);
    }

  public:
    ImageData *ptr;

    Image() { init_empty(); }
    Image(const int16_t x, const int16_t y) { init(x, y, NULL); }
    Image(const Image &image) : ptr(image.ptr) { ptr->incr(); }
    // "0,255,0\n255,0,255\n": the values of each row, separated by anything but digits; a row ends with '\n'.
    explicit Image(const char *s) {
        if (s == NULL) {
            init_empty();
            return;
        }
        int width = 0, height = 0, count = 0, digit = 0;
        for (const char *p = s; *p; p++) {
            if ((*p >= '0' && *p <= '9')) {
                digit = 1;
            } else {
                if (digit) {
                    count++;
                    digit = 0;
                }
                if (*p == '\n') {
                    height++;
                    width = count > width ? count : width;
                    count = 0;
                }
            }
        }
        init(width, height, NULL);
        char parseBuf[10];
        char *w = parseBuf;
        uint8_t *bitmapPtr = getBitmap();
        for (const char *p = s; *p; p++) {
            if ((*p >= '0' && *p <= '9')) {
                if (w < parseBuf + sizeof(parseBuf) - 1)
                    *w++ = *p;
            } else {
                *w = 0;
                if (w > parseBuf) {
                    *bitmapPtr++ = atoi(parseBuf);
                    w = parseBuf;
                }
            }
        }
    }
    Image(ImageData *p) {
        if (p == NULL) {
            init_empty();
            return;
        }
        ptr = p;
        ptr->incr();
    }
    Image(const int16_t x, const int16_t y, const uint8_t *bitmap) { init(x, y, bitmap); }
    ~Image() { ptr->decr(); }

    ImageData *leakData() {
        ImageData *res = ptr;
        init_empty();
        return res;
    }
    uint8_t *getBitmap() { return ptr->data; }
    int getWidth() const { return ptr->width; }
    int getHeight() const { return ptr->height; }
    int getSize() const { return ptr->width * ptr->height; }
    bool isReadOnly() { return ptr->isReadOnly(); }

    Image &operator=(const Image &i) {
        if (ptr == i.ptr)
            return *this;
        ptr->decr();
        ptr = i.ptr;
        ptr->incr();
        return *this;
    }
    bool operator==(const Image &i) {
        if (ptr == i.ptr)
            return true;
        return ptr->width == i.ptr->width && ptr->height == i.ptr->height &&
               memcmp(getBitmap(), i.ptr->data, getSize()) == 0;
    }

    void clear() {
        memset(getBitmap(), 0, getSize());
        changed();
    }
    int setPixelValue(int16_t x, int16_t y, uint8_t value) {
        if (x >= getWidth() || y >= getHeight() || x < 0 || y < 0)
            return DEVICE_INVALID_PARAMETER;
        getBitmap()[y * getWidth() + x] = value;
        changed();
        return DEVICE_OK;
    }
    int getPixelValue(int16_t x, int16_t y) {
        if (x >= getWidth() || y >= getHeight() || x < 0 || y < 0)
            return DEVICE_INVALID_PARAMETER;
        return getBitmap()[y * getWidth() + x];
    }
    int printImage(int16_t width, int16_t height, const uint8_t *bitmap) {
        if (width <= 0 || height <= 0 || bitmap == NULL)
            return DEVICE_INVALID_PARAMETER;
        int cx = width < getWidth() ? width : getWidth();
        int cy = height < getHeight() ? height : getHeight();
        const uint8_t *pIn = bitmap;
        uint8_t *pOut = getBitmap();
        for (int i = 0; i < cy; i++) {
            memcpy(pOut, pIn, cx);
            pIn += width;
            pOut += getWidth();
        }
        changed();
        return DEVICE_OK;
    }
    // The number of pixels written; with alpha, the image's zeros leave what is there.
    int paste(const Image &image, int16_t x, int16_t y = 0, uint8_t alpha = 0) {
        if (x >= getWidth() || y >= getHeight() || x + image.getWidth() <= 0 || y + image.getHeight() <= 0)
            return 0;
        int cx = x < 0 ? min(image.getWidth() + x, getWidth()) : min(image.getWidth(), getWidth() - x);
        int cy = y < 0 ? min(image.getHeight() + y, getHeight()) : min(image.getHeight(), getHeight() - y);
        const uint8_t *pIn = image.ptr->data;
        pIn += (x < 0) ? -x : 0;
        pIn += (y < 0) ? -image.getWidth() * y : 0;
        uint8_t *pOut = getBitmap();
        pOut += (x > 0) ? x : 0;
        pOut += (y > 0) ? getWidth() * y : 0;
        int pxWritten = 0;
        for (int i = 0; i < cy; i++) {
            if (alpha) {
                for (int j = 0; j < cx; j++)
                    if (pIn[j] != 0) {
                        pOut[j] = pIn[j];
                        pxWritten++;
                    }
            } else {
                memcpy(pOut, pIn, cx);
                pxWritten += cx;
            }
            pIn += image.getWidth();
            pOut += getWidth();
        }
        changed();
        return pxWritten;
    }
    // A character of the system font (BitmapFont.h) with its top left corner at (x, y).
    inline int print(char c, int16_t x = 0, int16_t y = 0);
    int shiftLeft(int16_t n) {
        if (n <= 0)
            return DEVICE_INVALID_PARAMETER;
        if (n >= getWidth()) {
            clear();
            return DEVICE_OK;
        }
        uint8_t *p = getBitmap();
        int pixels = getWidth() - n;
        for (int y = 0; y < getHeight(); y++, p += getWidth()) {
            memmove(p, p + n, pixels);
            memset(p + pixels, 0, n);
        }
        changed();
        return DEVICE_OK;
    }
    int shiftRight(int16_t n) {
        if (n <= 0)
            return DEVICE_INVALID_PARAMETER;
        if (n >= getWidth()) {
            clear();
            return DEVICE_OK;
        }
        uint8_t *p = getBitmap();
        int pixels = getWidth() - n;
        for (int y = 0; y < getHeight(); y++, p += getWidth()) {
            memmove(p + n, p, pixels);
            memset(p, 0, n);
        }
        changed();
        return DEVICE_OK;
    }
    int shiftUp(int16_t n) {
        if (n <= 0)
            return DEVICE_INVALID_PARAMETER;
        if (n >= getHeight()) {
            clear();
            return DEVICE_OK;
        }
        int w = getWidth();
        memmove(getBitmap(), getBitmap() + w * n, w * (getHeight() - n));
        memset(getBitmap() + w * (getHeight() - n), 0, w * n);
        changed();
        return DEVICE_OK;
    }
    int shiftDown(int16_t n) {
        if (n <= 0)
            return DEVICE_INVALID_PARAMETER;
        if (n >= getHeight()) {
            clear();
            return DEVICE_OK;
        }
        int w = getWidth();
        memmove(getBitmap() + w * n, getBitmap(), w * (getHeight() - n));
        memset(getBitmap(), 0, w * n);
        changed();
        return DEVICE_OK;
    }
    // "1,0,1\n0,1,0\n": a 1 for each lit pixel.
    inline ManagedString toString();
    // The part from (startx, starty), cropWidth x cropHeight, within the image (CODAL's own copies its rows with the
    // wrong stride; this is the crop it means, the same for Display::screenShot's whole image).
    Image crop(int startx, int starty, int cropWidth, int cropHeight) {
        int newWidth = startx + cropWidth;
        int newHeight = starty + cropHeight;
        if (newWidth >= getWidth() || newWidth <= 0)
            newWidth = getWidth();
        if (newHeight >= getHeight() || newHeight <= 0)
            newHeight = getHeight();
        if (startx < 0 || starty < 0 || startx >= newWidth || starty >= newHeight)
            return Image();
        Image out(newWidth - startx, newHeight - starty);
        for (int i = starty; i < newHeight; i++)
            memcpy(out.getBitmap() + (i - starty) * out.getWidth(), getBitmap() + getWidth() * i + startx, out.getWidth());
        return out;
    }
    Image clone() { return Image(getWidth(), getHeight(), getBitmap()); }

  private:
    void init_empty() { ptr = spcodal_empty_image(); }
    void init(const int16_t x, const int16_t y, const uint8_t *bitmap) {
        if (x < 0 || y < 0) {
            init_empty();
            return;
        }
        ptr = (ImageData *)malloc(sizeof(ImageData) + x * y);
        if (ptr == NULL) {
            init_empty();
            return;
        }
        ptr->init();
        ptr->width = x;
        ptr->height = y;
        memset(ptr->data, 0, x * y);
        if (bitmap)
            printImage(x, y, bitmap);
    }
};
typedef Image MicroBitImage;
