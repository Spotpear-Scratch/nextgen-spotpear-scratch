import {padLabel} from '../../../src/components/wiring-tab/part-shape.jsx';

describe('the text beside a pad', () => {
    // a pad of an ESP32 board: the board prints "1", the processor calls it GPIO 1
    const esp = {id: 'IO1', label: 'IO1', silk: '1', gpio: 1, firmwareId: 1, type: 'io'};
    // a pad of the micro:bit: the board prints "0", a program calls it P0, and no processor number is given
    const microbit = {id: 'P0', label: 'P0', silk: '0', firmwareId: 0, type: 'io'};
    const ground = {id: 'GND', label: 'GND', type: 'ground'};

    test('printed: what the board prints, else the pin\'s name', () => {
        expect(padLabel(esp, 'printed')).toBe('1');
        expect(padLabel(microbit, 'printed')).toBe('0');
        expect(padLabel(ground, 'printed')).toBe('GND');
    });

    test('GPIO: the processor\'s number, or the name a program knows the pin by', () => {
        expect(padLabel(esp, 'gpio')).toBe('IO1');
        expect(padLabel(microbit, 'gpio')).toBe('P0');
        expect(padLabel(ground, 'gpio')).toBe('GND');
    });

    test('function: what the wiring uses the pin for, else as printed', () => {
        expect(padLabel(microbit, 'function', 'SDA')).toBe('SDA');
        expect(padLabel(microbit, 'function')).toBe('0');
    });
});
