// device-link's bundle expects the browser's TextEncoder/TextDecoder; jsdom does not provide them.
const {TextEncoder, TextDecoder} = require('util');
global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;

import React from 'react';
import {loadBundledBoards} from '@spotpear/boards';

import {renderWithIntl} from '../../helpers/intl-helpers.jsx';
import DeviceLibraryItem from '../../../src/components/device-library/device-library-item.jsx';
import {catalogueEntry} from '../../../src/lib/boards/catalogue';

const noop = () => {};
const card = props => renderWithIntl(
    <DeviceLibraryItem
        deviceId="spotpears3aidog"
        description="A robot dog."
        id={0}
        name="SpotPear S3 AI Dog"
        onSelect={noop}
        {...props}
    />
);

describe('a work-in-progress board on its device library card (manifest status "wip")', () => {
    test('the card carries the label and the note, and stays selectable', () => {
        const onSelect = jest.fn();
        const {container, getByText} = card({wip: true, onSelect});
        expect(container.querySelector('[data-board-wip="spotpears3aidog"]').textContent).toBe('Work in progress');
        expect(getByText(/Draft: not yet tested on the real board/)).toBeTruthy();
        container.querySelector('button').click();
        expect(onSelect).toHaveBeenCalledWith(0);
    });

    test('a released board has neither', () => {
        const {container} = card({});
        expect(container.querySelector('[data-board-wip]')).toBeNull();
        expect(container.querySelector('[data-board-wip-note]')).toBeNull();
    });

    test('the catalogue entry says wip for the bundled AI Dog only', () => {
        const boards = loadBundledBoards();
        const wip = boards.filter(board => catalogueEntry(board).wip).map(board => board.id);
        expect(wip).toEqual(['spotpear-s3-ai-dog']);
        const dog = boards.find(board => board.id === 'spotpear-s3-ai-dog');
        expect(dog.manifest.firmware).toBeUndefined();
    });
});
