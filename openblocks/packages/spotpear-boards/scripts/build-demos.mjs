// Builds the hardware demo projects of the SpotPear S3 AMOLED board: one Scratch 3 project (`.sb3`) per block
// category under boards/spotpear-s3-amoled-143/demos/, written from the block descriptions in
// scripts/demos/amoled.mjs. Deterministic output (fixed block ids and zip timestamps) so rebuilding without a
// change leaves git clean.
//
//   node scripts/build-demos.mjs            # the AMOLED
//   node scripts/build-demos.mjs box        # the 1.28 BOX (scripts/demos/box.mjs)
//
// The generator's test `amoled-blocks.test.js` (packages/spotpear-python-generator) loads each `.sb3`, generates
// the Python and compares it with the checked-in `demos/<name>.py` (`UPDATE_DEMOS=1 npm test` rewrites them).
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

// Which board's demos to build: `node scripts/build-demos.mjs [amoled|box]` (default amoled).
const BOARDS = {
  amoled: { module: './demos/amoled.mjs', dir: 'spotpear-s3-amoled-143' },
  box: { module: './demos/box.mjs', dir: 'spotpear-s3-lcd-128-box' },
}
const which = process.argv[2] || 'amoled'
if (!BOARDS[which]) throw new Error(`build-demos: unknown board ${which} (amoled | box)`)
const { demos, DEVICE } = await import(BOARDS[which].module)

const here = path.dirname(fileURLToPath(import.meta.url))
// An optional second argument writes somewhere else (the test rebuilds into a temporary folder and compares).
const outDir = process.argv[3] || path.join(here, '..', 'boards', BOARDS[which].dir, 'demos')

/** A blank 1x1 backdrop: every Scratch project needs a stage costume. */
const BACKDROP_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'
const backdropMd5 = createHash('md5').update(BACKDROP_SVG).digest('hex')

/**
 * Turns the block descriptions of one demo into the `blocks` map of a target.
 * @param {Array<object>} stacks - `{x, y, blocks: [descriptor]}` entries; see scripts/demos/amoled.mjs
 * @param {Record<string, string>} variables - variable name -> id
 * @returns {Record<string, object>} the sb3 blocks map
 */
function serializeStacks(stacks, variables) {
  const blocks = {}
  let counter = 0
  const uid = () => `b${String(++counter).padStart(3, '0')}`

  const primitive = (value) => {
    if (typeof value === 'number') return [4, String(value)]
    if (typeof value === 'string') return [10, value]
    if (value && value.colour) return [9, value.colour]
    if (value && value.variable) return [12, value.variable, variables[value.variable]]
    throw new Error(`build-demos: unsupported primitive ${JSON.stringify(value)}`)
  }

  const serializeBlock = (desc, parent, topLevel = false, position = null) => {
    if (desc.variable) return null // variables are inline primitives, handled by `input`
    const id = uid()
    const block = {
      opcode: desc.opcode,
      next: null,
      parent,
      inputs: {},
      fields: {},
      shadow: Boolean(desc.shadow),
      topLevel,
    }
    if (topLevel) {
      block.x = position.x
      block.y = position.y
    }
    for (const [name, value] of Object.entries(desc.fields ?? {})) {
      block.fields[name] =
        value && value.variable ? [value.variable, variables[value.variable]] : [String(value), null]
    }
    for (const [name, value] of Object.entries(desc.inputs ?? {})) {
      block.inputs[name] = input(name, value, id)
    }
    blocks[id] = block
    return id
  }

  /**
   * One input: a literal (number, string, `{colour}`) becomes a shadow primitive; `{block, shadow}` a block
   * over a shadow; `{menu, value}` a menu shadow block; `{matrix}` a matrix16x16 shadow; `{substack}` a stack.
   * @param {string} name - the input name (`SUBSTACK*` inputs hold stacks)
   * @param {number|string|object} value - the input description
   * @param {string} parent - id of the block that owns the input
   * @returns {Array} the sb3 input descriptor (`[kind, block, shadow]`)
   */
  const input = (name, value, parent) => {
    if (value && value.substack) {
      const first = chain(value.substack, parent)
      return [2, first]
    }
    if (value && value.block) {
      const inner = value.block.variable ? primitive(value.block) : serializeBlock(value.block, parent)
      if (value.shadow === null || value.shadow === undefined) return [2, inner]
      return [3, inner, primitive(value.shadow)]
    }
    if (value && value.menu) {
      const id = serializeBlock({ opcode: value.menu, fields: { [value.field]: value.value }, shadow: true }, parent)
      return [1, id]
    }
    if (value && value.matrix) {
      const id = serializeBlock({ opcode: 'matrix16x16', fields: { MATRIX: value.matrix }, shadow: true }, parent)
      return [1, id]
    }
    return [1, primitive(value)]
  }

  const chain = (descs, parent, topLevel = false, position = null) => {
    let first = null
    let previous = null
    for (const desc of descs) {
      const id = serializeBlock(desc, previous ?? parent, topLevel && !previous, position)
      if (previous) blocks[previous].next = id
      first ??= id
      previous = id
    }
    return first
  }

  for (const stack of stacks) chain(stack.blocks, null, true, { x: stack.x, y: stack.y })
  return blocks
}

/**
 * The `project.json` of one demo: a single stage target with a blank backdrop, the demo's variables and stacks,
 * and the board as the project's device in upload mode.
 * @param {object} demo - `{variables: [names], stacks}`
 * @returns {object} the serialised Scratch 3 project
 */
/**
 * The project.json entry of an SVG costume or backdrop, centred on the image.
 * @param {{name: string, svg: string}} costume - its name and SVG text
 * @returns {object} the costume entry (the asset id is the md5 of the text)
 */
function svgCostume(costume) {
  const md5 = createHash('md5').update(costume.svg).digest('hex')
  const size = /width="(\d+)" height="(\d+)"/.exec(costume.svg)
  return {
    name: costume.name,
    dataFormat: 'svg',
    assetId: md5,
    md5ext: `${md5}.svg`,
    rotationCenterX: size ? Number(size[1]) / 2 : 0,
    rotationCenterY: size ? Number(size[2]) / 2 : 0,
  }
}

/**
 * A sprite target with SVG costumes (`demo.sprites`): what the editor uploads to the board as
 * /assets/sprites/<name>/ when the program creates the sprite.
 * @param {{name: string, costumes: Array<{name: string, svg: string}>}} sprite - what to embed: a name and SVG costumes
 * @param {number} layer - where the target sits in the stacking order of the project
 * @returns {object} the project.json entry of the sprite
 */
function spriteTarget(sprite, layer) {
  const costumes = sprite.costumes.map(svgCostume)
  return {
    isStage: false,
    name: sprite.name,
    variables: {},
    lists: {},
    broadcasts: {},
    blocks: {},
    comments: {},
    currentCostume: 0,
    costumes,
    sounds: [],
    volume: 100,
    layerOrder: layer,
    visible: true,
    x: 0,
    y: 0,
    size: 100,
    direction: 90,
    draggable: false,
    rotationStyle: 'all around',
  }
}

function project(demo) {
  const variables = {}
  const variableIds = {}
  for (const name of demo.variables ?? []) {
    const id = `var_${name}`
    variableIds[name] = id
    variables[id] = [name, 0]
  }
  return {
    targets: [
      {
        isStage: true,
        name: 'Stage',
        variables,
        lists: {},
        broadcasts: {},
        blocks: serializeStacks(demo.stacks, variableIds),
        comments: {},
        currentCostume: 0,
        costumes: [
          {
            name: 'backdrop1',
            dataFormat: 'svg',
            assetId: backdropMd5,
            md5ext: `${backdropMd5}.svg`,
            rotationCenterX: 0,
            rotationCenterY: 0,
          },
          // more backdrops a demo draws on (`demo.backdrops`, e.g. the sprites demo's sky; TODO 110)
          ...(demo.backdrops ?? []).map(svgCostume),
        ],
        sounds: [],
        volume: 100,
        layerOrder: 0,
        tempo: 60,
        videoTransparency: 50,
        videoState: 'off',
        textToSpeechLanguage: null,
      },
      ...(demo.sprites ?? []).map((sprite, i) => spriteTarget(sprite, i + 1)),
    ],
    monitors: [],
    extensions: [],
    device: { deviceId: DEVICE, type: DEVICE, pnpIdList: ['USB\\VID_303A&PID_1001'] },
    programMode: 'upload',
    meta: { semver: '3.0.0', vm: '0.0.0', agent: 'spotpear-boards build-demos' },
  }
}

fs.mkdirSync(outDir, { recursive: true })
const date = new Date('2026-01-01T00:00:00Z')
for (const [name, demo] of Object.entries(demos)) {
  const zip = new JSZip()
  zip.file('project.json', JSON.stringify(project(demo)), { date })
  zip.file(`${backdropMd5}.svg`, BACKDROP_SVG, { date })
  for (const backdrop of demo.backdrops ?? []) {
    zip.file(`${createHash('md5').update(backdrop.svg).digest('hex')}.svg`, backdrop.svg, { date })
  }
  for (const sprite of demo.sprites ?? []) {
    for (const costume of sprite.costumes) {
      zip.file(`${createHash('md5').update(costume.svg).digest('hex')}.svg`, costume.svg, { date })
    }
  }
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', platform: 'UNIX' })
  const file = path.join(outDir, `${name}.sb3`)
  fs.writeFileSync(file, bytes)
  console.log(`wrote ${path.relative(process.cwd(), file)} (${bytes.length} bytes)`)
}
