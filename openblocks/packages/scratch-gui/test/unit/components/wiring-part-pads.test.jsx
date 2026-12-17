import React from 'react';
import {render} from '@testing-library/react';
import {loadBundledParts, placePlugged} from '@spotpear/boards';

import {PartPads} from '../../../src/components/wiring-tab/part-shape.jsx';
import {layoutOf, pinPlace} from '../../../src/lib/wiring/diagram';

const catalogue = loadBundledParts();
const pybit = catalogue['siyeenove-pybit'];

describe('the pads of a part with a board plugged into it', () => {
    const pads = hidden => {
        const {container} = render(
            <svg>
                <PartPads
                    part={pybit}
                    layout={layoutOf(pybit)}
                    instanceId="car"
                    hidden={hidden}
                />
            </svg>
        );
        return [...container.querySelectorAll('[data-pin]')].map(pad => pad.getAttribute('data-pin'));
    };

    test('every pad is drawn while the socket is empty', () => {
        expect(pads()).toHaveLength(21);
    });

    test('the socket\'s pads are left out, so the pointer finds the board\'s pads on top of them', () => {
        const socket = pybit.headers.find(header => header.id === 'socket').pins;
        expect(pads(socket)).toEqual([]);
        expect(pads(['P8'])).not.toContain('car:P8');
    });

    test('the board lies with its edge on the socket, pad on pad', () => {
        const diagram = placePlugged({
            version: 1,
            parts: [
                {id: 'board', part: 'bbc-microbit', name: 'BBC micro:bit', x: 0, y: 0},
                {id: 'car', part: 'siyeenove-pybit', name: 'Pybit 1', x: 3, y: 2, rotation: 90}
            ],
            wires: [],
            plugs: [{part: 'board', header: 'edge', into: {part: 'car', header: 'socket'}}]
        }, catalogue);
        for (const pin of ['P3', 'P8', '3V', 'GND']) {
            const board = pinPlace(diagram, catalogue, `board:${pin}`);
            const car = pinPlace(diagram, catalogue, `car:${pin}`);
            expect([board.x, board.y]).toEqual([car.x, car.y]);
        }
    });
});
