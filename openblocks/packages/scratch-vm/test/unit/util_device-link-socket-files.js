/**
 * The file manager and asset store vocabulary of WebSerialLinkSocket (fs*, asset*, factoryReset,
 * readMainPy, fsProgress) over device-link's FakeSerialPort, including the queue that keeps them apart from
 * program uploads and out of a firmware flash.
 */
const test = require('tap').test;
const {FakeSerialPort, parseIndex} = require('@spotpear/device-link');
const WebSerialLinkSocket = require('../../src/util/web-serial-link-socket');

const b64 = text => Buffer.from(text).toString('base64');
const fromB64 = data => Buffer.from(data, 'base64').toString();

/**
 * A socket over a fresh fake board, plus helpers to send requests and wait for notifications.
 * @param {object} portOptions - FakeSerialPort options.
 * @returns {object} `{port, socket, notifications, request, waitFor, opened}`.
 */
const createSocket = (portOptions = {}) => {
    const port = new FakeSerialPort(portOptions);
    WebSerialLinkSocket.setPortProviderForTests(() => Promise.resolve(port));
    const socket = new WebSerialLinkSocket('WSERIALPORT');
    const notifications = [];
    const pending = new Map();
    let nextId = 0;

    const opened = new Promise(resolve => socket.setOnOpen(resolve));
    socket.setOnClose(() => {});
    socket.setOnError(error => notifications.push({method: 'error', params: {message: error.message}}));
    socket.setHandleMessage(message => {
        if (typeof message.id !== 'undefined' && pending.has(message.id)) {
            pending.get(message.id)(message);
            pending.delete(message.id);
            return;
        }
        notifications.push(message);
    });

    const request = (method, params) => new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, message => {
            if (message.error) {
                reject(new Error(message.error.message));
            } else {
                resolve(message.result);
            }
        });
        socket.sendMessage({jsonrpc: '2.0', id, method, params});
    });

    const waitFor = (method, from = 0, timeoutMs = 10000) => new Promise((resolve, reject) => {
        const deadline = Date.now() + timeoutMs;
        const poll = () => {
            const found = notifications.slice(from).find(message => message.method === method);
            if (found) return resolve(found);
            if (Date.now() > deadline) return reject(new Error(`No ${method} notification within ${timeoutMs} ms`));
            setTimeout(poll, 2);
        };
        poll();
    });

    socket.open();
    return {port, socket, notifications, request, waitFor, opened};
};

const connect = async ({request, waitFor, opened}) => {
    await opened;
    await request('discover', {});
    await waitFor('didDiscoverPeripheral');
    await request('connect', {peripheralId: 1, peripheralConfig: {config: {baudRate: 115200}}});
};

test('fsList, fsStat, fsRead, fsWrite, fsRemove, fsMkdir, fsRename and fsStatvfs', async t => {
    const rig = createSocket({files: {'/main.py': 'print(1)\n', '/lib/util.py': 'x = 1\n'}});
    const {port, socket, request, notifications} = rig;
    await connect(rig);

    t.same(await request('fsList', {path: '/'}), [
        {name: 'lib', size: 0, isDir: true},
        {name: 'main.py', size: 9, isDir: false}
    ]);
    t.same(await request('fsList', {}), await request('fsList', {path: '/'}), 'the root is the default');
    t.match(await request('fsStat', {path: '/main.py'}), {size: 9, isDir: false});
    t.match(await request('fsStat', {path: '/lib'}), {isDir: true});
    await t.rejects(request('fsStat', {path: '/nope'}), /ENOENT/);

    const read = await request('fsRead', {path: '/lib/util.py'});
    t.equal(read.path, '/lib/util.py');
    t.equal(read.bytes, 6);
    t.equal(fromB64(read.data), 'x = 1\n');

    const mark = notifications.length;
    const payload = 'y'.repeat(10000);
    t.same(await request('fsWrite', {path: '/data.txt', data: b64(payload)}), {path: '/data.txt', bytes: 10000});
    t.equal(port.board.readText('/data.txt'), payload);
    const progress = notifications.slice(mark)
        .filter(m => m.method === 'fsProgress')
        .map(m => m.params);
    t.same(progress, [
        {op: 'write', path: '/data.txt', done: 4096, total: 10000},
        {op: 'write', path: '/data.txt', done: 8192, total: 10000},
        {op: 'write', path: '/data.txt', done: 10000, total: 10000}
    ]);

    await request('fsMkdir', {path: '/docs'});
    t.ok(port.board.dirs.has('/docs'));
    await request('fsRename', {from: '/data.txt', to: '/docs/data.txt'});
    t.notOk(port.board.exists('/data.txt'));
    t.equal(port.board.readText('/docs/data.txt'), payload);
    await t.rejects(request('fsRemove', {path: '/docs'}), /ENOTEMPTY/);
    await request('fsRemove', {path: '/docs/data.txt'});
    await request('fsRemove', {path: '/docs'});
    t.notOk(port.board.exists('/docs'));

    const space = await request('fsStatvfs', {});
    t.equal(space.total, 2 * 1024 * 1024);
    t.ok(space.free > 0 && space.free < space.total);
    t.same(await request('fsStatvfs', {path: '/lib'}), space);

    t.equal(port.board.mode, 'friendly', 'the board is back in the friendly REPL after file operations');
    socket.close();
    t.end();
});

test('readMainPy returns the program, or null without one', async t => {
    const rig = createSocket({files: {'/main.py': 'print("hi")\n'}});
    await connect(rig);
    t.same(await rig.request('readMainPy'), {path: '/main.py', text: 'print("hi")\n'});
    await rig.request('fsRemove', {path: '/main.py'});
    t.same(await rig.request('readMainPy'), {path: '/main.py', text: null});
    rig.socket.close();
    t.end();
});

test('assetPut, assetList and assetRemove keep /assets/index.json in step', async t => {
    const rig = createSocket();
    const {port, socket, request, notifications} = rig;
    await connect(rig);

    t.same(await request('assetList'), {root: '/assets', assets: []});
    t.ok(port.board.dirs.has('/assets'), 'listing creates the store directory');

    const image = Buffer.alloc(5000, 7);
    const mark = notifications.length;
    const entry = {
        name: 'costume1',
        kind: 'image',
        format: 'rgb565',
        width: 50,
        height: 50,
        source: {scratchAssetId: 'abc', md5ext: 'abc.svg'}
    };
    const stored = await request('assetPut', {entry, data: image.toString('base64')});
    t.match(stored, Object.assign({file: 'costume1.bin', bytes: 5000}, entry));
    t.match(stored.md5, /^[0-9a-f]{32}$/);
    t.same(Buffer.from(port.board.readFile('/assets/costume1.bin')), image);
    const progress = notifications.slice(mark)
        .filter(m => m.method === 'fsProgress')
        .map(m => m.params);
    t.same(progress, [
        {op: 'put', path: '/assets/costume1', done: 4096, total: 5000},
        {op: 'put', path: '/assets/costume1', done: 5000, total: 5000}
    ]);

    const sound = await request('assetPut', {
        entry: {name: 'pop', kind: 'sound', format: 'wav'},
        data: Buffer.alloc(100, 1).toString('base64')
    });
    t.equal(sound.file, 'pop.wav');
    const index = parseIndex(port.board.readText('/assets/index.json'));
    t.same(index.assets.map(a => a.name), ['costume1', 'pop']);
    t.same((await request('assetList')).assets, index.assets);

    await request('assetRemove', {name: 'costume1'});
    t.notOk(port.board.exists('/assets/costume1.bin'));
    t.same((await request('assetList')).assets.map(a => a.name), ['pop']);
    await t.rejects(request('assetRemove', {name: 'costume1'}), /No asset named "costume1"/);
    await t.rejects(request('assetPut', {entry: {name: 'x'}, data: ''}), /needs an entry/);
    socket.close();
    t.end();
});

test('factoryReset removes main.py and the assets, keeps other files and restarts the board', async t => {
    const rig = createSocket({files: {'/main.py': 'print(1)\n', '/lib/keep.py': 'x = 1\n'}});
    const {port, socket, request} = rig;
    await connect(rig);
    await request('assetPut', {entry: {name: 'a', kind: 'sound', format: 'wav'}, data: b64('wav')});
    const reboots = port.board.stats.softReboots;
    t.same(await request('factoryReset'), {program: true, assets: 1});
    t.notOk(port.board.exists('/main.py'));
    t.ok(port.board.exists('/lib/keep.py'));
    t.ok(port.board.dirs.has('/assets'));
    t.same([...port.board.files.keys()].filter(p => p.startsWith('/assets/')), []);
    t.equal(port.board.stats.softReboots, reboots + 1, 'the board was restarted');
    t.equal(port.board.mode, 'friendly');
    t.same(await request('factoryReset'), {program: false, assets: 0});
    socket.close();
    t.end();
});

test('file requests queue behind a program upload and are refused during a firmware flash', async t => {
    const rig = createSocket({files: {'/main.py': 'print("old")\n'}});
    const {port, socket, request, waitFor, notifications} = rig;
    await connect(rig);

    const lines = [];
    for (let i = 0; i < 400; i++) lines.push(`v${i} = 'line ${i} ${'x'.repeat(40)}'`);
    const program = `${lines.join('\n')}\n`;
    const mark = notifications.length;
    await request('upload', {message: b64(program), encoding: 'base64', config: {}});
    // While the upload is running, a listing is queued and answered only once the upload has finished.
    let listed = false;
    const listing = request('fsList', {path: '/'}).then(entries => {
        listed = true;
        return entries;
    });
    await waitFor('uploadStdout', mark);
    t.notOk(listed, 'the listing waits for the upload');
    const success = await waitFor('uploadSuccess', mark);
    t.same(success.params, {aborted: false});
    const entries = await listing;
    t.ok(listed);
    t.same(entries.map(e => e.name), ['main.py']);
    t.equal(port.board.readText('/main.py'), program);
    t.notOk(port.board.exists('/main.py.tmp'));

    // A flash owns the port: file requests are rejected outright until it ends.
    socket._flashing = true;
    await t.rejects(request('fsList', {path: '/'}), /firmware flash is in progress/);
    await t.rejects(request('assetList'), /firmware flash is in progress/);
    socket._flashing = false;
    t.same((await request('fsList', {path: '/'})).map(e => e.name), ['main.py']);
    socket.close();
    t.end();
});

test('file requests fail cleanly without a session', async t => {
    const port = new FakeSerialPort();
    WebSerialLinkSocket.setPortProviderForTests(() => Promise.resolve(port));
    const socket = new WebSerialLinkSocket('WSERIALPORT');
    const responses = [];
    socket.setOnOpen(() => {});
    socket.setOnClose(() => {});
    socket.setOnError(() => {});
    socket.setHandleMessage(message => responses.push(message));
    // Not opened: no session.
    socket.sendMessage({jsonrpc: '2.0', id: 1, method: 'fsList', params: {path: '/'}});
    await new Promise(resolve => setTimeout(resolve, 10));
    t.match(responses[0], {id: 1, error: {message: /not connected/}});
    t.end();
});

test('teardown', t => {
    WebSerialLinkSocket.setPortProviderForTests(null);
    t.end();
});
