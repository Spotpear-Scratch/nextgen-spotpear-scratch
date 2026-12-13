<!-- The source of this page is docs/guide/Programming-in-Python.md in Spotpear-Scratch/nextgen-spotpear-scratch. -->
_[Edit this page](https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/edit/main/docs/guide/Programming-in-Python.md)_

# Programming in Python

The boards run MicroPython, so you can also program them by typing Python. The code panel of SpotPear Blocks
shows the Python your blocks make: a good way to learn what each block does.

## Connecting

Close SpotPear Blocks first (only one program can hold the board's port), then use any MicroPython tool:

- [Viper IDE](https://viper-ide.org/), in the browser: connect over USB and type.
- A serial terminal at **115200 baud, 8N1** (TeraTerm, PuTTY, `screen`, `minicom`, Thonny): press Enter for the
  `>>>` prompt.

## Running at start-up

The board runs `main.py` when it starts; **Upload** in SpotPear Blocks writes your program there. From Python you
can write it yourself (`open('main.py', 'w')`), or use your tool's file upload.

## The SpotPear functions

Everything the blocks use is in the `spotpear` module:

```python
from spotpear import *

def when_timer_ends(timer):
    print("Timer finished!")

set_timer(1, 1000, when_timer_ends)   # timer 1 (of 5) calls the function after 1000 ms
set_led(1)                            # the LED on
draw_circle(64, 64, 20, 0x00FF00)     # x, y, radius, colour 0xRRGGBB
```

`set_timer` also accepts `None` instead of a function. The full list of functions, with their arguments, is what
the board reports with:

```python
import spotpear_board
print(spotpear_board.api())   # the board's API as JSON text
```

and, in the editor's source, `openblocks/packages/spotpear-boards/boards/<board>/api.json`.
