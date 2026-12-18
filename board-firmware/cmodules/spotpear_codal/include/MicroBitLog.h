// SpotPear ESP32 firmware: CODAL's data logger, uBit.log (codal-microbit-v2 MicroBitLog's API, MIT, Copyright (c)
// 2021 Lancaster University), on the board's filesystem: the column names in /makecode-log-head.csv (one CSV line,
// written again when a column is added), the rows in /makecode-log.csv (appended). The CSV data (getDataLength,
// readData) is the two one after the other. HTML is not made: its length is 0. Values are written as they are given
// (no quoting). The open row and the columns are the module's (statics of these functions): a module that starts
// later reads the columns from the file.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_MICROBIT_LOG_H
#define SPOTPEAR_MICROBIT_LOG_H

#include "MicroBit.h"

namespace codal {

struct SpcodalLog {
    static const char *head() { return "/makecode-log-head.csv"; }
    static const char *rows() { return "/makecode-log.csv"; }
    static const int COLUMNS = 24;

    char *columns[COLUMNS] = {};
    char *values[COLUMNS] = {};
    int count = 0;
    bool loaded = false;
    bool open = false;
    bool full = false;
    bool mirror = false;
    TimeStampFormat timeStamp = TimeStampFormat::None;

    static SpcodalLog &get() {
        static SpcodalLog log;
        if (!log.loaded)
            log.load();
        return log;
    }

    static char *copy(const char *s, int len) {
        char *c = (char *)malloc(len + 1);
        if (c) {
            memcpy(c, s, len);
            c[len] = 0;
        }
        return c;
    }

    // The columns of the file's header line.
    void load() {
        loaded = true;
        int size = spcodal_file_size(head());
        if (size <= 0)
            return;
        char *line = (char *)malloc(size + 1);
        if (!line)
            return;
        int got = spcodal_file_read(head(), 0, (uint8_t *)line, size);
        line[got > 0 ? got : 0] = 0;
        for (char *p = line; *p && *p != '\n' && count < COLUMNS;) {
            char *end = p;
            while (*end && *end != ',' && *end != '\n')
                end++;
            columns[count++] = copy(p, end - p);
            p = *end == ',' ? end + 1 : end;
        }
        free(line);
    }

    // Text appended to the rows (and to uBit.serial when mirrored), or the header line replaced.
    int write(bool row, const char *text, int len) {
        int r = spcodal_file_write(row ? rows() : head(), (const uint8_t *)text, len, row);
        if (r == -28)
            full = true;
        if (mirror && r >= 0)
            spcodal_serial_write((const uint8_t *)text, len);
        return r < 0 ? DEVICE_NO_RESOURCES : DEVICE_OK;
    }

    // Joins `items` (count of them, NULL as empty) with commas into one line; free() it.
    static char *join(char **items, int n, int *len) {
        int size = 1;
        for (int i = 0; i < n; i++)
            size += (items[i] ? strlen(items[i]) : 0) + 1;
        char *line = (char *)malloc(size);
        if (!line)
            return NULL;
        int at = 0;
        for (int i = 0; i < n; i++) {
            if (i)
                line[at++] = ',';
            int l = items[i] ? strlen(items[i]) : 0;
            memcpy(line + at, items[i], l);
            at += l;
        }
        line[at++] = '\n';
        *len = at;
        return line;
    }

    int column(const char *key) {
        for (int i = 0; i < count; i++)
            if (strcmp(columns[i], key) == 0)
                return i;
        if (count == COLUMNS)
            return -1;
        columns[count++] = copy(key, strlen(key));
        int len;
        char *line = join(columns, count, &len);
        int r = line ? write(false, line, len) : DEVICE_NO_RESOURCES;
        free(line);
        return r == DEVICE_OK ? count - 1 : -1;
    }

    void clearRow() {
        for (int i = 0; i < COLUMNS; i++) {
            free(values[i]);
            values[i] = NULL;
        }
    }

    // The CSV data: the header line, then the rows.
    int length() {
        int h = spcodal_file_size(head()), r = spcodal_file_size(rows());
        return (h > 0 ? h : 0) + (r > 0 ? r : 0);
    }
    int read(uint8_t *data, int index, int len) {
        int h = spcodal_file_size(head());
        h = h > 0 ? h : 0;
        int got = 0;
        if (index < h) {
            int n = spcodal_file_read(head(), index, data, len < h - index ? len : h - index);
            got = n > 0 ? n : 0;
        }
        if (got < len) {
            int n = spcodal_file_read(rows(), index + got - h, data + got, len - got);
            got += n > 0 ? n : 0;
        }
        return got;
    }

    // Where row `row` of the rows file starts (the file's length after the last row).
    int rowStart(int row) {
        uint8_t chunk[64];
        int at = 0, n;
        while (row > 0 && (n = spcodal_file_read(rows(), at, chunk, sizeof(chunk))) > 0) {
            for (int i = 0; i < n; i++)
                if (chunk[i] == '\n' && --row == 0)
                    return at + i + 1;
            at += n;
        }
        return at;
    }
};

inline int MicroBitLog::beginRow() {
    SpcodalLog &log = SpcodalLog::get();
    log.clearRow();
    log.open = true;
    if (log.timeStamp != TimeStampFormat::None) {
        const char *name = "Time (days)";
        double ms = 86400000.0;
        switch (log.timeStamp) {
        case TimeStampFormat::Milliseconds: name = "Time (milliseconds)"; ms = 1; break;
        case TimeStampFormat::Seconds: name = "Time (seconds)"; ms = 1000; break;
        case TimeStampFormat::Minutes: name = "Time (minutes)"; ms = 60000; break;
        case TimeStampFormat::Hours: name = "Time (hours)"; ms = 3600000; break;
        default: break;
        }
        char value[24];
        snprintf(value, sizeof(value), "%.2f", (double)system_timer_current_time() / ms);
        logData(name, value);
    }
    return DEVICE_OK;
}

inline int MicroBitLog::endRow() {
    SpcodalLog &log = SpcodalLog::get();
    if (!log.open)
        return DEVICE_INVALID_STATE;
    log.open = false;
    int len;
    char *line = SpcodalLog::join(log.values, log.count, &len);
    int r = line ? log.write(true, line, len) : DEVICE_NO_RESOURCES;
    free(line);
    log.clearRow();
    return r;
}

inline int MicroBitLog::logData(const char *key, const char *value) {
    SpcodalLog &log = SpcodalLog::get();
    bool alone = !log.open;
    if (alone)
        beginRow();
    int i = log.column(key);
    if (i < 0)
        return DEVICE_NO_RESOURCES;
    free(log.values[i]);
    log.values[i] = SpcodalLog::copy(value, strlen(value));
    return alone ? endRow() : DEVICE_OK;
}

inline int MicroBitLog::logData(ManagedString key, ManagedString value) {
    return logData(key.toCharArray(), value.toCharArray());
}

inline int MicroBitLog::logString(const char *s) {
    return SpcodalLog::get().write(true, s, strlen(s));
}

inline int MicroBitLog::logString(ManagedString s) {
    return logString(s.toCharArray());
}

inline void MicroBitLog::setTimeStamp(TimeStampFormat format) {
    SpcodalLog::get().timeStamp = format;
}

inline void MicroBitLog::setSerialMirroring(bool enable) {
    SpcodalLog::get().mirror = enable;
}

inline int MicroBitLog::clear(bool fullErase) {
    (void)fullErase;
    SpcodalLog &log = SpcodalLog::get();
    log.clearRow();
    for (int i = 0; i < log.count; i++) {
        free(log.columns[i]);
        log.columns[i] = NULL;
    }
    log.count = 0;
    log.open = log.full = false;
    spcodal_file_remove(SpcodalLog::head());
    spcodal_file_remove(SpcodalLog::rows());
    return DEVICE_OK;
}

inline bool MicroBitLog::isFull() {
    return SpcodalLog::get().full;
}

inline int MicroBitLog::getDataLength(DataFormat format) {
    return format == DataFormat::CSV ? SpcodalLog::get().length() : 0;
}

inline int MicroBitLog::readData(void *data, uint32_t index, uint32_t len, DataFormat format, uint32_t length) {
    (void)length;
    if (format != DataFormat::CSV)
        return DEVICE_NOT_SUPPORTED;
    SpcodalLog::get().read((uint8_t *)data, index, len);
    return DEVICE_OK;
}

// The rows after the header line, from row fromRowIndex (0: the first).
inline int MicroBitLog::getNumberOfRows(uint32_t fromRowIndex) {
    SpcodalLog &log = SpcodalLog::get();
    uint8_t chunk[64];
    int at = log.rowStart(fromRowIndex), rows = 0, n;
    while ((n = spcodal_file_read(SpcodalLog::rows(), at, chunk, sizeof(chunk))) > 0) {
        for (int i = 0; i < n; i++)
            rows += chunk[i] == '\n';
        at += n;
    }
    return rows;
}

inline ManagedString MicroBitLog::getRows(uint32_t fromRowIndex, int nRows) {
    SpcodalLog &log = SpcodalLog::get();
    int start = log.rowStart(fromRowIndex);
    int end = nRows > 0 ? log.rowStart(fromRowIndex + nRows) : start;
    int len = end - start;
    if (len <= 0)
        return ManagedString();
    if (len > 0x7fff)
        len = 0x7fff;
    char *text = (char *)malloc(len);
    if (!text)
        return ManagedString();
    int got = spcodal_file_read(SpcodalLog::rows(), start, (uint8_t *)text, len);
    ManagedString rows(text, got > 0 ? got : 0);
    free(text);
    return rows;
}

inline ManagedString MicroBitLog::getRow(int rowIndex) {
    return getRows(rowIndex, 1);
}

} // namespace codal

#endif // SPOTPEAR_MICROBIT_LOG_H
