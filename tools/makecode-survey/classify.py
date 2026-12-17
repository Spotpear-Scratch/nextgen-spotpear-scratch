"""Classify the MakeCode extensions found by analyse.py and write the survey tables.

Reads downloaded source files only (it never runs them). Usage:
    python3 -I classify.py <src-dir> <native.json> <out-dir>

Writes into <out-dir>:
    makecode-native-extensions.json   one record per distinct extension
    makecode-native-extensions.csv    the same, for spreadsheets
    makecode-native-extensions.md     the Markdown table used in README.MakeCode.md

Forks whose native code is identical (after removing comments and spaces) are
merged; the approved repository is kept when there is one.
"""
import collections
import csv
import json
import os
import re
import sys

SRC, NATIVE_JSON, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
COMMENTS = re.compile(r'//[^\n]*|/\*.*?\*/', re.S)

# What the native code uses. These are source patterns, not a compile, so they
# are estimates.
FEATURES = {
    'mbed-style API': r'#include\s*[<"]mbed\.h|\bInterruptIn\b|\bTicker\b|\bTimeout\b|\bDigitalOut\b|\bDigitalIn\b|\bPwmOut\b|\bAnalogIn\b|\bus_ticker_read\b|\bwait_ms\b',
    'Bluetooth': r'ble/BLE\.h|MicroBitBLE\w*|bleManager|uBit\.ble\b|BLEDevice|GattCharacteristic|GattService|ble_advdata|sd_ble_|GapAdvertisingData',
    'radio': r'uBit\.radio|MicroBitRadio|NRF_RADIO|radio::',
    'callbacks': r'runAction\d|pxt::runAction|messageBus\.listen|registerWithDal|create_fiber|invoke\(',
    'Buffer': r'\bBuffer\b|mkBuffer',
    'String': r'\bString\b|mkString|ManagedString',
    'pin events': r'eventOn\s*\(|MICROBIT_PIN_EVENT_ON_(EDGE|PULSE|TOUCH)|DEVICE_PIN_EVENT_ON_(EDGE|PULSE)',
    'interrupts': r'IRQHandler|NVIC_\w+|__disable_irq|__enable_irq|target_disable_irq|target_enable_irq',
    'nRF registers': r'NRF_(P0|P1|GPIO|GPIOTE|TIMER\d|PWM\d|SPIM?\d|TWIM?\d|UARTE?\d?|SAADC|ADC|RTC\d|PPI|CLOCK|I2S|PDM|QDEC|RNG|EGU\d|TEMP|NVMC|POWER)\b|nrf_gpio_\w+|nrf_\w+_task',
    'busy-wait µs': r'\bwait_us\b|target_wait_us|nrf_delay_us|\bsleep_us\b|delayMicroseconds|wait_ns',
    'µs clock': r'system_timer_current_time_us|us_ticker_read|\bmicros\s*\(|current_time_us',
    'serial': r'uBit\.serial|MicroBitSerial|NRF52Serial|serial::',
    'I2C': r'uBit\.i2c|MicroBitI2C|NRF52I2C|pins::i2c|\bi2c\.(read|write)',
    'SPI': r'MicroBitSPI|NRF52SPI|\bSPI\s+\w+\s*\(|pins::spi',
    '5x5 display': r'uBit\.display|MicroBitDisplay',
    'audio pipeline': r'uBit\.audio|MixerChannel|SoundOutput|DataSource|DataSink|LevelDetector|StreamSplitter|SplitterChannel|NRF52ADC',
    'motion sensors': r'uBit\.accelerometer|uBit\.compass|MicroBitAccelerometer|MicroBitCompass',
    'flash/log': r'uBit\.log|MicroBitLog|MicroBitStorage|MicroBitFlash|NRF_NVMC|KeyValueStorage|uBit\.storage',
    'power': r'uBit\.power|deepSleep|powerOff|NRF_POWER',
    'assembly': r'\basm\s*(volatile\s*)?\(|__asm',
    'C++ std': r'std::\w+|#include\s*<(vector|map|string|algorithm|functional|memory|list|queue|deque|set)>',
    'heap': r'\bnew\s+[A-Za-z_]|\bmalloc\s*\(|\bcalloc\s*\(|\brealloc\s*\(',
    'floats': r'\bfloat\b|\bdouble\b|\b(sqrtf?|sinf?|cosf?|powf?|atan2?f?|expf?|logf?|floorf?|ceilf?)\s*\(',
    'printf': r'\bs?n?printf\s*\(',
    'V1/V2 split': r'#\s*if.*MICROBIT_CODAL|#\s*if.*CODAL|#\s*ifdef\s+CODAL',
}
FEATURES = {k: re.compile(v, re.M) for k, v in FEATURES.items()}

# Third-party code bundled inside an extension, found by file names and includes.
LIBRARIES = {
    'mbed RemoteIR': r'ReceiverIR|TransmitterIR|RemoteIR',
    'Adafruit GFX': r'Adafruit_GFX',
    'Adafruit SSD1306': r'Adafruit_SSD1306',
    'AITosee Sentry SDK': r'SentryFactory|sentry_',
    'AITosee Sengo SDK': r'Sengo\d',
    'Morpx MU Vision SDK': r'MuVisionSensor|mu_vision',
    'SparkFun MAX3010x': r'MAX3010',
    'Waveshare LCD driver': r'LCD_Driver|LCD1in8',
    'Jacdac': r'jdprotocol|jacdac',
    'HID (USB/BLE)': r'USBHID|HIDService|HID_|keyboard\.cpp|mouse\.cpp',
    'neural network': r'NNLayer|\bNN\.h|ml4f',
    'drum samples/synth': r'_sample\.h|MicroSynth',
    'NeoPixel sendBuffer': r'sendBuffer|neopixel-sendbuffer',
    'SPI RAM': r'SPI_RAM',
    'DS18B20 1-Wire': r'ds18b20|dstemp|OneWire',
    'Bosch BMx': r'\bBM[EP]\d{3}|\bbm[ep]\d{3}',
}
LIBRARIES = {k: re.compile(v) for k, v in LIBRARIES.items()}

CATEGORIES = [
    ('IR remote', r'\bir\b|infrared|remote|nec|irrecv|ReceiverIR|TransmitterIR|_IR|IR_|irremote'),
    ('LED strips', r'neopixel|ws2812|sk6812|rgb ?led|apa102|sendBuffer'),
    ('Wi-Fi/IoT', r'wifi|iot|mqtt|obloq|esp8266|esp32|http|thingspeak|ifttt|blynk|cloud|at command|lora|nb-?iot|sim800|gsm|4g'),
    ('Bluetooth', r'bluetooth|ble\b|ble[ _]|gatt|eddystone|beacon|BLE'),
    ('Displays', r'oled|lcd|ssd1306|st7735|ili9|tft|e-?ink|epaper|display|matrix|max7219|ht16k33|tm1637|segment|gfx'),
    ('Vision/AI', r'sentry|huskylens|camera|vision|k210|maixduino|pixy|openmv|mu ?vision|ai lens|ailens'),
    ('Robots/motors', r'robot|car|bot\b|motor|maqueen|cutebot|tinybit|servo|kitten|bit:?car|rover|tank|buggy|drive'),
    ('Sensors', r'sensor|dht|bme|bmp|temperature|humidity|ultrason|sonar|distance|colou?r|gas|dust|pm2|co2|imu|gyro|mpu|tof|vl53|light|uv|soil|weather|heart|pulse|gesture'),
    ('Audio/speech', r'audio|music|sound|mp3|voice|speech|tts|dfplayer|record|mic'),
    ('RFID/NFC', r'rfid|nfc|mfrc|pn532'),
    ('Input devices', r'gamepad|joystick|keypad|button|controller|touch'),
    ('Storage/logging', r'log|storage|flash|sd ?card|eeprom'),
    ('Radio/networking', r'radio|mesh|packet|jacdac|network'),
    ('Utilities', r'interpreter|basic|forth|util|math|string|json|crypto|hash|time|rtc|clock'),
]
CATEGORIES = [(n, re.compile(p, re.I)) for n, p in CATEGORIES]

TIERS = {
    0: 'not needed (MicroPython has it)',
    1: 'plain',
    2: 'needs MakeCode helpers',
    3: 'probably too big',
    4: 'conflicts with MicroPython',
}


def source(row):
    text = ''
    for f in row['native_files']:
        with open(os.path.join(SRC, row['dir'], f), encoding='utf-8', errors='replace') as fh:
            text += fh.read() + '\n'
    return text


def code_lines(text):
    return sum(1 for line in COMMENTS.sub('', text).split('\n') if line.strip() and line.strip() not in '{}')


def tier(row, code, feats):
    names = ' '.join(row['native_files'])
    # Only NeoPixel assembly plus a few lines of glue: MicroPython's neopixel covers it.
    if row['asm_files'] and row['c_lines'] < 70 and re.search(r'sendBuffer|neopixel|ws2812', code + names, re.I):
        return 0
    if ('Bluetooth' in feats or 'radio' in feats or 'power' in feats or re.search(r'jacdac', row['repo'], re.I)
            or re.search(r'NRF_(TIMER[234]|PWM\d|SAADC|RADIO|GPIOTE|PPI|UARTE0|TWIS0)\b', code)):
        return 4
    if row['sloc'] > 1000:
        return 3
    if feats & {'Buffer', 'String', 'callbacks'} or re.search(r'\bRefCollection\b|\bImage\b|TNumber|fromInt|fromDouble', code):
        return 2
    return 1


rows = json.load(open(NATIVE_JSON))
# micro:bit only: drop packages that list targets without micro:bit.
rows = [r for r in rows if not (r['targets'] and 'microbit' not in r['targets'])]
best = {}
for r in rows:
    if r['hash'] not in best or (r['approved'] and not best[r['hash']]['approved']):
        best[r['hash']] = r
forks = collections.Counter(r['hash'] for r in rows)

out = []
for r in best.values():
    raw = source(r)
    code = COMMENTS.sub('', raw)
    r['sloc'] = code_lines(raw)
    c_only = dict(r, native_files=[f for f in r['native_files'] if not f.lower().endswith(('.s', '.asm'))])
    r['c_lines'] = code_lines(source(c_only))
    feats = {k for k, rx in FEATURES.items() if rx.search(code)}
    if r['asm_files']:
        feats.add('assembly')
    hay = ' '.join(r['native_files'] + r['includes'])
    libs = sorted(k for k, rx in LIBRARIES.items() if rx.search(hay) or (k.startswith('Adafruit') and rx.search(code)))
    text = ' '.join([r['repo'], r['name'] or '', r['description'] or '', hay])
    cat = next((n for n, p in CATEGORIES if p.search(text)), 'Other')
    t = tier(r, code, feats)
    out.append({
        'repo': r['repo'],
        'approved': r['approved'],
        'name': r['name'],
        'description': (r['description'] or '').strip(),
        'category': cat,
        'tier': t,
        'tier_name': TIERS[t],
        'code_lines': r['sloc'],
        'native_files': r['native_files'],
        'features': sorted(feats),
        'libraries': libs,
        'includes': r['includes'],
        'forks_merged': forks[r['hash']] - 1,
    })

out.sort(key=lambda x: (x['tier'], x['category'], x['repo'].lower()))
os.makedirs(OUT, exist_ok=True)
json.dump(out, open(os.path.join(OUT, 'makecode-native-extensions.json'), 'w'), indent=1, ensure_ascii=False)

with open(os.path.join(OUT, 'makecode-native-extensions.csv'), 'w', newline='') as fh:
    w = csv.writer(fh)
    w.writerow(['tier', 'category', 'repo', 'approved', 'code_lines', 'native_files', 'features', 'libraries', 'description'])
    for x in out:
        w.writerow([f"{x['tier']} {x['tier_name']}", x['category'], x['repo'], 'yes' if x['approved'] else '',
                    x['code_lines'], ' '.join(x['native_files']), '; '.join(x['features']),
                    '; '.join(x['libraries']), x['description']])


def cell(s):
    return s.replace('|', '\\|').replace('\n', ' ')


def files(names):
    short = [n.split('/')[-1] for n in names]
    return ', '.join(short[:4]) + (f' +{len(short) - 4} more' if len(short) > 4 else '')


with open(os.path.join(OUT, 'makecode-native-extensions.md'), 'w') as fh:
    current = None
    n = 0
    for x in out:
        if x['tier'] != current:
            current = x['tier']
            count = sum(1 for y in out if y['tier'] == current)
            fh.write(f"\n#### Tier {current}: {TIERS[current]} ({count})\n\n")
            fh.write('| # | Repository | Approved | Category | Code lines | Native files | Uses | Bundled libraries | Description |\n')
            fh.write('|---|---|---|---|---|---|---|---|---|\n')
        n += 1
        uses = ', '.join(f for f in x['features'] if f not in ('heap', 'floats', 'printf'))
        desc = x['description'][:70] + ('…' if len(x['description']) > 70 else '')
        fh.write(f"| {n} | [{x['repo']}](https://github.com/{x['repo']}) | {'✓' if x['approved'] else ''} | "
                 f"{x['category']} | {x['code_lines']} | {cell(files(x['native_files']))} | {cell(uses)} | "
                 f"{cell(', '.join(x['libraries']))} | {cell(desc)} |\n")

print(len(out), 'distinct extensions;', collections.Counter(x['tier'] for x in out))
