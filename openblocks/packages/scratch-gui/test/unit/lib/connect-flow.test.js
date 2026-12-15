import {
    OUTCOMES, flashPercentOf, flashStageOf, otherSoftware, outcomeFor, versionColumns, versionVerdict
} from '../../../src/lib/connect-flow';

const known = id => (id === 'spotpear-s3-amoled-143' ? {boardId: id} : null);

describe('outcomeFor', () => {
    test('port trouble goes to the error step, anything that is not our firmware to the flash offer', () => {
        expect(outcomeFor(null, 'spotpear-c3-minitv-144', known)).toBeNull();
        expect(outcomeFor({state: 'port-unreadable'}, 'spotpear-c3-minitv-144', known)).toBe(OUTCOMES.error);
        expect(outcomeFor({state: 'board-gone'}, 'spotpear-c3-minitv-144', known)).toBe(OUTCOMES.error);
        expect(outcomeFor({state: 'no-firmware'}, 'spotpear-c3-minitv-144', known)).toBe(OUTCOMES.unknownSoftware);
        expect(outcomeFor({state: 'unknown-build'}, 'spotpear-c3-minitv-144', known)).toBe(OUTCOMES.unknownSoftware);
        expect(outcomeFor({state: 'in-bootloader'}, 'spotpear-c3-minitv-144', known)).toBe(OUTCOMES.inBootloader);
    });
    test('our firmware: the board id decides between the version dialog, a switch and an unknown board', () => {
        const c3 = {state: 'compatible', boardId: 'spotpear-c3-minitv-144'};
        expect(outcomeFor(c3, 'spotpear-c3-minitv-144', known)).toBe(OUTCOMES.version);
        expect(outcomeFor({state: 'incompatible', boardId: 'spotpear-c3-minitv-144'}, 'spotpear-c3-minitv-144', known))
            .toBe(OUTCOMES.version);
        expect(outcomeFor({state: 'compatible', boardId: 'spotpear-s3-amoled-143'}, 'spotpear-c3-minitv-144', known))
            .toBe(OUTCOMES.switchBoard);
        expect(outcomeFor({state: 'compatible', boardId: 'vendor-x-board'}, 'spotpear-c3-minitv-144', known))
            .toBe(OUTCOMES.unknownBoard);
        // an older image that reports no board id is taken as the selected board
        expect(outcomeFor({state: 'older', boardId: null}, 'spotpear-c3-minitv-144', known)).toBe(OUTCOMES.version);
    });
});

describe('versionVerdict (docs/design-connect-flow.md decisions 10-17)', () => {
    const same = {firmwareVersion: 'a', expectedVersion: 'a'};
    const other = {firmwareVersion: 'a', expectedVersion: 'b'};
    test('the same image: up to date, connect without asking (decision 14)', () => {
        expect(versionVerdict(Object.assign({state: 'compatible'}, same))).toEqual({
            kind: 'upToDate', tone: 'ok', autoConnect: true, canConnect: true, primary: 'connect'
        });
    });
    test('an older API or another image of the same API: update recommended, "Use as it is" still connects', () => {
        const update = {kind: 'updateRecommended', tone: 'update', autoConnect: false, canConnect: true, primary: 'flash'};
        expect(versionVerdict(Object.assign({state: 'older'}, other))).toEqual(update);
        expect(versionVerdict(Object.assign({state: 'older'}, same))).toEqual(update);
        expect(versionVerdict(Object.assign({state: 'compatible'}, other))).toEqual(update);
    });
    test('a major version behind: must update, no way to connect', () => {
        expect(versionVerdict(Object.assign({state: 'incompatible'}, other))).toEqual({
            kind: 'mustUpdate', tone: 'blocked', autoConnect: false, canConnect: false, primary: 'flash'
        });
    });
    test('a board newer than the editor: information, "Use as it is" first', () => {
        expect(versionVerdict(Object.assign({state: 'compatible', boardNewer: true}, other))).toEqual({
            kind: 'boardNewer', tone: 'newer', autoConnect: false, canConnect: true, primary: 'connect'
        });
    });
    test('no verdict, or a state that is not a version verdict: nothing', () => {
        expect(versionVerdict(null)).toBeNull();
        expect(versionVerdict({state: 'no-firmware'})).toBeNull();
    });
});

describe('flashStageOf (decision 19: Download, Connect, Write, Restart)', () => {
    test('the flasher\'s lines name their stage', () => {
        expect(flashStageOf('Downloading firmware images...')).toBe(0);
        expect(flashStageOf('Connecting to the device bootloader...')).toBe(1);
        expect(flashStageOf('Connected to ESP32-C3 (QFN32) (revision v0.4)')).toBe(1);
        expect(flashStageOf('Writing app: 42%')).toBe(2);
        expect(flashStageOf('Finished writing the firmware, the device is restarting.')).toBe(3);
        expect(flashStageOf('[link] reconnected: serial, USB 303a:1001')).toBeNull();
        expect(flashStageOf('')).toBeNull();
    });

    test('so do the lines of an install through a micro:bit\'s USB interface', () => {
        expect(flashStageOf('Looking for the board\'s USB interface...')).toBeNull();
        expect(flashStageOf('Downloading firmware image v2...')).toBe(0);
        expect(flashStageOf('Connecting to DAPLink, the board\'s USB interface...')).toBe(1);
        expect(flashStageOf('Writing v2: 50%')).toBe(2);
        expect(flashPercentOf('Writing v2: 50%')).toBe(50);
        expect(flashStageOf('Finished writing; the board is restarting.')).toBe(3);
    });
});

describe('otherSoftware (decision 18)', () => {
    test('the 2025 SpotPear firmware is named; anything else is "other software"', () => {
        const banner2025 = 'Spotpear C3-1.44 MiniTV (version c35f6024f2) with ESP32C3';
        expect(otherSoftware({state: 'unknown-build', name: banner2025})).toEqual({kind: 'spotpear2025', product: 'MiniTV'});
        expect(otherSoftware({state: 'unknown-build', name: 'Spotpear S3 board with ESP32S3'}))
            .toEqual({kind: 'spotpear2025', product: null});
        expect(otherSoftware({state: 'unknown-build', name: 'Generic ESP32C3 module with ESP32C3'})).toEqual({kind: 'other', product: null});
        expect(otherSoftware({state: 'no-firmware', name: 'Unknown device (no MicroPython)'})).toEqual({kind: 'other', product: null});
        expect(otherSoftware(null)).toEqual({kind: 'other', product: null});
    });
});

describe('versionColumns and flashPercentOf', () => {
    test('the two columns take the board side from the verdict and the editor side from the manifest', () => {
        const columns = versionColumns(
            {boardName: 'Spotpear C3-1.44 MiniTV', firmwareVersion: 'abc', built: '2026-09-10', boardApi: '1.7.0', manifestApi: '1.7.2'},
            {version: 'def', apiVersion: '1.7.2', built: '2026-09-11'},
            'SpotPear C3-1.44');
        expect(columns).toEqual({
            board: {name: 'Spotpear C3-1.44 MiniTV', image: 'abc', built: '2026-09-10', api: '1.7.0'},
            editor: {name: 'SpotPear C3-1.44', image: 'def', built: '2026-09-11', api: '1.7.2'}
        });
        expect(versionColumns(null, null, null)).toEqual({
            board: {name: null, image: null, built: null, api: null},
            editor: {name: null, image: null, built: null, api: null}
        });
    });
    test('flashPercentOf reads the flasher progress lines only', () => {
        expect(flashPercentOf('Writing app: 42%')).toBe(42);
        expect(flashPercentOf('Writing bootloader: 100%')).toBe(100);
        expect(flashPercentOf('Connected to ESP32-S3')).toBeNull();
        expect(flashPercentOf('')).toBeNull();
    });
});
