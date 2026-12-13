# board: SPOTPEARS3LCD128BOX
# Colour order on the BOX: no green/blue exchange (the panel's MADCTL BGR bit does the work);
# the shared drawing module keeps its MiniTV default until the board module turns it off.
import spotpear_draw as sd
print("shared default", sd.SWAP_GB, "green ->", hex(sd.to_rgb(0x00ff00)))
import spotpear as sp
print("after the BOX module", sd.SWAP_GB, "green ->", hex(sd.to_rgb(0x00ff00)), "blue ->", hex(sd.to_rgb(0x0000ff)), "yellow ->", hex(sp.rbg_to_rgb(0xffff00)))
sp.init_display()
c = sp._surface()
c.fill(0x00ff00)
print("canvas green pixel (RGB565 LE)", "%02x%02x" % (c.buf[0], c.buf[1]), "expected 07e0 ->", "%02x%02x" % (0xe0, 0x07))
