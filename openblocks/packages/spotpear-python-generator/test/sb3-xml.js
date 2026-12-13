/**
 * Reads a Scratch 3 project file (`.sb3`, a zip with `project.json`) and turns the blocks of its targets into
 * the Blockly workspace XML the headless tests load. Covers what the SpotPear demo projects use: block stacks,
 * value inputs with shadows (compact primitives or shadow blocks), statement inputs, fields (with variable ids),
 * variables and top-level positions.
 */
import fs from 'node:fs'
import JSZip from 'jszip'

const escape = (text) =>
  String(text).replace(
    /[<>&'"]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c],
  )

/** sb3 primitive codes (scratch-vm/src/serialization/sb3.js) -> shadow block type and field name. */
const PRIMITIVES = {
  4: ['math_number', 'NUM'],
  5: ['math_positive_number', 'NUM'],
  6: ['math_whole_number', 'NUM'],
  7: ['math_integer', 'NUM'],
  8: ['math_angle', 'NUM'],
  9: ['colour_picker', 'COLOUR'],
  10: ['text', 'TEXT'],
}

/**
 * Parses `project.json` out of an `.sb3` file.
 * @param {string} file - path to the project file
 * @returns {Promise<object>} the parsed project
 */
export async function readSb3(file) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file))
  return JSON.parse(await zip.file('project.json').async('string'))
}

/**
 * XML for a block or a primitive descriptor.
 * @param {string|Array} ref - a block id or a compact primitive array
 * @param {object} blocks - the target's blocks
 * @param {boolean} shadow - whether to emit `<shadow>` instead of `<block>`
 * @returns {string} the element
 */
function refXml(ref, blocks, shadow) {
  if (Array.isArray(ref)) {
    const code = ref[0]
    if (code === 12) {
      return `<block type="data_variable"><field name="VARIABLE" id="${escape(ref[2])}" variabletype="">${escape(ref[1])}</field></block>`
    }
    if (code === 13) {
      return `<block type="data_listcontents"><field name="LIST" id="${escape(ref[2])}" variabletype="list">${escape(ref[1])}</field></block>`
    }
    if (code === 11) {
      return `<shadow type="event_broadcast_menu"><field name="BROADCAST_OPTION" id="${escape(ref[2])}" variabletype="broadcast_msg">${escape(ref[1])}</field></shadow>`
    }
    const primitive = PRIMITIVES[code]
    if (!primitive) throw new Error(`sb3-xml: unsupported primitive ${JSON.stringify(ref)}`)
    return `<shadow type="${primitive[0]}"><field name="${primitive[1]}">${escape(ref[1])}</field></shadow>`
  }
  return blockXml(ref, blocks, shadow)
}

function blockXml(id, blocks, shadow = false) {
  const block = blocks[id]
  if (!block) throw new Error(`sb3-xml: no block "${id}"`)
  const tag = shadow || block.shadow ? 'shadow' : 'block'
  let attrs = ` type="${escape(block.opcode)}"`
  if (block.topLevel && !shadow) attrs += ` x="${block.x ?? 0}" y="${block.y ?? 0}"`
  let inner = ''
  for (const [name, field] of Object.entries(block.fields ?? {})) {
    const [value, fieldId] = Array.isArray(field) ? field : [field.value, field.id]
    let fieldAttrs = ` name="${escape(name)}"`
    if (fieldId !== undefined && fieldId !== null) {
      const variableType = name === 'LIST' ? 'list' : name === 'BROADCAST_OPTION' ? 'broadcast_msg' : ''
      fieldAttrs += ` id="${escape(fieldId)}" variabletype="${variableType}"`
    }
    inner += `<field${fieldAttrs}>${escape(value)}</field>`
  }
  for (const [name, input] of Object.entries(block.inputs ?? {})) {
    const [kind, first, second] = input
    if (/^SUBSTACK/.test(name)) {
      inner += `<statement name="${escape(name)}">${first ? refXml(first, blocks, false) : ''}</statement>`
      continue
    }
    let value = ''
    if (kind === 1) value = first ? refXml(first, blocks, true) : ''
    else if (kind === 2) value = first ? refXml(first, blocks, false) : ''
    else if (kind === 3)
      value = (second ? refXml(second, blocks, true) : '') + (first ? refXml(first, blocks, false) : '')
    else throw new Error(`sb3-xml: unsupported input kind ${kind}`)
    inner += `<value name="${escape(name)}">${value}</value>`
  }
  if (block.next) inner += `<next>${blockXml(block.next, blocks)}</next>`
  return `<${tag}${attrs}>${inner}</${tag}>`
}

/**
 * The workspace XML of every target of a project (variables of every target, then the top-level stacks).
 * @param {object} project - a parsed `project.json`
 * @returns {string} an `<xml>` document
 */
export function sb3ProjectToXml(project) {
  let variables = ''
  let stacks = ''
  for (const target of project.targets) {
    for (const [id, [name]] of Object.entries(target.variables ?? {})) {
      variables += `<variable type="" id="${escape(id)}">${escape(name)}</variable>`
    }
    for (const [id, [name]] of Object.entries(target.lists ?? {})) {
      variables += `<variable type="list" id="${escape(id)}">${escape(name)}</variable>`
    }
    const blocks = target.blocks ?? {}
    for (const [id, block] of Object.entries(blocks)) {
      if (block.topLevel && !block.shadow) stacks += blockXml(id, blocks)
    }
  }
  return `<xml xmlns="http://www.w3.org/1999/xhtml">${variables ? `<variables>${variables}</variables>` : ''}${stacks}</xml>`
}
