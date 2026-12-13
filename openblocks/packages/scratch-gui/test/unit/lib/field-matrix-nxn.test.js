import * as ScratchBlocks from 'scratch-blocks';
import {
    FIELD_TYPE,
    createFieldMatrixNxN,
    registerFieldMatrixNxN
} from '../../../src/lib/fields/field-matrix-nxn';

const BLOCK_TYPE = 'test_matrix_nxn_block';
const SIZE = 16 * 16;

describe('FieldMatrixNxN', () => {
    let workspace;

    beforeAll(() => {
        registerFieldMatrixNxN(ScratchBlocks);
        ScratchBlocks.defineBlocksWithJsonArray([{
            type: BLOCK_TYPE,
            message0: '%1',
            args0: [{type: FIELD_TYPE, name: 'MATRIX', width: 16, height: 16}]
        }]);
    });

    beforeEach(() => {
        workspace = new ScratchBlocks.Workspace();
    });

    afterEach(() => {
        workspace.dispose();
    });

    test('registers idempotently and returns a single class per ScratchBlocks instance', () => {
        const FieldMatrixNxN = registerFieldMatrixNxN(ScratchBlocks);
        expect(registerFieldMatrixNxN(ScratchBlocks)).toBe(FieldMatrixNxN);
        expect(createFieldMatrixNxN(ScratchBlocks)).toBe(FieldMatrixNxN);
        expect(ScratchBlocks.registry.hasItem(ScratchBlocks.registry.Type.FIELD, FIELD_TYPE)).toBe(true);
    });

    test('defaults to an all-zero matrix of width * height', () => {
        const block = workspace.newBlock(BLOCK_TYPE);
        const value = block.getFieldValue('MATRIX');
        expect(value).toHaveLength(SIZE);
        expect(value).toBe('0'.repeat(SIZE));
    });

    test('pads a short value with zeros', () => {
        const block = workspace.newBlock(BLOCK_TYPE);
        block.setFieldValue('101', 'MATRIX');
        const value = block.getFieldValue('MATRIX');
        expect(value).toHaveLength(SIZE);
        expect(value.startsWith('101')).toBe(true);
        expect(value.slice(3)).toBe('0'.repeat(SIZE - 3));
    });

    test('truncates a long value', () => {
        const block = workspace.newBlock(BLOCK_TYPE);
        block.setFieldValue('1'.repeat(SIZE + 10), 'MATRIX');
        expect(block.getFieldValue('MATRIX')).toBe('1'.repeat(SIZE));
    });

    test('honours the matrix option as an initial value', () => {
        const FieldMatrixNxN = createFieldMatrixNxN(ScratchBlocks);
        const field = FieldMatrixNxN.fromJson({matrix: '11', width: 2, height: 3});
        expect(field.getValue()).toBe('110000');
    });

    test('round-trips through XML serialization', () => {
        const block = workspace.newBlock(BLOCK_TYPE);
        block.setFieldValue('1'.repeat(SIZE), 'MATRIX');
        const xml = ScratchBlocks.Xml.blockToDom(block);
        const other = new ScratchBlocks.Workspace();
        const copy = ScratchBlocks.Xml.domToBlock(xml, other);
        expect(copy.getFieldValue('MATRIX')).toBe('1'.repeat(SIZE));
        other.dispose();
    });
});
