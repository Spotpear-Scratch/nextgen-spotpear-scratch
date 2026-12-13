/**
 * Extracts the SpotPear device's getInfo() metadata from the OpenBlock VM
 * source file and writes it to test/fixtures/spotpear-device-info.json.
 *
 * Usage: node test/tools/extract-device-info.cjs <path-to-openblock-vm/src/devices/spotpear/spotpear.js>
 *
 * The VM module is CommonJS and requires `format-message`, the extension-support
 * enums and `../common/common-peripheral`; those are stubbed here so the file can
 * be loaded without the whole VM. formatMessage() is stubbed to return the
 * English default text, which is what the VM does when no translation is loaded.
 */
const Module = require('node:module')
const path = require('node:path')
const fs = require('node:fs')

const src = path.resolve(process.argv[2])
const out = path.resolve(__dirname, '../fixtures/spotpear-device-info.json')

const ArgumentType = {
  ANGLE: 'angle',
  BOOLEAN: 'Boolean',
  COLOR: 'color',
  HALF_ANGLE: 'half_angle',
  IMAGE: 'image',
  NUMBER: 'number',
  INTEGER_NUMBER: 'intger_number',
  POSITIVE_NUMBER: 'positive_number',
  WHOLE_NUMBER: 'whole_number',
  INT8_NUMBER: 'int8_number',
  UINT8_NUMBER: 'uint8_number',
  INT9_NUMBER: 'int9_number',
  UINT10_NUMBER: 'uint10_number',
  INT11_NUMBER: 'int11_number',
  UINT16_NUMBER: 'uint16_number',
  INTOTO100_NUMBER: 'int0to100_number',
  OTO100_NUMBER: '0to100_number',
  INTN100TO100_NUMBER: 'intn100to100_number',
  N100TO100_NUMBER: 'n100to100_number',
  STRING: 'string',
  MATRIX: 'matrix',
  MATRIX8X12: 'matrix8x12',
  MATRIX16X16: 'matrix16x16',
  NOTE: 'note',
}
const BlockType = {
  BOOLEAN: 'Boolean',
  BUTTON: 'button',
  COMMAND: 'command',
  CONDITIONAL: 'conditional',
  EVENT: 'event',
  HAT: 'hat',
  LOOP: 'loop',
  REPORTER: 'reporter',
}

const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === 'format-message') return (msg) => (typeof msg === 'string' ? msg : msg.default)
  if (request.endsWith('extension-support/argument-type')) return ArgumentType
  if (request.endsWith('extension-support/block-type')) return BlockType
  if (request.endsWith('common/common-peripheral')) return class CommonPeripheral {}
  return origLoad.call(this, request, parent, isMain)
}

const Device = require(src)
const info = new Device({}, 'spotpear').getInfo()
fs.writeFileSync(out, JSON.stringify(info, null, 2) + '\n')
console.log(`wrote ${out} (${info.length} categories)`)
