import {bundledRules, loadBundledParts} from '@spotpear/boards';
import {
    BOARD_INSTANCE,
    addPart,
    addWire,
    boundsOf,
    colorWire,
    configurePart,
    diagramToSave,
    duplicatePart,
    emptyDiagram,
    ensureBoard,
    flipPart,
    layoutOf,
    movePart,
    pinPlace,
    removePart,
    removeWire,
    renamePart,
    rotatePart,
    setPinFunction,
    wireColorFor
} from '../../../../src/lib/wiring/diagram';
import {wirePath} from '../../../../src/lib/wiring/wire-path';

const catalogue = loadBundledParts();
const C3 = 'spotpear-c3-minitv-144';
const S3 = 'spotpear-s3-lcd-128-box';
const MICROBIT = 'bbc-microbit';
const rules = bundledRules([]);

const withBoard = () => ensureBoard(emptyDiagram(), catalogue, C3);

describe('ensureBoard', () => {
    test('places the chosen board once', () => {
        const diagram = withBoard();
        expect(diagram.parts).toEqual([{id: BOARD_INSTANCE, part: C3, name: catalogue[C3].name, x: 4, y: 3}]);
        expect(ensureBoard(diagram, catalogue, C3)).toBe(diagram);
    });
    test('leaves the diagram alone when the board has no part definition', () => {
        const diagram = emptyDiagram();
        expect(ensureBoard(diagram, catalogue, null)).toBe(diagram);
        expect(ensureBoard(diagram, catalogue, 'no-such-board')).toBe(diagram);
    });
    test('exchanges the board and moves the wires to pads of the new one that can do the same', () => {
        let diagram = addPart(withBoard(), catalogue, 'servo').diagram;
        diagram = addWire(diagram, 'board:IO6', 'servo-1:SIG', '#f5b700').diagram;
        diagram = addWire(diagram, 'board:GND', 'servo-1:GND', '#2b2b2b').diagram;
        const exchanged = ensureBoard(diagram, catalogue, S3, rules);
        expect(exchanged.parts[0]).toMatchObject({id: BOARD_INSTANCE, part: S3, name: catalogue[S3].name});
        expect(exchanged.wires.map(w => [w.from, w.to])).toEqual([['board:P14', 'servo-1:SIG'], ['board:GND', 'servo-1:GND']]);
        expect(exchanged.parts[1]).toBe(diagram.parts[1]);
    });
    test('a wire nothing on the new board fits is left off and remembered', () => {
        let diagram = addPart(withBoard(), catalogue, 'servo').diagram;
        diagram = addWire(diagram, 'board:5V', 'servo-1:V+', '#e0392b').diagram;
        const exchanged = ensureBoard(diagram, catalogue, MICROBIT, rules);
        expect(exchanged.wires).toEqual([]);
        expect(exchanged.unattached).toEqual([{pin: 'servo-1:V+', was: '5V', board: catalogue[C3].name}]);
    });
    test('keeps a name the user gave the board', () => {
        const diagram = renamePart(withBoard(), BOARD_INSTANCE, 'My robot');
        expect(ensureBoard(diagram, catalogue, S3, rules).parts[0].name).toBe('My robot');
    });
});

describe('parts', () => {
    test('a new part gets a numbered id and name and a free place beside the diagram', () => {
        const first = addPart(withBoard(), catalogue, 'servo');
        const second = addPart(first.diagram, catalogue, 'servo');
        expect([first.id, second.id]).toEqual(['servo-1', 'servo-2']);
        expect(second.diagram.parts.map(p => p.name)).toEqual([catalogue[C3].name, 'Servo 1', 'Servo 2']);
        const board = boundsOf(withBoard(), catalogue);
        expect(first.diagram.parts[1].x).toBeGreaterThanOrEqual(board.x + board.width);
        expect(second.diagram.parts[2].x).toBeGreaterThan(first.diagram.parts[1].x);
    });
    test('a dropped part is centred on the drop point, on the grid', () => {
        const {width, height} = layoutOf(catalogue.servo);
        const {diagram} = addPart(emptyDiagram(), catalogue, 'servo', {x: 20.4, y: 10.2});
        expect(diagram.parts[0]).toMatchObject({x: Math.round(20.4 - (width / 2)), y: Math.round(10.2 - (height / 2))});
    });
    test('an unknown part cannot be placed', () => {
        expect(() => addPart(emptyDiagram(), catalogue, 'flux-capacitor')).toThrow(/no part "flux-capacitor"/);
    });
    test('move, rename and turn', () => {
        let {diagram} = addPart(withBoard(), catalogue, 'servo');
        diagram = movePart(diagram, 'servo-1', 30.6, 2.2);
        expect(diagram.parts[1]).toMatchObject({x: 31, y: 2});
        expect(renamePart(diagram, 'servo-1', '  Arm  ').parts[1].name).toBe('Arm');
        expect(renamePart(diagram, 'servo-1', '   ')).toBe(diagram);
        const before = pinPlace(diagram, catalogue, 'servo-1:SIG');
        let turned = diagram;
        for (let i = 0; i < 4; i++) turned = rotatePart(turned, catalogue, 'servo-1');
        expect(turned.parts[1].rotation).toBe(0);
        expect(pinPlace(turned, catalogue, 'servo-1:SIG')).toEqual(before);
        const quarter = rotatePart(diagram, catalogue, 'servo-1');
        expect(quarter.parts[1].rotation).toBe(90);
        expect(pinPlace(quarter, catalogue, 'servo-1:SIG').side).not.toBe(before.side);
    });
    test('flip mirrors a part and flips back; its pads change sides', () => {
        const placed = addPart(withBoard(), catalogue, 'servo');
        const flipped = flipPart(placed.diagram, placed.id);
        const servo = flipped.parts.find(p => p.id === placed.id);
        expect(servo.flip).toBe(true);
        expect(layoutOf(catalogue.servo).pins.SIG.side).toBe('left');
        expect(layoutOf(catalogue.servo, servo).pins.SIG.side).toBe('right');
        expect(flipPart(flipped, placed.id)).toEqual(placed.diagram);
    });
    test('a copy keeps the settings, takes the next name and brings no wires; the board is not copied', () => {
        const placed = addPart(withBoard(), catalogue, 'servo');
        let diagram = configurePart(placed.diagram, placed.id, 'angle', 90);
        diagram = addWire(diagram, 'board:IO6', 'servo-1:SIG', '#f5b700').diagram;
        const copied = duplicatePart(diagram, catalogue, placed.id);
        expect(copied.id).toBe('servo-2');
        const copy = copied.diagram.parts.find(p => p.id === 'servo-2');
        expect(copy).toMatchObject({name: 'Servo 2', config: {angle: 90}});
        expect(copy.config).not.toBe(diagram.parts.find(p => p.id === placed.id).config);
        expect(copied.diagram.wires).toHaveLength(1);
        expect(duplicatePart(diagram, catalogue, BOARD_INSTANCE)).toEqual({diagram, id: null});
    });
    test('removing a part removes its wires; the board stays', () => {
        let {diagram} = addPart(withBoard(), catalogue, 'servo');
        diagram = addWire(diagram, 'board:IO6', 'servo-1:SIG', '#f5b700').diagram;
        const removed = removePart(diagram, 'servo-1');
        expect(removed.parts.map(p => p.id)).toEqual([BOARD_INSTANCE]);
        expect(removed.wires).toEqual([]);
        expect(removePart(diagram, BOARD_INSTANCE)).toBe(diagram);
    });
    test('removing the part a board is plugged into removes the plug; other plugs stay', () => {
        let {diagram} = addPart(ensureBoard(emptyDiagram(), catalogue, MICROBIT), catalogue, 'siyeenove-pybit');
        const plug = {part: BOARD_INSTANCE, header: 'edge', into: {part: 'siyeenove-pybit-1', header: 'socket'}};
        const other = {part: 'a', header: 'x', into: {part: 'b', header: 'y'}};
        diagram = Object.assign({}, diagram, {plugs: [plug, other]});
        expect(removePart(diagram, 'siyeenove-pybit-1').plugs).toEqual([other]);
        const plugged = Object.assign({}, diagram, {plugs: [plug]});
        const removed = removePart(plugged, 'siyeenove-pybit-1');
        expect(removed.parts.map(p => p.id)).toEqual([BOARD_INSTANCE]);
        expect(removed).not.toHaveProperty('plugs');
        expect(removePart(plugged, BOARD_INSTANCE)).toBe(plugged);
    });
});

describe('wires', () => {
    test('add, recolour and remove', () => {
        const {diagram} = addPart(withBoard(), catalogue, 'servo');
        const first = addWire(diagram, 'board:IO6', 'servo-1:SIG', '#f5b700');
        const second = addWire(first.diagram, 'board:GND', 'servo-1:GND', '#2b2b2b');
        expect([first.id, second.id]).toEqual(['w1', 'w2']);
        expect(colorWire(second.diagram, 'w1', '#2f7de1').wires[0].color).toBe('#2f7de1');
        const removed = removeWire(second.diagram, 'w1');
        expect(removed.wires.map(w => w.id)).toEqual(['w2']);
        expect(addWire(removed, 'board:IO6', 'servo-1:SIG', '#f5b700').id).toBe('w1');
    });
    test('colours: black on ground, red on a supply, the least used signal colour otherwise', () => {
        const {diagram} = addPart(withBoard(), catalogue, 'servo');
        const pin = (part, id) => catalogue[part].pins[id];
        expect(wireColorFor(diagram, [pin(C3, 'GND'), pin('servo', 'GND')])).toBe('#2b2b2b');
        expect(wireColorFor(diagram, [pin(C3, '5V'), pin('servo', 'V+')])).toBe('#e0392b');
        const signal = wireColorFor(diagram, [pin(C3, 'IO6'), pin('servo', 'SIG')]);
        const next = wireColorFor(addWire(diagram, 'board:IO6', 'servo-1:SIG', signal).diagram, [pin(C3, 'IO7'), null]);
        expect(next).not.toBe(signal);
    });
    test('a pad is found where the layout puts it; a missing part or pin has no place', () => {
        const diagram = withBoard();
        const place = layoutOf(catalogue[C3]).pins.IO6;
        expect(pinPlace(diagram, catalogue, 'board:IO6')).toEqual(
            Object.assign({}, place, {x: 4 + place.x, y: 3 + place.y})
        );
        expect([place.nx, place.ny]).toEqual([0, -1]);
        expect(pinPlace(diagram, catalogue, 'board:NOPE')).toBeNull();
        expect(pinPlace(diagram, catalogue, 'ghost:IO6')).toBeNull();
    });
    test('a wire leaves each pad straight out of its part', () => {
        expect(wirePath({x: 10, y: 2, nx: 1, ny: 0}, {x: 20, y: 6, nx: -1, ny: 0}))
            .toBe('M10 2 C14.31 2 15.69 6 20 6');
        expect(wirePath({x: 0, y: 0, nx: 0, ny: -1}, {x: 3, y: 0})).toBe('M0 0 C0 -1.5 3 0 3 0');
    });
});

describe('diagramToSave', () => {
    test('nothing while only the board is there', () => {
        expect(diagramToSave(emptyDiagram())).toBeNull();
        expect(diagramToSave(withBoard())).toBeNull();
    });
    test('the diagram once a part or wire was added', () => {
        const {diagram} = addPart(withBoard(), catalogue, 'led');
        expect(diagramToSave(diagram)).toBe(diagram);
    });
});

describe('setPinFunction', () => {
    test('keeps a board pin for one use, and frees it again', () => {
        const kept = setPinFunction(setPinFunction(withBoard(), BOARD_INSTANCE, 'IO6', 'i2c'), BOARD_INSTANCE, 'IO7', 'i2c');
        expect(kept.parts[0].functions).toEqual({IO6: 'i2c', IO7: 'i2c'});
        const changed = setPinFunction(kept, BOARD_INSTANCE, 'IO6', 'pwm');
        expect(changed.parts[0].functions).toEqual({IO6: 'pwm', IO7: 'i2c'});
        const freed = setPinFunction(setPinFunction(changed, BOARD_INSTANCE, 'IO6', null), BOARD_INSTANCE, 'IO7', null);
        expect(freed.parts[0]).toEqual(withBoard().parts[0]);
    });
    test('a board with a pin kept is worth saving; another board starts without the old one\'s choices', () => {
        const kept = setPinFunction(withBoard(), BOARD_INSTANCE, 'IO6', 'i2c');
        expect(diagramToSave(kept)).toBe(kept);
        expect(ensureBoard(kept, catalogue, S3, rules).parts[0].functions).toBeUndefined();
    });
});
