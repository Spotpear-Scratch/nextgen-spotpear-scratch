/**
 * Parameters of a placed part: values the user sets per instance (a resistor's ohms, a supply's volts), declared
 * in `part.yaml` under `params` and saved in the instance's `config` in the base unit. A pin fact may name one
 * (`volts: $voltage`); `resolvePart` gives the part as the checker reads it for one instance.
 */
import type { DiagramPart, PartDefinition, PartParam, PartPin } from './types'

/**
 * The value of a parameter on a placed part: what its `config` says when that fits the declaration, the default
 * otherwise.
 * @param param - the parameter's declaration
 * @param config - the instance's settings
 * @returns the value, in the base unit for a number
 */
export function paramValue(param: PartParam, config: DiagramPart['config']): number | string | boolean {
  const value = config && Object.hasOwn(config, param.id) ? config[param.id] : undefined
  if (param.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return param.default
    if (param.min !== undefined && value < param.min) return param.min
    if (param.max !== undefined && value > param.max) return param.max
    return value
  }
  if (param.type === 'choice') {
    return typeof value === 'string' && (param.options ?? []).includes(value) ? value : param.default
  }
  return typeof value === 'boolean' ? value : param.default
}

/**
 * A part definition with the facts its parameters set filled in for one instance.
 * @param part - the part definition
 * @param config - the instance's settings
 * @returns the part to check; the same object when the part has no parameters or the settings are the defaults
 */
export function resolvePart(part: PartDefinition, config?: DiagramPart['config']): PartDefinition {
  if (!part.params || !config) return part
  const params = part.params
  let pins: Record<string, PartPin> | null = null
  for (const pin of Object.values(part.pins)) {
    if (!pin.from) continue
    const resolved = { ...pin }
    let changed = false
    for (const [fact, paramId] of Object.entries(pin.from) as [keyof NonNullable<PartPin['from']>, string][]) {
      const param = Object.hasOwn(params, paramId) ? params[paramId] : null
      const value = param ? paramValue(param, config) : undefined
      if (typeof value === 'number' && value !== pin[fact]) {
        resolved[fact] = value
        changed = true
      }
    }
    if (changed) {
      pins ??= { ...part.pins }
      pins[pin.id] = resolved
    }
  }
  return pins ? { ...part, pins } : part
}

/**
 * A number with the unit that reads best: 4700 with `{Ω: 1, kΩ: 1000}` is "4.7 kΩ".
 * @param value - the value in the base unit
 * @param units - unit name -> how many base units it is
 * @returns the unit to show the value in, and the value in that unit
 */
export function bestUnit(value: number, units: Record<string, number>): { unit: string; value: number } {
  const sorted = Object.entries(units).sort((a, b) => a[1] - b[1])
  let [unit, factor] = sorted[0]
  for (const [name, size] of sorted) {
    if (Math.abs(value) >= size) [unit, factor] = [name, size]
  }
  return { unit, value: Number((value / factor).toPrecision(6)) }
}

/**
 * A parameter's value as text for the drawing and the details pane.
 * @param param - the parameter's declaration
 * @param value - its value, in the base unit for a number
 * @returns for example "4.7 kΩ"
 */
export function formatParam(param: PartParam, value: number | string | boolean): string {
  if (typeof value !== 'number') return String(value)
  if (!param.units) return String(value)
  const best = bestUnit(value, param.units)
  return `${best.value} ${best.unit}`
}
