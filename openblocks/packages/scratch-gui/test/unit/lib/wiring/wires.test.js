import {loadBundledParts, validateDiagram} from '@spotpear/boards';
import {
    addPart,
    addWire,
    bendWire,
    emptyDiagram,
    ensureBoard,
    pinPlace,
    removePart,
    splitWire
} from '../../../../src/lib/wiring/diagram';
import {bendIndex, hopPaths, nearestOnWire, routedPath} from '../../../../src/lib/wiring/wire-path';

const catalogue = loadBundledParts();
const C3 = 'spotpear-c3-minitv-144';

const wired = () => {
    const placed = addPart(ensureBoard(emptyDiagram(), catalogue, C3), catalogue, 'servo').diagram;
    return addWire(placed, 'board:IO1', 'servo-1:SIG', '#f5b700').diagram;
};

describe('bend points', () => {
    test('a wire is pinned to points and let go again', () => {
        const bent = bendWire(wired(), 'w1', [[10, 0.5], [20, 0.5]]);
        expect(bent.wires[0]).toEqual({
            id: 'w1',
            from: 'board:IO1',
            to: 'servo-1:SIG',
            color: '#f5b700',
            via: [[10, 0.5], [20, 0.5]]
        });
        expect(validateDiagram(bent).ok).toBe(true);
        expect(bendWire(bent, 'w1', []).wires[0]).not.toHaveProperty('via');
    });
    test('a new bend point goes between the ones before and after it on the wire', () => {
        const points = [[0, 0], [10, 0], [10, 10], [20, 10]];
        const via = [[5, 0], [10, 8]];
        expect(bendIndex(points, via, 2, 1)).toBe(0);
        expect(bendIndex(points, via, 10, 3)).toBe(1);
        expect(bendIndex(points, via, 15, 10)).toBe(2);
        expect(nearestOnWire(points, 12, 4)).toEqual({x: 10, y: 4, along: 14});
    });
});

describe('junctions', () => {
    test('a junction on a wire cuts it in two at the dot', () => {
        const bent = bendWire(wired(), 'w1', [[10, 0.5], [20, 0.5]]);
        const split = splitWire(bent, catalogue, 'w1', {x: 15.5, y: 0.5}, 1);
        expect(split.pin).toBe('junction-1:J');
        expect(pinPlace(split.diagram, catalogue, split.pin)).toMatchObject({x: 15.5, y: 0.5});
        expect(split.diagram.wires).toEqual([
            {id: 'w1', from: 'board:IO1', to: 'junction-1:J', color: '#f5b700', via: [[10, 0.5]]},
            {id: 'w2', from: 'junction-1:J', to: 'servo-1:SIG', color: '#f5b700', via: [[20, 0.5]]}
        ]);
        expect(validateDiagram(split.diagram).ok).toBe(true);
        expect(splitWire(bent, catalogue, 'no-such-wire', {x: 0, y: 0})).toBe(null);
    });
    test('taking a junction with two wires away leaves one wire, bends in order', () => {
        const bent = bendWire(wired(), 'w1', [[10, 0.5], [20, 0.5]]);
        const split = splitWire(bent, catalogue, 'w1', {x: 15.5, y: 0.5}, 1);
        const joined = removePart(split.diagram, split.id, catalogue);
        expect(joined.parts.map(p => p.id)).toEqual(['board', 'servo-1']);
        expect(joined.wires).toEqual(bent.wires);
    });
    test('a wire drawn towards the junction is turned round when the two are joined', () => {
        let diagram = addPart(wired(), catalogue, 'junction').diagram;
        diagram = Object.assign({}, diagram, {wires: [
            {id: 'w1', from: 'junction-1:J', to: 'board:IO1', via: [[3, 0], [2, 0]]},
            {id: 'w2', from: 'servo-1:SIG', to: 'junction-1:J', via: [[9, 0], [8, 0]]}
        ]});
        expect(removePart(diagram, 'junction-1', catalogue).wires).toEqual([
            {id: 'w1', from: 'board:IO1', to: 'servo-1:SIG', via: [[2, 0], [3, 0], [8, 0], [9, 0]]}
        ]);
    });
    test('a junction with three wires takes its wires with it, as any part does', () => {
        let diagram = addPart(wired(), catalogue, 'junction').diagram;
        diagram = addWire(diagram, 'junction-1:J', 'board:IO6', '#f5b700').diagram;
        diagram = addWire(diagram, 'junction-1:J', 'board:IO7', '#f5b700').diagram;
        diagram = addWire(diagram, 'junction-1:J', 'board:IO20', '#f5b700').diagram;
        expect(removePart(diagram, 'junction-1', catalogue).wires.map(w => w.id)).toEqual(['w1']);
        expect(removePart(diagram, 'servo-1', catalogue).wires.map(w => w.id)).toEqual(['w2', 'w3', 'w4']);
    });
});

describe('hopPaths', () => {
    const points = [[0, 0], [10, 0], [10, 6]];
    test('each bridge of a wire is a path of its own, the same arc the wire draws', () => {
        const bridges = hopPaths(points, [[4, 0], [7, 0]], 'angled');
        expect(bridges).toEqual(['M3.74 0 A0.26 0.26 0 0 1 4.26 0', 'M6.74 0 A0.26 0.26 0 0 1 7.26 0']);
        const whole = routedPath(points, [[4, 0], [7, 0]], 'angled');
        bridges.forEach(bridge => expect(whole).toContain(bridge.replace('M', 'L')));
    });
    test('a wire without a bridge, or with one too near a corner to draw, has none', () => {
        expect(hopPaths(points, [], 'curved')).toEqual([]);
        expect(hopPaths(points, [[9.9, 0], [10, 3]], 'angled')).toEqual([]);
    });
});

describe('routedPath', () => {
    const points = [[0, 0], [10, 0], [10, 6]];
    test('angled wires turn tightly, curved ones widely', () => {
        expect(routedPath(points, [], 'angled')).toBe('M0 0 L9.7 0 Q10 0 10 0.3 L10 6');
        expect(routedPath(points, [], 'curved')).toBe('M0 0 L8.25 0 Q10 0 10 1.75 L10 6');
    });
    test('a turn never takes more than half of a short stretch', () => {
        expect(routedPath([[0, 0], [1, 0], [1, 6]], [], 'curved')).toBe('M0 0 L0.5 0 Q1 0 1 0.5 L1 6');
    });
    test('a wire bridges the wires it passes over, whichever way it runs', () => {
        expect(routedPath(points, [[4, 0]], 'angled'))
            .toBe('M0 0 L3.74 0 A0.26 0.26 0 0 1 4.26 0 L9.7 0 Q10 0 10 0.3 L10 6');
        expect(routedPath([[10, 0], [0, 0]], [[4, 0]], 'angled'))
            .toBe('M10 0 L4.26 0 A0.26 0.26 0 0 0 3.74 0 L0 0');
    });
    test('no bridge inside a turn or on a stretch that runs up the page', () => {
        expect(routedPath(points, [[9.9, 0], [10, 3]], 'angled')).toBe('M0 0 L9.7 0 Q10 0 10 0.3 L10 6');
    });
});
