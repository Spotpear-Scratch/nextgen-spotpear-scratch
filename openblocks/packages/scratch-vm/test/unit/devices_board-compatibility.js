/**
 * OpenBlock / SpotPear connect policy (TODO 38): the classifier behind the `boardCompatibility` notification.
 */
const {test} = require('tap');
const {classifyBoard, parseVersion} = require('../../src/devices/board-compatibility');

const expected = {version: '0399752360', apiVersion: '1.2.0', board: 'spotpear-c3-minitv-144'};
const info = (overrides = {}) => Object.assign({
    board: 'spotpear-c3-minitv-144',
    machine: 'Spotpear C3-1.44 MiniTV (version 0399752360)',
    firmwareVersion: '0399752360',
    features: ['i2c', 'onewire'],
    source: 'spotpear_board'
}, overrides);
const api = version => ({apiVersion: version, board: 'spotpear-c3-minitv-144', modules: {}});

test('parseVersion', t => {
    t.same(parseVersion('1.2.3'), [1, 2, 3]);
    t.same(parseVersion('1.0'), [1, 0]);
    t.same(parseVersion('2.1.0-rc1'), [2, 1, 0]);
    t.same(parseVersion(null), [0]);
    t.end();
});

test('no REPL: no-firmware, reflash, upload blocked', t => {
    const result = classifyBoard({info: null, api: null, error: 'timed out'}, expected);
    t.match(result, {state: 'no-firmware',
        action: 'reflash',
        actionLabel: 'Reflash',
        uploadBlocked: true,
        boardApi: null,
        manifestApi: '1.2.0',
        firmwareVersion: null,
        expectedVersion: '0399752360',
        features: []});
    t.match(result.reason, /does not answer like a board with MicroPython installed \(timed out\)\. Reflash it/);
    t.same([result.boardId, result.boardName, result.built], [null, null, null], 'nothing identified the board');
    t.end();
});

test('the verdict carries the board id, product name and build date the connect dialog decides on', t => {
    const result = classifyBoard({info: info({built: '2026-09-10'}), api: api('1.2.0')}, expected);
    t.equal(result.boardId, 'spotpear-c3-minitv-144');
    t.equal(result.boardName, 'Spotpear C3-1.44 MiniTV');
    t.equal(result.built, '2026-09-10');
    t.end();
});

test('the ROM download mode (BOOT0 held): in-bootloader, Try again, the advice names the key', t => {
    const result = classifyBoard({info: null,
        api: null,
        diagnosis: 'rom-download',
        error: 'nothing left to try for a board that is rom-download'}, expected);
    t.match(result, {state: 'in-bootloader', action: 'retry', actionLabel: 'Try again', uploadBlocked: true});
    t.match(result.reason, /BOOT0 emergency \/ reflash mode, boot:0x2/);
    t.match(result.reason, /BOOT0 key is held down or GPIO0 is tied low/);
    t.match(result.reason, /Release the key and try again to boot normally, or reflash it and then release it\.$/);
    t.end();
});

test('recovery found the port unreadable or the board gone: Retry, not Reflash', t => {
    const unreadable = classifyBoard({info: null,
        api: null,
        diagnosis: 'unreadable-port',
        error: 'the port is in a state this browser cannot read: replug the board, or run serial_ready.py'}, expected);
    t.match(unreadable, {state: 'port-unreadable', action: 'retry', actionLabel: 'Retry', uploadBlocked: true});
    t.match(unreadable.reason, /^This browser cannot read the port: .*serial_ready\.py\.$/);
    const gone = classifyBoard({info: null, api: null, diagnosis: 'port-gone', error: 'the board is no longer on USB'},
        expected);
    t.match(gone, {state: 'board-gone', action: 'retry', actionLabel: 'Retry', uploadBlocked: true});
    t.match(gone.reason, /^The board went away: /);
    t.end();
});

test('a board the editor has no firmware for (a work-in-progress board) is never offered a reflash', t => {
    const silent = classifyBoard({info: null, api: null, error: 'timed out'}, null);
    t.match(silent, {state: 'no-firmware', action: null, actionLabel: null, uploadBlocked: true});
    t.equal(silent.reason, 'This board does not answer like a board with MicroPython installed (timed out). ' +
        'This editor has no firmware for this board yet.');
    t.equal(classifyBoard({info: null, api: null}, null).reason,
        'This board does not answer like a board with MicroPython installed. ' +
        'This editor has no firmware for this board yet.');
    const foreign = classifyBoard({info: info({source: 'uname', features: []}), api: null}, null);
    t.match(foreign, {state: 'unknown-build', action: null, actionLabel: null, uploadBlocked: true});
    t.equal(foreign.reason, 'Python found but not a compatible API: this MicroPython has no ' +
        'spotpear_board.api(). This editor has no firmware for this board yet.');
    // a board with our API is compatible as before: there is no image to compare with
    t.match(classifyBoard({info: info(), api: api('1.10.0')}, null), {state: 'compatible', action: null});
    t.end();
});

test('a REPL without spotpear_board.api(): unknown-build', t => {
    const uname = classifyBoard({info: info({source: 'uname', features: []}),
        api: null,
        error: 'no spotpear_board module'}, expected);
    t.match(uname, {state: 'unknown-build',
        action: 'reflash',
        actionLabel: 'Reflash',
        uploadBlocked: true,
        firmwareVersion: '0399752360'});
    t.match(uname.reason, /Python found but not a compatible API/);
    const noApi = classifyBoard({info: info(), api: null, error: "'module' object has no attribute 'api'"}, expected);
    t.equal(noApi.state, 'unknown-build');
    t.same(noApi.features, ['i2c', 'onewire']);
    t.end();
});

test('API major behind: incompatible, upload blocked', t => {
    const result = classifyBoard({info: info(), api: api('0.9.0')}, expected);
    t.match(result, {state: 'incompatible',
        action: 'reflash',
        actionLabel: 'Reflash required',
        uploadBlocked: true,
        boardApi: '0.9.0',
        manifestApi: '1.2.0'});
    t.match(result.reason, /different major/);
    t.end();
});

test('API minor behind: older, reflash suggested, upload allowed', t => {
    const result = classifyBoard({info: info(), api: api('1.0.0')}, expected);
    t.match(result, {state: 'older',
        action: 'reflash',
        actionLabel: 'Reflash suggested',
        uploadBlocked: false,
        boardApi: '1.0.0'});
    t.match(result.reason, /possible incompatibilities/);
    t.equal(result.api.apiVersion, '1.0.0', 'the api.json rides along for the capability check');
    t.end();
});

test('API equal or newer with the same major: compatible; a different image version is an update note', t => {
    const equal = classifyBoard({info: info(), api: api('1.2.0')}, expected);
    t.match(equal, {state: 'compatible',
        action: null,
        actionLabel: null,
        uploadBlocked: false,
        updateAvailable: false});
    const newer = classifyBoard({info: info(), api: api('1.5.2')}, expected);
    t.match(newer, {state: 'compatible', updateAvailable: false});
    const otherImage = classifyBoard({info: info({firmwareVersion: '51c793e3bd'})}, expected);
    t.equal(otherImage.state, 'unknown-build', 'no api at all');
    const update = classifyBoard({info: info({firmwareVersion: '51c793e3bd'}), api: api('1.2.0')}, expected);
    t.match(update, {state: 'compatible',
        updateAvailable: true,
        action: 'update',
        actionLabel: 'Update available',
        uploadBlocked: false});
    t.match(update.reason, /Your board's API 1\.2\.0 is compatible with the editor's API 1\.2\.0, but a /);
    t.match(update.reason,
        /Spotpear C3-1\.44 MiniTV firmware image is available \(your image 51c793e3bd, new image 0399752360\)/);
    t.match(equal.reason, /^Your board's API 1\.2\.0 is compatible with the editor's API 1\.2\.0\.$/);
    const newerMajor = classifyBoard({info: info(), api: api('2.0.0')}, expected);
    t.equal(newerMajor.state, 'compatible', 'a newer major is treated as compatible (the append-only rule)');
    t.end();
});

test('build dates order the images: an older board gets the update, a newer board keeps its image', t => {
    const dated = Object.assign({}, expected, {built: '2026-09-10'});
    const older = classifyBoard({info: info({firmwareVersion: '51c793e3bd', built: '2026-09-08'}), api: api('1.2.0')},
        dated);
    t.match(older, {state: 'compatible', updateAvailable: true, boardNewer: false, action: 'update'});
    t.match(older.reason, /a newer Spotpear C3-1\.44 MiniTV firmware is available /);
    t.match(older.reason, /\(your image 51c793e3bd built 2026-09-08, new image 0399752360 built 2026-09-10\)/);
    const newer = classifyBoard({info: info({firmwareVersion: '78cb3d5bdb', built: '2026-09-11'}), api: api('1.2.0')},
        dated);
    t.match(newer, {state: 'compatible', updateAvailable: false, boardNewer: true, action: null, actionLabel: null});
    t.match(newer.reason, /your board runs a newer Spotpear C3-1\.44 MiniTV firmware than this editor ships /);
    t.match(newer.reason, /\(your image 78cb3d5bdb built 2026-09-11, editor's image 0399752360 built 2026-09-10\)/);
    // The same day (or a date missing on either side) orders nothing: a different image, offered without a claim.
    const sameDay = classifyBoard({info: info({firmwareVersion: '78cb3d5bdb', built: '2026-09-10'}), api: api('1.2.0')},
        dated);
    t.match(sameDay, {updateAvailable: true, boardNewer: false});
    t.match(sameDay.reason, /a different Spotpear C3-1\.44 MiniTV firmware image is available/);
    const undated = classifyBoard({info: info({firmwareVersion: '78cb3d5bdb'}), api: api('1.2.0')}, dated);
    t.match(undated, {updateAvailable: true});
    t.match(undated.reason, /a different Spotpear C3-1\.44 MiniTV firmware image is available /);
    t.match(undated.reason, /\(your image 78cb3d5bdb, new image 0399752360\)/);
    t.end();
});

test('a manifest without an API version or without firmware compares nothing', t => {
    t.match(classifyBoard({info: info(), api: api('1.0.0')}, {version: 'x'}), {state: 'compatible',
        manifestApi: null,
        updateAvailable: true});
    t.match(classifyBoard({info: info(), api: api('1.0.0')}, null), {state: 'compatible',
        expectedVersion: null,
        updateAvailable: false});
    t.end();
});

// The BBC micro:bit runs its own MicroPython: no spotpear_board module, os.uname() is all it says.
const microbitLink = {board: 'bbc-microbit', name: 'BBC micro:bit', identity: 'uname', bannerPrefix: 'micro:bit'};
const microbitInfo = machine => ({
    board: machine,
    machine,
    version: '2.1.2',
    firmwareVersion: null,
    built: '2023-10-30',
    features: [],
    source: 'uname'
});

test('a board known by its banner alone is compatible when the banner is the selected board\'s', t => {
    const result = classifyBoard({info: microbitInfo('micro:bit with nRF52833'),
        api: null,
        error: 'no spotpear_board module'}, null, microbitLink);
    t.match(result, {state: 'compatible',
        boardId: 'bbc-microbit',
        boardName: 'micro:bit with nRF52833',
        machine: 'micro:bit with nRF52833',
        reason: 'micro:bit with nRF52833, MicroPython 2.1.2.',
        action: null,
        uploadBlocked: false,
        updateAvailable: false});
    // with images to install (official MicroPython, unchanged) any release on the board is still used as it
    // is: no version of ours is expected, so nothing asks for an update
    const images = {version: '1.1.1_2.1.2', board: 'bbc-microbit', flasher: 'daplink'};
    const withImages = classifyBoard({
        info: microbitInfo('micro:bit with nRF52833'),
        api: null,
        error: 'no spotpear_board module'
    }, images, microbitLink);
    t.match(withImages, {state: 'compatible', expectedVersion: null, updateAvailable: false});
    t.end();
});

test('another MicroPython on the port is not that board: nothing to reflash with, upload blocked', t => {
    const result = classifyBoard({info: microbitInfo('ESP32C3 module with ESP32C3'), api: null}, null, microbitLink);
    t.match(result, {state: 'unknown-build',
        reason: 'This board says it is "ESP32C3 module with ESP32C3", which is not a BBC micro:bit.',
        action: null,
        actionLabel: null,
        uploadBlocked: true});
    t.end();
});

test('a SpotPear board on the port keeps its own verdict while a banner board is selected', t => {
    // so the connect dialog can offer to switch to the board that is really there
    const result = classifyBoard({info: info(), api: api('1.2.0')}, null, microbitLink);
    t.match(result, {state: 'compatible', boardId: 'spotpear-c3-minitv-144'});
    const silent = classifyBoard({info: null, api: null, error: 'timed out'}, null, microbitLink);
    t.match(silent, {state: 'no-firmware', uploadBlocked: true});
    t.end();
});
