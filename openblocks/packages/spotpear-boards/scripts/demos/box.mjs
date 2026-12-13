// The hardware demo programs of the SpotPear S3 LCD 1.28 BOX board, one per block category, as block
// descriptions (see scripts/build-demos.mjs for how they become .sb3 files): the AMOLED demos on the 240x240
// panel. What each demo shows on the board is described in boards/spotpear-s3-lcd-128-box/demos/README.md.
import { SKY } from './backdrops.mjs'

export const DEVICE = 'spotpears3box'

const op = (category, opcode) => `${DEVICE}_${category}_${opcode}`
const hat = (name) => `event_when${DEVICE}${name}`
const block = (opcode, inputs = {}, fields = {}) => ({ opcode, inputs, fields })
const colour = (hex) => ({ colour: hex })
const variable = (name) => ({ variable: name })
const reporter = (opcode, inputs = {}, fields = {}, shadow = 0) => ({ block: block(opcode, inputs, fields), shadow })
const boolean = (opcode, inputs = {}, fields = {}) => ({ block: block(opcode, inputs, fields), shadow: null })
const join = (a, b) => reporter('operator_join', { STRING1: a, STRING2: b }, {}, '')
const multiply = (a, b) => reporter('operator_multiply', { NUM1: a, NUM2: b })
const wait = (seconds) => block('control_wait', { DURATION: seconds })
const forever = (...blocks) => block('control_forever', { SUBSTACK: { substack: blocks } })
const ifThen = (condition, ...blocks) => block('control_if', { CONDITION: condition, SUBSTACK: { substack: blocks } })
const ifElse = (condition, thenBlocks, elseBlocks) =>
  block('control_if_else', {
    CONDITION: condition,
    SUBSTACK: { substack: thenBlocks },
    SUBSTACK2: { substack: elseBlocks },
  })
const print = (text) => block(op('console', 'consolePrint'), { TEXT: text })
const show = (text, x, y, hex, size) =>
  block(op('display', 'show'), { TEXT: text, X: x, Y: y, COLOR: colour(hex) }, { FONT: `Montserrat-${size}` })
const clear = () => block(op('display', 'clearDisplay'))
const background = (hex) => block(op('display', 'setBackgroundColor'), { COLOR: colour(hex) })
const led = (state) => block(op('board', 'setLED'), {}, { STATE: state })
const setVar = (name, value) => block('data_setvariableto', { VALUE: value }, { VARIABLE: variable(name) })
const changeVar = (name, by) => block('data_changevariableby', { VALUE: by }, { VARIABLE: variable(name) })
const stack = (x, y, ...blocks) => ({ x, y, blocks })
// Where the sensors demo writes its two lines.
const SENSOR_TEXT_X = 30
const SENSOR_TEXT_Y = 95
const SENSOR_TEXT_Y2 = 125
// The name menus of the Sprites and Sound categories (TODO 27): menu shadows whose value is the name.
const sprite = (name) => ({ menu: op('sprites', 'menu_projectSprites'), field: 'projectSprites', value: name })
const costume = (name) => ({ menu: op('sprites', 'menu_projectCostumes'), field: 'projectCostumes', value: name })
const backdrop = (name) => ({ menu: op('sprites', 'menu_projectBackdrops'), field: 'projectBackdrops', value: name })
const sound = (name) => ({ menu: op('sound', 'menu_projectSounds'), field: 'projectSounds', value: name })

const BALL_RED =
  '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><circle cx="30" cy="30" r="28" fill="#ff4f4f"/></svg>'
const BALL_BLUE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><circle cx="30" cy="30" r="28" fill="#3ad1ff"/></svg>'
const BOX =
  '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect x="2" y="2" width="46" height="46" fill="#ffd43b" stroke="#000" stroke-width="2"/></svg>'

const HEART =
  '0000000000000000' +
  '0000000000000000' +
  '0011100000111000' +
  '0111110001111100' +
  '1111111011111110' +
  '1111111111111111' +
  '1111111111111111' +
  '0111111111111110' +
  '0011111111111100' +
  '0001111111111000' +
  '0000111111110000' +
  '0000011111100000' +
  '0000001111000000' +
  '0000000110000000' +
  '0000000000000000' +
  '0000000000000000'

// Menu shadows of the Pins and Engines categories: the pin menus carry the manifest's logical pin ids.
const pinMenu = (menu, value) => ({ menu: op('pin', `menu_${menu}`), field: menu, value: String(value) })

export const demos = {
  pin: {
    // The header pads: P14 (pin 1) blinks, its PWM fades, P9 (pin 2, also the power hold: leave it high) is read
    // as analog and as a touch pad, the BOOT line P13 (pin 5) is read as digital.
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        background('#000000'),
        show('pads', 100, 30, '#ffffff', '16'),
        forever(
          block(op('pin', 'setDigitalOutput'), { PIN: pinMenu('pins', 1) }, { LEVEL: '1' }),
          wait(0.3),
          block(op('pin', 'setDigitalOutput'), { PIN: pinMenu('pins', 1) }, { LEVEL: '0' }),
          wait(0.3),
          block(op('pin', 'setPwmOutput'), { PIN: pinMenu('pins', 1), OUT: 256 }),
          wait(0.3),
          block(op('pin', 'setPwmOutput'), { PIN: pinMenu('pins', 1), OUT: 0 }),
          clear(),
          show(
            join('P9 analog ', reporter(op('pin', 'readAnalogPin'), { PIN: pinMenu('pins', 2) })),
            20,
            90,
            '#3ad1ff',
            '16',
          ),
          ifElse(
            boolean(op('pin', 'readDigitalPin'), { PIN: pinMenu('pins', 5) }),
            [show('BOOT up', 60, 130, '#59c059', '16')],
            [show('BOOT down', 50, 130, '#ff4f4f', '16')],
          ),
          ifThen(boolean(op('pin', 'pinTouched'), { PIN: pinMenu('touchPins', 2) }), print('P9 touched')),
        ),
      ),
    ],
  },
  engines: {
    // UART #1 on the P5 header (TX / RX pads): echo every line that arrives, send a greeting on the button;
    // PWM #1 dims the LED pad P14.
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        // TX, RX and the PWM pin are fields: their menus take no reporters (an input with a menu shadow is ignored
        // and the editor falls back to the first pin; test/demos-structure.test.js)
        block(op('engines', 'enableUart'), { BAUD: 115200 }, { N: '1', TX: '3', RX: '4' }),
        block(op('engines', 'enablePwm'), { FREQ: 1000 }, { N: '1', PIN: '1' }),
        block(op('engines', 'pwmDuty'), { DUTY: 128 }, { N: '1' }),
        block(op('engines', 'uartWrite'), { TEXT: 'hello from the box' }, { N: '1' }),
        forever(
          ifThen(
            boolean(op('engines', 'uartAny'), {}, { N: '1' }),
            print(join('uart: ', reporter(op('engines', 'uartReadLine'), {}, { N: '1' }))),
          ),
          wait(0.1),
        ),
      ),
      stack(
        40,
        500,
        block(hat('buttonpressed'), {}, { KEY_OPTION: '1' }),
        block(op('engines', 'uartWrite'), { TEXT: 'button' }, { N: '1' }),
        block(op('engines', 'pwmFreq'), { FREQ: 2000 }, { N: '1' }),
      ),
      stack(
        40,
        700,
        block(hat('buttonpressed'), {}, { KEY_OPTION: '2' }),
        block(op('engines', 'disableEngine'), {}, { KIND: 'pwm', N: '1' }),
      ),
    ],
  },
  display: {
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        background('#000000'),
        block(op('display', 'setBrightness'), { PERCENT: 80 }),
        block(op('display', 'drawArc'), {
          X: 120,
          Y: 120,
          RADIUS: 112,
          START: 135,
          END: 405,
          COLOR: colour('#3ad1ff'),
          THICKNESS: 8,
        }),
        block(op('display', 'drawCircleOutline'), {
          X: 120,
          Y: 120,
          RADIUS: 96,
          COLOR: colour('#ff4fa3'),
          THICKNESS: 3,
        }),
        block(op('display', 'drawRoundedRectangle'), {
          X: 60,
          Y: 150,
          WIDTH: 120,
          HEIGHT: 36,
          RADIUS: 10,
          COLOR: colour('#2f3e52'),
        }),
        block(op('display', 'drawRectangleOutline'), {
          X: 60,
          Y: 150,
          WIDTH: 120,
          HEIGHT: 36,
          COLOR: colour('#ffd43b'),
          THICKNESS: 2,
        }),
        block(op('display', 'drawRectangle'), { X: 40, Y: 60, WIDTH: 24, HEIGHT: 24, COLOR: colour('#59c059') }),
        block(op('display', 'drawCircle'), {
          X: 188,
          Y: 72,
          RADIUS: 12,
          COLOR: reporter(op('display', 'rgb'), { RED: 255, GREEN: 128, BLUE: 0 }, {}, colour('#ff8000')),
        }),
        block(op('display', 'drawLine'), { X1: 40, Y1: 104, X2: 200, Y2: 104, COLOR: colour('#ffffff'), WIDTH: 2 }),
        block(op('display', 'drawPixel'), { X: 120, Y: 120, COLOR: colour('#ffffff') }),
        block(op('display', 'showImage16x16'), { VALUE: { matrix: HEART }, COLOR: colour('#ff0000') }),
        show('SpotPear BOX', 72, 158, '#ffffff', '16'),
        print(
          join(
            'screen ',
            join(reporter(op('display', 'screenWidth')), join(' x ', reporter(op('display', 'screenHeight')))),
          ),
        ),
      ),
    ],
  },
  sprites: {
    // Two sprites from the project's own costumes (the build script gives them simple SVG costumes): the
    // ball glides across, the box follows it and changes costume, the console reports touches.
    backdrops: [{ name: 'sky', svg: SKY }], // drawn on by the program's backdrop blocks
    sprites: [
      {
        name: 'Ball',
        costumes: [
          { name: 'red', svg: BALL_RED },
          { name: 'blue', svg: BALL_BLUE },
        ],
      },
      { name: 'Box', costumes: [{ name: 'box', svg: BOX }] },
    ],
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        background('#101820'),
        block(op('sprites', 'switchBackdrop'), { BACKDROP: backdrop('sky') }),
        block(op('sprites', 'createSprite'), { NAME: sprite('Ball'), COSTUME: costume('red') }),
        block(op('sprites', 'createSprite'), { NAME: sprite('Box'), COSTUME: costume('box') }),
        block(op('sprites', 'spriteGoTo'), { NAME: sprite('Box'), X: 60, Y: 0 }),
        forever(
          block(op('sprites', 'spriteGlide'), { NAME: sprite('Ball'), X: 70, Y: 0, MS: 800 }),
          block(op('sprites', 'spriteNextCostume'), { NAME: sprite('Ball') }),
          ifThen(
            boolean(op('sprites', 'spriteTouching'), { NAME: sprite('Ball'), OTHER: sprite('Box') }),
            print(join('touch at x ', reporter(op('sprites', 'spriteX'), { NAME: sprite('Ball') }))),
            block(op('sprites', 'spriteMove'), { NAME: sprite('Box'), STEPS: -20 }),
          ),
          block(op('sprites', 'spriteGlide'), { NAME: sprite('Ball'), X: -70, Y: 0, MS: 800 }),
          block(op('sprites', 'spriteShow'), { NAME: sprite('Box') }, { VISIBLE: '0' }),
          wait(0.2),
          block(op('sprites', 'spriteShow'), { NAME: sprite('Box') }, { VISIBLE: '1' }),
          print(join('costume ', reporter(op('sprites', 'spriteCostumeNumber'), { NAME: sprite('Ball') }))),
          print(reporter(op('sprites', 'spriteY'), { NAME: sprite('Ball') })),
        ),
      ),
      stack(
        600,
        40,
        block(hat('buttonpressed'), {}, { KEY_OPTION: '1' }),
        block(op('sprites', 'spriteCostume'), { NAME: sprite('Ball'), COSTUME: costume('blue') }),
        block(op('sprites', 'spriteRemove'), { NAME: sprite('Box') }),
        block(op('sprites', 'nextBackdrop')),
        print(reporter(op('sprites', 'backdropName'), {}, {}, '')),
      ),
    ],
  },
  animation: {
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        background('#101820'),
        block(
          op('animation', 'createText'),
          { TEXT: 'Bounce!', NAME: 'label', X: 85, Y: 30, COLOR: colour('#ffd43b') },
          { FONT: 'Montserrat-16' },
        ),
        block(
          op('animation', 'createShape'),
          { NAME: 'ball', X: 30, Y: 100, WIDTH: 36, HEIGHT: 36, COLOR: colour('#3ad1ff') },
          { SHAPE: 'circle' },
        ),
        block(
          op('animation', 'createShape'),
          { NAME: 'bar', X: 30, Y: 190, WIDTH: 180, HEIGHT: 8, COLOR: colour('#ff4fa3') },
          { SHAPE: 'rectangle' },
        ),
        forever(
          block(op('animation', 'glideShape'), { NAME: 'ball', X: 174, Y: 100, MS: 600 }),
          block(op('animation', 'fadeShape'), { NAME: 'bar', OPACITY: 20, MS: 300 }),
          block(op('animation', 'glideShape'), { NAME: 'ball', X: 30, Y: 100, MS: 600 }),
          block(op('animation', 'fadeShape'), { NAME: 'bar', OPACITY: 100, MS: 300 }),
          block(op('animation', 'showShape'), { NAME: 'label' }, { VISIBLE: '0' }),
          wait(0.3),
          block(op('animation', 'showShape'), { NAME: 'label' }, { VISIBLE: '1' }),
          block(op('animation', 'moveShape'), {
            NAME: 'label',
            X: reporter(op('animation', 'shapeX'), { NAME: 'ball' }),
            Y: 30,
          }),
          print(
            join(
              'ball at ',
              join(
                reporter(op('animation', 'shapeX'), { NAME: 'ball' }),
                join(',', reporter(op('animation', 'shapeY'), { NAME: 'ball' })),
              ),
            ),
          ),
        ),
      ),
      stack(
        40,
        700,
        block(hat('buttonpressed'), {}, { KEY_OPTION: '1' }),
        block(op('animation', 'removeShape'), { NAME: 'bar' }),
      ),
    ],
  },
  touch: {
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        background('#000000'),
        show('touch me', 80, 112, '#ffffff', '16'),
        forever(
          ifThen(
            boolean(op('touch', 'screenTouched')),
            block(op('display', 'drawCircle'), {
              X: reporter(op('touch', 'touchX')),
              Y: reporter(op('touch', 'touchY')),
              RADIUS: 4,
              COLOR: colour('#3ad1ff'),
            }),
          ),
          ifElse(boolean(op('touch', 'touchIn'), { X: 0, Y: 0, WIDTH: 120, HEIGHT: 120 }), [led('1')], [led('0')]),
          ifThen(boolean(op('touch', 'gestureIs'), {}, { GESTURE: '12' }), background('#202040')),
        ),
      ),
      stack(
        40,
        600,
        block(hat('touched')),
        print(join('touch ', join(reporter(op('touch', 'touchX')), join(',', reporter(op('touch', 'touchY')))))),
      ),
      stack(
        40,
        800,
        block(hat('gesture'), {}, { GESTURE_OPTION: '5' }),
        print(reporter(op('touch', 'gesture'), {}, {}, '')),
      ),
      stack(
        40,
        1000,
        block(hat('gesture'), {}, { GESTURE_OPTION: '3' }),
        clear(),
        show('touch me', 80, 112, '#ffffff', '16'),
      ),
    ],
  },
  sensors: {
    // The sensors category: the battery level and the touch input as plain readings, plus the speaker mute
    // of the Sound category on the button.
    variables: ['level'],
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        background('#000000'),
        block(op('sound', 'soundOutput'), {}, { OUTPUT: 'codec:1' }),
        forever(
          setVar('level', reporter(op('sensors', 'batteryLevel'), {}, {}, '')),
          clear(),
          show(
            join('battery ', join(reporter('data_variable', {}, { VARIABLE: variable('level') }), ' %')),
            SENSOR_TEXT_X,
            SENSOR_TEXT_Y,
            '#59c059',
            '24',
          ),
          ifThen(
            boolean(op('sensors', 'touched')),
            show(
              join(
                'touch ',
                join(reporter(op('sensors', 'touchPosX')), join(',', reporter(op('sensors', 'touchPosY')))),
              ),
              SENSOR_TEXT_X,
              SENSOR_TEXT_Y2,
              '#3ad1ff',
              '24',
            ),
          ),
          wait(0.5),
        ),
      ),
      stack(
        40,
        700,
        block(hat('buttonpressed'), {}, { KEY_OPTION: '1' }),
        block(op('sound', 'speakerMute'), { MUTE: { menu: op('sound', 'menu_mute'), field: 'mute', value: '1' } }),
        block(op('sound', 'playTone'), { FREQ: 440, MS: 300 }),
        block(op('sound', 'speakerMute'), { MUTE: { menu: op('sound', 'menu_mute'), field: 'mute', value: '0' } }),
        block(op('sound', 'playTone'), { FREQ: 440, MS: 300 }),
      ),
    ],
  },
  sound: {
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        block(op('sound', 'soundOutput'), {}, { OUTPUT: 'codec:1' }),
        block(op('sound', 'setVolume'), {
          VOLUME: { menu: op('sound', 'menu_volume'), field: 'volume', value: '60' },
        }),
        block(op('sound', 'playNote'), {
          NOTE: { menu: op('sound', 'menu_notes'), field: 'notes', value: '262' },
          MS: 300,
        }),
        block(op('sound', 'playNote'), {
          NOTE: { menu: op('sound', 'menu_notes'), field: 'notes', value: '330' },
          MS: 300,
        }),
        block(op('sound', 'playNote'), {
          NOTE: { menu: op('sound', 'menu_notes'), field: 'notes', value: '392' },
          MS: 300,
        }),
        block(op('sound', 'playTone'), { FREQ: 880, MS: 200 }),
        block(op('sound', 'playSoundUntilDone'), { NAME: sound('Meow') }),
        show('press the button', 40, 112, '#ffffff', '16'),
      ),
      stack(
        40,
        500,
        block(hat('buttonpressed'), {}, { KEY_OPTION: '1' }),
        block(op('sound', 'toneStart'), { FREQ: 440 }),
        wait(0.5),
        block(op('sound', 'toneStop')),
        block(op('sound', 'startSound'), { NAME: sound('Meow') }),
      ),
      stack(40, 700, block(hat('buttonpressed'), {}, { KEY_OPTION: '2' }), block(op('sound', 'stopAllSounds'))),
    ],
  },
  audio: {
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        show('press the button', 40, 112, '#ffffff', '16'),
        block(op('audio', 'playWav'), { PATH: '/assets/hello.wav' }),
      ),
      stack(
        40,
        400,
        block(hat('buttonpressed'), {}, { KEY_OPTION: '1' }),
        block(op('audio', 'playWav'), { PATH: '/assets/hello.wav' }),
      ),
      stack(40, 600, block(hat('buttonpressed'), {}, { KEY_OPTION: '2' }), block(op('audio', 'audioOff'))),
    ],
  },
  microphone: {
    variables: ['level'],
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        background('#000000'),
        forever(
          setVar('level', reporter(op('microphone', 'loudness'), {}, {}, '')),
          clear(),
          block(op('display', 'drawRectangle'), {
            X: 20,
            Y: 100,
            WIDTH: multiply(reporter('data_variable', {}, { VARIABLE: variable('level') }), 2),
            HEIGHT: 40,
            COLOR: colour('#59c059'),
          }),
          print(join('level ', reporter('data_variable', {}, { VARIABLE: variable('level') }))),
          wait(0.1),
        ),
      ),
      stack(
        40,
        600,
        block(hat('buttonpressed'), {}, { KEY_OPTION: '1' }),
        led('1'),
        block(op('microphone', 'recordWav'), { PATH: '/rec.wav', MS: 2000 }),
        led('0'),
        block(op('audio', 'playWav'), { PATH: '/rec.wav' }),
      ),
    ],
  },
  power: {
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        background('#000000'),
        forever(
          clear(),
          show(
            join('battery ', join(reporter(op('power', 'batteryVoltage'), {}, {}, ''), ' V')),
            30,
            90,
            '#ffffff',
            '16',
          ),
          show(join(reporter(op('power', 'batteryPercent'), {}, {}, ''), ' percent'), 70, 120, '#3ad1ff', '16'),
          ifElse(
            boolean(op('power', 'isCharging')),
            [led('1'), show('charging', 80, 150, '#59c059', '16')],
            [led('0')],
          ),
          wait(2),
        ),
      ),
      stack(
        40,
        600,
        block(hat('buttonpressed'), {}, { KEY_OPTION: '3' }),
        block(op('power', 'lightSleep'), { SECONDS: 5 }),
      ),
      stack(
        40,
        800,
        block(hat('buttonpressed'), {}, { KEY_OPTION: '2' }),
        block(op('power', 'deepSleep'), { SECONDS: 30 }),
      ),
      stack(40, 1000, block(hat('gesture'), {}, { GESTURE_OPTION: '2' }), block(op('power', 'restart'))),
    ],
  },
  board: {
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        print(reporter(op('board', 'boardName'), {}, {}, '')),
        print(reporter(op('board', 'boardInfo'), {}, {}, '')),
        print(join('free memory ', reporter(op('board', 'freeMemory')))),
        show(reporter(op('board', 'boardName'), {}, {}, ''), 20, 100, '#ffffff', '14'),
        forever(
          ifThen(boolean(op('board', 'buttonPressed'), {}, { KEY: '1' }), led('1'), wait(0.2), led('0')),
          ifElse(
            boolean(op('board', 'bleConnected')),
            [show('BLE', 100, 130, '#3ad1ff', '16')],
            [show('BLE', 100, 130, '#404040', '16')],
          ),
          wait(0.5),
        ),
      ),
    ],
  },
  timer: {
    variables: ['ticks'],
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        setVar('ticks', '0'),
        block(op('timer', 'setTimer'), { VALUE: 1000 }, { TIMER: '1' }),
        block(op('timer', 'setTimer'), { VALUE: 5000 }, { TIMER: '2' }),
      ),
      stack(
        40,
        400,
        block(hat('timerexpires'), {}, { TIMER_OPTION: '1' }),
        changeVar('ticks', 1),
        print(join('tick ', reporter('data_variable', {}, { VARIABLE: variable('ticks') }))),
        block(op('display', 'drawPixel'), {
          X: reporter('data_variable', {}, { VARIABLE: variable('ticks') }),
          Y: 120,
          COLOR: colour('#ffffff'),
        }),
        block(op('timer', 'setTimer'), { VALUE: 1000 }, { TIMER: '1' }),
      ),
      stack(
        40,
        700,
        block(hat('timerexpires'), {}, { TIMER_OPTION: '2' }),
        block(op('sound', 'playTone'), { FREQ: 660, MS: 150 }),
      ),
    ],
  },
  console: {
    variables: ['n'],
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        print('hello from the BOX board'),
        setVar('n', '0'),
        block('control_repeat', {
          TIMES: 5,
          SUBSTACK: {
            substack: [
              changeVar('n', 1),
              print(join('count ', reporter('data_variable', {}, { VARIABLE: variable('n') }))),
              wait(0.5),
            ],
          },
        }),
        print('done'),
      ),
      stack(40, 500, block(hat('buttonpressed'), {}, { KEY_OPTION: '1' }), print('button clicked')),
    ],
  },
  events: {
    stacks: [
      stack(
        40,
        40,
        block(hat('begin')),
        background('#000000'),
        block(op('timer', 'setTimer'), { VALUE: 2000 }, { TIMER: '1' }),
      ),
      stack(40, 300, block(hat('buttonpressed'), {}, { KEY_OPTION: '1' }), print('button')),
      stack(
        40,
        500,
        block(hat('timerexpires'), {}, { TIMER_OPTION: '1' }),
        led('1'),
        block(op('timer', 'setTimer'), { VALUE: 2000 }, { TIMER: '1' }),
      ),
      stack(
        40,
        700,
        block(hat('touched')),
        block(op('display', 'drawPixel'), {
          X: reporter(op('touch', 'touchX')),
          Y: reporter(op('touch', 'touchY')),
          COLOR: colour('#ffffff'),
        }),
        led('0'),
      ),
      stack(40, 900, block(hat('gesture'), {}, { GESTURE_OPTION: '1' }), clear()),
    ],
  },
}
