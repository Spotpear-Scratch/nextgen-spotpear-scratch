/**
 * Test helper: turns OpenBlock device `getInfo()` metadata into scratch-blocks
 * block JSON the same way the OpenBlock VM does, and registers the result (plus
 * the few legacy block types the SpotPear programs need that scratch-blocks 2.x
 * no longer ships) on a scratch-blocks 2 namespace.
 *
 * The conversion mirrors openblock-vm/src/engine/runtime.js
 * (`_convertForScratchBlocks` -> `_convertBlockForScratchBlocks` ->
 * `_convertPlaceholders`, `_buildMenuForScratchBlocks`) and
 * extension-manager.js (`category.id = \`${deviceType}_${category.id}\``), for
 * the block types used by the SpotPear device: COMMAND / REPORTER / BOOLEAN with
 * input arguments, static menus (`acceptReporters` or dropdown fields) and no
 * icons, branches, buttons or dynamic blocks. `test/device-json.test.js` checks
 * the output against the snapshot the real VM produced
 * (tools/legacy-python-generator/block-json/spotpear.json).
 */

/** scratch-blocks output shape constants (ScratchBlocksConstants in the VM). */
export const OUTPUT_SHAPE_HEXAGONAL = 1
export const OUTPUT_SHAPE_ROUND = 2
export const OUTPUT_SHAPE_SQUARE = 3

/** Subset of the VM's ArgumentTypeMap (runtime.js) needed by SpotPear. */
const ArgumentTypeMap = {
  angle: { shadow: { type: 'math_angle', fieldName: 'NUM' } },
  color: { shadow: { type: 'colour_picker', fieldName: 'COLOUR' } },
  half_angle: { shadow: { type: 'math_half_angle', fieldName: 'NUM' } },
  image: { fieldType: 'field_image' },
  number: { shadow: { type: 'math_number', fieldName: 'NUM' } },
  intger_number: { shadow: { type: 'math_integer', fieldName: 'NUM' } },
  whole_number: { shadow: { type: 'math_whole_number', fieldName: 'NUM' } },
  positive_number: { shadow: { type: 'math_positive_number', fieldName: 'NUM' } },
  int8_number: { shadow: { type: 'math_int8_number', fieldName: 'NUM' } },
  uint8_number: { shadow: { type: 'math_uint8_number', fieldName: 'NUM' } },
  int9_number: { shadow: { type: 'math_int9_number', fieldName: 'NUM' } },
  uint10_number: { shadow: { type: 'math_uint10_number', fieldName: 'NUM' } },
  int11_number: { shadow: { type: 'math_int11_number', fieldName: 'NUM' } },
  uint16_number: { shadow: { type: 'math_uint16_number', fieldName: 'NUM' } },
  int0to100_number: { shadow: { type: 'math_int0to100_number', fieldName: 'NUM' } },
  '0to100_number': { shadow: { type: 'math_0to100_number', fieldName: 'NUM' } },
  intn100to100_number: { shadow: { type: 'math_intn100to100_number', fieldName: 'NUM' } },
  n100to100_number: { shadow: { type: 'math_n100to100_number', fieldName: 'NUM' } },
  string: { shadow: { type: 'text', fieldName: 'TEXT' } },
  Boolean: { check: 'Boolean' },
  matrix: { shadow: { type: 'matrix', fieldName: 'MATRIX' } },
  matrix8x12: { shadow: { type: 'matrix8x12', fieldName: 'MATRIX' } },
  matrix16x16: { shadow: { type: 'matrix16x16', fieldName: 'MATRIX' } },
  note: { shadow: { type: 'note', fieldName: 'NOTE' } },
}

const xmlEscape = (unsafe) =>
  String(unsafe).replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '&':
        return '&amp;'
      case "'":
        return '&apos;'
      case '"':
        return '&quot;'
      default:
        return c
    }
  })

const makeMenuId = (menuName, categoryId) => `${categoryId}_menu_${xmlEscape(menuName)}`

const convertMenuItems = (items) =>
  items.map((item) => (typeof item === 'string' ? [item, item] : [item.text, item.value]))

function buildMenu(menuName, menuInfo, categoryInfo) {
  return {
    json: {
      message0: '%1',
      type: makeMenuId(menuName, categoryInfo.id),
      inputsInline: true,
      output: 'String',
      colour: categoryInfo.color1,
      colourSecondary: categoryInfo.color2,
      colourTertiary: categoryInfo.color3,
      outputShape: menuInfo.acceptReporters ? OUTPUT_SHAPE_ROUND : OUTPUT_SHAPE_SQUARE,
      args0: [
        {
          type: 'field_dropdown',
          name: menuName,
          options: convertMenuItems(menuInfo.items),
        },
      ],
    },
  }
}

function convertBlock(blockInfo, categoryInfo) {
  const extendedOpcode = `${categoryInfo.id}_${blockInfo.opcode}`
  const blockJSON = {
    type: extendedOpcode,
    inputsInline: true,
    category: categoryInfo.name,
    colour: categoryInfo.color1,
    colourSecondary: categoryInfo.color2,
    colourTertiary: categoryInfo.color3,
  }
  const inputList = []

  switch (blockInfo.blockType) {
    case 'command':
      blockJSON.outputShape = OUTPUT_SHAPE_SQUARE
      blockJSON.previousStatement = null
      if (!blockInfo.isTerminal) {
        blockJSON.nextStatement = null
      }
      break
    case 'reporter':
      blockJSON.output = 'String'
      blockJSON.outputShape = OUTPUT_SHAPE_ROUND
      break
    case 'Boolean':
      blockJSON.output = 'Boolean'
      blockJSON.outputShape = OUTPUT_SHAPE_HEXAGONAL
      break
    case 'hat':
    case 'event':
      blockJSON.outputShape = OUTPUT_SHAPE_SQUARE
      blockJSON.nextStatement = null
      break
    default:
      throw new Error(`define-device-blocks: unsupported blockType ${blockInfo.blockType} (${extendedOpcode})`)
  }

  const args = []
  const text = Array.isArray(blockInfo.text) ? blockInfo.text[0] : blockInfo.text
  blockJSON.message0 = text.replace(/\[(.+?)]/g, (match, placeholder) => {
    placeholder = placeholder.replace(/[<"&]/, '_')
    const argInfo = (blockInfo.arguments || {})[placeholder] || {}
    const argTypeInfo = ArgumentTypeMap[argInfo.type] || {}
    if (argTypeInfo.fieldType === 'field_image') {
      throw new Error('define-device-blocks: inline images are not supported')
    }
    const argJSON = { type: 'input_value', name: placeholder }
    const defaultValue = typeof argInfo.defaultValue === 'undefined' ? '' : xmlEscape(argInfo.defaultValue.toString())
    if (argTypeInfo.check) {
      argJSON.check = argTypeInfo.check
    }
    let valueName
    let shadowType
    let fieldName
    if (argInfo.menu) {
      const menuInfo = categoryInfo.menuInfo[argInfo.menu]
      if (menuInfo.acceptReporters) {
        valueName = placeholder
        shadowType = makeMenuId(argInfo.menu, categoryInfo.id)
        fieldName = argInfo.menu
      } else {
        argJSON.type = 'field_dropdown'
        argJSON.options = convertMenuItems(menuInfo.items)
        valueName = null
        shadowType = null
        fieldName = placeholder
      }
    } else {
      valueName = placeholder
      shadowType = (argTypeInfo.shadow && argTypeInfo.shadow.type) || null
      fieldName = (argTypeInfo.shadow && argTypeInfo.shadow.fieldName) || null
    }
    if (valueName) inputList.push(`<value name="${placeholder}">`)
    if (shadowType) inputList.push(`<shadow type="${shadowType}">`)
    if (defaultValue && fieldName) inputList.push(`<field name="${fieldName}">${defaultValue}</field>`)
    if (shadowType) inputList.push('</shadow>')
    if (valueName) inputList.push('</value>')
    args.push(argJSON)
    return `%${args.length}`
  })
  if (args.length) {
    blockJSON.args0 = args
  }
  if (blockInfo.blockType === 'reporter' && !blockInfo.disableMonitor && inputList.length === 0) {
    blockJSON.checkboxInFlyout = true
  }
  return {
    info: blockInfo,
    json: blockJSON,
    xml: `<block type="${extendedOpcode}">${inputList.join('')}</block>`,
  }
}

/**
 * Converts `getInfo()` output (an array of categories) into VM-style category
 * info: `{id, name, color1..3, menus: [{json}], blocks: [{info, json, xml} | '---']}`.
 * @param {Array<object>} deviceInfo parsed getInfo() result
 * @param {string} deviceType the device type used as id prefix ('spotpear')
 * @returns {Array<object>} one category info per getInfo() category
 */
export function convertDeviceInfo(deviceInfo, deviceType) {
  return deviceInfo.map((category) => {
    const categoryInfo = {
      id: `${deviceType}_${category.id}`,
      name: category.name,
      color1: category.color1,
      color2: category.color2,
      color3: category.color3,
      menus: [],
      menuInfo: {},
      blocks: [],
    }
    for (const menuName of Object.keys(category.menus || {})) {
      const menuInfo = category.menus[menuName]
      categoryInfo.menus.push(buildMenu(menuName, menuInfo, categoryInfo))
      categoryInfo.menuInfo[menuName] = menuInfo
    }
    for (const blockInfo of category.blocks) {
      categoryInfo.blocks.push(blockInfo === '---' ? '---' : convertBlock(blockInfo, categoryInfo))
    }
    return categoryInfo
  })
}

/**
 * Registers the converted categories on a ScratchBlocks namespace the way
 * scratch-gui's `handleExtensionAdded` does: `defineBlocksWithJsonArray` on the
 * menus and then on the blocks.
 * @param {object} ScratchBlocks the scratch-blocks namespace to define the blocks on
 * @param {Array<object>} categories the output of `convertDeviceInfo`
 * @returns {string[]} the block types defined
 */
export function defineDeviceBlocks(ScratchBlocks, categories) {
  const defined = []
  for (const category of categories) {
    const jsonArray = []
    for (const entry of [...category.menus, ...category.blocks]) {
      if (entry === '---' || !entry.json) continue
      jsonArray.push(entry.json)
      defined.push(entry.json.type)
    }
    ScratchBlocks.defineBlocksWithJsonArray(jsonArray)
  }
  return defined
}

/**
 * Block types the fixtures use that scratch-blocks 2.x does not define:
 *  - the three SpotPear hats (openblock-blocks blocks_vertical/device.js,
 *    message text from msg/scratch_msgs.js `en`);
 *  - `argument_reporter_number` / `argument_reporter_string` (scratch-blocks 2
 *    merged them into `argument_reporter_string_number`);
 *  - the OpenBlock slider number shadows `math_uint8_number` /
 *    `math_uint10_number` (plain number fields here) and `matrix16x16` (a plain
 *    text field here; only `getFieldValue('MATRIX')` matters to the generator).
 * @param {object} ScratchBlocks the scratch-blocks namespace to define the blocks on
 */
export function defineLegacyBlocks(ScratchBlocks) {
  const hat = (type, message0, args0) => {
    ScratchBlocks.Blocks[type] = {
      init() {
        const json = {
          message0,
          nextStatement: null,
          colour: '#FFBF00',
          colourSecondary: '#E6AC00',
          colourTertiary: '#CC9900',
        }
        if (args0) json.args0 = args0
        this.jsonInit(json)
      },
    }
  }
  hat('event_whenspotpearbegin', 'when spotpear begin')
  hat('event_whenspotpearbuttonpressed', 'when button %1 pressed', [
    {
      type: 'field_dropdown',
      name: 'KEY_OPTION',
      options: [
        ['A', 'a'],
        ['B', 'b'],
        ['A+B', 'ab'],
      ],
    },
  ])
  hat('event_whenspotpeartimerexpires', 'when timer %1 expires', [
    {
      type: 'field_dropdown',
      name: 'TIMER_OPTION',
      options: [
        ['A', '1'],
        ['B', '2'],
        ['C', '3'],
        ['D', '4'],
        ['E', '5'],
      ],
    },
  ])

  const argumentReporter = (type, outputExtension) => {
    ScratchBlocks.Blocks[type] = {
      init() {
        this.jsonInit({
          message0: ' %1',
          args0: [{ type: 'field_label_serializable', name: 'VALUE', text: '' }],
          extensions: ['colours_more', outputExtension],
        })
      },
    }
  }
  argumentReporter('argument_reporter_number', 'output_number')
  argumentReporter('argument_reporter_string', 'output_string')

  const numberShadow = (type) => {
    ScratchBlocks.Blocks[type] = {
      init() {
        this.jsonInit({
          message0: '%1',
          args0: [{ type: 'field_number', name: 'NUM', value: '0' }],
          output: 'Number',
          outputShape: OUTPUT_SHAPE_ROUND,
          extensions: ['colours_textfield'],
        })
      },
    }
  }
  for (const type of [
    'math_int8_number',
    'math_uint8_number',
    'math_int9_number',
    'math_uint10_number',
    'math_int11_number',
    'math_uint16_number',
    'math_int0to100_number',
    'math_0to100_number',
    'math_intn100to100_number',
    'math_n100to100_number',
  ]) {
    numberShadow(type)
  }
  ScratchBlocks.Blocks.matrix16x16 = {
    init() {
      this.jsonInit({
        message0: '%1',
        args0: [{ type: 'field_input', name: 'MATRIX' }],
        output: 'Number',
        outputShape: OUTPUT_SHAPE_ROUND,
        extensions: ['colours_pen'],
      })
    },
  }
}

let prepared = false

/**
 * One-time headless setup of scratch-blocks 2 for code generation tests:
 *  - `ScratchMsgs.setLocale('en')` fills `Blockly.Msg` (block definitions read
 *    it in `init`; without it `jsonInit` fails with "args0 must have a
 *    corresponding message");
 *  - scratch-blocks only registers its custom fields (field_matrix,
 *    field_colour_slider, field_variable_getter, ...) at the top of `inject()`,
 *    so `inject()` is called once and its failure to render in jsdom ignored;
 *  - headless `Block`s lack a few `BlockSvg`-only methods that scratch-blocks
 *    block/field code calls unconditionally (`setDragStrategy` and
 *    `showContextMenu` in the procedure / argument-reporter `init`s,
 *    `getColourSecondary` / `getColourTertiary` in `FieldMatrix.updateMatrix_`),
 *    so harmless shims are installed on `Block.prototype`.
 * @param {object} ScratchBlocks the scratch-blocks namespace to prepare
 */
export function prepareScratchBlocks(ScratchBlocks) {
  if (prepared) return
  prepared = true
  ScratchBlocks.ScratchMsgs.setLocale('en')
  const container = document.createElement('div')
  document.body.appendChild(container)
  try {
    ScratchBlocks.inject(container, {})
  } catch {
    // Rendering in jsdom is not needed; the field registrations already ran.
  } finally {
    container.remove()
  }
  const proto = ScratchBlocks.Block.prototype
  const shims = {
    setDragStrategy() {},
    showContextMenu() {},
    getColourSecondary() {
      return this.colourSecondary_ || this.getColour()
    },
    getColourTertiary() {
      return this.colourTertiary_ || this.getColour()
    },
  }
  for (const [name, fn] of Object.entries(shims)) {
    if (typeof proto[name] !== 'function') proto[name] = fn
  }
}
