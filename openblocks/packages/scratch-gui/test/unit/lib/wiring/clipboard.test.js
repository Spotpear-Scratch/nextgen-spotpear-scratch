import {loadBundledParts, validateDiagram} from '@spotpear/boards';
import {copyItems, pasteItems, readClipboard, writeClipboard} from '../../../../src/lib/wiring/clipboard';
import {
    addPart,
    addWire,
    bendWire,
    emptyDiagram,
    ensureBoard,
    itemsIn,
    moveParts,
    removeItems
} from '../../../../src/lib/wiring/diagram';

const catalogue = loadBundledParts();
const C3 = 'spotpear-c3-minitv-144';

// The board, a resistor and an LED in a row: board 3V3 - resistor - LED - board GND.
const circuit = () => {
    let d = ensureBoard(emptyDiagram(), catalogue, C3);
    d = addPart(d, catalogue, 'resistor', {x: 40, y: 10}).diagram;
    d = addPart(d, catalogue, 'led', {x: 55, y: 10}).diagram;
    d = addWire(d, 'board:3V3', 'resistor-1:A', '#e0392b').diagram;
    d = addWire(d, 'resistor-1:B', 'led-1:A', '#f5b700').diagram;
    d = addWire(d, 'led-1:K', 'board:GND', '#2b2b2b').diagram;
    return bendWire(d, 'w2', [[47, 6]]);
};
const place = (d, id) => {
    const p = d.parts.find(part => part.id === id);
    return [p.x, p.y];
};

describe('several parts at once', () => {
    test('parts moved together keep the shape of the wire between them', () => {
        const before = circuit();
        const after = moveParts(before, ['resistor-1', 'led-1'], 3, -2);
        expect(place(after, 'resistor-1')).toEqual(place(before, 'resistor-1').map((v, i) => v + [3, -2][i]));
        expect(place(after, 'board')).toEqual(place(before, 'board'));
        expect(after.wires.find(w => w.id === 'w2').via).toEqual([[50, 4]]);
        expect(moveParts(before, ['led-1'], 0, 0)).toBe(before);
    });
    test('a bend of a wire to a part that stays is left where it is', () => {
        const bent = bendWire(circuit(), 'w1', [[30, 3]]);
        expect(moveParts(bent, ['resistor-1', 'led-1'], 5, 5).wires.find(w => w.id === 'w1').via).toEqual([[30, 3]]);
    });
    test('wires and parts are removed in one step, the board stays', () => {
        const after = removeItems(circuit(), ['board', 'led-1'], ['w1'], catalogue);
        expect(after.parts.map(p => p.id)).toEqual(['board', 'resistor-1']);
        expect(after.wires).toEqual([]);
        expect(validateDiagram(after).ok).toBe(true);
    });
    test('an area takes the parts it touches and the wires between them', () => {
        const d = circuit();
        const [x, y] = place(d, 'resistor-1');
        expect(itemsIn(d, catalogue, {x: x - 1, y: y - 1, width: 30, height: 6}))
            .toEqual({parts: ['resistor-1', 'led-1'], wires: ['w2']});
        expect(itemsIn(d, catalogue, {x: 200, y: 200, width: 5, height: 5})).toEqual({parts: [], wires: []});
    });
});

describe('copy and paste', () => {
    test('the board is never copied; wires to parts left behind are not copied either', () => {
        const piece = copyItems(circuit(), ['board', 'resistor-1', 'led-1']);
        expect(piece.parts.map(p => p.id)).toEqual(['resistor-1', 'led-1']);
        expect(piece.wires.map(w => w.id)).toEqual(['w2']);
        expect(copyItems(circuit(), ['board'])).toBeNull();
    });
    test('a pasted piece has its own ids and names, its wires and its bends, a step beside the original', () => {
        const d = circuit();
        const piece = copyItems(d, ['resistor-1', 'led-1']);
        const pasted = pasteItems(d, catalogue, piece);
        expect(pasted.parts).toEqual(['resistor-2', 'led-2']);
        expect(pasted.wires).toEqual(['w4']);
        expect(pasted.diagram.parts.find(p => p.id === 'led-2').name).toBe('LED 2');
        expect(place(pasted.diagram, 'resistor-2')).toEqual(place(d, 'resistor-1').map(v => v + 2));
        expect(pasted.diagram.wires.find(w => w.id === 'w4'))
            .toEqual({id: 'w4', from: 'resistor-2:B', to: 'led-2:A', color: '#f5b700', via: [[49, 8]]});
        expect(validateDiagram(pasted.diagram).ok).toBe(true);
        // The piece itself is not changed by pasting, so it can be pasted again: a further step along.
        const again = pasteItems(pasted.diagram, catalogue, piece);
        expect(again.parts).toEqual(['resistor-3', 'led-3']);
        expect(place(again.diagram, 'resistor-3')).toEqual(place(d, 'resistor-1').map(v => v + 4));
    });
    test('a piece pasted at a place has its middle there', () => {
        const d = circuit();
        const pasted = pasteItems(d, catalogue, copyItems(d, ['resistor-1']), {x: 100, y: 50});
        const [x, y] = place(pasted.diagram, 'resistor-2');
        const [ox, oy] = place(d, 'resistor-1');
        const centre = addPart(d, catalogue, 'resistor', {x: 100, y: 50}).diagram.parts.find(p => p.id === 'resistor-2');
        expect([x, y]).toEqual([centre.x, centre.y]);
        expect([x, y]).not.toEqual([ox, oy]);
    });
    test('a setting and a turn come along, what a board pin is kept for does not', () => {
        const d = circuit();
        d.parts = d.parts.map(p => (p.id === 'resistor-1' ?
            Object.assign({}, p, {config: {resistance: 4700}, rotation: 90, functions: {A: 'pwm'}}) : p));
        const pasted = pasteItems(d, catalogue, copyItems(d, ['resistor-1']));
        const copy = pasted.diagram.parts.find(p => p.id === 'resistor-2');
        expect(copy).toMatchObject({config: {resistance: 4700}, rotation: 90});
        expect(copy.functions).toBeUndefined();
    });
    test('a part this editor does not have is left out, with its wires', () => {
        const piece = copyItems(circuit(), ['resistor-1', 'led-1']);
        piece.parts[1].part = 'acme-gone';
        const pasted = pasteItems(circuit(), catalogue, piece);
        expect(pasted.parts).toEqual(['resistor-2']);
        expect(pasted.wires).toEqual([]);
        piece.parts[0].part = 'acme-gone';
        expect(pasteItems(circuit(), catalogue, piece).parts).toEqual([]);
    });
    test('what was copied is kept for another window of the editor', () => {
        const piece = copyItems(circuit(), ['led-1']);
        writeClipboard(piece);
        expect(readClipboard()).toEqual(piece);
        expect(JSON.parse(window.localStorage.getItem('spotpear.wiring.clipboard'))).toEqual(piece);
        window.localStorage.setItem('spotpear.wiring.clipboard', 'not json');
        expect(readClipboard()).toEqual(piece);
    });
});
