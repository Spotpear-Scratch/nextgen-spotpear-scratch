/**
 * What a diagram means for the program: which board pin each module pin lands on, which buses the wires imply and
 * which block packs the placed parts ask for. The Code tab's pin plan and the generator read this instead of pin
 * dropdowns and enable blocks when a project has a diagram.
 */
import { buildNets, membersOf, netAt, type NetPin } from './nets'
import type { Catalogue, DerivedBus, Diagram, PinBinding, WiringBindings } from './types'

/**
 * Resolves a diagram against the programmable board (the first placed part of kind `board`).
 * @param diagram - the placed parts and wires
 * @param catalogue - the part definitions by id
 * @returns the board, one binding per module pin that carries a signal, the buses and the packs
 */
export function resolveBindings(diagram: Diagram, catalogue: Catalogue): WiringBindings {
  const nets = buildNets(diagram, catalogue)
  const board = diagram.parts.find((p) => catalogue[p.part]?.kind === 'board') ?? null
  const pins: PinBinding[] = []
  const landed = new Map<string, NetPin>()

  for (const p of nets.pins.values()) {
    if (p.part.kind !== 'module' || p.pin.role === undefined) continue
    const onBoard = membersOf(nets, netAt(nets, p.ref)).filter(
      (m) => board !== null && m.instance.id === board.id && m.pin.caps !== undefined,
    )
    // A signal that reaches two processor pins has no single pin to program: leave it unbound.
    const target = onBoard.length === 1 ? onBoard[0] : null
    if (target) landed.set(p.ref, target)
    pins.push({
      instance: p.instance.id,
      pin: p.pin.id,
      role: p.pin.role,
      boardPin: target && {
        instance: target.instance.id,
        pin: target.pin.id,
        label: target.pin.label,
        gpio: target.pin.gpio ?? null,
        firmwareId: target.pin.firmwareId ?? null,
      },
    })
  }

  const buses = new Map<string, DerivedBus>()
  const join = (protocol: DerivedBus['protocol'], busPins: Record<string, string>, instance: string): void => {
    const id = `${protocol}|${Object.entries(busPins)
      .map(([role, pin]) => `${role}=${pin}`)
      .join('|')}`
    const bus = buses.get(id)
    if (bus) bus.parts.push(instance)
    else buses.set(id, { protocol, pins: busPins, parts: [instance] })
  }
  for (const instance of diagram.parts) {
    const part = catalogue[instance.part]
    if (part?.kind !== 'module') continue
    const at = (role: string): string | undefined => {
      const pin = Object.values(part.pins).find((p) => p.role === role)
      return pin && landed.get(`${instance.id}:${pin.id}`)?.pin.id
    }
    const sda = at('i2c.sda')
    const scl = at('i2c.scl')
    if (sda && scl) join('i2c', { sda, scl }, instance.id)
    // The module's TX lands on the board pin that receives, and the other way round.
    const rx = at('uart.tx')
    const tx = at('uart.rx')
    if (rx && tx) join('uart', { tx, rx }, instance.id)
  }

  const packs: string[] = []
  for (const instance of diagram.parts) {
    const pack = catalogue[instance.part]?.pack
    if (pack && !packs.includes(pack)) packs.push(pack)
  }
  return { board: board?.id ?? null, pins, buses: [...buses.values()], packs }
}
