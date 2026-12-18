# SpotPear board firmware (WS7): upstream MicroPython + the LVGL binding (a user C module) for the C3 MiniTV,
# the S3 AMOLED and the S3 LCD BOX, and the S3 AI Dog (work in progress: built, never staged or released).
#
# Everything is pinned. The work tree lives outside this directory (.tools/micropython at the repository root,
# ignored by git; the binding is cloned into its user_modules/lv_binding_micropython) and the board directories
# in ./boards are symlinked into ports/esp32/boards.
#
#   make setup                     clone + pin MicroPython and the LVGL binding, apply patches/, build mpy-cross
#   make unix                      host interpreter used by `make test` (needs only MicroPython: make pin-micropython)
#   make test                      MicroPython test set in ./tests (+ upstream tests/basics) and tools/tests
#   make api-SPOTPEARC3            regenerate boards/<BOARD>/api.json + modules/spotpear_api.py (tools/gen_api.py)
#   make check-api                 committed api.json (in @spotpear/boards) == fresh generation, append-only vs baseline
#   make build-SPOTPEARC3          build one board (also build-SPOTPEARS3AMOLED143, build-SPOTPEARS3LCD128BOX); regenerates the API table first
#   make deploy-<BOARD> PORT=...   esptool flash through idf.py
#   make monitor-<BOARD> PORT=...
#   make serial-ready PORT=...      put the port back in the state the browser can read (after esptool)
#   make headers-<BOARD>           the header bundle the editor compiles MakeCode extension C++ for the board against
#   make stage-<BOARD>             copy images + header bundle + firmware.json + api.json into the board's folder in @spotpear/boards,
#                                  then rebuild that package (its dist/ is what the editor bundles) and restart the dev server
#   make clean

.SUFFIXES:
SHELL := /bin/bash
.ONESHELL:
.SHELLFLAGS := -ec

ROOT  := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
REPO  := $(abspath $(ROOT)/..)
TOOLS := $(REPO)/.tools
MPDIR := $(TOOLS)/micropython
LVB   := $(MPDIR)/user_modules/lv_binding_micropython

# ---- pins -----------------------------------------------------------------------------------
# (Comments on lines of their own: make keeps the spaces before a trailing comment in the value.)
MICROPYTHON_REPO    ?= https://github.com/micropython/micropython.git
# MicroPython master, the 1.30 preview (v1.30.0-preview-503-g483a622c4): a pinned commit of MICROPYTHON_BRANCH, not a
# release. MICROPYTHON_TAG names the release tag when the pin is one (`make pin` then also checks that HEAD is
# exactly at it, and fetches the tag); empty for a commit of a branch, fetched by its SHA.
MICROPYTHON_TAG     ?=
MICROPYTHON_BRANCH  ?= master
MICROPYTHON_SHA     ?= 483a622c44df09ef52c32381fddf0a32d605b9fd
# The LVGL binding's master (2026-09-06), still LVGL 9.3.0: the same machine code as f33add0, the commit lv_micropython
# 1.24.1 carried (README.md, "Pinned versions")
LV_BINDING_REPO     ?= https://github.com/lvgl/lv_binding_micropython.git
LV_BINDING_SHA      ?= 032dda4b7e8419702a4b9c4c8748a4d85d51be61
# ESP-IDF 6.1.1 with Espressif's GCC esp-15.2.0. Each IDF version lives in a folder of its own with its own tools:
# ESP_IDF_ROOT/esp-idf (the clone) and ESP_IDF_ROOT/tools (IDF_TOOLS_PATH: the compilers and the Python env),
# so its install.sh never touches another version's ~/.espressif (README.md, "ESP-IDF"). Override IDF_PATH,
# IDF_TOOLS_PATH, IDF_PYTHON_ENV_PATH and CMAKE_BIN for an IDF installed elsewhere.
ESP_IDF_TAG         ?= v6.1.1
ESP_IDF_ROOT        ?= $(HOME)/TOOLS/esp/$(ESP_IDF_TAG)
IDF_PATH            ?= $(ESP_IDF_ROOT)/esp-idf
IDF_TOOLS_PATH      ?= $(ESP_IDF_ROOT)/tools
# The Python env install.sh made in IDF_TOOLS_PATH (idf6.1_py3.<n>_env: named after the host's Python).
IDF_PYTHON_ENV_PATH ?= $(firstword $(wildcard $(IDF_TOOLS_PATH)/python_env/idf*_env) $(IDF_TOOLS_PATH)/python_env/idf6.1_py3.14_env)
# CMake, put first on PATH (a stray ~/.local/bin/cmake shim broke idf.py): IDF 6.1's install.sh installs none by
# default (`idf_tools.py install cmake` does, into IDF_TOOLS_PATH); else the one an IDF 5.5 install left in ~/.espressif.
CMAKE_BIN           ?= $(firstword $(wildcard $(IDF_TOOLS_PATH)/tools/cmake/*/bin) $(wildcard $(HOME)/.espressif/tools/cmake/*/bin))

# Submodules needed by the esp32 and unix ports and by the frozen manifests.
MP_SUBMODULES := lib/micropython-lib lib/berkeley-db-1.xx lib/tinyusb lib/mbedtls lib/axtls lib/libffi lib/lwip

# GCC 15+ promotes -Wunterminated-string-initialization to an error under MicroPython's -Werror.
HOST_CFLAGS_EXTRA ?= -Wno-unterminated-string-initialization
# Other heavy builds share this machine: at most 6 compile jobs unless JOBS says otherwise.
JOBS ?= $(shell n=$$(nproc 2>/dev/null || echo 4); [ $$n -gt 6 ] && n=6; echo $$n)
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
STAGE_SUBDIR_SPOTPEARS3AIDOG     := spotpear-s3-ai-dog

# Work-in-progress boards (the editor's manifest says "status": "wip"): written before the hardware was at hand, so
# they build, test and check their API like the others, but stage-<BOARD> and release-<BOARD> refuse them: staging
# would give the editor's manifest a firmware block, and the editor would then offer an image nobody has run on the
# board. ALLOW_WIP=1 stages or releases one anyway, once it has been tried on the real hardware.
WIP_BOARDS := SPOTPEARS3AIDOG

BOARDS := $(notdir $(wildcard $(ROOT)/boards/*))
MPY_CROSS := $(MPDIR)/mpy-cross/build/mpy-cross
UNIX_MPY  := $(MPDIR)/ports/unix/build-standard/micropython

# Shell fragment that activates ESP-IDF for the esp32 targets. idf.py runs ninja with one job per core and has
# no option for fewer, so tools/ninja-jobs/ninja (first on PATH) passes -j $(JOBS) to the real one.
define IDF_ENV
export IDF_PATH=$(IDF_PATH) IDF_TOOLS_PATH=$(IDF_TOOLS_PATH) IDF_PYTHON_ENV_PATH=$(IDF_PYTHON_ENV_PATH); \
. $(IDF_PATH)/export.sh >/dev/null 2>&1 && export PATH=$(if $(CMAKE_BIN),$(CMAKE_BIN):)$$PATH || { echo "ESP-IDF export failed (IDF_PATH=$(IDF_PATH), IDF_TOOLS_PATH=$(IDF_TOOLS_PATH): README.md, \"ESP-IDF\", says how to install it)"; exit 1; }; \
export NINJA_JOBS=$(JOBS) PATH=$(ROOT)/tools/ninja-jobs:$$PATH
endef

# Note: the build-%/deploy-%/stage-% pattern rules must NOT be listed in .PHONY (make skips the
# implicit-rule search for phony targets); their targets never exist as files anyway.
.PHONY: stage-microbit release-microbit help setup pin pin-micropython pxt-headers check-idf link-boards mpy-cross unix api check-api test test-board test-tools test-basics clean mrproper

help:
	@sed -n '1,20p' $(ROOT)/Makefile

# ---- work tree -------------------------------------------------------------------------------
setup: pin link-boards mpy-cross

pin: $(MPDIR)/.spotpear-pinned

# MicroPython alone, without its submodules or the LVGL binding: all the host interpreter (make unix, make test)
# needs; the unix port fetches its own submodules. MP_CLONE_FLAGS is for CI (a shallow clone of the tag or branch).
MP_CLONE_FLAGS ?=
# A tag pin fetches the tag (so that `git describe`, the version the firmware prints, names it); a branch pin fetches
# the commit itself (GitHub serves any commit of the repository by its SHA), one commit deep in a shallow clone.
MP_FETCH_REF  = $(if $(MICROPYTHON_TAG),tag $(MICROPYTHON_TAG),$(MICROPYTHON_SHA))
# HEAD is the pinned commit, and exactly at the tag when there is one.
MP_PIN_CHECK  = test "$$(git rev-parse HEAD)" = "$(MICROPYTHON_SHA)" $(if $(MICROPYTHON_TAG),&& test "$$(git describe --tags --exact-match)" = "$(MICROPYTHON_TAG)")
pin-micropython: $(MPDIR)/.spotpear-pinned-mp

$(MPDIR)/.spotpear-pinned-mp:
	set -e
	if [ ! -d $(MPDIR)/.git ]; then git clone $(MP_CLONE_FLAGS) $(MICROPYTHON_REPO) $(MPDIR); fi
	cd $(MPDIR)
	depth=; [ "$$(git rev-parse --is-shallow-repository)" = true ] && depth="--depth 1"
	git rev-parse -q --verify $(MICROPYTHON_SHA)^{commit} >/dev/null || git fetch -q $$depth origin $(MP_FETCH_REF)
	git checkout -q $(MICROPYTHON_SHA)
	$(MP_PIN_CHECK)
	echo "$(MICROPYTHON_SHA)" > $@

$(MPDIR)/.spotpear-pinned: $(MPDIR)/.spotpear-pinned-mp
	set -e
	cd $(MPDIR)
	git submodule update --init $(MP_SUBMODULES)
	if [ ! -d $(LVB)/.git ]; then mkdir -p user_modules; git clone $(LV_BINDING_REPO) $(LVB); fi
	(cd $(LVB) && { git rev-parse -q --verify $(LV_BINDING_SHA)^{commit} >/dev/null || git fetch -q origin; } \
	  && git checkout -q $(LV_BINDING_SHA) && git submodule update --init lvgl pycparser)
	$(MP_PIN_CHECK)
	test "$$(git -C $(LVB) rev-parse HEAD)" = "$(LV_BINDING_SHA)"
	echo "$(MICROPYTHON_SHA) $(LV_BINDING_SHA)" > $@

check-idf:
	@tag=$$(git -C $(IDF_PATH) describe --tags --exact-match 2>/dev/null || echo none); \
	if [ "$$tag" != "$(ESP_IDF_TAG)" ]; then echo "IDF_PATH=$(IDF_PATH) is at '$$tag', expected $(ESP_IDF_TAG)"; exit 1; fi

# ---- patches to the pinned trees, applied once, idempotent -----------------------------------------
# patches/*.patch apply to the MicroPython tree, patches/lv_binding/*.patch to the LVGL binding. Each patch is
# skipped when `git apply --check -R` says it is already in. README.md "Patches" says why each one exists.
PATCHES    := $(sort $(wildcard $(ROOT)/patches/*.patch))
LV_PATCHES := $(sort $(wildcard $(ROOT)/patches/lv_binding/*.patch))

patch: pin $(MPDIR)/.spotpear-patched

$(MPDIR)/.spotpear-patched: $(PATCHES) $(LV_PATCHES)
	set -e
	for p in $(PATCHES); do git -C $(MPDIR) apply --check -R $$p >/dev/null 2>&1 || git -C $(MPDIR) apply $$p; done
	for p in $(LV_PATCHES); do git -C $(LVB) apply --check -R $$p >/dev/null 2>&1 || git -C $(LVB) apply $$p; done
	echo "$(notdir $(PATCHES)) $(notdir $(LV_PATCHES))" > $@

# MakeCode's runtime headers for cmodules/spotpear_codal (pxt_esp.cpp is compiled against MakeCode's own pxt.h):
# downloaded at the pinned commits tools/makecode-import/firmware/build.sh uses for the micro:bit, and checked.
# <repository> <commit> <path> <sha256>
PXT_HEADERS := \
  microsoft/pxt-microbit:1e04a22743fb5e482cc47cc121781e7d3b6d994b:libs/core/pxt.h:361bf60095b9b2154a5f03638e39c3e64a7d56646a2e3215d2d83d57286ebd16 \
  microsoft/pxt-microbit:1e04a22743fb5e482cc47cc121781e7d3b6d994b:libs/core/pxtcore.h:0865bc0c9bb0481d2008540f2f22b686662cc537adb46cfcd2c5a42d3ded6356 \
  microsoft/pxt-common-packages:f5af667c23fdee5609b69d9b0a9c71b64d6b1af1:libs/base/pxtbase.h:87c459c4d8fefa5bd851f862be8e83659185825c41448155caed34a22fe0bd17 \
  microsoft/pxt-common-packages:f5af667c23fdee5609b69d9b0a9c71b64d6b1af1:libs/base/configkeys.h:7b556782ef97067a28c6d741059647b30c304d8ae90ade956bf620bb7395ec02
pxt-headers:
	@mkdir -p $(TOOLS)/pxt-headers
	for h in $(PXT_HEADERS); do \
	  IFS=: read -r repo commit path sum <<< "$$h"; f=$(TOOLS)/pxt-headers/$$(basename $$path); \
	  if ! echo "$$sum  $$f" | sha256sum -c - >/dev/null 2>&1; then \
	    curl -sSfL -o $$f.tmp https://raw.githubusercontent.com/$$repo/$$commit/$$path; \
	    echo "$$sum  $$f.tmp" | sha256sum -c - >/dev/null || { echo "$$f: checksum mismatch"; exit 1; }; \
	    mv $$f.tmp $$f; fi; done
	echo "// pxtconfig.h: generated by MakeCode from an extension's settings; empty here." > $(TOOLS)/pxt-headers/pxtconfig.h

link-boards: pin patch pxt-headers
	@for b in $(BOARDS); do ln -sfn $(ROOT)/boards/$$b $(MPDIR)/ports/esp32/boards/$$b; done

mpy-cross: $(MPY_CROSS)
$(MPY_CROSS): pin
	$(MAKE) -C $(MPDIR)/mpy-cross -j$(JOBS) CFLAGS_EXTRA="$(HOST_CFLAGS_EXTRA)"

unix: $(UNIX_MPY)
$(UNIX_MPY): pin-micropython
	$(MAKE) -C $(MPDIR)/ports/unix submodules
	$(MAKE) -C $(MPDIR)/ports/unix -j$(JOBS) CFLAGS_EXTRA="$(HOST_CFLAGS_EXTRA)"

# ---- boards ----------------------------------------------------------------------------------
# Version header (untracked) consumed by mpconfigboard.h; only rewritten when it changes so ninja
# does not rebuild everything on every invocation.
version-%:
	@f=$(ROOT)/boards/$*/spotpear_version.h; \
	new='#define SPOTPEAR_FW_VERSION "$(VERSION)"'; \
	if [ ! -f $$f ] || [ "$$(cat $$f)" != "$$new" ]; then echo "$$new" > $$f; echo "version $(VERSION) -> $$f"; fi

submodules-%: check-idf link-boards
	$(IDF_ENV); $(MAKE) -C $(MPDIR)/ports/esp32 BOARD=$* submodules

build-%: check-idf link-boards mpy-cross version-% api-%
	$(IDF_ENV); $(MAKE) -C $(MPDIR)/ports/esp32 BOARD=$* PORT=$(PORT)

deploy-%: check-idf link-boards
	$(IDF_ENV); $(MAKE) -C $(MPDIR)/ports/esp32 BOARD=$* PORT=$(PORT) deploy
	@$(MAKE) --no-print-directory serial-ready

monitor-%: check-idf link-boards
	$(IDF_ENV); $(MAKE) -C $(MPDIR)/ports/esp32 BOARD=$* PORT=$(PORT) monitor
	@$(MAKE) --no-print-directory serial-ready

erase-%: check-idf link-boards
	$(IDF_ENV); $(MAKE) -C $(MPDIR)/ports/esp32 BOARD=$* PORT=$(PORT) erase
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

# ---- header bundles (README.MakeCode.md 5.10): what the editor compiles MakeCode extension C++ for a board against --
# `make headers-<BOARD>` runs @spotpear/native-build's make-esp.ts in table mode on this tree (the firmware's py/
# headers, cmodules/spotpear_codal, the compat/ layer shared with the micro:bit, MakeCode's pxt.h, the ESP-IDF GCC's
# newlib and libstdc++ headers, clang's own and the chip's compiler-rt builtins) and writes build-<BOARD>/spotpear-<chip>-abi<n>.headers.tar.gz (tar entries of
# mtime 0, gzip header without a time: the bundle carries no clock time) and the firmware description next to it,
# which must equal the one committed in @spotpear/native-build/firmware (the editor's copy). stage-<BOARD> puts the
# bundle next to the images, where the editor looks for it, and release-<BOARD> publishes it with them.
# The C3 is RISC-V (rv32imc), the S3 boards Xtensa (xtensawin).
NATIVE_BUILD     := $(REPO)/openblocks/packages/spotpear-native-build
NODE             ?= node
# The ESP-IDF's GCC (IDF 6.1.1: esp-15.2.0), in IDF_TOOLS_PATH.
ESP_GCC_VERSION  ?= esp-15.2.0_20251204
# clang.wasm's resource headers per back end (tools/makecode-import/clang-wasm/build.sh <dir> <jobs> riscv|xtensa)
# and the compiler-rt builtins per arch (scripts/make-builtins.ts), from the machine that builds the toolchain.
CLANG_HEADERS_riscv  ?= $(HOME)/.cache/spotpear/clang-wasm-riscv/out/clang-resource-headers
CLANG_HEADERS_xtensa ?= $(HOME)/.cache/spotpear/clang-wasm-xtensa/out/clang-resource-headers
BUILTINS_DIR     ?= $(HOME)/.cache/spotpear/chips/libs
ESP_TABLE        := $(ROOT)/cmodules/spotpear_codal/function-table.txt
ESP_ABI          := $(shell sed -n 's/^@abi[[:space:]]*\([0-9]*\).*/\1/p' $(ESP_TABLE))
# <arch> <chip> <back end> <toolchain> <chip as named in the description>
HEADERS_SPOTPEARC3          := rv32imc esp32c3 riscv riscv32-esp-elf ESP32-C3
HEADERS_SPOTPEARS3AMOLED143 := xtensawin esp32s3 xtensa xtensa-esp-elf ESP32-S3
HEADERS_SPOTPEARS3LCD128BOX := xtensawin esp32s3 xtensa xtensa-esp-elf ESP32-S3
HEADERS_SPOTPEARS3AIDOG     := xtensawin esp32s3 xtensa xtensa-esp-elf ESP32-S3
headers_name = spotpear-$(word 2,$(HEADERS_$(1)))-abi$(ESP_ABI)

headers-%: pxt-headers
	@h="$(HEADERS_$*)"; [ -n "$$h" ] || { echo "no header bundle settings for $*"; exit 1; }
	set -- $$h; arch=$$1 chip=$$2 backend=$$3 toolchain=$$4 label=$$5
	name=$(call headers_name,$*); out=$(MPDIR)/ports/esp32/build-$*
	mkdir -p $$out; tmp=$$(mktemp -d $$out/headers-tmp.XXXXXX)
	clang_headers=$(CLANG_HEADERS_riscv); [ $$backend = xtensa ] && clang_headers=$(CLANG_HEADERS_xtensa)
	cd $(NATIVE_BUILD)
	TMPDIR=$$tmp $(NODE) --no-warnings --experimental-strip-types scripts/make-esp.ts --arch $$arch --tree $(MPDIR) \
	  --gcc $(IDF_TOOLS_PATH)/tools/$$toolchain/$(ESP_GCC_VERSION)/$$toolchain --clang-headers $$clang_headers \
	  --lib $(BUILTINS_DIR)/libclang_rt.builtins-$$arch.a \
	  --name "SpotPear $$label firmware (SpotPear ESP ABI $(ESP_ABI))" --table $(ESP_TABLE) \
	  --codal $(ROOT)/cmodules/spotpear_codal --compat $(ROOT)/compat --pxt $(TOOLS)/pxt-headers \
	  --spotpear $(REPO)/tools/makecode-import/cpp \
	  --headers $$out/$$name.headers.tar.gz --firmware $$out/$$name.json
	rm -rf $$tmp
	cmp -s $$out/$$name.json $(NATIVE_BUILD)/firmware/$$name.json || { \
	  echo "$$out/$$name.json differs from @spotpear/native-build's firmware/$$name.json (the editor's copy): commit the new one"; exit 1; }

# Copy bootloader.bin, partition-table.bin, micropython.bin and the header bundle (headers-<BOARD>) next to the GUI,
# write firmware.json, copy api.json and set firmware.version/apiVersion/images in the board manifest. Refuses to run
# unless the build products exist (i.e. the build succeeded); never deletes files: images of another
# version already staged are moved to $(ROOT)/.staged/<BOARD>/previous-<version>/ (git-ignored).
# A work-in-progress board (WIP_BOARDS) is neither staged nor released unless ALLOW_WIP=1.
wip-check-%:
	@if [ -n "$(filter $*,$(WIP_BOARDS))" ] && [ -z "$(ALLOW_WIP)" ]; then \
	  echo "$* is a work-in-progress board (WIP_BOARDS): its image has not run on the real hardware, so it is not"; \
	  echo "staged or released (the editor would offer it). ALLOW_WIP=1 overrides this once the board is verified."; \
	  exit 1; fi

stage-%: wip-check-% api-% headers-%
	@b=$(MPDIR)/ports/esp32/build-$*; \
	for f in $$b/bootloader/bootloader.bin $$b/partition_table/partition-table.bin $$b/micropython.bin $$b/flasher_args.json; do \
	  [ -f $$f ] || { echo "missing $$f: run make build-$* first"; exit 1; }; done; \
	sub=$(STAGE_SUBDIR_$*); [ -n "$$sub" ] || { echo "no STAGE_SUBDIR for $*"; exit 1; }; \
	shared=""; for m in $(BOARDS_DIR)/*/manifest.json; do \
	  grep -q "\.\./$$sub/firmware/" $$m && shared="$$shared --shared-by $$m"; done; \
	python3 $(ROOT)/tools/stage.py --board $* --build-dir $$b --dest $(BOARDS_DIR)/$$sub/firmware $$shared \
	  --url-prefix firmware --version $(VERSION) --manifest $(BOARDS_DIR)/$$sub/manifest.json \
	  --api $(ROOT)/boards/$*/api.json --api-dest $(BOARDS_DIR)/$$sub/api.json \
	  --previous-dir $(ROOT)/.staged/$* --headers $$b/$(call headers_name,$*).headers.tar.gz; \
	echo "staged $*: the editor bundles @spotpear/boards from its dist/, so now run"; \
	echo "  (cd $(REPO)/openblocks && npm --workspace @spotpear/boards run build)   # then restart the dev server and reload the tab"

# ---- releases (docs/design-repo-migration.md 4-5): the staged image as a GitHub release ---------------
# `make release-<BOARD>` checks the staged files against the manifest and publishes them, with SHA256SUMS and the
# licences of what the images contain, as release `firmware.release`; DRY_RUN=1 only checks and prints.
FIRMWARE_REPO ?= Spotpear-Scratch/nextgen-spotpear-scratch
LICENSES      := MicroPython=$(MPDIR)/LICENSE LVGL=$(MPDIR)/user_modules/lv_binding_micropython/lvgl/LICENCE.txt \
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

release-%: wip-check-%
	@sub=$(STAGE_SUBDIR_$*); [ -n "$$sub" ] || { echo "no STAGE_SUBDIR for $*"; exit 1; }; \
	python3 $(ROOT)/tools/release.py --board-dir $(BOARDS_DIR)/$$sub --repo $(FIRMWARE_REPO) --git-dir $(REPO) \
	  $(foreach l,$(LICENSES),--license $(l)) --work-dir $(ROOT)/.staged/release-$* $(if $(DRY_RUN),--dry-run)

# ---- tests -----------------------------------------------------------------------------------
# Board tests need the generated spotpear_api.py (spotpear_board.api()); the host-side tool tests
# (tools/tests, pytest) run with the project venv when it exists.
PYTEST ?= $(if $(wildcard $(TOOLS)/pyenv/bin/pytest),$(TOOLS)/pyenv/bin/pytest,python3 -m pytest)

test: test-board test-tools

# The board tests alone (+ upstream tests/basics, run by run-tests.sh): what CI's firmware job runs, without pytest.
test-board: unix api
	MICROPYTHON=$(UNIX_MPY) LVMP=$(MPDIR) $(ROOT)/tests/run-tests.sh

test-tools:
	cd $(ROOT)/tools && $(PYTEST) -q tests

# Upstream sanity check of the host binary (same tree, same toolchain).
test-basics: unix
	cd $(MPDIR)/tests && MICROPY_MICROPYTHON=$(UNIX_MPY) PYTHONWARNINGS=ignore python3 ./run-tests.py -d basics

# ---- cleaning --------------------------------------------------------------------------------
clean:
	-for b in $(BOARDS); do rm -rf $(MPDIR)/ports/esp32/build-$$b; done
	-rm -rf $(MPDIR)/ports/unix/build-standard $(MPDIR)/mpy-cross/build
	-rm -f $(ROOT)/boards/*/spotpear_version.h $(ROOT)/boards/*/api.json $(ROOT)/boards/*/modules/spotpear_api.py
	-find $(ROOT)/tests -name '*.out' -delete

mrproper: clean
	rm -rf $(MPDIR)
