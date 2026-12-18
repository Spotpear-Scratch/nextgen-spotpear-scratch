# board: SPOTPEARC3
# Colour order on the MiniTV: no green/blue exchange. LVGL byte-swaps every flush (LV_COLOR_16_SWAP) and
# the panel's MADCTL BGR bit does the rest (bgr=True in init_display), so block colours pass through.
import spotpear_draw as sd
print("shared default", sd.SWAP_GB, "green ->", hex(sd.to_rgb(0x00ff00)))
import spotpear as sp
print("after the C3 module", sd.SWAP_GB, "green ->", hex(sd.to_rgb(0x00ff00)), "blue ->", hex(sd.to_rgb(0x0000ff)), "yellow ->", hex(sp.rbg_to_rgb(0xffff00)))
sp.init_display()
c = sp._surface()
c.fill(0x00ff00)
print("canvas green pixel (RGB565 LE)", "%02x%02x" % (c.buf[0], c.buf[1]), "expected 07e0 ->", "%02x%02x" % (0xe0, 0x07))
