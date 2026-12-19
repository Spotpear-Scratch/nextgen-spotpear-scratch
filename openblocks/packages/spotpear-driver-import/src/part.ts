/**
 * A generic `part.yaml` per way of wiring (docs/design-driver-import.md, "The part per bus"): the header of the
 * common module and the pins' roles. Voltages and currents are left for a person to fill in from the datasheet:
 * a fact that is not stated yields no finding in the wiring check, a wrong one yields a wrong finding.
 */

export interface PartDraftOptions {
  id: string
  name: string
  description: string
  category: string
  /** The pack the part loads in the Code tab. */
  pack: string
  bus: 'i2c' | 'spi' | 'data-pin'
  /** I2C addresses, the default first. */
  addresses?: string[]
}

const HEADERS: Record<PartDraftOptions['bus'], { pins: string[]; roles: Record<string, string> }> = {
  i2c: {
    pins: ['VCC', 'GND', 'SCL', 'SDA'],
    roles: { SCL: 'open-drain, role: i2c.scl', SDA: 'open-drain, role: i2c.sda' },
  },
  spi: {
    pins: ['VCC', 'GND', 'SCK', 'MOSI', 'MISO', 'CS'],
    roles: {
      SCK: 'in, role: spi.sck',
      MOSI: 'in, role: spi.mosi',
      MISO: 'out, role: spi.miso',
      CS: 'in, role: spi.cs',
    },
  },
  'data-pin': { pins: ['VCC', 'DATA', 'GND'], roles: { DATA: 'open-drain, role: onewire.data' } },
}

/**
 * The part's YAML text.
 * @param options - names, the pack, the bus
 * @returns `part.yaml`, with a comment saying what is left to fill in
 */
export function draftPart(options: PartDraftOptions): string {
  const header = HEADERS[options.bus]
  const lines = [
    '# yaml-language-server: $schema=../../schema/part.schema.json',
    `# Drafted by @spotpear/driver-import: add the supply range (needs), the current and the pins' tolerance from the`,
    '# datasheet of the module.',
    'part: 1',
    `id: ${options.id}`,
    `name: ${options.name}`,
    'kind: module',
    `category: ${options.category}`,
    `description: ${options.description}`,
    `pack: ${options.pack}`,
  ]
  if (options.bus === 'i2c') {
    lines.push('onboard: [i2c-pullups]')
    if (options.addresses?.length) lines.push(`i2c:`, `  addresses: [${options.addresses.join(', ')}]`)
  }
  lines.push('headers:', `  - { id: J1, side: left, pins: [${header.pins.join(', ')}] }`, 'pins:')
  for (const pin of header.pins) {
    if (pin === 'VCC') lines.push('  VCC: { type: power-in }')
    else if (pin === 'GND') lines.push('  GND: { type: ground }')
    else lines.push(`  ${pin}: { type: ${header.roles[pin]} }`)
  }
  return lines.join('\n') + '\n'
}
