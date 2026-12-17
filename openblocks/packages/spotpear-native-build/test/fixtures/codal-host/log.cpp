// CODAL's data logger (MicroBitLog.h) on the firmware's files: the header line and the rows, read back as one CSV.
#include "stubs.h"

namespace pxt {
codal::MicroBit uBit;
}

// Newlines as |.
static const char *line(char *text) {
    for (char *p = text; *p; p++)
        if (*p == '\n')
            *p = '|';
    return text;
}

static void dump() {
    int len = uBit.log.getDataLength(DataFormat::CSV);
    char text[512] = {0};
    uBit.log.readData(text, 0, len, DataFormat::CSV, len);
    printf("csv(%d)=%s\n", len, line(text));
}

int main() {
    uBit.log.beginRow();
    uBit.log.logData("x", "1");
    uBit.log.logData("y", "2");
    uBit.log.endRow();
    uBit.log.beginRow();
    uBit.log.logData("y", "3");
    uBit.log.logData(ManagedString("z"), ManagedString("4"));
    uBit.log.endRow();
    uBit.log.logData("x", "5");
    dump();
    printf("rows=%d from1=%d\n", uBit.log.getNumberOfRows(), uBit.log.getNumberOfRows(1));
    char rows[32] = {0};
    ManagedString two = uBit.log.getRows(1, 2);
    memcpy(rows, two.toCharArray(), two.length());
    printf("getRows=%s\n", line(rows));
    // A piece from the middle, across the header line's end (clip-bit reads 128 bytes at a time).
    char piece[8] = {0};
    uBit.log.readData(piece, 4, 5, DataFormat::CSV, 0);
    printf("piece=%s\n", line(piece));
    printf("html=%d\n", uBit.log.getDataLength(DataFormat::HTML));
    uBit.log.setSerialMirroring(true);
    uBit.log.logData("y", "6");
    uBit.log.clear(true);
    printf("cleared=%d\n", uBit.log.getDataLength(DataFormat::CSV));
    uBit.log.logData("w", "7");
    dump();
}
