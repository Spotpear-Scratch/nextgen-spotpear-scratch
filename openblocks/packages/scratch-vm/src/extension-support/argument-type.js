/**
 * Block argument types
 * @enum {string}
 */
const ArgumentType = {
    /**
     * Numeric value with angle picker
     */
    ANGLE: 'angle',

    /**
     * Boolean value with hexagonal placeholder
     */
    BOOLEAN: 'Boolean',

    /**
     * Numeric value with color picker
     */
    COLOR: 'color',

    /**
     * Numeric value with text field
     */
    NUMBER: 'number',

    /**
     * String value with text field
     */
    STRING: 'string',

    /**
     * String value with matrix field
     */
    MATRIX: 'matrix',

    /**
     * String value with 16x16 matrix field
     */
    /**
     * OpenBlock: number constrained to 0..255 (shadow math_uint8_number)
     */
    UINT8_NUMBER: 'uint8_number',

    /**
     * OpenBlock: number constrained to 0..1023 (shadow math_uint10_number)
     */
    UINT10_NUMBER: 'uint10_number',

    MATRIX16X16: 'matrix16x16',

    /**
     * MIDI note number with note picker (piano) field
     */
    NOTE: 'note',

    /**
     * Inline image on block (as part of the label)
     */
    IMAGE: 'image'
};

module.exports = ArgumentType;
