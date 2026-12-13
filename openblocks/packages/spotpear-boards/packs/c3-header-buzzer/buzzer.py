# A passive piezo buzzer on a header pin (pack c3-header-buzzer): square waves from machine.PWM.
# Pins are the header's logical ids or silk names (spotpear.pin_gpio). Uploaded to /lib/buzzer.py.
import machine
import time
from spotpear import pin_gpio

NOTES = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}
_pwm = {}


def _gpio(pin):
    return pin_gpio(pin)


def note_frequency(note):
    """Frequency in Hz of a note name like C4, F#5, Bb3 (A4 = 440 Hz); 0 for a rest ('R' or '-')."""
    note = str(note).strip().upper().replace("♯", "#")
    if note in ("", "R", "-", "REST"):
        return 0
    name = note[0]
    rest = note[1:]
    if rest.startswith("#"):
        name += "#"
        rest = rest[1:]
    elif rest.startswith("B") and len(rest) > 1:
        name = "C" if name == "C" else chr(ord(name) - 1)
        if name in ("E", "B"):
            pass
        else:
            name += "#"
        rest = rest[1:]
    octave = int(rest) if rest else 4
    semitone = NOTES[name] + (octave - 4) * 12 - 9
    return int(round(440.0 * (2 ** (semitone / 12.0))))


def buzz_start(pin, freq):
    gpio = _gpio(pin)
    freq = int(freq)
    p = _pwm.get(gpio)
    if freq <= 0:
        buzz_stop(pin)
        return
    if p is None:
        p = machine.PWM(machine.Pin(gpio), freq=freq, duty_u16=32768)
        _pwm[gpio] = p
    else:
        p.freq(freq)
        p.duty_u16(32768)


def buzz_stop(pin):
    p = _pwm.pop(_gpio(pin), None)
    if p is not None:
        p.deinit()


def buzz_tone(pin, freq, ms):
    """Play a frequency for ms milliseconds, then stop."""
    buzz_start(pin, freq)
    time.sleep_ms(int(ms))
    buzz_stop(pin)


def buzz_note(pin, note, ms):
    """Play a note name (C4, F#5, ...) for ms milliseconds."""
    buzz_tone(pin, note_frequency(note), ms)


def buzz_melody(pin, melody, bpm=120):
    """Play 'C4:4 E4:4 G4:2 R:4' (note:beats, R = rest) at bpm beats per minute."""
    beat_ms = 60000 // int(bpm)
    for token in str(melody).split():
        if ":" in token:
            note, beats = token.split(":", 1)
        else:
            note, beats = token, "1"
        ms = int(beat_ms * float(beats))
        freq = note_frequency(note)
        if freq:
            buzz_start(pin, freq)
            time.sleep_ms(ms - ms // 10)
            buzz_stop(pin)
            time.sleep_ms(ms // 10)
        else:
            time.sleep_ms(ms)
