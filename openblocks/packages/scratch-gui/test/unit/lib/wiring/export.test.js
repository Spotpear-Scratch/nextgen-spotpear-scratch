import {loadBundledParts} from '@spotpear/boards';
import {connectionLines, diagramSvg, fileNameFor, partLines} from '../../../../src/lib/wiring/export';

const catalogue = loadBundledParts();
const part = (id, partId, name, more = {}) => Object.assign({id, part: partId, name, x: 0, y: 0, rotation: 0}, more);
const diagram = {
    version: 1,
    board: 'spotpear-c3-minitv-144',
    parts: [
        part('r1', 'resistor', 'Resistor 1'),
        part('r2', 'resistor', 'Resistor 2'),
        part('r3', 'resistor', 'Pull-up', {config: {resistance: 4700}}),
        part('led', 'led', 'LED', {x: 8}),
        part('j1', 'junction', 'Junction 1', {x: 4, y: 4}),
        part('gone', 'acme-gone', 'Mystery', {x: 4, y: 8})
    ],
    wires: [
        {id: 'w1', from: 'r1:A', to: 'led:A'},
        {id: 'w2', from: 'led:K', to: 'j1:J'}
    ]
};

describe('the parts list of a diagram', () => {
    test('equal parts with equal settings share a line, a junction is not a part to collect', () => {
        expect(partLines(diagram, catalogue)).toEqual([
            '2 × Resistor 220 Ω (Resistor 1, Resistor 2)',
            '1 × Resistor 4.7 kΩ (Pull-up)',
            '1 × LED',
            '1 × acme-gone (Mystery)'
        ]);
    });
    test('one line per net: a junction joins its wires into one line and is not named itself', () => {
        const joined = Object.assign({}, diagram, {
            wires: diagram.wires.concat([
                {id: 'w3', from: 'j1:J', to: 'r2:A'},
                {id: 'w4', from: 'r3:A', to: 'j1:J'},
                {id: 'w5', from: 'gone:X', to: 'r3:B'}
            ])
        });
        expect(connectionLines(joined, catalogue, ref => ref)).toEqual([
            'r1:A ↔ led:A',
            'led:K ↔ r2:A ↔ r3:A',
            'gone:X ↔ r3:B'
        ]);
        // A wire that only reaches a junction joins nothing yet.
        expect(connectionLines(diagram, catalogue, ref => ref)).toEqual(['r1:A ↔ led:A']);
    });
    test('holes of a breadboard row are one net, read from hole to hole', () => {
        const board = {
            version: 1,
            parts: [part('bb', 'breadboard', 'Breadboard'), part('r1', 'resistor', 'R'), part('led', 'led', 'LED')],
            wires: [
                {id: 'w1', from: 'r1:B', to: 'bb:a1'},
                {id: 'w2', from: 'bb:e1', to: 'led:A'}
            ]
        };
        expect(connectionLines(board, catalogue, ref => ref)).toEqual(['r1:B ↔ bb:a1 ↔ bb:e1 ↔ led:A']);
    });
    test('the file is named after the project, without what a file name may not hold', () => {
        expect(fileNameFor('Wiring of My robot: arm 1/2')).toBe('Wiring of My robot arm 1 2');
        expect(fileNameFor('  機械の手  ')).toBe('機械の手');
        expect(fileNameFor('...')).toBe('wiring');
        expect(fileNameFor(null)).toBe('wiring');
    });
});

describe('the diagram as a picture', () => {
    // jsdom has no canvas to measure text with; the picture then guesses widths.
    beforeAll(() => {
        jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    });
    afterAll(() => {
        jest.restoreAllMocks();
    });

    const texts = {
        title: 'Wiring of <Test> & Co',
        partsTitle: 'Parts',
        parts: ['1 × LED'],
        connectionsTitle: 'Connections',
        connections: ['A — B', 'C — D']
    };
    const canvas = markup => {
        document.body.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`;
        return document.body.firstChild;
    };

    test('the drawing stands on its own: no editor handles, no style sheet, the lists below', () => {
        const svg = canvas([
            '<g transform="translate(10 10) scale(20)">',
            '<rect fill="url(#wiring-grid)" width="100" height="100"/>',
            '<g class="part"><rect class="body" width="2" height="1"/><circle data-remove="r1" r="0.3"/></g>',
            '<g data-wire="w1"><path class="wire" d="M0 0L1 1"/></g><circle data-via="w1:0" r="0.2"/>',
            '<path data-transient="true" d="M0 0L5 5"/>',
            '</g>'
        ].join(''));
        const made = diagramSvg(svg, diagram, catalogue, texts);
        expect(made.width).toBeGreaterThanOrEqual(640);
        const picture = new DOMParser().parseFromString(made.svg, 'image/svg+xml');
        expect(picture.querySelector('parsererror')).toBeNull();
        expect(picture.documentElement.getAttribute('width')).toBe(String(made.width));
        expect(picture.querySelectorAll('[data-remove], [data-via], [data-transient], [class]').length).toBe(0);
        expect(made.svg).not.toContain('wiring-grid');
        expect(picture.querySelectorAll('path').length).toBe(1);
        const written = Array.from(picture.querySelectorAll('text')).map(text => text.textContent);
        expect(written).toEqual(['Wiring of <Test> & Co', 'Parts', '1 × LED', 'Connections', 'A — B', 'C — D']);
    });
    test('an empty diagram makes no picture', () => {
        const svg = canvas('<g transform="scale(20)"></g>');
        expect(diagramSvg(svg, Object.assign({}, diagram, {parts: [], wires: []}), catalogue, texts)).toBeNull();
    });
});
