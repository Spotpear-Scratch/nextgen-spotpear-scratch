# Event hats that answer at once (TODOs 113, 122, 17)

**Status: proposed 2026-12-13, waiting for the user's approval. Nothing here is built yet.**

## What the bench showed

- **Buttons (TODO 113).** A "when button clicked" script waits for the main loop. The generator puts every hat's
  check into `repeat()`, which runs once per lap of the `while True` loop. In a loop that glides sprites or waits, a
  click takes effect up to a lap later (about 2 s in the BOX's sprites demo), and a second press within that lap
  is lost. The firmware saw every press (GPIO0 watch, 2026-12-13).
- **Gestures (TODO 122).** The CST816 reports a gesture for one reading only: a probe reading every 50 ms saw
  `down held 51 ms` and then `none`. The power demo looks once per 2 s lap and misses nearly every swipe. A probe
  on the touch interrupt saw every swipe, with the right direction (bench 2026-12-13: 3 each of up, down, left,
  right). The chip has no diagonals.
- **Touch hats (TODO 17).** "When touched" also runs from `repeat()` and fires on every lap while the finger is
  down, not once per touch.

## Proposed decisions

1. **Hats run from the firmware's callbacks, not from `repeat()`.** The generated program registers each hat's
   function at start-up (`set_button_callback(1, on_button_1)`, the same for touch and gestures). The firmware
   calls it through `micropython.schedule`, so it runs at the next bytecode boundary of the main program. That
   includes the middle of a `sleep()` or a glide, because MicroPython runs scheduled callbacks while it waits.
2. **A hat's script runs to the end before the main loop goes on.** Scratch runs scripts side by side;
   MicroPython has one thread for the program. While a hat's script runs, the main loop is paused. That's fine
   for short scripts (play a sound, change a costume). The generator gives a warning (the red ✗ on the block,
   with a reason) for a hat whose script contains `forever`, or a `repeat` without a wait, because such a script
   would stop the main loop for good.
3. **A press or gesture that arrives while its own hat's script is still running is remembered once.** The script
   runs again when it finishes. Further presses in that time are dropped, so a stuck button can't fill the
   schedule queue (the `RuntimeError: schedule queue full` of TODO 108 came from a queue like this).
4. **The driver remembers the last gesture until a block reads it.** The "gesture is …" boolean and the "gesture"
   reporter take the remembered gesture and clear it, as `get_button` already does with presses. A polled loop
   then sees every swipe once, however slow its laps are.
5. **"When touched" fires once per touch** (finger down), from the touch interrupt (TODO 17). The "touched?"
   boolean keeps reporting the live state.
6. **Blocks that read the button or the touch screen stay as they are** (`button pressed?`, `touch x`). Only the
   hats change.
7. **Nothing changes in saved projects.** The Python is generated at upload time, so old projects get the new
   behaviour the next time they're uploaded. The demos' committed `.py` files are regenerated, and the
   generator's golden tests show the change line by line.
8. **The same for every board that has the callbacks.** The C3 has `set_button_callback` with interrupts on both
   buttons; the S3 boards have the 10 ms button timer and the touch interrupt. Pin hats ("when pin … changes")
   stay polled for now and are a later step.

## Tests

- Generator: golden tests for a button hat, a touch hat and a gesture hat (registration at start-up, nothing
  in `repeat()`), and for the warning on a hat that contains `forever`.
- Firmware (unix port with the fakes): a click while the main program sleeps runs the hat at once; a second click
  during the hat's script runs it once more; a third is dropped; the gesture latch returns a swipe once, then
  `none`.
- Bench (BOX): in the sprites demo, a click changes the costume at once while the ball glides; in the power demo,
  a swipe down resets the board.
