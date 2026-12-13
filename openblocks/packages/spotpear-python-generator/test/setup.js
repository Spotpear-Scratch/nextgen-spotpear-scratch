// scratch-blocks' FieldColourSlider logs (via console.warn) that its slider DOM
// is not initialised whenever a colour_picker block is created without being
// rendered. That is expected in headless tests; drop just those messages.
const NOISE = /^FieldColourSlider\./
for (const method of ['warn', 'log', 'error']) {
  const original = console[method].bind(console)
  console[method] = (...args) => {
    if (typeof args[0] === 'string' && NOISE.test(args[0])) return
    original(...args)
  }
}
