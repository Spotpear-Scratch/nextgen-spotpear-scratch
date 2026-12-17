# SpotPear board firmware (WS7): lv_micropython overlay for the C3 MiniTV and the S3 AMOLED board.
#
# Everything is pinned. The work tree lives outside this directory (.tools/lv_micropython at the repository root,
# ignored by git) and the board directories in ./boards are symlinked into ports/esp32/boards.
#
#   make setup                     clone + pin lv_micropython, init submodules, build mpy-cross
#   make unix                      host interpreter used by `make test`
#   make test                      MicroPython test set in ./tests (+ upstream tests/basics)
#   make api-SPOTPEARC3            regenerate boards/<BOARD>/api.json + modules/spotpear_api.py (tools/gen_api.py)
#   make check-api                 committed api.json (in @spotpear/boards) == fresh generation, append-only vs baseline
#   make build-SPOTPEARC3          build one board (also build-SPOTPEARS3AMOLED143, build-SPOTPEARS3LCD128BOX); regenerates the API table first
#   make deploy-<BOARD> PORT=...   esptool flash through idf.py
#   make monitor-<BOARD> PORT=...
#   make serial-ready PORT=...      put the port back in the state the browser can read (after esptool)
#   make stage-<BOARD>             copy images + firmware.json + api.json into the board's folder in @spotpear/boards,
#                                  then rebuild that package (its dist/ is what the editor bundles) and restart the dev server
#   make clean

.SUFFIXES:
SHELL := /bin/bash
.ONESHELL:
.SHELLFLAGS := -ec

ROOT  := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
REPO  := $(abspath $(ROOT)/..)
TOOLS := $(REPO)/.tools
LVMP  := $(TOOLS)/lv_micropython

# ---- pins -----------------------------------------------------------------------------------
LV_MICROPYTHON_REPO ?= https://github.com/lvgl/lv_micropython.git
# (Comments on lines of their own: make keeps the spaces before a trailing comment in the value.)
# MicroPython v1.24.1 + LVGL binding
LV_MICROPYTHON_SHA  ?= acfeb7b7ead9eedc636d2d82c8a8d9908ea5ffac
# user_modules/lv_binding_micropython, LVGL 9.3.0
LV_BINDING_SHA      ?= f33add088fb69b41fd01f0a9e5f3424005bf04f2
ESP_IDF_TAG         ?= v5.2.2
IDF_PATH            ?= $(abspath $(REPO)/../Web-Polyfill-Serial/upLGVL/esp-idf)
IDF_PYTHON_ENV_PATH ?= $(HOME)/.espressif/python_env/idf5.2_py3.13_env
# CMake from the ESP-IDF tools install; put first on PATH (a stray ~/.local/bin/cmake shim broke idf.py).
CMAKE_BIN           ?= $(HOME)/.espressif/tools/cmake/3.30.2/bin

# Submodules needed by the esp32 and unix ports and by the frozen manifests.
LVMP_SUBMODULES := user_modules/lv_binding_micropython lib/micropython-lib lib/berkeley-db-1.xx \
                   lib/tinyusb lib/mbedtls lib/axtls lib/libffi lib/lwip

# GCC 15+ promotes -Wunterminated-string-initialization to an error under MicroPython's -Werror.
HOST_CFLAGS_EXTRA ?= -Wno-unterminated-string-initialization
JOBS ?= $(shell nproc 2>/dev/null || echo 4)
PORT ?= /dev/ttyACM0

# Version string baked into MICROPY_HW_BOARD_NAME ("... (version <sha>)"); the GUI compares it with
# firmware.json. Taken from this repository's git HEAD, not from a tracked file.
VERSION ?= $(shell git -C $(REPO) rev-parse --short=10 HEAD 2>/dev/null || echo unversioned)

# Where `make stage-<BOARD>` copies images to: the board folder in @spotpear/boards (the GUI serves
# boards/ as static/boards/ and the manifest points at firmware/*.bin).
BOARDS_DIR := $(REPO)/openblocks/packages/spotpear-boards/boards
STAGE_SUBDIR_SPOTPEARC3          := spotpear-c3-minitv-144
STAGE_SUBDIR_SPOTPEARS3AMOLED143 := spotpear-s3-amoled-143
STAGE_SUBDIR_SPOTPEARS3LCD128BOX := spotpear-s3-lcd-128-box

BOARDS := $(notdir $(wildcard $(ROOT)/boards/*))
MPY_CROSS := $(LVMP)/mpy-cross/build/mpy-cross
UNIX_MPY  := $(LVMP)/ports/unix/build-standard/micropython

# Shell fragment that activates ESP-IDF for the esp32 targets.
define IDF_ENV
export IDF_PATH=$(IDF_PATH); export IDF_PYTHON_ENV_PATH=$(IDF_PYTHON_ENV_PATH); \
. $(IDF_PATH)/export.sh >/dev/null 2>&1 && export PATH=$(CMAKE_BIN):$$PATH || { echo "ESP-IDF export failed (run: IDF_PYTHON_ENV_PATH=$(IDF_PYTHON_ENV_PATH) $(IDF_PATH)/install.sh esp32c3,esp32s3)"; exit 1; }
endef

# Note: the build-%/deploy-%/stage-% pattern rules must NOT be listed in .PHONY (make skips the
# implicit-rule search for phony targets); their targets never exist as files anyway.
.PHONY: stage-microbit release-microbit help setup pin check-idf link-boards mpy-cross unix api check-api test test-tools test-basics clean mrproper

help:
	@sed -n '2,17p' $(ROOT)/Makefile

# ---- work tree -------------------------------------------------------------------------------
setup: pin link-boards mpy-cross

pin: $(LVMP)/.spotpear-pinned

$(LVMP)/.spotpear-pinned:
	set -e
	if [ ! -d $(LVMP)/.git ]; then git clone $(LV_MICROPYTHON_REPO) $(LVMP); fi
	cd $(LVMP)
	git fetch -q origin || true
	git checkout -q $(LV_MICROPYTHON_SHA)
	git submodule update --init $(LVMP_SUBMODULES)
	(cd user_modules/lv_binding_micropython && git checkout -q $(LV_BINDING_SHA) && git submodule update --init lvgl pycparser)
	test "$$(git rev-parse HEAD)" = "$(LV_MICROPYTHON_SHA)"
	test "$$(git -C user_modules/lv_binding_micropython rev-parse HEAD)" = "$(LV_BINDING_SHA)"
	echo "$(LV_MICROPYTHON_SHA) $(LV_BINDING_SHA)" > $@

check-idf:
	@tag=$$(git -C $(IDF_PATH) describe --tags --exact-match 2>/dev/null || echo none); \
	if [ "$$tag" != "$(ESP_IDF_TAG)" ]; then echo "IDF_PATH=$(IDF_PATH) is at '$$tag', expected $(ESP_IDF_TAG)"; exit 1; fi

# ---- patches to the pinned tree (board-firmware/patches/*.patch, applied once, idempotent) -------
PATCHES := $(wildcard $(ROOT)/patches/*.patch)

patch: pin $(LVMP)/.spotpear-patched

$(LVMP)/.spotpear-patched: $(PATCHES)
	set -e
	cd $(LVMP)
	for p in $(PATCHES); do git apply --check -R $$p >/dev/null 2>&1 || git apply $$p; done
	echo "$(PATCHES)" > $@

link-boards: pin patch
	@for b in $(BOARDS); do ln -sfn $(ROOT)/boards/$$b $(LVMP)/ports/esp32/boards/$$b; done

mpy-cross: $(MPY_CROSS)
$(MPY_CROSS): pin
	$(MAKE) -C $(LVMP)/mpy-cross -j$(JOBS) CFLAGS_EXTRA="$(HOST_CFLAGS_EXTRA)"

unix: $(UNIX_MPY)
$(UNIX_MPY): pin
	$(MAKE) -C $(LVMP)/ports/unix submodules
	$(MAKE) -C $(LVMP)/ports/unix -j$(JOBS) CFLAGS_EXTRA="$(HOST_CFLAGS_EXTRA)"

# ---- boards ----------------------------------------------------------------------------------
# Version header (untracked) consumed by mpconfigboard.h; only rewritten when it changes so ninja
# does not rebuild everything on every invocation.
version-%:
	@f=$(ROOT)/boards/$*/spotpear_version.h; \
	new='#define SPOTPEAR_FW_VERSION "$(VERSION)"'; \
	if [ ! -f $$f ] || [ "$$(cat $$f)" != "$$new" ]; then echo "$$new" > $$f; echo "version $(VERSION) -> $$f"; fi

submodules-%: check-idf link-boards
	$(IDF_ENV); $(MAKE) -C $(LVMP)/ports/esp32 BOARD=$* submodules

build-%: check-idf link-boards mpy-cross version-% api-%
	$(IDF_ENV); $(MAKE) -C $(LVMP)/ports/esp32 BOARD=$* PORT=$(PORT)

deploy-%: check-idf link-boards
	$(IDF_ENV); $(MAKE) -C $(LVMP)/ports/esp32 BOARD=$* PORT=$(PORT) deploy
	@$(MAKE) --no-print-directory serial-ready

monitor-%: check-idf link-boards
	$(IDF_ENV); $(MAKE) -C $(LVMP)/ports/esp32 BOARD=$* PORT=$(PORT) monitor
	@$(MAKE) --no-print-directory serial-ready

erase-%: check-idf link-boards
	$(IDF_ENV); $(MAKE) -C $(LVMP)/ports/esp32 BOARD=$* PORT=$(PORT) erase
	@$(MAKE) --no-print-directory serial-ready

# esptool (and anything else built on pyserial) leaves the tty with VMIN = 0, where a read with no
# data returns zero bytes instead of failing; Chromium reads that as "The device has been lost" and
# Web Serial refuses the board until it is physically replugged. tools/serial_ready.py puts VMIN
# back, which is all the browser needs (TODO 47, docs/design-board-recovery.md). Never fails
# a build: the port may simply not be there.
serial-ready:
	@python3 $(ROOT)/tools/serial_ready.py --port $(PORT) || true

# ---- API table (docs/design-packs-and-capabilities.md section 2) ------------------------------
# tools/gen_api.py walks boards/<BOARD>/modules with `ast` and writes boards/<BOARD>/api.json plus
# modules/spotpear_api.py (frozen; spotpear_board.api() returns it). Both are git-ignored; the
# committed baseline is the api.json that stage-<BOARD> puts next to the board manifest.
api-%:
	@python3 $(ROOT)/tools/gen_api.py $*

api: $(addprefix api-,$(BOARDS))

# Fails when a board's committed api.json differs from a fresh generation (rebuild + restage) or
# when the fresh API is not an append-only superset of it (tools/check_api_compat.py).
check-api:
	@fail=0
	$(foreach b,$(BOARDS),\
	  base=$(BOARDS_DIR)/$(STAGE_SUBDIR_$(b))/api.json; tmp=$$(mktemp); \
	  python3 $(ROOT)/tools/gen_api.py $(b) --out $$tmp --no-py >/dev/null; \
	  if [ ! -f $$base ]; then echo "check-api: $(b): no committed api.json at $$base (make build-$(b) && make stage-$(b))"; fail=1; \
	  else \
	    python3 $(ROOT)/tools/check_api_compat.py $$base $$tmp || fail=1; \
	    if diff -q $$base $$tmp >/dev/null; then echo "check-api: $(b): $$base matches a fresh generation"; \
	    else echo "check-api: $(b): $$base differs from a fresh generation (make build-$(b) && make stage-$(b))"; diff -u $$base $$tmp | head -40; fail=1; fi; \
	  fi; rm -f $$tmp;)
	exit $$fail

# Copy bootloader.bin, partition-table.bin, micropython.bin next to the GUI, write firmware.json,
# copy api.json and set firmware.version/apiVersion/images in the board manifest. Refuses to run
# unless the build products exist (i.e. the build succeeded); never deletes files: images of another
# version already staged are moved to $(ROOT)/.staged/<BOARD>/previous-<version>/ (git-ignored).
stage-%: api-%
	@b=$(LVMP)/ports/esp32/build-$*; \
	for f in $$b/bootloader/bootloader.bin $$b/partition_table/partition-table.bin $$b/micropython.bin $$b/flasher_args.json; do \
	  [ -f $$f ] || { echo "missing $$f: run make build-$* first"; exit 1; }; done; \
	sub=$(STAGE_SUBDIR_$*); [ -n "$$sub" ] || { echo "no STAGE_SUBDIR for $*"; exit 1; }; \
	shared=""; for m in $(BOARDS_DIR)/*/manifest.json; do \
	  grep -q "\.\./$$sub/firmware/" $$m && shared="$$shared --shared-by $$m"; done; \
	python3 $(ROOT)/tools/stage.py --board $* --build-dir $$b --dest $(BOARDS_DIR)/$$sub/firmware $$shared \
	  --url-prefix firmware --version $(VERSION) --manifest $(BOARDS_DIR)/$$sub/manifest.json \
	  --api $(ROOT)/boards/$*/api.json --api-dest $(BOARDS_DIR)/$$sub/api.json \
	  --previous-dir $(ROOT)/.staged/$*; \
	echo "staged $*: the editor bundles @spotpear/boards from its dist/, so now run"; \
	echo "  (cd $(REPO)/openblocks && npm --workspace @spotpear/boards run build)   # then restart the dev server and reload the tab"

# ---- releases (docs/design-repo-migration.md 4-5): the staged image as a GitHub release ---------------
# `make release-<BOARD>` checks the staged files against the manifest and publishes them, with SHA256SUMS and the
# licences of what the images contain, as release `firmware.release`; DRY_RUN=1 only checks and prints.
FIRMWARE_REPO ?= Spotpear-Scratch/nextgen-spotpear-scratch
LICENSES      := MicroPython=$(LVMP)/LICENSE LVGL=$(LVMP)/user_modules/lv_binding_micropython/lvgl/LICENCE.txt \
                 ESP-IDF=$(IDF_PATH)/LICENSE
# ---- the BBC micro:bit: the official MicroPython builds, not built here (docs/design-microbit.md) -----
# `make stage-microbit` downloads the files microbit/sources.json names, checks them against its sha256, makes
# the universal hex and writes them with a README (where each came from) into the board's firmware folder, then
# sets the manifest's `firmware`. `make release-microbit` publishes that folder; DRY_RUN=1 only checks and prints.
# MICROBIT_FROM=<dir> takes files that are already downloaded.
MICROBIT_DIR := $(BOARDS_DIR)/bbc-microbit
stage-microbit:
	@python3 $(ROOT)/tools/stage_microbit.py --sources $(ROOT)/microbit/sources.json --board-dir $(MICROBIT_DIR) \
	  $(if $(MICROBIT_FROM),--from-dir $(MICROBIT_FROM))
	echo "staged: now run (cd $(REPO)/openblocks && npm --workspace @spotpear/boards run build)"

release-microbit:
	@python3 $(ROOT)/tools/release.py --board-dir $(MICROBIT_DIR) --repo $(FIRMWARE_REPO) \
	  --work-dir $(ROOT)/.staged/release-microbit $(if $(DRY_RUN),--dry-run)

release-%:
	@sub=$(STAGE_SUBDIR_$*); [ -n "$$sub" ] || { echo "no STAGE_SUBDIR for $*"; exit 1; }; \
	python3 $(ROOT)/tools/release.py --board-dir $(BOARDS_DIR)/$$sub --repo $(FIRMWARE_REPO) --git-dir $(REPO) \
	  $(foreach l,$(LICENSES),--license $(l)) --work-dir $(ROOT)/.staged/release-$* $(if $(DRY_RUN),--dry-run)

# ---- tests -----------------------------------------------------------------------------------
# Board tests need the generated spotpear_api.py (spotpear_board.api()); the host-side tool tests
# (tools/tests, pytest) run with the project venv when it exists.
PYTEST ?= $(if $(wildcard $(TOOLS)/pyenv/bin/pytest),$(TOOLS)/pyenv/bin/pytest,python3 -m pytest)

test: unix api test-tools
	MICROPYTHON=$(UNIX_MPY) $(ROOT)/tests/run-tests.sh

test-tools:
	cd $(ROOT)/tools && $(PYTEST) -q tests

# Upstream sanity check of the host binary (same tree, same toolchain).
test-basics: unix
	cd $(LVMP)/tests && MICROPY_MICROPYTHON=$(UNIX_MPY) PYTHONWARNINGS=ignore python3 ./run-tests.py -d basics

# ---- cleaning --------------------------------------------------------------------------------
clean:
	-for b in $(BOARDS); do rm -rf $(LVMP)/ports/esp32/build-$$b; done
	-rm -rf $(LVMP)/ports/unix/build-standard $(LVMP)/mpy-cross/build
	-rm -f $(ROOT)/boards/*/spotpear_version.h $(ROOT)/boards/*/api.json $(ROOT)/boards/*/modules/spotpear_api.py
	-find $(ROOT)/tests -name '*.out' -delete

mrproper: clean
	rm -rf $(LVMP)
