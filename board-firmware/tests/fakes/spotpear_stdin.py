# Fake of cmodules/spotpear_stdin: the count of masked Ctrl-C bytes a test says are pending.
pending = 0
calls = 0


def pending_ctrl_c():
    global pending, calls
    calls += 1
    n = pending
    pending = 0
    return n


def available():
    return 0

current_interrupt_char = 3


def interrupt_char():
    return current_interrupt_char
