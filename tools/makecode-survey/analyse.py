"""Survey MakeCode micro:bit extensions that compile native code.

Reads downloaded files only (never runs them). Usage:
    python3 -I analyse.py <src-dir> <approved-repos.txt> <out.json>
"""
import collections
import hashlib
import json
import os
import re
import sys

SRC, APPROVED, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
approved = {l.strip().replace('/', '_', 1): l.strip() for l in open(APPROVED) if l.strip()}

NATIVE = ('.cpp', '.cc', '.c', '.s', '.asm', '.h', '.hpp')

# Feature name -> regex, applied to native sources (comments stripped).
F = {
    # --- what an extension needs from the runtime (candidate CODAL table entries)
    'pin.digital': r'\b(getDigitalValue|setDigitalValue)\b',
    'pin.analog': r'\b(getAnalogValue|setAnalogValue|setAnalogPeriod(Us)?)\b',
    'pin.servo': r'\bsetServo(Value|Pulse)\b',
    'pin.pull': r'\bsetPull\b',
    'pin.pulse/edge events': r'\beventOn\b|MICROBIT_PIN_EVENT|DEVICE_PIN_EVENT|PIN_EVT',
    'pin.getPin/lookup': r'\bgetPin\b|\blookupPin\b|uBit\.io\.(pin|P\d+)',
    'pin.getPulseUs/pulseIn': r'pulseIn|getPulseUs|pulse_in',
    'time.us': r'system_timer_current_time_us|us_ticker_read|current_time_us|\bmicros\s*\(',
    'time.ms': r'system_timer_current_time\s*\(|uBit\.systemTime|\bmillis\s*\(|current_time_ms',
    'wait.busy_us': r'\bwait_us\b|target_wait_us|nrf_delay_us|sleep_us\b|wait_ns|\bdelayMicroseconds\b',
    'wait.fiber_sleep': r'fiber_sleep|uBit\.sleep|\bsleep_ms\b|basic::pause',
    'i2c': r'uBit\.i2c|MicroBitI2C|\bI2C\b|i2c\.(read|write)|pins::i2c',
    'spi': r'\bSPI\b|MicroBitSPI|NRF52SPI|spiWrite|pins::spi',
    'serial/uart': r'uBit\.serial|MicroBitSerial|NRF52Serial|\bSerial\b|serial::',
    'events.messageBus': r'messageBus|MicroBitEvent|registerWithDal|DEVICE_ID_|MICROBIT_ID_|Event\s*\(\s*\w+\s*,',
    'fibers': r'create_fiber|invoke\s*\(|fiber_wait_for_event|runInParallel|release_fiber|schedule\s*\(\)|fiber_',
    'pxt.runAction/callbacks': r'runAction\d|pxt::runAction|\bAction\b',
    'pxt.Buffer': r'\bBuffer\b|mkBuffer|BufferData',
    'pxt.String': r'\bString\b|mkString|ManagedString|String_',
    'pxt.numbers': r'\bTNumber\b|fromInt|toInt|fromDouble|toDouble|\bNumber\b|fromBool',
    'pxt.collections': r'RefCollection|\bArray_\b|RefMap',
    'pxt.image': r'\bImage\b|MicroBitImage|imageBytes|RefMImage',
    'display': r'uBit\.display|MicroBitDisplay|\bdisplay\.',
    'radio': r'uBit\.radio|MicroBitRadio|NRF_RADIO',
    'ble': r'\bBLE\b|ble_|MicroBitBLE|bleManager|BLEDevice|GattAttribute|MicroBitUARTService|uBit\.ble',
    'audio/sound': r'uBit\.audio|MixerChannel|SoundOutput|DataSource|DataSink|SoundEmojiSynthesizer|ManagedBuffer|pitch|Synthesizer',
    'microphone': r'\bmic\b|Microphone|LevelDetector|NRF52ADC|uBit\.audio\.levelSPL',
    'accel/compass': r'accelerometer|compass|MicroBitAccelerometer|MicroBitCompass',
    'thermometer': r'thermometer|NRF_TEMP',
    'storage/flash': r'MicroBitStorage|MicroBitFlash|NRF_NVMC|nvmc|KeyValueStorage|uBit\.storage',
    'power/sleep': r'uBit\.power|deepSleep|NRF_POWER|powerOff|__WFI|__WFE',
    'interrupts/irq': r'IRQHandler|NVIC_|IRQn|__disable_irq|__enable_irq|target_disable_irq|InterruptIn|attachInterrupt',
    'direct nRF registers': r'NRF_(P0|P1|GPIO|GPIOTE|TIMER\d|PWM\d|SPIM?\d|TWIM?\d|UARTE?\d?|SAADC|ADC|RTC\d|PPI|CLOCK|I2S|PDM|QDEC|RNG|EGU\d)\b|nrf_gpio_|0x5000[0-9A-Fa-f]{4}',
    'mbed APIs': r'\bmbed\.h\b|DigitalOut|DigitalIn|PwmOut|AnalogIn|\bTicker\b|\bTimeout\b|\bTimer\s+\w+;|us_ticker',
    'heap: new/malloc': r'\bnew\s+\w|\bmalloc\s*\(|\bcalloc\s*\(|\bfree\s*\(|\bdelete\s+',
    'C++ std/templates': r'std::|#include\s*<(vector|map|string|algorithm|functional|memory)>|template\s*<',
    'float/double/math': r'\bfloat\b|\bdouble\b|#include\s*[<"]math\.h|\b(sqrtf?|sinf?|cosf?|powf?|atan2f?|expf?|logf?)\s*\(',
    'inline asm': r'\basm\s*\(|__asm',
    'V1/V2 #if MICROBIT_CODAL': r'MICROBIT_CODAL|CODAL_|#if.*NRF52|MICROBIT_V2|PXT_CODAL',
    'static globals with ctors': r'^\s*(static\s+)?(MicroBit\w+|[A-Z]\w+)\s+\w+\s*\([^;)]*\)\s*;',
}
FRE = {k: re.compile(v, re.M) for k, v in F.items()}

INCLUDE = re.compile(r'#\s*include\s*[<"]([^>"]+)[>"]')
UBIT = re.compile(r'uBit\s*\.\s*(\w+)(?:\s*\.\s*(\w+))?')
SHIM = re.compile(r'//%[^\n]*\bshim=([\w:]+)')
TSCALL = re.compile(r'\b(pins|control|basic|serial|input|led|radio|bluetooth|music|images|game|Buffer|Math|DigitalPin|AnalogPin|NumberFormat)\.(\w+)')
COMMENTS = re.compile(r'//[^\n]*|/\*.*?\*/', re.S)
LIB_HINTS = re.compile(r'(Adafruit|Arduino|Bosch|Sensirion|Sparkfun|SparkFun|u8g2|U8g2|IRremote|FastLED|Copyright|LICENSE|license|Licensed|MIT License|BSD|Apache|GPL|STMicroelectronics|InvenSense|ams AG|Maxim|Semtech|Texas Instruments|Espressif|ARM Limited|Nordic Semiconductor)')


def strip(s):
    return COMMENTS.sub('', s)


def norm_hash(texts):
    h = hashlib.sha1()
    for t in sorted(re.sub(r'\s+', '', strip(x)) for x in texts):
        h.update(t.encode('utf-8', 'replace'))
    return h.hexdigest()[:12]


rows = []
for d in sorted(os.listdir(SRC)):
    base = os.path.join(SRC, d)
    try:
        pj = json.load(open(os.path.join(base, 'pxt.json')))
    except Exception:
        continue
    files = pj.get('files', [])
    nat = [f for f in files if f.lower().endswith(NATIVE)]
    if not nat:
        continue
    deps = pj.get('dependencies', {}) or {}
    targets = pj.get('supportedTargets') or [pj.get('targetVersions', {}).get('targetId')] if (pj.get('supportedTargets') or pj.get('targetVersions')) else []
    texts, missing, loc = {}, [], 0
    for f in nat:
        p = os.path.join(base, f)
        if not os.path.exists(p):
            missing.append(f)
            continue
        t = open(p, encoding='utf-8', errors='replace').read()
        texts[f] = t
        loc += t.count('\n')
    allsrc = '\n'.join(texts.values())
    code = strip(allsrc)
    feats = sorted(k for k, rx in FRE.items() if rx.search(code))
    incs = sorted(set(INCLUDE.findall(allsrc)))
    ubit = collections.Counter('.'.join(x for x in m if x) for m in UBIT.findall(code))
    libs = sorted(set(m for m in LIB_HINTS.findall(allsrc)))
    ts = ''
    for f in files:
        if f.endswith('.ts') and not f.startswith('test') and os.path.exists(os.path.join(base, f)):
            ts += open(os.path.join(base, f), encoding='utf-8', errors='replace').read() + '\n'
    shims = sorted(set(SHIM.findall(ts)))
    tscalls = collections.Counter('.'.join(m) for m in TSCALL.findall(ts))
    rows.append({
        'dir': d,
        'repo': approved.get(d) or d.replace('_', '/', 1),
        'approved': d in approved,
        'name': pj.get('name'),
        'description': pj.get('description', ''),
        'targets': [t for t in targets if t],
        'deps': sorted(deps),
        'native_files': sorted(texts),
        'missing_files': missing,
        'asm_files': sorted(f for f in texts if f.lower().endswith(('.s', '.asm'))),
        'loc': loc,
        'hash': norm_hash(texts.values()),
        'features': feats,
        'includes': incs,
        'ubit': dict(ubit.most_common()),
        'third_party_hints': libs,
        'shims': shims,
        'bg_loop': 'control.inBackground' in ts or 'forever(' in ts,
        'ts_calls': dict(tscalls.most_common(40)),
    })

json.dump(rows, open(OUT, 'w'), indent=1)
print(len(rows), 'extensions with native files listed in pxt.json')
