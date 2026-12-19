/**
 * The capability check (docs/design-packs-and-capabilities.md section 5), as pure logic: merges the static view
 * (every block's template calls against the API in force, a pack's `requires` against the board's features and
 * API version), the live API (`spotpear_board.api()` of the connected board) and the live peripheral probe
 * (`spotpear_board.probe(request)`) into one report the badges, tooltips and the upload gate read. The VM
 * (`scratch-vm/src/devices/capabilities.js`) gathers the inputs, caches the report and emits `CAPABILITY_UPDATE`.
 */
import { auditBlocks, moduleFromPython, type Problem } from './api-audit'
import { BADGE_TEXT, type CapabilityState } from './badges'
import { capabilityFeaturesOf } from './features'
import { extractCalls } from './template-calls'
import type { BlockPack, BoardApi, BoardBlocks, BoardManifest, PackPeripheral } from './types'
import { apiSatisfies, driverModuleName } from './validate-pack'

/** How the connected board's API relates to the manifest's (docs section 3). */
export type ApiState = 'no-board' | 'no-firmware' | 'unknown-build' | 'incompatible' | 'older' | 'compatible'

export interface CapabilityReason {
  /** `api`, `feature`, `call`, `peripheral`, `pack`, `board`, `variant` */
  kind: string
  text: string
  /** The feature or peripheral the reason is about. */
  requirement?: string
}

export interface CallCheck {
  name: string
  ok: boolean
  detail?: string
}

export interface BlockOrigin {
  kind: 'board' | 'pack'
  id: string
  name: string
  url?: string | null
  version?: string | null
  hash?: string | null
}

export interface BlockCapability {
  state: CapabilityState
  reasons: CapabilityReason[]
  /** Capability features the block needs (a pack block inherits its pack's `requires.features`). */
  requirements: string[]
  calls: CallCheck[]
  origin: BlockOrigin
  checkedAt: number
}

export interface PeripheralCapability {
  state: CapabilityState
  reason: string
  /** Where it was found (`0x76 on I2C bus 0`, `GPIO1`), when found. */
  found?: string
  checkedAt: number
}

export interface PackCapability {
  state: CapabilityState
  reasons: CapabilityReason[]
  requirements: string[]
  peripherals: Record<string, PeripheralCapability>
}

export interface CapabilityReport {
  board: { id: string; deviceId: string; name: string; features: string[] } | null
  api: {
    state: ApiState
    boardVersion: string | null
    manifestVersion: string | null
    /** Which API the calls were checked against. */
    source: 'live' | 'manifest' | 'none'
    firmwareVersion?: string | null
    expectedVersion?: string | null
  }
  packs: Record<string, PackCapability>
  blocks: Record<string, BlockCapability>
  probe: { at: number; ms?: number } | null
  checkedAt: number
}

/** One pack as the check sees it (a registry entry's essentials). */
export interface CapabilityPack {
  id: string
  pack: BlockPack
  blocks: BoardBlocks
  driver?: string | null
  url?: string | null
  hash?: string | null
  /** A recorded pack that could not be loaded: every block is missing for this reason. */
  placeholder?: { reason: string } | null
}

/** The `spotpear_board.probe()` result shape. */
export interface ProbeResult {
  i2c?: {
    bus: number
    addrs?: number[]
    ids?: { addr: number; reg?: number | null; value?: number[] | null; error?: string }[]
    error?: string | null
  }[]
  onewire?: { pin: number; roms?: string[]; error?: string | null }[]
  sd?: { present: boolean; error?: string }
  error?: string
  ms?: number
}

export interface CapabilityInput {
  board: {
    id: string
    deviceId: string
    name: string
    manifest: BoardManifest
    blocks: BoardBlocks
    api: BoardApi | null
    /**
     * For a board with versions (the micro:bit V1 and V2): the name of the version in force and the board's API
     * before that version's `without` was taken out (`api` is the version's). A block the version cannot run but
     * another could says so in a reason of kind `variant`: that is known from the version the person chose, with
     * no board connected.
     */
    variant?: { name: string; fullApi: BoardApi | null }
  } | null
  packs: CapabilityPack[]
  live?: {
    /** The connect-policy state of the board on the wire, when one is connected. */
    apiState?: ApiState | null
    api?: BoardApi | null
    features?: string[] | null
    firmwareVersion?: string | null
    expectedVersion?: string | null
    probe?: { result: ProbeResult; at: number } | null
  } | null
  /** Clock for `checkedAt` (default `Date.now()`). */
  now?: number
}

const RANK: Record<CapabilityState, number> = { ok: 0, unknown: 1, missing: 2 }

/**
 * The worse of two states.
 * @param a - one state
 * @param b - the other state
 * @returns `missing` over `unknown` over `ok`
 */
export const worstState = (a: CapabilityState, b: CapabilityState): CapabilityState => (RANK[a] >= RANK[b] ? a : b)

const toInt = (value: number | string | undefined | null): number | null => {
  if (value === undefined || value === null) return null
  if (typeof value === 'number') return value
  return parseInt(value, 16)
}

const hex = (n: number): string => `0x${n.toString(16).toUpperCase().padStart(2, '0')}`

const bytesValue = (bytes: number[]): number => bytes.reduce((acc, b) => acc * 256 + b, 0)

/**
 * The state of one peripheral from a probe result (docs section 5: ✓ found with a matching id, ? found without
 * an id register / bus not enumerable / GPIO-only, ✗ absent from a scanned bus or id mismatch).
 * @param peripheral - the pack's entry
 * @param probe - the probe result, or null when nothing was probed
 * @param now - timestamp
 * @returns the peripheral's state and reason
 */
export function peripheralState(
  peripheral: PackPeripheral,
  probe: { result: ProbeResult; at: number } | null | undefined,
  now: number,
): PeripheralCapability {
  const checkedAt = probe ? probe.at : now
  if (peripheral.bus === 'gpio' || peripheral.bus === 'spi' || peripheral.bus === 'uart') {
    return {
      state: 'unknown',
      reason: `${peripheral.name} sits on ${peripheral.bus.toUpperCase()} and cannot be detected; check the wiring`,
      checkedAt,
    }
  }
  if (!probe) {
    return {
      state: 'unknown',
      reason: `${peripheral.name} has not been probed: connect a board and refresh`,
      checkedAt,
    }
  }
  if (probe.result.error) {
    return { state: 'unknown', reason: `the probe failed: ${probe.result.error}`, checkedAt }
  }
  if (peripheral.bus === 'i2c') {
    const scanned = probe.result.i2c ?? []
    if (scanned.length === 0) {
      return { state: 'unknown', reason: `no I2C bus was scanned for ${peripheral.name}`, checkedAt }
    }
    const usable = scanned.filter((bus) => !bus.error)
    if (usable.length === 0) {
      return {
        state: 'unknown',
        reason: `the I2C scan failed: ${scanned.map((bus) => `bus ${bus.bus}: ${bus.error}`).join('; ')}`,
        checkedAt,
      }
    }
    const addresses = (peripheral.addresses ?? []).map(toInt).filter((a): a is number => a !== null)
    for (const bus of usable) {
      const present = addresses.filter((addr) => (bus.addrs ?? []).includes(addr))
      for (const addr of present) {
        const where = `${hex(addr)} on I2C bus ${bus.bus}`
        const id = peripheral.idRegister
        if (!id) {
          return {
            state: 'unknown',
            reason: `a device answers at ${where}, but ${peripheral.name} has no id register to confirm it`,
            found: where,
            checkedAt,
          }
        }
        const reg = toInt(id.reg)
        const read = (bus.ids ?? []).find((entry) => entry.addr === addr && toInt(entry.reg) === reg)
        if (!read || read.error || !read.value) {
          return {
            state: 'unknown',
            reason: `a device answers at ${where}, but its id register ${hex(reg ?? 0)} could not be read${read?.error ? ` (${read.error})` : ''}`,
            found: where,
            checkedAt,
          }
        }
        const value = bytesValue(read.value)
        const expected = id.expect.map(toInt).filter((v): v is number => v !== null)
        if (expected.includes(value)) {
          return {
            state: 'ok',
            reason: `${peripheral.name} found at ${where} (id ${hex(value)})`,
            found: where,
            checkedAt,
          }
        }
        return {
          state: 'missing',
          reason: `a device answers at ${where}, but its id register reads ${hex(value)}, not ${expected.map(hex).join(' / ')}: not a ${peripheral.name}`,
          found: where,
          checkedAt,
        }
      }
    }
    return {
      state: 'missing',
      reason: `${peripheral.name} not found: nothing answers at ${addresses.map(hex).join(' / ')} on I2C bus ${usable.map((b) => b.bus).join(', ')}`,
      checkedAt,
    }
  }
  // onewire
  const searched = probe.result.onewire ?? []
  if (searched.length === 0) {
    return {
      state: 'unknown',
      reason: `no GPIO was searched for ${peripheral.name} (the board declares no OneWire pins)`,
      checkedAt,
    }
  }
  const usable = searched.filter((entry) => !entry.error)
  if (usable.length === 0) {
    return {
      state: 'unknown',
      reason: `the OneWire search failed: ${searched.map((e) => `GPIO${e.pin}: ${e.error}`).join('; ')}`,
      checkedAt,
    }
  }
  const family = toInt(peripheral.family)
  for (const entry of usable) {
    for (const rom of entry.roms ?? []) {
      const romFamily = parseInt(rom.slice(0, 2), 16)
      if (family === null || romFamily === family) {
        return {
          state: 'ok',
          reason: `${peripheral.name} found on GPIO${entry.pin} (ROM ${rom})`,
          found: `GPIO${entry.pin}`,
          checkedAt,
        }
      }
    }
  }
  return {
    state: 'missing',
    reason: `${peripheral.name} not found on GPIO ${usable.map((e) => e.pin).join(', ')}${family === null ? '' : ` (no ROM of family ${hex(family)})`}`,
    checkedAt,
  }
}

/**
 * Problems and call names per opcode of a catalogue against an API.
 * @param blocks - a resolved catalogue
 * @param api - the API in force
 * @param options - the main module and the extra modules (a pack's driver)
 * @param options.module - the board's main module
 * @param options.modules - extra modules (a pack's driver)
 * @returns opcode -> call checks
 */
function callChecks(
  blocks: BoardBlocks,
  api: BoardApi | null,
  options: { module: string; modules?: Record<string, ReturnType<typeof moduleFromPython>> },
): Map<string, CallCheck[]> {
  const out = new Map<string, CallCheck[]>()
  const problems = new Map<string, Problem[]>()
  if (api) {
    for (const problem of auditBlocks(blocks, api, options)) {
      if (!problems.has(problem.opcode)) problems.set(problem.opcode, [])
      problems.get(problem.opcode)?.push(problem)
    }
  }
  for (const [opcode, calls] of extractCalls(blocks)) {
    const seen = new Map<string, CallCheck>()
    for (const call of calls) {
      if (call.onExpression || seen.has(call.name)) continue
      const problem = (problems.get(opcode) ?? []).find((p) => p.call === call.name)
      seen.set(call.name, {
        name: call.name,
        ok: api !== null && !problem,
        ...(problem
          ? { detail: `${problem.kind}: ${problem.detail}` }
          : api
            ? {}
            : { detail: 'no API to check against' }),
      })
    }
    out.set(opcode, [...seen.values()])
  }
  return out
}

const stateOfCalls = (calls: CallCheck[], api: BoardApi | null): CapabilityState => {
  if (!api) return calls.length ? 'unknown' : 'ok'
  return calls.some((call) => !call.ok) ? 'missing' : 'ok'
}

const opcodesOf = (deviceId: string, blocks: BoardBlocks): Map<string, string> => {
  const out = new Map<string, string>()
  for (const category of blocks.categories) {
    for (const block of category.blocks) {
      if (block !== '---') out.set(block.opcode, `${deviceId}_${category.id}_${block.opcode}`)
    }
  }
  for (const hat of blocks.hats ?? []) out.set(hat.opcode, hat.opcode)
  return out
}

/**
 * Runs the check.
 * @param input - the board, the packs and what is known live
 * @returns the report
 */
export function checkCapabilities(input: CapabilityInput): CapabilityReport {
  const now = input.now ?? Date.now()
  const live = input.live ?? null
  const board = input.board
  const manifestVersion = board?.manifest.firmware?.apiVersion ?? board?.api?.apiVersion ?? null
  const liveApi = live?.api ?? null
  const api = liveApi ?? board?.api ?? null
  const apiState: ApiState = live?.apiState ?? 'no-board'
  const report: CapabilityReport = {
    board: board ? { id: board.id, deviceId: board.deviceId, name: board.name, features: [] } : null,
    api: {
      state: apiState,
      boardVersion: liveApi?.apiVersion ?? null,
      manifestVersion,
      source: liveApi ? 'live' : board?.api ? 'manifest' : 'none',
      firmwareVersion: live?.firmwareVersion ?? null,
      expectedVersion: live?.expectedVersion ?? board?.manifest.firmware?.version ?? null,
    },
    packs: {},
    blocks: {},
    probe: live?.probe ? { at: live.probe.at, ms: live.probe.result.ms } : null,
    checkedAt: now,
  }
  if (!board) return report

  const declared = capabilityFeaturesOf(board.manifest.features)
  const features = Array.from(new Set(declared.concat(capabilityFeaturesOf(live?.features))))
  report.board = { id: board.id, deviceId: board.deviceId, name: board.name, features }
  const hasFeatureList = (board.manifest.features ?? []).length > 0 || (live?.features ?? []).length > 0
  const module = board.manifest.python.module
  const apiVersionInForce = liveApi?.apiVersion ?? manifestVersion

  const boardOrigin: BlockOrigin = {
    kind: 'board',
    id: board.id,
    name: board.name,
    version: board.manifest.firmware?.version ?? null,
  }
  const boardChecks = callChecks(board.blocks, api, { module })
  // What another version of the board could run: only asked while the version's own API is the one in force.
  const fullApi = board.variant && !liveApi ? board.variant.fullApi : null
  const fullChecks = fullApi && fullApi !== api ? callChecks(board.blocks, fullApi, { module }) : null
  for (const [opcode, full] of opcodesOf(board.deviceId, board.blocks)) {
    const calls = boardChecks.get(opcode) ?? []
    const state = stateOfCalls(calls, api)
    const reasons: CapabilityReason[] = calls
      .filter((call) => !call.ok)
      .map((call) => ({ kind: 'call', text: `${call.name}: ${call.detail ?? 'not in the board API'}` }))
    if (state === 'missing' && fullChecks && stateOfCalls(fullChecks.get(opcode) ?? [], fullApi) === 'ok') {
      reasons.unshift({ kind: 'variant', text: `${board.name} ${board.variant?.name ?? ''} does not have this` })
    }
    if (!api) reasons.push({ kind: 'api', text: 'the board has no api.json to check the calls against' })
    report.blocks[full] = { state, reasons, requirements: [], calls, origin: boardOrigin, checkedAt: now }
  }

  for (const entry of input.packs) {
    const pack = entry.pack
    const requirements = (pack.requires?.features ?? []).slice()
    const origin: BlockOrigin = {
      kind: 'pack',
      id: entry.id,
      name: pack.name,
      url: entry.url ?? null,
      version: pack.version ?? null,
      hash: entry.hash ?? null,
    }
    const packReasons: CapabilityReason[] = []
    let packState: CapabilityState = 'ok'
    const peripherals: Record<string, PeripheralCapability> = {}
    if (entry.placeholder) {
      packState = 'missing'
      packReasons.push({ kind: 'pack', text: entry.placeholder.reason })
    } else {
      const apiSpec = pack.targets?.[board.id]?.api ?? pack.requires?.api
      if (apiSpec) {
        const satisfied = apiSatisfies(apiSpec, apiVersionInForce)
        if (satisfied === false) {
          packState = worstState(packState, 'missing')
          packReasons.push({
            kind: 'api',
            text: `needs API ${apiSpec}, the board ${liveApi ? 'has' : 'manifest says'} ${apiVersionInForce}`,
          })
        } else if (satisfied === null) {
          packState = worstState(packState, 'unknown')
          packReasons.push({
            kind: 'api',
            text: `needs API ${apiSpec}; the board's API version is not known`,
          })
        }
      }
      for (const feature of requirements) {
        if (features.includes(feature)) continue
        if (hasFeatureList) {
          packState = worstState(packState, 'missing')
          packReasons.push({
            kind: 'feature',
            requirement: feature,
            text: `needs ${feature}, which the board does not have`,
          })
        } else {
          packState = worstState(packState, 'unknown')
          packReasons.push({
            kind: 'feature',
            requirement: feature,
            text: `needs ${feature}; the board declares no features`,
          })
        }
      }
      for (const peripheral of pack.peripherals ?? []) {
        const state = peripheralState(peripheral, live?.probe ?? null, now)
        peripherals[peripheral.id] = state
        packState = worstState(packState, state.state)
        packReasons.push({ kind: 'peripheral', requirement: peripheral.id, text: state.reason })
      }
    }
    report.packs[entry.id] = { state: packState, reasons: packReasons, requirements, peripherals }
    const modules =
      entry.driver && pack.driver ? { [driverModuleName(pack.driver)]: moduleFromPython(entry.driver) } : {}
    const checks = entry.placeholder
      ? new Map<string, CallCheck[]>()
      : callChecks(entry.blocks, api, { module, modules })
    for (const [opcode, full] of opcodesOf(board.deviceId, entry.blocks)) {
      const calls = checks.get(opcode) ?? []
      const callState = entry.placeholder ? 'missing' : stateOfCalls(calls, api)
      const reasons: CapabilityReason[] = calls
        .filter((call) => !call.ok)
        .map((call) => ({ kind: 'call', text: `${call.name}: ${call.detail ?? 'not in the board API'}` }))
        .concat(packReasons)
      if (!api && !entry.placeholder)
        reasons.push({ kind: 'api', text: 'the board has no api.json to check the calls against' })
      report.blocks[full] = {
        state: worstState(callState, packState),
        reasons,
        requirements,
        calls,
        origin,
        checkedAt: now,
      }
    }
  }
  return report
}

/** The one suggested action per state, for tooltips. */
const ACTIONS: Record<CapabilityState, string> = {
  ok: 'Ready to use.',
  unknown: 'Connect the board and press Refresh to check, or confirm the wiring yourself.',
  missing: 'Fix the reason above (reflash, add the peripheral or remove the block) before uploading.',
}

const timeText = (at: number): string => {
  const d = new Date(at)
  return Number.isNaN(d.getTime()) ? '' : d.toTimeString().slice(0, 8)
}

/**
 * The tooltip of a block from the report: origin, calls checked, requirements with their reasons, probe outcome
 * and time, one suggested action. Each line is English, said through `say` (the app's language, `makeTranslator`);
 * names, versions, marks and addresses stay as they are.
 * @param report - the last report
 * @param opcode - the full opcode (`spotpear_pin_setDigitalOutput`) or hat opcode
 * @param say - text -> text in the app's language
 * @returns multi-line text, or null when the report does not know the block
 */
export function blockTooltip(
  report: CapabilityReport | null,
  opcode: string,
  say: (text: string) => string = (text) => text,
): string | null {
  if (!report || !Object.prototype.hasOwnProperty.call(report.blocks, opcode)) return null
  const block = report.blocks[opcode]
  const lines: string[] = [`${BADGE_TEXT[block.state]} ${say(describeState(block.state))}`]
  const origin = block.origin
  if (origin.kind === 'board') {
    lines.push(say(`From board ${origin.name}${origin.version ? ` (firmware ${origin.version})` : ''}`))
  } else {
    lines.push(say(`From pack ${say(origin.name)}${origin.version ? ` ${origin.version}` : ''}`))
    if (origin.url) lines.push(`  ${origin.url}`)
    if (origin.hash) lines.push(`  hash ${origin.hash.slice(0, 12)}…`)
  }
  if (block.calls.length) {
    lines.push(
      say(
        `Calls (${report.api.source === 'live' ? `board API ${report.api.boardVersion}` : report.api.source === 'manifest' ? `manifest API ${report.api.manifestVersion}` : 'no API'}):`,
      ),
    )
    for (const call of block.calls)
      lines.push(`  ${call.ok ? '✓' : '✗'} ${call.name}()${call.ok ? '' : ` — ${say(call.detail ?? 'missing')}`}`)
  }
  if (block.requirements.length) {
    lines.push(say('Requires:'))
    for (const feature of block.requirements) {
      const reason = block.reasons.find((r) => r.kind === 'feature' && r.requirement === feature)
      lines.push(`  ${reason ? '✗' : '✓'} ${feature}${reason ? ` — ${say(reason.text)}` : ''}`)
    }
  }
  const peripheralReasons = block.reasons.filter((r) => r.kind === 'peripheral')
  if (peripheralReasons.length) {
    lines.push(
      say(
        `Peripherals${report.probe ? ` (probed ${timeText(report.probe.at)}${report.probe.ms !== undefined ? `, ${report.probe.ms} ms` : ''})` : ' (not probed)'}:`,
      ),
    )
    for (const reason of peripheralReasons) {
      const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)
      const peripheralId = reason.requirement ?? ''
      const state: CapabilityState =
        has(report.packs, block.origin.id) && has(report.packs[block.origin.id].peripherals, peripheralId)
          ? report.packs[block.origin.id].peripherals[peripheralId].state
          : 'unknown'
      lines.push(`  ${BADGE_TEXT[state]} ${say(reason.text)}`)
    }
  }
  for (const reason of block.reasons) {
    if (reason.kind === 'feature' || reason.kind === 'peripheral' || reason.kind === 'call') continue
    lines.push(say(reason.text))
  }
  lines.push(say(ACTIONS[block.state]))
  return lines.join('\n')
}

/**
 * A one-line description of a state.
 * @param state - ok, unknown or missing
 * @returns the sentence the tooltip opens with
 */
export function describeState(state: CapabilityState): string {
  return state === 'ok'
    ? 'Works on this board'
    : state === 'unknown'
      ? 'Cannot be determined'
      : 'Cannot run on this board'
}

/**
 * The opcodes a program uses whose state is `missing`: the upload gate (docs section 5, "Upload is blocked only
 * by ✗ blocks the project uses").
 * @param report - the last report
 * @param opcodes - the opcodes the project uses
 * @returns the offending opcodes, in the given order, without duplicates
 */
export function missingOpcodes(report: CapabilityReport | null, opcodes: Iterable<string>): string[] {
  if (!report) return []
  const out: string[] = []
  for (const opcode of opcodes) {
    if (!Object.prototype.hasOwnProperty.call(report.blocks, opcode)) continue
    if (report.blocks[opcode].state === 'missing' && !out.includes(opcode)) out.push(opcode)
  }
  return out
}
