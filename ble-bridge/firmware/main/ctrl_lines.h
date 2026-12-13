/*
 * CTRL_LINES -> EN / BOOT / BREAK / POWER, NodeMCU auto-reset mapping (spec s2):
 *
 *   EN   low iff RTS && !DTR
 *   BOOT low iff DTR && !RTS
 *
 * EN and BOOT are open-drain; the target's pull-ups set the idle level.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

void ctrl_lines_init(void);

/* Applies a full CTRL_LINES byte (DTR, RTS, BREAK, POWER bits). Lines the
 * build does not have are stored but do not drive anything. */
void ctrl_lines_set(uint8_t bits);
uint8_t ctrl_lines_get(void);

/* On BLE disconnect: releases DTR, RTS and BREAK; POWER is kept. */
void ctrl_lines_release(void);

/* INFO feature bits contributed by this module (HAS_EN, HAS_BOOT, HAS_POWER, HAS_BREAK). */
uint16_t ctrl_lines_features(void);

bool ctrl_lines_target_powered(void);
