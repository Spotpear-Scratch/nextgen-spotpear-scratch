import {OUTCOMES, flashPercentOf, outcomeFor, versionButtons, versionColumns} from '../../../src/lib/connect-flow';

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

describe('versionButtons', () => {
    test('OK needs the same API major; the flash label follows the images', () => {
        expect(versionButtons({state: 'compatible', firmwareVersion: 'a', expectedVersion: 'a'}))
            .toEqual({ok: true, warning: false, flashLabel: 'Reflash', differs: false});
        expect(versionButtons({state: 'compatible', firmwareVersion: 'a', expectedVersion: 'b'}))
            .toEqual({ok: true, warning: false, flashLabel: 'Flash to latest', differs: true});
        expect(versionButtons({state: 'older', firmwareVersion: 'a', expectedVersion: 'b'}))
            .toEqual({ok: true, warning: true, flashLabel: 'Flash to latest', differs: true});
        expect(versionButtons({state: 'incompatible', firmwareVersion: 'a', expectedVersion: 'b'}))
            .toEqual({ok: false, warning: false, flashLabel: 'Flash to latest', differs: true});
        expect(versionButtons({state: 'compatible', firmwareVersion: 'b', expectedVersion: 'a', boardNewer: true}))
            .toEqual({ok: true, warning: false, flashLabel: 'Reflash', differs: true});
        expect(versionButtons(null)).toEqual({ok: false, warning: false, flashLabel: 'Reflash', differs: false});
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
