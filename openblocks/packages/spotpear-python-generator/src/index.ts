/*
 * @spotpear/python-generator
 *
 * A port of OpenBlock's `Blockly.Python` generator (openblock-blocks, 2019 scratch-blocks API) to the Blockly 12
 * `CodeGenerator` API used by scratch-blocks 2.x.
 *
 * Usage:
 *
 *   import {createPythonGenerator} from '@spotpear/python-generator';
 *   const python = createPythonGenerator();
 *   const code = python.workspaceToCode(workspace);
 *
 * scratch-blocks 2.x bundles its own copy of Blockly core. If your app only has scratch-blocks (and not a separate
 * `blockly` package instance), pass it so the generator subclasses *that* `CodeGenerator`:
 *
 *   import * as ScratchBlocks from 'scratch-blocks';
 *   const python = createPythonGenerator({Blockly: ScratchBlocks});
 */
export { registerAllBlocks, registerCoreBlocks, registerLegacySpotpearBlocks } from './blocks/index'
export { BUILTINS } from './board/builtins'
export {
  type BoardBlockRegistration,
  defineBoardBlocks,
  type DefineBoardBlocksOptions,
} from './board/define-board-blocks'
export { requireApiVersion } from './board/require-api'
export { compileTemplate, renderTemplate, type CompiledTemplate, type RenderContext } from './board/template-runtime'
export {
  type BlocklyNamespace,
  type BoardDefinition,
  type Bucket,
  bundledSpotpearC3,
  createPythonGenerator,
  getPythonGeneratorClass,
  LEGACY_VARIANTS,
  type LegacyVariant,
  type PythonBlockHandler,
  type GeneratorWiring,
  type PythonGenerator,
  type PythonGeneratorConstructor,
  type PythonGeneratorOptions,
  RESERVED_WORDS,
} from './generator'
export { ORDER_ALIASES, type OrderAliases, PyOrder } from './order'
