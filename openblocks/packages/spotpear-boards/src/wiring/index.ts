/** The wiring model, its files and the electrical checker (docs/design-wiring.md). */
export { resolveBindings } from './bindings'
export { bundledRules, DEFAULT_RULES, loadBundledParts, loadBundledRuleSets, withManifestPins } from './catalogue'
export {
  checkConnection,
  checkDiagram,
  connectionTargets,
  mergeRuleSets,
  type ConnectionCheck,
  type TargetState,
} from './check'
export { layoutPart, rotateLayout, type PartLayout, type PinPlace } from './geometry'
export { buildNets, splitRef, type NetPin, type Nets } from './nets'
export {
  assertDiagram,
  assertPart,
  assertRules,
  INSTANCE_ID,
  parseYaml,
  PIN_ID,
  validateDiagram,
  validatePart,
  validateRules,
} from './parse'
export {
  CHECKS,
  DIAGRAM_VERSION,
  HEADER_SIDES,
  LEVELS,
  PART_KINDS,
  PART_VERSION,
  PIN_TYPES,
  RULES_VERSION,
  type Catalogue,
  type CheckName,
  type DerivedBus,
  type Diagram,
  type DiagramPart,
  type DiagramWire,
  type HeaderSide,
  type Level,
  type MatrixRule,
  type Net,
  type PartDefinition,
  type PartHeader,
  type PartI2c,
  type PartKind,
  type PartPin,
  type PinBinding,
  type PinRef,
  type PinType,
  type RuleSet,
  type SignalRule,
  type TagRule,
  type Verdict,
  type WiringBindings,
} from './types'
