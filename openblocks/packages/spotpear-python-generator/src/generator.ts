/**
 * Core of the Python generator, ported from openblock-blocks/generators/python.js (Blockly.Python) to the Blockly 12
 * `CodeGenerator` class API.
 *
 * Output is intended to be byte-identical to the old generator. Where the old behaviour is a bug it has been
 * preserved and is marked with "LEGACY".
 */
import { getBundledBoard, type BoardBlocks, type BoardPython } from '@spotpear/boards'
import type { Block, CodeGenerator, Names, Workspace } from 'blockly/core'
import * as DefaultBlockly from 'blockly/core'
import { registerCoreBlocks, registerLegacySpotpearBlocks } from './blocks/index'
import { defineBoardBlocks } from './board/define-board-blocks'
import { ORDER_ALIASES, type OrderAliases, PyOrder } from './order'

/**
 * The Blockly namespace a generator is built on: `blockly/core`, or scratch-blocks 2.x, which re-exports it from its
 * own bundled copy of Blockly core.
 */
export type BlocklyNamespace = typeof import('blockly/core')

/**
 * The two openblock-blocks commits of the old generator that this port covers. They differ only in
 * `event_whenspotpearbegin` (extra imports) and in whether the SpotPear display handlers strip one pair of
 * parentheses from operands:
 *
 *  - 'fb562ce6' (2025-10-07 14:20, "fix timer callback ...") — the build that shipped in the old GUI and is the
 *    golden reference of tools/legacy-python-generator. DEFAULT.
 *  - 'ff3a7402' (2025-10-07 23:57, "quick and dirty fix to the double parenthesis problem") — a later working-tree
 *    snapshot.
 */
export type LegacyVariant = 'fb562ce6' | 'ff3a7402'

/** Every `LegacyVariant`, in chronological order. */
export const LEGACY_VARIANTS: readonly LegacyVariant[] = Object.freeze(['fb562ce6', 'ff3a7402'])

/** Generated snippets keyed by name; `finish()` emits each bucket in insertion order. */
export type Bucket = Record<string, string>

/** A board whose blocks the generator should know: its device id, block catalogue and the manifest's `python`. */
export interface BoardDefinition {
  deviceId: string
  blocks: BoardBlocks
  python?: BoardPython
}

export interface PythonGeneratorOptions {
  /**
   * Blockly namespace to build on (`blockly/core` by default). Pass `ScratchBlocks` to subclass the `CodeGenerator`
   * bundled inside scratch-blocks 2.x instead of a second Blockly core.
   */
  Blockly?: BlocklyNamespace
  /** Which old-generator commit to reproduce; see `LEGACY_VARIANTS` (default `'fb562ce6'`). */
  legacyVariant?: LegacyVariant
  /**
   * Boards to install from their `blocks.json` data (see `defineBoardBlocks`). Default: the bundled SpotPear C3
   * of `@spotpear/boards`. Pass `[]` for a generator with only the core Scratch blocks and add boards later.
   */
  boards?: BoardDefinition[]
}

/** What the wiring diagram contributes to a program (`computeWiredPinPlan` and `codeWiring` of the boards package). */
export interface GeneratorWiring {
  /**
   * Part reference (`@servo-1:SIG`, the value a pin menu stores for a placed part) -> the board pin it is wired
   * to, as the menu would give it; null while the part is not wired to the board.
   */
  pins: Readonly<Record<string, string | null>>
  /** The enable blocks the wiring stands in for (a bus the wires imply): the block type and its argument texts. */
  engines: readonly { type: string; fields: Readonly<Record<string, string | null>> }[]
}

/**
 * A configured Python generator: Blockly 12's `CodeGenerator` plus the members the old `Blockly.Python` had.
 *
 * The output buckets (`imports_` ... `loops_`, `customFunctionsArgName_`) and `nameDB_` are created by `init()`; the
 * buckets are deleted again by `finish()`, so block handlers may only rely on them while a workspace is being
 * generated.
 */
export interface PythonGenerator extends CodeGenerator, OrderAliases {
  /**
   * The project's wiring as the program needs it; null (the default) for a project without a diagram. Set it
   * before `workspaceToCode`.
   */
  wiring: GeneratorWiring | null
  /**
   * Names the blocks of another board (a project that changed board keeps the blocks with no match): returns the
   * text of the `# ✗` comment such a block writes instead of its Python, or null for a block of this board. Null
   * (the default) when every block is the board's.
   */
  otherBoard: ((block: Block) => string | null) | null
  /** The Blockly namespace this generator was built against. */
  Blockly: BlocklyNamespace
  /** The order enum, for convenience. */
  PyOrder: typeof PyOrder
  /** Which old-generator commit to reproduce (see LEGACY_VARIANTS). */
  legacyVariant: LegacyVariant
  /** True until a `control_forever` under a begin hat emits `repeat()`. */
  firstLoop: boolean
  /** Opcodes of the hats that start the main program (`event_whenspotpearbegin` and every board's `begin` hat). */
  beginHatTypes: Set<string>
  /**
   * Whether a block type is a begin hat (`control_forever` directly under one becomes the main loop).
   * @param type - a block type
   * @returns true for a begin hat
   */
  isBeginHat(type: string): boolean
  /** Variable/procedure name database (`Blockly.Names`), created by the first `init()` and reset by every later one. */
  nameDB_: Names
  /** Old name of `nameDB_`. */
  readonly variableDB_: Names
  /** `import x` lines, printed first. */
  imports_: Bucket
  /** Custom (procedure) function definitions, printed after the imports. */
  customFunctions_: Bucket
  /** Safe names of custom function arguments, keyed by the argument's display name. */
  customFunctionsArgName_: Bucket
  /** Hat functions (`def on_button_a(): ...`), printed after the custom functions. */
  libraries_: Bucket
  /** Variable initialisations (`x = 0`, `l = []`), printed after the libraries. */
  variables_: Bucket
  /** Engine lines (`enable_i2c(1, 2, 5, 100)`), printed before the setups (hoisted enable blocks). */
  engines_: Bucket
  /** Setup statements, printed before the code. */
  setups_: Bucket
  /** Body lines of `def repeat():`, the button/pin hat poller. */
  loops_: Bucket
  /**
   * Encode a string as a properly escaped Python string, complete with quotes.
   * @param string - text to encode
   * @returns the Python string literal
   */
  quote_(string: string): string
  /**
   * Whether a block belongs to a program tree (see `check_` in the class for the rules).
   * @param block - block to check
   * @returns false for naked reporters and stacks without a hat
   */
  check_(block: Block): boolean
  /**
   * Common tasks for generating Python from blocks: comments, indentation and the following blocks.
   * @param block - the current block
   * @param code - the Python code created for this block
   * @param thisOnly - true to generate code for only this statement
   * @returns the code with comments and subsequent blocks added
   */
  scrub_(block: Block, code: string | null, thisOnly?: boolean): string
}

/** The class returned by `getPythonGeneratorClass()`. */
export type PythonGeneratorConstructor = new () => PythonGenerator

/** A `forBlock` handler of a `PythonGenerator`. */
export type PythonBlockHandler = (block: Block, generator: PythonGenerator) => [string, number] | string | null

// Inside `definePythonGeneratorClass` the class is also called PythonGenerator, so the interface needs another name.
type PythonGeneratorApi = PythonGenerator

/**
 * List of illegal variable names (verbatim from the old python.js).
 * This is not intended to be a security feature.
 */
export const RESERVED_WORDS =
  // import keyword
  // print ','.join(keyword.kwlist)
  // http://docs.python.org/reference/lexical_analysis.html#keywords
  'and,as,assert,break,class,continue,def,del,elif,else,except,exec,' +
  'finally,for,from,global,if,import,in,is,lambda,not,or,pass,print,raise,' +
  'return,try,while,with,yield,' +
  // http://docs.python.org/library/constants.html
  'True,False,None,NotImplemented,Ellipsis,__debug__,quit,exit,copyright,' +
  'license,credits,' +
  // http://docs.python.org/library/functions.html
  'abs,divmod,input,open,staticmethod,all,enumerate,int,ord,str,any,eval,' +
  'isinstance,pow,sum,basestring,execfile,issubclass,print,super,bin,file,' +
  'iter,property,tuple,bool,filter,len,range,type,bytearray,float,list,' +
  'raw_input,unichr,callable,format,locals,reduce,unicode,chr,frozenset,' +
  'long,reload,vars,classmethod,getattr,map,repr,xrange,cmp,globals,max,' +
  'reversed,zip,compile,hasattr,memoryview,round,__import__,complex,hash,' +
  'min,set,apply,delattr,help,next,setattr,buffer,dict,hex,object,slice,' +
  'coerce,dir,id,oct,sorted,intern,' +
  // Used by code generator
  'count'

/** scratch-blocks' `LIST_VARIABLE_TYPE` (old `Blockly.LIST_VARIABLE_TYPE`). */
const LIST_VARIABLE_TYPE = 'list'

/** The buckets `init()` creates and `finish()` deletes. */
type BucketName =
  'imports_' | 'libraries_' | 'variables_' | 'setups_' | 'loops_' | 'customFunctions_' | 'customFunctionsArgName_'
const BUCKETS: readonly BucketName[] = [
  'imports_',
  'libraries_',
  'variables_',
  'setups_',
  'loops_',
  'customFunctions_',
  'customFunctionsArgName_',
]

const classCache = new WeakMap<BlocklyNamespace, PythonGeneratorConstructor>()

/**
 * Returns the `PythonGenerator` class bound to a particular Blockly namespace. The class is created lazily and
 * cached per namespace because scratch-blocks 2.x bundles its own Blockly core, so `ScratchBlocks.CodeGenerator`
 * and `blockly/core`'s `CodeGenerator` may be different classes.
 * @param Blockly - namespace whose `CodeGenerator` the class extends (defaults to `blockly/core`)
 * @returns the class bound to that namespace
 */
export function getPythonGeneratorClass(Blockly: BlocklyNamespace = DefaultBlockly): PythonGeneratorConstructor {
  let cls = classCache.get(Blockly)
  if (!cls) {
    cls = definePythonGeneratorClass(Blockly)
    classCache.set(Blockly, cls)
  }
  return cls
}

/**
 * The bundled SpotPear C3 as a `BoardDefinition`.
 * @returns device id, blocks and `python` section of `boards/spotpear-c3-minitv-144`
 */
export function bundledSpotpearC3(): BoardDefinition {
  const { manifest, blocks } = getBundledBoard('spotpear-c3-minitv-144')
  return { deviceId: manifest.deviceId, blocks, python: manifest.python }
}

/**
 * Creates a fully configured Python generator instance: the core Scratch blocks plus the blocks of every board in
 * `options.boards` (the bundled C3 by default), installed from their `blocks.json` templates. The `ff3a7402`
 * legacy variant differs from the C3 data in a few display handlers, so it keeps the hand-written handlers of
 * `blocks/spotpear.ts` / `blocks/event.ts` on top.
 * @param options - which Blockly namespace to build on, which boards to install and which old-generator variant
 * @returns a new instance with every supported block registered
 */
export function createPythonGenerator(options: PythonGeneratorOptions = {}): PythonGenerator {
  const Blockly = options.Blockly ?? DefaultBlockly
  const PythonGenerator = getPythonGeneratorClass(Blockly)
  const generator = new PythonGenerator()
  if (options.legacyVariant) {
    if (!LEGACY_VARIANTS.includes(options.legacyVariant)) {
      throw new Error(
        `Unknown legacyVariant "${options.legacyVariant}" (expected one of ${LEGACY_VARIANTS.join(', ')})`,
      )
    }
    generator.legacyVariant = options.legacyVariant
  }
  registerCoreBlocks(generator)
  for (const board of options.boards ?? [bundledSpotpearC3()]) {
    defineBoardBlocks(generator, board.blocks, { deviceId: board.deviceId, python: board.python })
  }
  if (generator.legacyVariant === 'ff3a7402') {
    registerLegacySpotpearBlocks(generator)
  }
  return generator
}

/**
 * Builds the `PythonGenerator` class on a Blockly namespace's `CodeGenerator`.
 * @param Blockly - Blockly namespace whose `CodeGenerator` and `Names` to use
 * @returns the new class
 */
function definePythonGeneratorClass(Blockly: BlocklyNamespace): PythonGeneratorConstructor {
  const NameType = Blockly.Names.NameType
  // Old `Blockly.INPUT_VALUE` (=1). Blockly 12 exposes it as inputs.inputTypes.VALUE.
  const INPUT_VALUE = Blockly.inputs.inputTypes.VALUE

  // The constructor adds the ORDER_* aliases with Object.assign; widening the base class type lets the subclass
  // inherit their declarations instead of declaring each one.
  const Base = Blockly.CodeGenerator as new (name: string) => CodeGenerator & OrderAliases

  class PythonGenerator extends Base implements PythonGeneratorApi {
    declare Blockly: BlocklyNamespace
    declare PyOrder: typeof PyOrder
    declare legacyVariant: LegacyVariant
    declare firstLoop: boolean
    declare beginHatTypes: Set<string>
    wiring: GeneratorWiring | null = null
    otherBoard: ((block: Block) => string | null) | null = null
    declare nameDB_: Names
    declare imports_: Bucket
    declare customFunctions_: Bucket
    declare customFunctionsArgName_: Bucket
    declare libraries_: Bucket
    declare variables_: Bucket
    declare engines_: Bucket
    declare setups_: Bucket
    declare loops_: Bucket

    constructor() {
      super('Python')
      /** define indent (old `Blockly.Python.INDENT`) */
      this.INDENT = '  '
      /** True until a `control_forever` under a begin hat emits `repeat()`. */
      this.firstLoop = true
      /** The hand-written C3 hat is always a begin hat; boards add theirs in `defineBoardBlocks`. */
      this.beginHatTypes = new Set(['event_whenspotpearbegin'])
      this.addReservedWords(RESERVED_WORDS)
      // ORDER_ATOMIC, ORDER_FUNCTION_CALL, ... for old-style handler code.
      Object.assign(this, ORDER_ALIASES)
      /** The Blockly namespace this generator was built against. */
      this.Blockly = Blockly
      /** The order enum, for convenience. */
      this.PyOrder = PyOrder
      /** Which old-generator commit to reproduce (see LEGACY_VARIANTS). */
      this.legacyVariant = 'fb562ce6'
    }

    /**
     * Old name of `nameDB_`.
     * @returns the variable/procedure name database
     */
    get variableDB_(): Names {
      return this.nameDB_
    }

    /**
     * Whether a block type is a begin hat.
     * @param type - a block type
     * @returns true when `control_forever` directly under it is the main loop
     */
    isBeginHat(type: string): boolean {
      return this.beginHatTypes.has(type)
    }

    /**
     * Initialise the database of variable names and the output buckets.
     * @param workspace - Workspace to generate code from.
     */
    init(workspace: Workspace): void {
      super.init(workspace)
      // Create a dictionary of imports to be printed at head.
      this.imports_ = Object.create(null) as Bucket
      // Create a dictionary of custom function definitions to be printed after imports.
      this.customFunctions_ = Object.create(null) as Bucket
      // Create a dictionary of custom args safe name. Avoid generating multiple
      // security names with different suffixes due to multiple uses of getName.
      this.customFunctionsArgName_ = Object.create(null) as Bucket
      // Create a dictionary of libraries to be printed after custom functions.
      this.libraries_ = Object.create(null) as Bucket
      // Create a dictionary of variables to be printed after libraries.
      this.variables_ = Object.create(null) as Bucket
      // Create a dictionary of engine lines (hoisted enable blocks) to be printed before the setups.
      this.engines_ = Object.create(null) as Bucket
      // Create a dictionary of setups to be printed before code.
      this.setups_ = Object.create(null) as Bucket
      // Create a dictionary of loops to be printed after code.
      this.loops_ = Object.create(null) as Bucket

      // `CodeGenerator` declares `nameDB_` optional: the first init() creates it, later ones only reset it.
      const nameDB = this.nameDB_ as Names | undefined
      if (nameDB) {
        nameDB.reset()
      } else {
        this.nameDB_ = new Blockly.Names(this.RESERVED_WORDS_)
      }
      this.nameDB_.setVariableMap(workspace.getVariableMap())

      // Old: Blockly.Variables.allVariables(workspace) === workspace.getAllVariables()
      const variables = workspace.getVariableMap().getAllVariables()
      for (let x = 0; x < variables.length; x++) {
        const variable = variables[x]
        const name = variable.getName()
        const type = variable.getType()
        // NOTE: the old code passes the variable *name* (not id) to getName; with a
        // variable map set the id lookup fails and the name is used as-is, which is
        // exactly what Blockly 12's Names does too.
        if (type === LIST_VARIABLE_TYPE) {
          this.variables_[x] = `${this.nameDB_.getName(name, NameType.VARIABLE)} = []`
        } else {
          this.variables_[x] = `${this.nameDB_.getName(name, NameType.VARIABLE)} = 0`
        }
      }
      this.isInitialized = true
    }

    /**
     * Prepend the generated code with the variable definitions etc.
     * @param code - Generated code.
     * @returns Completed code.
     */
    finish(code: string): string {
      // The engines of the buses the wiring implies, through the handler of their enable block: it reads the
      // arguments as fields, so a stand-in with the texts is all it needs.
      for (const engine of this.wiring?.engines ?? []) {
        const handler = this.forBlock[engine.type] as PythonBlockHandler | undefined
        const standIn = {
          type: engine.type,
          getFieldValue: (name: string): string | null => engine.fields[name] ?? null,
          getInput: (): null => null,
        }
        handler?.(standIn as unknown as Block, this)
      }
      const imports = Object.values(this.imports_)
      const customFunctions = Object.values(this.customFunctions_)
      const libraries = Object.values(this.libraries_)
      const variables = Object.values(this.variables_)
      const setups = Object.values(this.engines_).concat(Object.values(this.setups_))
      const loops = Object.values(this.loops_)

      let ret = '# generated by OpenBlock\n'
      // imports
      if (imports.length !== 0) {
        ret += `${imports.join('\n')}\n\n`
      }
      // custom function definitions
      if (customFunctions.length !== 0) {
        ret += `${customFunctions.join('\n')}\n`
      }
      // libraries
      if (libraries.length !== 0) {
        ret += `${libraries.join('\n')}\n\n`
      }
      // def repeat
      if (loops.length !== 0) {
        ret += `def repeat():\n${this.INDENT}`
        ret += `${loops.join(`\n${this.INDENT}`)}\n\n`
      }
      // variables
      if (variables.length !== 0) {
        ret += `${variables.join('\n')}\n\n`
      }
      // setups
      if (setups.length !== 0) {
        ret += `${setups.join('\n')}\n\n`
      }

      ret += `${code}\n`

      // repeat
      if (loops.length !== 0) {
        // if there is no loop add a empty loop function.
        if (this.firstLoop) {
          ret += `while True:\n${this.INDENT}repeat()\n\n`
          // replace the useless pass.
          ret = ret.replace(/\npass\n/g, '')
        }
      } else {
        // if no repeat delete all repeat() call in code.
        // LEGACY: `repeat()` directly after a `:` line becomes `pass`, but the
        // indentation is computed from the first whitespace run of the match,
        // which starts with the "\n" itself, so `pass` gets one extra space.
        // Preserved for byte-identical output.
        const repeatFunctions = ret.match(/:\n *repeat\(\)\n/g) ?? []
        for (const func of repeatFunctions) {
          const spaceLength = /\s+/.exec(func)?.[0].length ?? 0
          ret = ret.replace(/:\n *repeat\(\)\n/, `:\n${' '.repeat(spaceLength)}pass\n`)
        }
        ret = ret.replace(/ *repeat\(\)\n/g, '')
      }

      // Clean up temporary data (the buckets only exist between init() and finish()).
      for (const bucket of BUCKETS) {
        delete (this as Partial<Record<BucketName, Bucket>>)[bucket]
      }
      this.nameDB_.reset()
      this.firstLoop = true
      this.isInitialized = false

      return ret
    }

    /**
     * Old `blockToCode` ran `check_` before generating anything. A block of another board (`otherBoard`) writes a
     * `# ✗` comment: a reporter gives `None`, a statement goes on with the blocks after it, and a hat leaves out
     * its stack, which would otherwise run at the top of the program.
     * @param block - block to generate code for
     * @param thisOnly - true to generate code for only this statement
     * @returns the block's code, or `''` for a block `check_` rejects
     */
    override blockToCode(block: Block | null, thisOnly?: boolean): string | [string, number] {
      if (block && !this.check_(block)) {
        return ''
      }
      const other = block && this.otherBoard?.(block)
      if (block && other) {
        const comment = `# ✗ ${other}\n`
        if (block.outputConnection) {
          this.setups_[`otherBoard_${block.id}`] = comment.trimEnd()
          return ['None', PyOrder.ATOMIC]
        }
        return this.scrub_(block, comment, block.previousConnection === null ? true : thisOnly)
      }
      return super.blockToCode(block, thisOnly)
    }

    /**
     * Old `valueToCode` returned '' for an input that does not exist on the block (Blockly 12 throws a
     * ReferenceError). Several old handlers rely on this, e.g. `spotpear_display_show` asks for a 'SIZE' *input*
     * while SIZE is actually a dropdown *field*.
     * @param block - block whose value input to generate
     * @param name - name of the value input
     * @param outerOrder - precedence of the surrounding expression
     * @returns the input's code, or `''` if the input does not exist
     */
    override valueToCode(block: Block, name: string, outerOrder: number): string {
      if (!block.getInput(name)) {
        return ''
      }
      return super.valueToCode(block, name, outerOrder)
    }

    /**
     * Same missing-input tolerance as `valueToCode`.
     * @param block - block whose statement input to generate
     * @param name - name of the statement input
     * @returns the input's code, or `''` if the input does not exist
     */
    override statementToCode(block: Block, name: string): string {
      if (!block.getInput(name)) {
        return ''
      }
      return super.statementToCode(block, name)
    }

    /**
     * Common tasks for generating Python from blocks.
     * Get comments for the specified block and any connected value blocks.
     * Remove the block's code which is unconnected to a hat block.
     * Add indent at the beginning of each line in custom function.
     * Calls any statements following this block.
     * @param block - The current block.
     * @param code - The Python code created for this block.
     * @param thisOnly - True to generate code for only this statement (Blockly 12 addition; the old generator had
     *     no such flag).
     * @returns Python code with comments and subsequent blocks added.
     */
    override scrub_(block: Block, code: string | null, thisOnly?: boolean): string {
      if (code === null || !this.check_(block)) {
        // Block has handled code generation itself.
        return ''
      }
      // Some value handlers return numbers (math_number, spotpear_display_rgb)
      // or undefined (argument reporter without a known name); the old code
      // stringified them implicitly through concatenation.
      code = String(code)
      let commentCode = ''
      // Only collect comments for blocks that aren't inline.
      if (!block.outputConnection?.targetConnection) {
        // Collect comment for this block.
        const comment = block.getCommentText()
        if (comment) {
          commentCode += `${this.prefixLines(comment, '# ')}\n`
        }
        // Collect comments for all value arguments.
        // Don't collect comments for nested statements.
        for (const input of block.inputList) {
          if (input.type === INPUT_VALUE) {
            const childBlock = input.connection?.targetBlock()
            if (childBlock) {
              const nested = this.allNestedComments(childBlock)
              if (nested) {
                commentCode += this.prefixLines(nested, '# ')
              }
            }
          }
        }
      }

      let codeWithIndent = code
      // At this step if block is not surround by a parent and it is not empty,
      // and it is a hat block, and it is a 'event_whenarduinobegin' block.
      // mean's it is in a function or it is custom function, add indent
      // at start of every line.
      // (Dead code for the Python/SpotPear hats, kept for fidelity. The old
      // code used Blockly.Arduino.INDENT here, which is also two spaces.)
      if (
        block.getSurroundParent() === null &&
        code !== '' &&
        block.previousConnection !== null &&
        block.getTopStackBlock().type === 'event_whenarduinobegin'
      ) {
        // Add indent at start except custom function
        if (block.type !== 'procedures_definition' && block.type !== 'procedures_prototype') {
          codeWithIndent = this.INDENT + codeWithIndent
          if (commentCode !== '') {
            commentCode = this.INDENT + commentCode
          }
        }
        codeWithIndent = codeWithIndent.replace(/\n/g, `\n${this.INDENT}`)
        // Delete final indent
        codeWithIndent = codeWithIndent.slice(0, codeWithIndent.length - 2)
      }

      const nextBlock = block.nextConnection?.targetBlock() ?? null
      // A statement block's code is a string; String() only satisfies blockToCode's value-block return type.
      const nextCode = thisOnly ? '' : String(this.blockToCode(nextBlock))
      return commentCode + codeWithIndent + nextCode
    }

    /**
     * Naked values are top-level blocks with outputs that aren't plugged into anything. (Verbatim from the old
     * generator; in practice `check_` drops naked round/hexagonal reporters before this is reached.)
     * @param line - Line of generated code.
     * @returns Legal line of code.
     */
    override scrubNakedValue(line: string): string {
      return `${line};\n`
    }

    /**
     * Encode a string as a properly escaped Python string, complete with quotes.
     * @param string - Text to encode.
     * @returns Python string.
     */
    quote_(string: string): string {
      // Can't use goog.string.quote since % must also be escaped.
      string = string.replace(/\\/g, '\\\\').replace(/\n/g, '\\\n').replace(/%/g, '\\%').replace(/'/g, "\\'")
      return `'${string}'`
    }

    /**
     * Check whether this block has a valid connection.
     * If a block has no previousConnection it is a hat block, a string/number block or a bool block. If this block
     * is not surrounded by a parent and it is not connected to a hat block's tree, or its output shape is round or
     * hexagonal, it is not a program tree block: skip it.
     * @param block - The current block.
     * @returns Whether the block has an effective connection.
     */
    check_(block: Block): boolean {
      if (block.getSurroundParent() === null) {
        if (
          (block.previousConnection !== null && block.getTopStackBlock().previousConnection !== null) ||
          block.getOutputShape() === 2 ||
          block.getOutputShape() === 1
        ) {
          return false
        }
      }
      return true
    }
  }

  return PythonGenerator
}
