import { FEATURES, isBoardFeature } from './features'
import {
  BOARD_STATUSES,
  RECOVERY_STRATEGIES,
  MANIFEST_VERSION,
  VARIANT_FACTS,
  type BoardManifest,
  type ValidationResult,
} from './types'
import { BoardValidationError, Checker, DEVICE_ID, KEBAB_ID } from './validation'

const MANIFEST_KEYS = [
  'manifestVersion',
  'id',
  'deviceId',
  'name',
  'vendor',
  'description',
  'mcu',
  'icon',
  'connectionIcon',
  'status',
  'tags',
  'helpUrl',
  'learnMoreUrl',
  'programMode',
  'connection',
  'firmware',
  'blocks',
  'blocksVersion',
  'upgrades',
  'python',
  'packs',
  'pins',
  'features',
  'buses',
  'engines',
  'display',
  'variants',
  'settings',
]
const SETTING_KEYS = ['id', 'type', 'label', 'description', 'default', 'options', 'requires']
const SETTING_OPTION_KEYS = ['value', 'label', 'description', 'python', 'raw']
const SETTING_RAW_KEYS = ['system', 'name', 'value']
const SETTING_TYPES = ['choice'] as const
const PYTHON_MODULE = /^[A-Za-z_][A-Za-z0-9_]*$/
const VARIANT_KEYS = [
  'id',
  'name',
  'description',
  'looks',
  'lacks',
  'mcu',
  'bannerPrefix',
  'features',
  'pins',
  'without',
  'facts',
]
/** `module` or `module.function`: what a variant's `without` may name. */
const API_NAME = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?$/
const DISPLAY_KEYS = ['width', 'height', 'spriteBox', 'swapGB', 'monochrome']
const SPRITE_BOX_KEYS = ['width', 'height']
const CONNECTION_KEYS = ['transport', 'baudRate', 'pnpIds', 'probe', 'recovery', 'filesystem']
const PROBE_KEYS = ['bannerPrefix', 'identity']
const FIRMWARE_KEYS = [
  'version',
  'built',
  'apiVersion',
  'chip',
  'flashSize',
  'flashMode',
  'flashFreq',
  'images',
  'release',
  'flasher',
  'universal',
  'alternatives',
  'bootloader',
  'partitionTable',
  'app',
]
const IMAGE_KEYS = ['name', 'addr', 'url', 'size', 'sha256']
const HEX_IMAGE_KEYS = ['name', 'url', 'size', 'sha256', 'usbBoardIds']
const UNIVERSAL_KEYS = ['url', 'size', 'sha256']
const ALTERNATIVE_KEYS = ['id', 'name', 'description', 'version', 'release', 'abi', 'requires', 'images']
const USB_BOARD_ID = /^[0-9a-f]{4}$/
const LEGACY_IMAGE_KEYS = ['addr', 'url']
const LEGACY_IMAGE_NAMES = ['bootloader', 'partitionTable', 'app'] as const
const PYTHON_KEYS = ['module', 'imports', 'setup']
const PIN_KEYS = ['name', 'id', 'gpio', 'note', 'function', 'usedByBoard', 'remedy', 'capabilities', 'description']
const ENGINE_KEYS = ['count', 'audio', 'sampled', 'builtin', 'implicit', 'soft']
const BUSES_KEYS = ['i2c', 'onewire']
const I2C_BUS_KEYS = ['bus', 'sda', 'scl', 'freq', 'soft', 'internal', 'name', 'devices']
const I2C_DEVICE_KEYS = ['addr', 'name']
const ONEWIRE_KEYS = ['pins']
const PROGRAM_MODES = ['upload', 'realtime'] as const
const TRANSPORTS = ['serial'] as const
const HEX_OR_NUMBER = /^0[xX][0-9a-fA-F]+$/
/** `1`, `1.2` or `1.2.3` (an optional pre-release suffix is accepted, ignored by comparisons). */
export const SEMVER = /^\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?$/

/**
 * Checks a parsed `manifest.json`. Every problem is reported with its JSON path.
 * @param input - the parsed JSON
 * @returns the manifest (typed) or the list of errors
 */
export function validateManifest(input: unknown): ValidationResult<BoardManifest> {
  const c = new Checker('manifest')
  const m = c.object('manifest', input)
  if (!m) return c.result(null as unknown as BoardManifest)
  c.onlyKeys('manifest', m, MANIFEST_KEYS)

  const version = c.number('manifest.manifestVersion', m.manifestVersion, true, { integer: true })
  if (version !== null && version !== MANIFEST_VERSION) {
    c.fail('manifest.manifestVersion', `unsupported version ${version} (this editor understands ${MANIFEST_VERSION})`)
  }
  c.string('manifest.id', m.id, true, KEBAB_ID, 'must be kebab-case (a-z, 0-9 and single hyphens)')
  c.string(
    'manifest.deviceId',
    m.deviceId,
    true,
    DEVICE_ID,
    'must be lowercase letters and digits, starting with a letter',
  )
  c.string('manifest.name', m.name)
  c.string('manifest.vendor', m.vendor, false)
  c.string('manifest.description', m.description, false)
  c.string('manifest.mcu', m.mcu, false)
  c.string('manifest.icon', m.icon)
  c.string('manifest.connectionIcon', m.connectionIcon, false)
  // a board that is not finished: the device library labels it (README, "Work-in-progress boards")
  c.oneOf('manifest.status', m.status, BOARD_STATUSES, false)
  c.stringArray('manifest.tags', m.tags, false)
  c.string('manifest.helpUrl', m.helpUrl, false)
  c.string('manifest.learnMoreUrl', m.learnMoreUrl, false)
  // saved-project upgrades (docs/design-project-upgrades.md)
  c.number('manifest.blocksVersion', m.blocksVersion, false, { integer: true, min: 1 })
  c.string('manifest.upgrades', m.upgrades, false)

  // packs: the board's own block packs (design-packs-and-capabilities.md, "Boards from a URL" decision 1)
  if (m.packs !== undefined) {
    if (typeof m.packs === 'string') {
      c.string('manifest.packs', m.packs)
    } else {
      const packs = c.object('manifest.packs', m.packs)
      if (packs) {
        c.onlyKeys('manifest.packs', packs, ['index', 'mode'])
        c.string('manifest.packs.index', packs.index)
        if (packs.mode !== undefined && packs.mode !== 'complement' && packs.mode !== 'replace') {
          c.fail('manifest.packs.mode', 'must be "complement" or "replace"')
        }
      }
    }
  }

  const modes = c.array('manifest.programMode', m.programMode, true, true)
  if (modes) {
    modes.forEach((mode, i) => c.oneOf(`manifest.programMode[${i}]`, mode, PROGRAM_MODES))
  }

  const display = c.object('manifest.display', m.display, false)
  if (display) {
    c.onlyKeys('manifest.display', display, DISPLAY_KEYS)
    c.number('manifest.display.width', display.width, true, { integer: true, min: 1 })
    c.number('manifest.display.height', display.height, true, { integer: true, min: 1 })
    c.boolean('manifest.display.swapGB', display.swapGB, false)
    c.boolean('manifest.display.monochrome', display.monochrome, false)
    const spriteBox = c.object('manifest.display.spriteBox', display.spriteBox, false)
    if (spriteBox) {
      c.onlyKeys('manifest.display.spriteBox', spriteBox, SPRITE_BOX_KEYS)
      c.number('manifest.display.spriteBox.width', spriteBox.width, true, { integer: true, min: 1 })
      c.number('manifest.display.spriteBox.height', spriteBox.height, true, { integer: true, min: 1 })
    }
  }

  const connection = c.object('manifest.connection', m.connection)
  if (connection) {
    c.onlyKeys('manifest.connection', connection, CONNECTION_KEYS)
    c.oneOf('manifest.connection.transport', connection.transport, TRANSPORTS)
    c.number('manifest.connection.baudRate', connection.baudRate, true, { integer: true, min: 1 })
    c.stringArray('manifest.connection.pnpIds', connection.pnpIds, false)
    if (c.stringArray('manifest.connection.recovery', connection.recovery, false)) {
      ;(connection.recovery as string[]).forEach((id, i) =>
        c.oneOf(`manifest.connection.recovery[${i}]`, id, RECOVERY_STRATEGIES),
      )
    }
    const probe = c.object('manifest.connection.probe', connection.probe, false)
    if (probe) {
      c.onlyKeys('manifest.connection.probe', probe, PROBE_KEYS)
      c.string('manifest.connection.probe.bannerPrefix', probe.bannerPrefix, false)
      if (c.oneOf('manifest.connection.probe.identity', probe.identity, ['uname'], false) && !probe.bannerPrefix) {
        c.fail(
          'manifest.connection.probe.bannerPrefix',
          'required when identity is "uname": it is what the board is known by',
        )
      }
    }
    c.oneOf('manifest.connection.filesystem', connection.filesystem, ['flat'], false)
  }

  const firmware = c.object('manifest.firmware', m.firmware, false)
  if (firmware) {
    c.onlyKeys('manifest.firmware', firmware, FIRMWARE_KEYS)
    c.string(
      'manifest.firmware.built',
      firmware.built,
      false,
      /^\d{4}-\d{2}-\d{2}$/,
      'expected a YYYY-MM-DD build date',
    )
    c.string('manifest.firmware.version', firmware.version)
    c.string(
      'manifest.firmware.apiVersion',
      firmware.apiVersion,
      false,
      SEMVER,
      'expected a version like "1.0" or "1.2.3"',
    )
    // the GitHub release the images are published under (fw-<board>-<api>-<version>)
    c.string('manifest.firmware.release', firmware.release, false)
    for (const key of ['chip', 'flashSize', 'flashMode', 'flashFreq']) {
      c.string(`manifest.firmware.${key}`, firmware[key], false)
    }
    c.oneOf('manifest.firmware.flasher', firmware.flasher, ['esptool', 'daplink'], false)
    // a .hex installed through the board's DAPLink interface: no flash offsets, one image per kind of board
    const daplink = firmware.flasher === 'daplink'
    const usbBoardIds = new Set<string>()
    const checkFile = (path: string, image: Record<string, unknown>): void => {
      // size and sha256: the editor checks a downloaded image against them (docs/design-repo-migration.md 7)
      c.number(`${path}.size`, image.size, false, { integer: true, min: 1 })
      c.string(`${path}.sha256`, image.sha256, false, /^[0-9a-f]{64}$/, 'expected 64 lower-case hex digits')
      c.string(`${path}.url`, image.url)
    }
    // ids: the boards the firmware's other images are for (each firmware, an alternative too, has its own set)
    const checkHexImage = (path: string, value: unknown, ids = usbBoardIds): void => {
      const image = c.object(path, value)
      if (!image) return
      c.onlyKeys(path, image, HEX_IMAGE_KEYS)
      c.string(`${path}.name`, image.name)
      checkFile(path, image)
      c.array(`${path}.usbBoardIds`, image.usbBoardIds, true, true)?.forEach((id, i) => {
        if (!c.string(`${path}.usbBoardIds[${i}]`, id, true, USB_BOARD_ID, 'expected four lower-case hex digits'))
          return
        if (ids.has(id as string)) c.fail(`${path}.usbBoardIds[${i}]`, `"${id as string}" is another image's too`)
        ids.add(id as string)
      })
    }
    const checkImage = (path: string, value: unknown, withName: boolean): void => {
      if (daplink) return checkHexImage(path, value)
      const image = c.object(path, value)
      if (!image) return
      c.onlyKeys(path, image, withName ? IMAGE_KEYS : LEGACY_IMAGE_KEYS)
      if (withName) c.string(`${path}.name`, image.name)
      c.number(`${path}.size`, image.size, false, { integer: true, min: 1 })
      c.string(`${path}.sha256`, image.sha256, false, /^[0-9a-f]{64}$/, 'expected 64 lower-case hex digits')
      const addr = image.addr
      if (typeof addr === 'number') {
        c.number(`${path}.addr`, addr, true, { integer: true, min: 0 })
      } else if (typeof addr === 'string') {
        if (!HEX_OR_NUMBER.test(addr)) c.fail(`${path}.addr`, 'expected a non-negative integer or a "0x..." string')
      } else {
        c.fail(
          `${path}.addr`,
          addr === undefined ? 'required' : 'expected a non-negative integer or a "0x..." string',
        )
      }
      c.string(`${path}.url`, image.url)
    }
    // other firmware the board can run (the SpotPear micro:bit firmware): published in a release of its own,
    // fw-<board id>-<version>, whose files the site keeps in firmware/<version>/ (board-firmware/tools/site_firmware.py)
    const checkAlternatives = (fw: Record<string, unknown>): void => {
      const alternatives = c.array('manifest.firmware.alternatives', fw.alternatives, false, true)
      if (!alternatives) return
      const variantIds = new Set(
        (Array.isArray(m.variants) ? (m.variants as unknown[]) : [])
          .map((variant) => (variant as { id?: unknown } | null)?.id)
          .filter((id): id is string => typeof id === 'string'),
      )
      const ids = new Set<string>()
      alternatives.forEach((value, i) => {
        const path = `manifest.firmware.alternatives[${i}]`
        const alt = c.object(path, value)
        if (!alt) return
        c.onlyKeys(path, alt, ALTERNATIVE_KEYS)
        const id = c.string(`${path}.id`, alt.id, true, KEBAB_ID, 'must be kebab-case (a-z, 0-9 and single hyphens)')
        if (id !== null) {
          if (ids.has(id)) c.fail(`${path}.id`, `duplicate alternative "${id}"`)
          ids.add(id)
        }
        c.string(`${path}.name`, alt.name)
        c.string(`${path}.description`, alt.description, false)
        const version = c.string(`${path}.version`, alt.version, true, /^[^-/]+$/, "may not hold '-' or '/'")
        const release = c.string(`${path}.release`, alt.release)
        if (release !== null && version !== null && typeof m.id === 'string') {
          const expected = `fw-${m.id}-${version}`
          if (release !== expected) c.fail(`${path}.release`, `expected "${expected}" (fw-<board id>-<version>)`)
          if (release === fw.release) c.fail(`${path}.release`, "the default firmware's release")
        }
        c.number(`${path}.abi`, alt.abi, false, { integer: true, min: 1 })
        const requires = c.stringArray(`${path}.requires`, alt.requires, false, true)
        if (requires && m.variants === undefined) c.fail(`${path}.requires`, 'the board has no variants')
        // a variants list that is not valid is reported with the variants
        else if (Array.isArray(m.variants) && m.variants.length)
          requires?.forEach((variant, j) => {
            if (!variantIds.has(variant)) c.fail(`${path}.requires[${j}]`, `"${variant}" is not one of the variants`)
          })
        const boardIds = new Set<string>()
        c.array(`${path}.images`, alt.images, true, true)?.forEach((image, j) => {
          const imagePath = `${path}.images[${j}]`
          checkHexImage(imagePath, image, boardIds)
          const url = (image as { url?: unknown } | null)?.url
          if (version !== null && typeof url === 'string' && !url.startsWith(`firmware/${version}/`))
            c.fail(`${imagePath}.url`, `expected a file in firmware/${version}/, where the release's files go`)
        })
      })
    }
    const images = c.array('manifest.firmware.images', firmware.images, false)
    const legacy = LEGACY_IMAGE_NAMES.filter((name) => firmware[name] !== undefined)
    if (images) {
      images.forEach((image, i) => checkImage(`manifest.firmware.images[${i}]`, image, true))
      const names = new Set<string>()
      images.forEach((image, i) => {
        const name = (image as { name?: unknown } | null)?.name
        if (typeof name === 'string') {
          if (names.has(name)) c.fail(`manifest.firmware.images[${i}].name`, `duplicate image name "${name}"`)
          names.add(name)
        }
      })
    }
    if (daplink) {
      for (const name of legacy)
        c.fail(`manifest.firmware.${name}`, 'not used with the daplink flasher: list `images`')
      if (!images?.length) c.fail('manifest.firmware.images', 'required: one .hex per kind of board')
      const universal = c.object('manifest.firmware.universal', firmware.universal, false)
      if (universal) {
        c.onlyKeys('manifest.firmware.universal', universal, UNIVERSAL_KEYS)
        checkFile('manifest.firmware.universal', universal)
      }
      checkAlternatives(firmware)
    } else {
      if (firmware.universal !== undefined) c.fail('manifest.firmware.universal', 'only with the daplink flasher')
      if (firmware.alternatives !== undefined)
        c.fail('manifest.firmware.alternatives', 'only with the daplink flasher')
      for (const name of legacy) checkImage(`manifest.firmware.${name}`, firmware[name], false)
      if (!images && legacy.length === 0) {
        c.fail('manifest.firmware.images', 'required (or the bootloader/partitionTable/app entries)')
      }
    }
  }

  c.string('manifest.blocks', m.blocks)

  const python = c.object('manifest.python', m.python)
  if (python) {
    c.onlyKeys('manifest.python', python, PYTHON_KEYS)
    c.string('manifest.python.module', python.module)
    c.stringArray('manifest.python.imports', python.imports, false)
    c.string('manifest.python.setup', python.setup, false)
  }

  const checkPin = (path: string, pin: unknown): string | null => {
    const p = c.object(path, pin)
    if (!p) return null
    c.onlyKeys(path, p, PIN_KEYS)
    const name = c.string(`${path}.name`, p.name)
    c.number(`${path}.id`, p.id, false, { integer: true, min: 0 })
    c.number(`${path}.gpio`, p.gpio, false, { integer: true, min: 0 })
    c.string(`${path}.note`, p.note, false)
    c.string(`${path}.function`, p.function, false)
    if (c.boolean(`${path}.usedByBoard`, p.usedByBoard, false) && typeof p.function !== 'string') {
      c.fail(`${path}.usedByBoard`, 'say in "function" what the board uses the pin for')
    }
    c.string(`${path}.remedy`, p.remedy, false)
    c.stringArray(`${path}.capabilities`, p.capabilities, false)
    c.string(`${path}.description`, p.description, false)
    return name
  }
  const pins = c.array('manifest.pins', m.pins, false)
  const pinNames = new Set<string>()
  pins?.forEach((pin, i) => {
    const name = checkPin(`manifest.pins[${i}]`, pin)
    if (name !== null) pinNames.add(name)
  })
  const checkFeatures = (path: string, value: unknown): void => {
    const features = c.stringArray(path, value, false)
    features?.forEach((feature, i) => {
      if (!isBoardFeature(feature)) {
        c.fail(
          `${path}[${i}]`,
          `unknown feature "${feature}" (capabilities: ${FEATURES.join(', ')}; or an informational descriptor like "display-128x128")`,
        )
      }
    })
  }
  const variants = c.array('manifest.variants', m.variants, false, true)
  const variantIds = new Set<string>()
  variants?.forEach((variant, i) => {
    const path = `manifest.variants[${i}]`
    const v = c.object(path, variant)
    if (!v) return
    c.onlyKeys(path, v, VARIANT_KEYS)
    const id = c.string(`${path}.id`, v.id, true, KEBAB_ID, 'must be kebab-case (a-z, 0-9 and single hyphens)')
    if (id !== null) {
      if (variantIds.has(id)) c.fail(`${path}.id`, `duplicate variant "${id}"`)
      variantIds.add(id)
    }
    c.string(`${path}.name`, v.name)
    c.string(`${path}.description`, v.description, false)
    c.string(`${path}.looks`, v.looks, false)
    const without = Array.isArray(v.without) ? v.without : []
    c.array(`${path}.lacks`, v.lacks, false)?.forEach((lack, j) => {
      const at = `${path}.lacks[${j}]`
      const l = c.object(at, lack)
      if (!l) return
      c.onlyKeys(at, l, ['label', 'without'])
      c.string(`${at}.label`, l.label)
      c.array(`${at}.without`, l.without)?.forEach((name, k) => {
        if (!without.includes(name))
          c.fail(`${at}.without[${k}]`, `"${String(name)}" is not in the version's without`)
      })
    })
    c.string(`${path}.mcu`, v.mcu, false)
    c.string(`${path}.bannerPrefix`, v.bannerPrefix, false)
    checkFeatures(`${path}.features`, v.features)
    const seen = new Set<string>()
    c.array(`${path}.pins`, v.pins, false)?.forEach((pin, j) => {
      const name = checkPin(`${path}.pins[${j}]`, pin)
      if (name === null) return
      if (!pinNames.has(name)) c.fail(`${path}.pins[${j}].name`, `"${name}" is not a pin of this board`)
      if (seen.has(name)) c.fail(`${path}.pins[${j}].name`, `"${name}" is listed twice`)
      seen.add(name)
    })
    c.stringArray(`${path}.without`, v.without, false)?.forEach((name, j) => {
      if (!API_NAME.test(name)) c.fail(`${path}.without[${j}]`, 'expected "module" or "module.function"')
    })
    const facts = c.object(`${path}.facts`, v.facts, false)
    if (facts) {
      c.onlyKeys(`${path}.facts`, facts, VARIANT_FACTS)
      for (const key of VARIANT_FACTS) c.number(`${path}.facts.${key}`, facts[key], false, { integer: true, min: 0 })
    }
  })

  const engines = c.object('manifest.engines', m.engines, false)
  if (engines) {
    for (const [protocol, engine] of Object.entries(engines)) {
      const path = `manifest.engines.${protocol}`
      if (!KEBAB_ID.test(protocol)) c.fail(path, 'protocol must be kebab-case (a-z, 0-9 and single hyphens)')
      const e = c.object(path, engine)
      if (!e) continue
      c.onlyKeys(path, e, ENGINE_KEYS)
      c.number(`${path}.count`, e.count, true, { integer: true, min: 1 })
      c.boolean(`${path}.audio`, e.audio, false)
      c.boolean(`${path}.builtin`, e.builtin, false)
      c.boolean(`${path}.sampled`, e.sampled, false)
      c.number(`${path}.soft`, e.soft, false, { integer: true, min: 1 })
      const implicit = c.array(`${path}.implicit`, e.implicit, false)
      implicit?.forEach((n, i) => c.number(`${path}.implicit[${i}]`, n, true, { integer: true, min: 1 }))
    }
  }
  checkFeatures('manifest.features', m.features)

  const buses = c.object('manifest.buses', m.buses, false)
  if (buses) {
    c.onlyKeys('manifest.buses', buses, BUSES_KEYS)
    const i2c = c.array('manifest.buses.i2c', buses.i2c, false)
    i2c?.forEach((entry, i) => {
      const path = `manifest.buses.i2c[${i}]`
      const b = c.object(path, entry)
      if (!b) return
      c.onlyKeys(path, b, I2C_BUS_KEYS)
      c.number(`${path}.bus`, b.bus, true, { integer: true, min: 0 })
      c.number(`${path}.sda`, b.sda, false, { integer: true, min: 0 })
      c.number(`${path}.scl`, b.scl, false, { integer: true, min: 0 })
      c.number(`${path}.freq`, b.freq, false, { integer: true, min: 1 })
      c.boolean(`${path}.soft`, b.soft, false)
      c.boolean(`${path}.internal`, b.internal, false)
      c.string(`${path}.name`, b.name, false)
      const devices = c.array(`${path}.devices`, b.devices, false)
      devices?.forEach((device, j) => {
        const d = c.object(`${path}.devices[${j}]`, device)
        if (!d) return
        c.onlyKeys(`${path}.devices[${j}]`, d, I2C_DEVICE_KEYS)
        if (typeof d.addr === 'number')
          c.number(`${path}.devices[${j}].addr`, d.addr, true, { integer: true, min: 0 })
        else if (typeof d.addr !== 'string' || !HEX_OR_NUMBER.test(d.addr)) {
          c.fail(`${path}.devices[${j}].addr`, 'expected a non-negative integer or a "0x..." string')
        }
        c.string(`${path}.devices[${j}].name`, d.name)
      })
    })
    const onewire = c.object('manifest.buses.onewire', buses.onewire, false)
    if (onewire) {
      c.onlyKeys('manifest.buses.onewire', onewire, ONEWIRE_KEYS)
      const pins = c.array('manifest.buses.onewire.pins', onewire.pins, true)
      pins?.forEach((pin, i) => c.number(`manifest.buses.onewire.pins[${i}]`, pin, true, { integer: true, min: 0 }))
    }
  }

  const settings = c.array('manifest.settings', m.settings, false)
  const settingIds = new Set<string>()
  settings?.forEach((setting, i) => {
    const path = `manifest.settings[${i}]`
    const s = c.object(path, setting)
    if (!s) return
    c.onlyKeys(path, s, SETTING_KEYS)
    const id = c.string(`${path}.id`, s.id, true, KEBAB_ID, 'must be kebab-case (a-z, 0-9 and single hyphens)')
    if (id !== null) {
      if (settingIds.has(id)) c.fail(`${path}.id`, `duplicate setting "${id}"`)
      settingIds.add(id)
    }
    c.oneOf(`${path}.type`, s.type, SETTING_TYPES)
    c.string(`${path}.label`, s.label)
    c.string(`${path}.description`, s.description, false)
    const values = new Set<string>()
    const options = c.array(`${path}.options`, s.options)
    if (options && options.length < 2) c.fail(`${path}.options`, 'a choice needs at least two options')
    options?.forEach((option, j) => {
      const at = `${path}.options[${j}]`
      const o = c.object(at, option)
      if (!o) return
      c.onlyKeys(at, o, SETTING_OPTION_KEYS)
      const value = c.string(`${at}.value`, o.value, true, KEBAB_ID, 'must be kebab-case')
      if (value !== null) {
        if (values.has(value)) c.fail(`${at}.value`, `duplicate option "${value}"`)
        values.add(value)
      }
      c.string(`${at}.label`, o.label)
      c.string(`${at}.description`, o.description, false)
      c.string(`${at}.python`, o.python)
      c.array(`${at}.raw`, o.raw, false)?.forEach((raw, k) => {
        const r = c.object(`${at}.raw[${k}]`, raw)
        if (!r) return
        c.onlyKeys(`${at}.raw[${k}]`, r, SETTING_RAW_KEYS)
        c.string(`${at}.raw[${k}].system`, r.system)
        c.string(`${at}.raw[${k}].name`, r.name)
        if (r.value === undefined) c.fail(`${at}.raw[${k}].value`, 'required')
        else if (r.value !== null && !['string', 'number', 'boolean'].includes(typeof r.value)) {
          c.fail(`${at}.raw[${k}].value`, 'expected a string, number, boolean or null')
        }
      })
    })
    const fallback = c.string(`${path}.default`, s.default)
    if (fallback !== null && options && !values.has(fallback)) {
      c.fail(`${path}.default`, `"${fallback}" is not one of the options`)
    }
    const requires = c.object(`${path}.requires`, s.requires, false)
    if (requires) {
      c.onlyKeys(`${path}.requires`, requires, ['module'])
      c.string(`${path}.requires.module`, requires.module, true, PYTHON_MODULE, 'expected a Python module name')
    }
  })

  return c.result(m as unknown as BoardManifest)
}

/**
 * `validateManifest` that throws.
 * @param input - the parsed JSON
 * @returns the manifest, typed
 * @throws {BoardValidationError} listing every problem
 */
export function assertManifest(input: unknown): BoardManifest {
  const result = validateManifest(input)
  if (!result.ok) throw new BoardValidationError('invalid board manifest', result.errors)
  return result.value
}
