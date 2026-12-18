/**
 * WebSerialLinkSocket over device-link's FakeSerialPort: native modules (MakeCode C++) that need more entries of
 * the function table than the board's firmware has are refused before the upload sends anything. A file of its own:
 * util_device-link-socket.js is near tap's time limit for one file.
 */
const test = require('tap').test;
const {FakeSerialPort} = require('@spotpear/device-link');
const WebSerialLinkSocket = require('../../src/util/web-serial-link-socket');

/**
 * A socket over a C3 MiniTV whose firmware has the ESP32 runtime for MakeCode C++, discovered, with `count` entries
 * in its function table (`spotpear_abi.COUNT`; null: a firmware without that module).
 * @param {?number} count - the table's length.
 * @returns {Promise<object>} `{port, socket, upload}`; `upload(program, drivers)` resolves to the notification that
 * ended the upload.
 */
const discoverEspAbi = async count => {
    const port = new FakeSerialPort({
        machine: 'Spotpear C3-1.44 MiniTV (version 51c793e3bd) (SpotPear ESP ABI 1)',
        files: {'/main.py': 'print("old")\n'}
    });
    const board = port.board;
    const execute = board.execute.bind(board);
    // The fake board knows no spotpear_abi: answer as the firmware does.
    board.execute = code => {
        if (count === null || !/spotpear_abi/.test(code)) return execute(code);
        board.send(`${count}\r\n`);
        return '';
    };
    WebSerialLinkSocket.setPortProviderForTests(() => Promise.resolve(port));
    const socket = new WebSerialLinkSocket('WSERIALPORT');
    const notifications = [];
    const pending = new Map();
    let nextId = 0;
    const opened = new Promise(resolve => socket.setOnOpen(resolve));
    socket.setOnClose(() => {});
    socket.setOnError(() => {});
    socket.setHandleMessage(message => {
        if (typeof message.id !== 'undefined' && pending.has(message.id)) {
            pending.get(message.id)(message);
            pending.delete(message.id);
            return;
        }
        notifications.push(message);
    });
    const request = (method, params) => new Promise(resolve => {
        const id = ++nextId;
        pending.set(id, resolve);
        socket.sendMessage({jsonrpc: '2.0', id, method, params});
    });
    const waitFor = async (methods, from) => {
        let found;
        while (!(found = notifications.slice(from).find(message => methods.includes(message.method)))) {
            await new Promise(resolve => setTimeout(resolve, 2));
        }
        return found;
    };
    socket.open({});
    await opened;
    await request('discover', {});
    await waitFor(['didDiscoverPeripheral'], 0);
    const upload = async (program, drivers) => {
        const mark = notifications.length;
        const message = Buffer.from(program).toString('base64');
        await request('upload', {message, encoding: 'base64', config: {drivers}});
        return waitFor(['uploadSuccess', 'uploadError'], mark);
    };
    return {port, socket, upload};
};

const NATIVE = {path: '/lib/x_native.mpy', bytes: new Uint8Array([77, 6]), abi: 1, esp: true};

test('native modules that need more table entries than the firmware has are refused with kind "firmware"',
    async t => {
        const rig = await discoverEspAbi(190);
        const drivers = [{path: '/lib/mc_x.py', text: 'x = 1\n'}, Object.assign({entries: 201}, NATIVE)];
        const done = await rig.upload('import mc_x\n', drivers);
        t.equal(done.method, 'uploadError');
        t.equal(done.params.kind, 'firmware');
        t.equal(done.params.message, 'x_native.mpy needs a newer firmware: 201 function table entries, and this ' +
            'board\'s firmware has 190. Update the board\'s firmware, or remove the blocks that use C++.');
        t.notOk(rig.port.board.exists('/lib/x_native.mpy'), 'nothing was sent');
        t.notOk(rig.port.board.exists('/lib/mc_x.py'), 'not even the Python driver');
        t.equal(rig.port.board.readText('/main.py'), 'print("old")\n', 'the program on the board is untouched');

        // Within the table, it goes; so does a module built before the editor knew its table length.
        let ok = await rig.upload('import x_native\n', [Object.assign({entries: 190}, NATIVE)]);
        t.equal(ok.method, 'uploadSuccess');
        t.ok(rig.port.board.exists('/lib/x_native.mpy'));
        ok = await rig.upload('import x_native\n', [Object.assign({}, NATIVE, {bytes: new Uint8Array([77, 6, 1])})]);
        t.equal(ok.method, 'uploadSuccess');
        rig.socket.close();
        t.end();
    });

test('a firmware that does not say how long its table is is not checked', async t => {
    const rig = await discoverEspAbi(null);
    const done = await rig.upload('import x_native\n', [Object.assign({entries: 500}, NATIVE)]);
    t.equal(done.method, 'uploadSuccess');
    t.ok(rig.port.board.exists('/lib/x_native.mpy'));
    rig.socket.close();
    t.end();
});

test('teardown', t => {
    WebSerialLinkSocket.setPortProviderForTests(null);
    t.end();
});
