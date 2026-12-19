/**
 * WebSerialLinkSocket end to end over device-link's FakeSerialPort: the JSON-RPC vocabulary that
 * io/serialport.js speaks, driven against a scripted MicroPython board in memory.
 */
const test = require('tap').test;
const {FakeSerialPort} = require('@spotpear/device-link');
const WebSerialLinkSocket = require('../../src/util/web-serial-link-socket');

const PROGRAM = 'import time\nprint(1)\nprint(2)\n';

/**
 * A socket over a fresh fake board, plus helpers to send requests and wait for notifications.
 * @param {object} portOptions - FakeSerialPort options (board files, raw-paste window, ...).
 * @param {?FakeSerialPort} existingPort - reuse this port instead of making one (a new socket on the same port).
 * @param {object} [openOptions] - the socket's `open()` options (`transport`, `reusePort`).
 * @returns {object} `{port, socket, notifications, request, waitFor, opened, closes, asked}`; `asked` lists what
 * the port chooser was asked for.
 */
const createSocket = (portOptions = {}, existingPort = null, openOptions = {}) => {
    // `existingPort`: the transport makes a new socket for every scan on the same granted port.
    const port = existingPort || new FakeSerialPort(portOptions);
    const asked = [];
    WebSerialLinkSocket.setPortProviderForTests(options => {
        asked.push(options);
        return Promise.resolve(port);
    });
    const socket = new WebSerialLinkSocket('WSERIALPORT');
    const notifications = [];
    const pending = new Map();
    const closes = [];
    let nextId = 0;

    const opened = new Promise(resolve => socket.setOnOpen(resolve));
    socket.setOnClose(() => closes.push(true));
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

    /**
     * Wait for the next notification with the given method (from `from` onwards).
     * @param {string} method - the notification name.
     * @param {number} from - index in `notifications` to start looking from.
     * @param {number} timeoutMs - give up after this long.
     * @returns {Promise<object>} the notification.
     */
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

    socket.open(openOptions);
    return {port, socket, notifications, request, waitFor, opened, closes, asked};
};

const decode = message => Buffer.from(message, 'base64').toString();
const consoleText = notifications => notifications
    .filter(message => message.method === 'onMessage')
    .map(message => decode(message.params.message))
    .join('');

test('the statics still delegate to device-link', t => {
    t.equal(WebSerialLinkSocket.selectTransport({hasSerial: true}), 'serial');
    t.equal(WebSerialLinkSocket.getTransportPreference(), null);
    t.same(WebSerialLinkSocket.chooseFlashStrategy(null),
        {connectMode: 'default_reset', after: 'hard_reset', bootloaderCmd: false});
    t.type(WebSerialLinkSocket.selectSerialApi, 'function');
    t.end();
});

test('discover probes the board and reports the banner and a firmware mismatch', async t => {
    const {port, socket, notifications, request, waitFor, opened} = createSocket();
    await opened;
    t.ok(socket.isOpen(), 'the port is open once the open handler fired');

    await request('discover', {filters: {pnpid: ['*']}, firmware: {version: '0000000000'}});
    const discovered = await waitFor('didDiscoverPeripheral');
    t.same(discovered.params, {
        peripheralId: 1,
        name: 'Spotpear C3-1.44 MiniTV (version 51c793e3bd)',
        rssi: -70
    });
    const update = await waitFor('firmwareUpdateRequired');
    t.same(update.params, {
        peripheralId: 1,
        name: 'Spotpear C3-1.44 MiniTV (version 51c793e3bd)',
        deviceVersion: '51c793e3bd',
        expectedVersion: '0000000000'
    });
    t.equal(port.board.mode, 'friendly', 'the board is back in the friendly REPL after the probe');
    t.notOk(notifications.some(message => message.method === 'error'));

    await request('connect', {peripheralId: 1, peripheralConfig: {config: {baudRate: 115200}}});
    t.equal(port.openCount, 1, 'the same baud rate does not reopen the port');
    socket.close();
    t.end();
});

test('the console gets the friendly REPL only; a probe\'s raw REPL traffic goes to onProtocol (TODO 45)', async t => {
    const {socket, notifications, request, waitFor, opened} = createSocket();
    await opened;
    await request('discover', {});
    await waitFor('didDiscoverPeripheral');
    await new Promise(resolve => setTimeout(resolve, 20));
    const shown = consoleText(notifications);
    const protocol = notifications
        .filter(message => message.method === 'onProtocol')
        .map(message => decode(message.params.message))
        .join('');
    t.ok(shown.endsWith('>>> '), `the console ends with the friendly prompt: ${JSON.stringify(shown)}`);
    t.notMatch(shown, /raw REPL/, 'no raw REPL banner in the console');
    t.notMatch(shown, /spotpear_board/, 'no probe helper in the console');
    t.match(protocol, /raw REPL; CTRL-B to exit/, 'the banner went to the protocol view');
    t.match(protocol, /spotpear_board/, 'so did the probe helper\'s answer');
    socket.close();
    t.end();
});

test('no firmwareUpdateRequired when the versions match', async t => {
    const {socket, notifications, request, waitFor, opened} = createSocket();
    await opened;
    await request('discover', {firmware: {version: '51c793e3bd'}});
    await waitFor('didDiscoverPeripheral');
    await new Promise(resolve => setTimeout(resolve, 20));
    t.notOk(notifications.some(message => message.method === 'firmwareUpdateRequired'));
    socket.close();
    t.end();
});

test('write puts the bytes on the port and console chunks come back raw, prompt included', async t => {
    const {port, socket, notifications, request, waitFor, opened} = createSocket();
    await opened;
    await request('discover', {});
    await waitFor('didDiscoverPeripheral');

    const before = port.writes.length;
    const mark = notifications.length;
    await request('write', {message: Buffer.from('print(1)\r').toString('base64'), encoding: 'base64'});
    t.equal(Buffer.from(port.writes[before]).toString(), 'print(1)\r', 'exactly the bytes asked for');

    // The echo, the result and a prompt without a newline all reach the console.
    let text = '';
    while (!text.endsWith('>>> ')) {
        await new Promise(resolve => setTimeout(resolve, 2));
        text = consoleText(notifications.slice(mark));
    }
    t.equal(text, 'print(1)\r\n1\r\n>>> ');
    const chunks = notifications.slice(mark)
        .filter(message => message.method === 'onMessage')
        .map(message => decode(message.params.message));
    t.ok(chunks.includes('>>> '), 'the prompt arrives as its own chunk, not appended with a newline');

    // A plain (non-base64) write works too.
    await request('write', {message: '\x03'});
    t.equal(Buffer.from(port.writes[port.writes.length - 1]).toString(), '\x03');
    socket.close();
    t.end();
});

test('upload lands the program as main.py and reports uploadSuccess', async t => {
    const {port, socket, notifications, request, waitFor, opened} = createSocket({
        files: {'/main.py': 'print("old")\n'}
    });
    await opened;
    await request('discover', {});
    await waitFor('didDiscoverPeripheral');

    const mark = notifications.length;
    await request('upload', {message: Buffer.from(PROGRAM).toString('base64'), encoding: 'base64', config: {}});
    const success = await waitFor('uploadSuccess', mark);
    t.same(success.params, {aborted: false});

    t.equal(port.board.readText('/main.py'), PROGRAM, 'main.py holds the uploaded program');
    t.notOk(port.board.exists('/main.py.tmp'), 'no temporary file is left behind');
    t.equal(port.board.mainRuns, 1, 'the board restarted and ran main.py');
    t.equal(port.board.mode, 'friendly');

    const abortStates = notifications.slice(mark)
        .filter(message => message.method === 'setUploadAbortEnabled')
        .map(message => message.params);
    t.same(abortStates, [true, false]);
    const stdout = notifications.slice(mark)
        .filter(message => message.method === 'uploadStdout')
        .map(message => message.params.message)
        .join('');
    t.match(stdout, /Uploading main\.py \(\d+ bytes\)/);
    t.match(stdout, new RegExp(`Written ${PROGRAM.length} of ${PROGRAM.length} bytes`));
    t.match(stdout, /Upload finished/);
    t.notOk(notifications.some(message => message.method === 'uploadError'));
    socket.close();
    t.end();
});

test('upload reports its stages and the bytes of main.py (docs/design-connect-flow.md decisions 28-29)', async t => {
    const {socket, notifications, request, waitFor, opened} = createSocket({files: {'/main.py': 'print("old")\n'}});
    await opened;
    await request('discover', {});
    await waitFor('didDiscoverPeripheral');

    const mark = notifications.length;
    await request('upload', {message: Buffer.from(PROGRAM).toString('base64'), encoding: 'base64', config: {}});
    await waitFor('uploadSuccess', mark);
    const stages = notifications.slice(mark)
        .filter(message => message.method === 'uploadStage')
        .map(message => message.params.stage);
    t.same(stages, ['stop', 'send', 'check', 'restart']);
    const bytes = notifications.slice(mark)
        .filter(message => message.method === 'uploadBytes')
        .map(message => message.params);
    t.ok(bytes.length >= 1);
    t.same(bytes[bytes.length - 1], {path: 'main.py', written: PROGRAM.length, total: PROGRAM.length});
    socket.close();
    t.end();
});

test('a program that lands short fails at the check with kind "check"; the old main.py stays', async t => {
    const {port, socket, notifications, request, waitFor, opened} = createSocket({
        files: {'/main.py': 'print("old")\n'}
    });
    await opened;
    await request('discover', {});
    await waitFor('didDiscoverPeripheral');

    port.board.loseBytesOnClose = 2;
    const mark = notifications.length;
    await request('upload', {message: Buffer.from(PROGRAM).toString('base64'), encoding: 'base64', config: {}});
    const failure = await waitFor('uploadError', mark);
    t.equal(failure.params.kind, 'check');
    t.equal(port.board.readText('/main.py'), 'print("old")\n');
    t.notOk(notifications.slice(mark).some(message => message.method === 'uploadSuccess'));
    socket.close();
    t.end();
});

test('abortUpload stops the transfer and keeps the previous main.py', async t => {
    const {port, socket, notifications, request, waitFor, opened} = createSocket({
        files: {'/main.py': 'print("old")\n'}
    });
    await opened;
    await request('discover', {});
    await waitFor('didDiscoverPeripheral');

    const lines = [];
    for (let i = 0; i < 1000; i++) {
        lines.push(`v${i} = 'line ${i} ${'x'.repeat(40)}'`);
    }
    const program = `${lines.join('\n')}\n`;
    const mark = notifications.length;
    await request('upload', {message: Buffer.from(program).toString('base64'), encoding: 'base64', config: {}});
    // Abort as soon as the first chunk has been written.
    const progress = await waitFor('uploadStdout', mark);
    t.match(progress.params.message, /Uploading main\.py/);
    let written;
    while (!written) {
        await new Promise(resolve => setTimeout(resolve, 2));
        written = notifications.slice(mark).find(message =>
            message.method === 'uploadStdout' && /^Written/.test(message.params.message));
    }
    await request('abortUpload');
    const success = await waitFor('uploadSuccess', mark);
    t.same(success.params, {aborted: true});
    t.equal(port.board.readText('/main.py'), 'print("old")\n', 'the previous program is untouched');
    t.notOk(port.board.exists('/main.py.tmp'));
    t.equal(port.board.mainRuns, 1, 'the board still restarted');
    socket.close();
    t.end();
});

test('updateBaudrate reopens the port and close reports it', async t => {
    const {port, socket, request, opened, closes} = createSocket();
    await opened;
    await request('updateBaudrate', {baudRate: 9600});
    t.equal(port.openOptions.baudRate, 9600);
    t.equal(port.openCount, 2);
    t.ok(socket.isOpen());

    socket.close();
    await new Promise(resolve => setTimeout(resolve, 10));
    t.notOk(socket.isOpen());
    t.equal(closes.length, 1);
    t.equal(port.state, 'closed');

    await t.rejects(request('write', {message: 'x'}), /not open/);
    t.end();
});

test('an unknown method gets a JSON-RPC error', async t => {
    const {socket, request, opened} = createSocket();
    await opened;
    await t.rejects(request('nope', {}), /Unknown method: nope/);
    socket.close();
    t.end();
});

// ---- connect policy (TODO 38), driver upload and the live probe (TODO 41) ----

const INFO = {
    board: 'spotpear-c3-minitv-144',
    machine: 'Spotpear C3-1.44 MiniTV (version 0399752360)',
    version: '0399752360',
    micropython: '1.24.1',
    api: '1.0.0',
    features: ['i2c', 'onewire', 'display-128x128']
};
const API = version => ({apiVersion: version, board: 'spotpear-c3-minitv-144', modules: {spotpear: {functions: {}}}});
const FIRMWARE = {version: '0399752360', apiVersion: '1.2.0', board: 'spotpear-c3-minitv-144'};

const discover = async (portOptions, firmware = FIRMWARE) => {
    const rig = createSocket(portOptions);
    await rig.opened;
    await rig.request('discover', {firmware});
    const discovered = await rig.waitFor('didDiscoverPeripheral');
    const compatibility = await rig.waitFor('boardCompatibility');
    return Object.assign(rig, {discovered, compatibility});
};

test('the transport the person chose reaches the port chooser, and the verdict says how the board is reached',
    async t => {
        const port = new FakeSerialPort({boardInfo: INFO, boardApi: API('1.2.0')});
        // what the BLE polyfill's port tells of itself: the board runs the BLE serial service, no bridge
        port.getBridgeInfo = () => ({
            mode: 'v1',
            deviceName: 'SpotPear-BOX-3F2A',
            maxPayload: 244,
            info: {mode: 'direct'}
        });
        const rig = createSocket({}, port, {transport: 'ble'});
        await rig.opened;
        t.same(rig.asked, [{transport: 'ble'}]);
        await rig.request('discover', {firmware: FIRMWARE});
        const compatibility = await rig.waitFor('boardCompatibility');
        t.same(compatibility.params.connection,
            {transport: 'ble', bluetooth: {via: 'direct', name: 'SpotPear-BOX-3F2A'}});
        const linkLines = rig.notifications.filter(m => m.method === 'uploadStdout').map(m => m.params.message);
        // (the fake port also reports the USB ids a real Bluetooth port does not have)
        t.same(linkLines.filter(line => line.includes('port open')),
            ['[link] port open: ble, USB 303a:1001, direct SpotPear-BOX-3F2A\n'], 'the console names the route');
        rig.socket.close();

        const plain = createSocket({boardInfo: INFO, boardApi: API('1.2.0')});
        await plain.opened;
        t.same(plain.asked, [{transport: null}], 'no choice: the browser decides');
        plain.socket.close();
        t.end();
    });

test('connect policy: compatible (equal API) and the update note when the image differs', async t => {
    const same = await discover({boardInfo: INFO, boardApi: API('1.2.0')});
    t.match(same.compatibility.params, {peripheralId: 1,
        state: 'compatible',
        boardApi: '1.2.0',
        manifestApi: '1.2.0',
        firmwareVersion: '0399752360',
        expectedVersion: '0399752360',
        updateAvailable: false,
        uploadBlocked: false});
    t.same(same.compatibility.params.features, INFO.features);
    t.equal(same.compatibility.params.api.apiVersion, '1.2.0', 'the api.json rides along');
    await new Promise(resolve => setTimeout(resolve, 20));
    t.notOk(same.notifications.some(message => message.method === 'firmwareUpdateRequired'));
    t.equal(same.port.board.mode, 'friendly');
    same.socket.close();

    const newer = await discover({boardInfo: INFO, boardApi: API('1.5.0')}, {version: 'ffffffffff',
        apiVersion: '1.2.0'});
    t.match(newer.compatibility.params, {state: 'compatible', updateAvailable: true, action: 'update'});
    await newer.waitFor('firmwareUpdateRequired');
    newer.socket.close();
    t.end();
});

test('connect policy: older (minor behind) warns but does not block; incompatible (major behind) blocks', async t => {
    const older = await discover({boardInfo: INFO, boardApi: API('1.0.0')});
    t.match(older.compatibility.params, {state: 'older',
        action: 'reflash',
        actionLabel: 'Reflash suggested',
        uploadBlocked: false});
    older.socket.close();
    const incompatible = await discover({boardInfo: INFO, boardApi: API('0.4.0')});
    t.match(incompatible.compatibility.params, {state: 'incompatible',
        actionLabel: 'Reflash required',
        uploadBlocked: true});
    incompatible.socket.close();
    t.end();
});

test('connect policy: unknown build (uname only, or spotpear_board without api())', async t => {
    const uname = await discover({});
    t.equal(uname.discovered.params.name, 'Spotpear C3-1.44 MiniTV (version 51c793e3bd)');
    t.match(uname.compatibility.params, {state: 'unknown-build',
        actionLabel: 'Reflash',
        uploadBlocked: true,
        boardApi: null});
    uname.socket.close();
    const noApi = await discover({boardInfo: INFO});
    t.match(noApi.compatibility.params, {state: 'unknown-build', firmwareVersion: '0399752360'});
    t.match(noApi.compatibility.params.reason, /Python found but not a compatible API/);
    noApi.socket.close();
    t.end();
});

test('connect policy: a port that answers nothing is discovered as "no firmware" so it can be reflashed', async t => {
    WebSerialLinkSocket.setReplOptionsForTests({timeoutMs: 300, identifyTimeoutMs: 300});
    try {
        const dead = await discover({micropython: false});
        t.same(dead.discovered.params, {peripheralId: 1, name: 'Unknown device (no MicroPython)', rssi: -70});
        t.match(dead.compatibility.params, {state: 'no-firmware',
            actionLabel: 'Reflash',
            uploadBlocked: true,
            firmwareVersion: null});
        t.match(dead.compatibility.params.reason, /does not answer like a board with MicroPython installed/);
        t.notOk(dead.notifications.some(message => message.method === 'error'));
        await dead.request('connect', {peripheralId: 1, peripheralConfig: {config: {baudRate: 115200}}});
        dead.socket.close();
    } finally {
        WebSerialLinkSocket.setReplOptionsForTests({});
    }
    t.end();
});

test('connect policy: a board that keeps printing but is not MicroPython is "no firmware" quickly', async t => {
    // A vendor firmware's log or a boot loop keeps bytes coming, so the silence watchdog never fires: only the
    // identification deadline (IDENTIFY_TIMEOUT_MS, 2.5 s on the real clock) ends each attempt, and the ladder
    // (resync, reset pulse) runs at most twice before the board is reported so it can be reflashed.
    WebSerialLinkSocket.setReplOptionsForTests({timeoutMs: 5000, identifyTimeoutMs: 150});
    WebSerialLinkSocket.setRecoveryOptionsForTests({
        silenceMs: 40, totalMs: 4000, sleep: ms => new Promise(resolve => setTimeout(resolve, Math.min(ms, 5)))
    });
    try {
        const started = Date.now();
        const chatty = await discover(
            {micropython: false, chatter: 'I (1234) boot: xiaozhi starting\r\n', chatterMs: 20});
        const elapsed = Date.now() - started;
        t.ok(elapsed < 2500, `reported in ${elapsed} ms, not the REPL's 5 s per attempt`);
        t.same(chatty.discovered.params, {peripheralId: 1, name: 'Unknown device (no MicroPython)', rssi: -70});
        t.match(chatty.compatibility.params, {state: 'no-firmware', actionLabel: 'Reflash', uploadBlocked: true});
        t.match(chatty.compatibility.params.reason,
            /does not answer like a board with MicroPython installed .*Reflash it to use it/);
        t.ok(chatty.port.stats.bytesRead > 0, 'the board was talking the whole time');
        chatty.socket.close();
    } finally {
        WebSerialLinkSocket.setReplOptionsForTests({});
        WebSerialLinkSocket.setRecoveryOptionsForTests({});
    }
    t.end();
});

/**
 * Recovery on a real clock is 1.5 s of silence per attempt and 1.2 s after a pulse; tests shrink both.
 * @param {function(): Promise} body - the test body.
 * @returns {Promise} when the body is done and the defaults are back.
 */
const withFastRecovery = async body => {
    WebSerialLinkSocket.setReplOptionsForTests({timeoutMs: 300, identifyTimeoutMs: 300});
    WebSerialLinkSocket.setRecoveryOptionsForTests({
        silenceMs: 40, totalMs: 4000, sleep: ms => new Promise(resolve => setTimeout(resolve, Math.min(ms, 5)))
    });
    try {
        await body();
    } finally {
        WebSerialLinkSocket.setReplOptionsForTests({});
        WebSerialLinkSocket.setRecoveryOptionsForTests({});
    }
};

/**
 * The `[link] …` and other console lines a rig printed, joined.
 * @param {object} rig - the socket rig.
 * @param {number} from - index in `notifications` to start from.
 * @returns {string} the console text.
 */
const linkText = (rig, from = 0) => rig.notifications.slice(from)
    .filter(message => message.method === 'uploadStdout')
    .map(message => message.params.message)
    .join('');

test('a board that does not answer is re-synced, then reset once, before it is called "no firmware"', async t => {
    // docs/design-board-recovery.md: the ladder is resync, then the reset pulse; two actions, never the same
    // one twice, then the board is reported as it is so it can be reflashed.
    await withFastRecovery(async () => {
        const dead = await discover({micropython: false});
        const pulses = dead.port.signals.filter(signal => signal.requestToSend === true);
        t.equal(pulses.length, 1, 'EN was pulled low once through RTS');
        t.same(dead.port.signals.slice(-1)[0], {dataTerminalReady: false, requestToSend: false},
            'and released again');
        t.match(dead.compatibility.params, {state: 'no-firmware'}, 'a board that stays silent is still reported');
        const console_ = linkText(dead);
        t.match(console_, /the board did not answer/, 'the diagnosis is printed');
        t.match(console_, /interrupting the board and re-syncing/, 'first rung');
        t.match(console_, /resetting it and retrying/, 'second rung');
        t.match(console_, /giving up: no answer after 2 recovery attempts \(resync, reset-pulse\)/, 'and the budget');
        dead.socket.close();
    });
    t.end();
});

test('a deaf board is revived by the reset pulse and the scan finds it', async t => {
    await withFastRecovery(async () => {
        const rig = await discover({deaf: true, boardInfo: INFO, boardApi: API('1.2.0')});
        t.equal(rig.port.board.resets, 1, 'one pulse');
        t.match(rig.compatibility.params, {state: 'compatible'}, 'identified after the reset');
        rig.socket.close();
    });
    t.end();
});

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('closing the socket while it identifies cancels the scan and releases the port (the stuck port)', async t => {
    // The dialog closed while scanning (docs/design-board-recovery.md, decisions 14-15): the ladder stops where it
    // is, no pulse or reacquire runs behind the closed dialog, and the port ends closed; otherwise the next scan
    // meets "The port is already open" and only a page reload clears it.
    await withFastRecovery(async () => {
        const rig = createSocket({deaf: true, boardInfo: INFO, boardApi: API('1.2.0')});
        await rig.opened;
        const scan = rig.request('discover', {firmware: FIRMWARE});
        await pause(10); // the first attempt is waiting on a board that says nothing
        t.ok(rig.socket.isOpen(), 'a scan in flight counts as open, so the transport closes the socket');
        const closed = rig.socket.close();
        t.equal(await scan, null, 'the cancelled scan resolves quietly');
        await closed;
        t.notOk(rig.socket.isOpen(), 'closed');
        t.equal(rig.port.state, 'closed', 'the port is released');
        t.equal(rig.port.board.resets, 0, 'no reset pulse after the cancel');
        t.notOk(rig.notifications.some(m => m.method === 'didDiscoverPeripheral'), 'nothing was reported');
        t.match(linkText(rig), /identification cancelled/, 'the console says so');
        await pause(150); // long enough for the ladder to have reached its pulse and reacquire rungs
        t.equal(rig.port.state, 'closed', 'and nothing reopened it');
        t.equal(rig.port.board.resets, 0, 'and nothing pulsed it');
    });
    t.end();
});

test('the dialog reopened while the last scan is still cancelling: the new socket waits for the port', async t => {
    // io/serialport.js makes a new socket per scan; the previous one may still be winding down on the same port
    // (decision 16): the new one opens the port only once the old one has released it, never "already open".
    await withFastRecovery(async () => {
        const first = createSocket({deaf: true, boardInfo: INFO, boardApi: API('1.2.0')});
        await first.opened;
        const scan1 = first.request('discover', {firmware: FIRMWARE});
        await pause(10);
        first.socket.close(); // as the transport's disconnect() does: not awaited
        const second = createSocket({}, first.port);
        await second.opened;
        t.equal(first.port.openCount, 2, 'the second socket opened the port once the first had released it');
        t.equal(await scan1, null, 'the first scan ended quietly');
        await second.request('discover', {firmware: FIRMWARE});
        const found = await second.waitFor('boardCompatibility');
        t.match(found.params, {state: 'compatible'}, 'the second scan runs the ladder and identifies the board');
        t.notMatch(linkText(first) + linkText(second), /already open/, 'no "The port is already open"');
        t.notOk(second.notifications.some(m => m.method === 'error'), 'no error notification');
        second.socket.close();
    });
    t.end();
});

test('a second scan on the same socket replaces the first', async t => {
    await withFastRecovery(async () => {
        const rig = createSocket({deaf: true, boardInfo: INFO, boardApi: API('1.2.0')});
        await rig.opened;
        const first = rig.request('discover', {firmware: FIRMWARE});
        const second = rig.request('discover', {firmware: FIRMWARE});
        t.equal(await first, null, 'the first scan is cancelled');
        await second;
        t.equal(rig.notifications.filter(m => m.method === 'didDiscoverPeripheral').length, 1,
            'one identification reported');
        t.match(rig.notifications.find(m => m.method === 'boardCompatibility').params, {state: 'compatible'});
        rig.socket.close();
    });
    t.end();
});

test('closing the socket while the port chooser is open leaves the granted port alone', async t => {
    // The dialog went away while the browser's chooser was up: the port the user then picks must not be opened
    // by a socket nobody owns any more.
    let grant = null;
    const port = new FakeSerialPort({boardInfo: INFO, boardApi: API('1.2.0')});
    WebSerialLinkSocket.setPortProviderForTests(() => new Promise(resolve => {
        grant = () => resolve(port);
    }));
    const socket = new WebSerialLinkSocket('WSERIALPORT');
    let opens = 0;
    const errors = [];
    socket.setOnOpen(() => opens++);
    socket.setOnClose(() => {});
    socket.setOnError(error => errors.push(error.message));
    socket.setHandleMessage(() => {});
    socket.open();
    await pause(5);
    t.ok(socket.isOpen(), 'an open in flight counts as open, so the transport closes the socket');
    const closed = socket.close();
    grant();
    await closed;
    t.equal(port.openCount, 0, 'the port was never opened');
    t.equal(opens, 0, 'no open reported');
    t.same(errors, [], 'no error reported');
    t.notOk(socket.isOpen());
    t.end();
});

test('a board in the ROM download mode is reset once (BOOT0 assumed released) and then identified', async t => {
    await withFastRecovery(async () => {
        const rig = await discover({romDownload: 'until-reset', boardInfo: INFO, boardApi: API('1.2.0')});
        t.equal(rig.port.board.resets, 1, 'one pulse');
        t.match(rig.compatibility.params, {state: 'compatible'}, 'the firmware booted and answered');
        t.match(linkText(rig), /the board is in its ROM download mode \(BOOT0 held at reset\)/, 'the console says why');
        rig.socket.close();
    });
    t.end();
});

test('a board still in the ROM download mode after the pulse: the in-bootloader verdict names BOOT0', async t => {
    await withFastRecovery(async () => {
        const rig = await discover({romDownload: 'stuck'});
        t.equal(rig.port.board.resets, 1, 'one pulse, never the same strategy twice');
        t.match(rig.compatibility.params, {state: 'in-bootloader', action: 'retry', actionLabel: 'Try again'});
        t.match(rig.compatibility.params.reason, /BOOT0 key is held down or GPIO0 is tied low/);
        t.match(rig.compatibility.params.reason, /Release the key and try again to boot normally, or reflash it/);
        rig.socket.close();
    });
    t.end();
});

test('an upload to a board that went deaf starts over after the reset and lands whole', async t => {
    await withFastRecovery(async () => {
        const rig = await discover({boardInfo: INFO, boardApi: API('1.0.0')});
        rig.port.board.deaf = true;
        const from = rig.notifications.length;
        await rig.request('upload', {message: Buffer.from(PROGRAM).toString('base64'), encoding: 'base64'});
        const done = await rig.waitFor('uploadSuccess', from);
        t.same(done.params, {aborted: false});
        t.equal(rig.port.board.readText('main.py'), PROGRAM, 'the program is on the board, whole');
        t.notOk(rig.port.board.exists('main.py.tmp'), 'no half-written file left behind');
        t.equal(rig.port.board.resets, 1, 'one pulse');
        const console_ = linkText(rig, from);
        t.match(console_, /resetting it and retrying/, 'the console says the board was reset');
        t.match(console_, /Starting the upload again \(attempt 3\)/, 'and that the upload started over');
        rig.socket.close();
    });
    t.end();
});

test('an upload to a board that stays deaf fails after two recovery attempts with a clear error', async t => {
    await withFastRecovery(async () => {
        const rig = await discover({boardInfo: INFO, boardApi: API('1.0.0')});
        rig.port.board.deaf = true;
        rig.port.board.deafForever = true;
        const from = rig.notifications.length;
        await rig.request('upload', {message: Buffer.from(PROGRAM).toString('base64'), encoding: 'base64'});
        const failed = await rig.waitFor('uploadError', from);
        t.match(failed.params.message, /did not answer after 2 recovery attempts \(resync, reset-pulse\)/);
        t.equal(rig.port.board.resets, 1, 'never the same strategy twice');
        rig.socket.close();
    });
    t.end();
});

test('a port this browser cannot read is reported as such, with Retry, not as "no firmware"', async t => {
    // TODO 47/48: the tty's VMIN is 0, every read fails at once with "The device has been lost" while the
    // device is still listed; nothing in the page can fix it, so the banner says what does.
    await withFastRecovery(async () => {
        const rig = createSocket({unreadable: true, boardInfo: INFO, boardApi: API('1.0.0')});
        await rig.opened;
        WebSerialLinkSocket.setPortReacquirerForTests(() => Promise.resolve(rig.port));
        try {
            await rig.request('discover', {firmware: FIRMWARE});
            const compatibility = await rig.waitFor('boardCompatibility');
            t.match(compatibility.params, {state: 'port-unreadable',
                action: 'retry',
                actionLabel: 'Retry',
                uploadBlocked: true});
            t.match(compatibility.params.reason, /cannot read the port.*serial_ready\.py/);
            t.equal(rig.port.board.resets, 0, 'no reset was attempted: it cannot help');
        } finally {
            WebSerialLinkSocket.setPortReacquirerForTests(null);
        }
        rig.socket.close();
    });
    t.end();
});

test('upload writes the sprite costumes to /assets/sprites/ and skips the ones the board already has', async t => {
    const rig = await discover({boardInfo: INFO, boardApi: API('1.4.0')});
    const {port, request, waitFor, notifications, socket} = rig;
    const program = 'from spotpear import *\nsprite_create(\'Cat\')\n';
    const costume = bytes => Buffer.from(bytes).toString('base64');
    const sprites = [{name: 'Cat',
        costumes: [{name: 'walk', bytes: costume([1, 2, 3])}, {name: 'sit', bytes: costume([4])}]}];
    const stdoutSince = mark => notifications.slice(mark)
        .filter(message => message.method === 'uploadStdout')
        .map(message => message.params.message)
        .join('');

    let mark = notifications.length;
    await request('upload', {message: Buffer.from(program).toString('base64'), encoding: 'base64', config: {sprites}});
    await waitFor('uploadSuccess', mark);
    t.same(Array.from(port.board.files.get('/assets/sprites/Cat/walk.bin')), [1, 2, 3], 'the costume landed');
    const index = JSON.parse(port.board.readText('/assets/sprites/Cat/index.json'));
    t.same(index.costumes.map(c => c.file), ['walk.bin', 'sit.bin'], 'the index keeps Scratch order');
    t.equal(port.board.readText('/main.py'), program);
    t.match(stdoutSince(mark), /Uploading sprite Cat costume walk \(3 bytes\)/);

    mark = notifications.length;
    await request('upload', {message: Buffer.from(program).toString('base64'), encoding: 'base64', config: {sprites}});
    await waitFor('uploadSuccess', mark);
    t.match(stdoutSince(mark), /Sprite costumes and backdrops are up to date/);
    t.notMatch(stdoutSince(mark), /Uploading sprite/);
    t.notOk(notifications.some(message => message.method === 'uploadError'));
    socket.close();
    t.end();
});

test('upload writes the stage\'s backdrops to /assets/backdrops/ (the bundle flagged backdrops)', async t => {
    const rig = await discover({boardInfo: INFO, boardApi: API('1.9.0')});
    const {port, request, waitFor, notifications, socket} = rig;
    const program = 'from spotpear import *\nswitch_backdrop(\'sky\')\n';
    const image = bytes => Buffer.from(bytes).toString('base64');
    const sprites = [
        {name: 'Cat', backdrops: false, costumes: [{name: 'walk', bytes: image([1])}]},
        {name: 'backdrops',
            backdrops: true,
            costumes: [{name: 'sky', bytes: image([2, 3])}, {name: 'night sky', bytes: image([4])}]}
    ];
    const mark = notifications.length;
    await request('upload', {message: Buffer.from(program).toString('base64'), encoding: 'base64', config: {sprites}});
    await waitFor('uploadSuccess', mark);
    t.same(Array.from(port.board.files.get('/assets/backdrops/sky.bin')), [2, 3], 'the backdrop landed');
    t.same(Array.from(port.board.files.get('/assets/backdrops/night_sky.bin')), [4]);
    const index = JSON.parse(port.board.readText('/assets/backdrops/index.json'));
    t.same(index.costumes.map(c => c.name), ['sky', 'night sky'], 'the index keeps the stage order');
    t.same(Array.from(port.board.files.get('/assets/sprites/Cat/walk.bin')), [1], 'the sprite bundle is written too');
    const stdout = notifications.slice(mark)
        .filter(m => m.method === 'uploadStdout')
        .map(m => m.params.message)
        .join('');
    t.match(stdout, /Uploading backdrop sky \(2 bytes\)/);
    socket.close();
    t.end();
});

test('upload writes the pack drivers to /lib/ first and skips the ones the board already has', async t => {
    const rig = await discover({boardInfo: INFO, boardApi: API('1.2.0'), files: {'/lib/other.py': 'x = 1\n'}});
    const {port, request, waitFor, notifications, socket} = rig;
    const program = 'from spotpear import *\nimport ledstrip\nledstrip.strip_show()\n';
    const drivers = [{path: '/lib/ledstrip.py',
        module: 'ledstrip',
        pack: 'example-led-strip',
        text: 'def strip_show():\n    pass\n'}];
    const stdoutSince = mark => notifications.slice(mark)
        .filter(message => message.method === 'uploadStdout')
        .map(message => message.params.message)
        .join('');

    let mark = notifications.length;
    await request('upload', {message: Buffer.from(program).toString('base64'), encoding: 'base64', config: {drivers}});
    await waitFor('uploadSuccess', mark);
    t.equal(port.board.readText('/lib/ledstrip.py'), drivers[0].text, 'the driver landed in /lib/');
    t.equal(port.board.readText('/main.py'), program);
    t.match(stdoutSince(mark), /Uploading driver \/lib\/ledstrip.py \(\d+ bytes\)/);
    t.equal(port.board.mainRuns, 1);

    mark = notifications.length;
    await request('upload', {message: Buffer.from(program).toString('base64'), encoding: 'base64', config: {drivers}});
    await waitFor('uploadSuccess', mark);
    t.match(stdoutSince(mark), /Driver \/lib\/ledstrip.py is up to date/);
    t.notMatch(stdoutSince(mark), /Uploading driver/);

    const changed = [{path: '/lib/ledstrip.py', text: 'def strip_show():\n    print(2)\n'}];
    mark = notifications.length;
    await request('upload', {message: Buffer.from(program).toString('base64'),
        encoding: 'base64',
        config: {drivers: changed}});
    await waitFor('uploadSuccess', mark);
    t.equal(port.board.readText('/lib/ledstrip.py'), changed[0].text, 'a changed driver is rewritten');
    t.notOk(notifications.some(message => message.method === 'uploadError'));
    socket.close();
    t.end();
});

test('probe runs spotpear_board.probe(request) and returns the result; the console gets its prompt back', async t => {
    const rig = await discover({boardInfo: INFO,
        boardApi: API('1.2.0'),
        probe: {
            i2c: {0: {addrs: [0x76], regs: {0x76: {0xd0: [0x58]}}}},
            onewire: {1: ['28ff640e7c1c0327']}
        }});
    const requestBody = {i2c: [{bus: 0, sda: 6, scl: 7, ids: [{addr: 0x76, reg: 0xd0, len: 1}]}],
        onewire: [{pin: 1}, {pin: 6}]};
    const result = await rig.request('probe', {request: requestBody});
    t.same(result, {
        i2c: [{bus: 0, addrs: [0x76], ids: [{addr: 0x76, reg: 0xd0, value: [0x58]}], error: null}],
        onewire: [{pin: 1, roms: ['28ff640e7c1c0327'], error: null}, {pin: 6, roms: [], error: null}],
        ms: 5
    });
    t.same(rig.port.board.probeRequests, [requestBody]);
    t.equal(rig.port.board.mode, 'friendly');
    await t.rejects(discover({boardInfo: INFO, boardApi: API('1.2.0')}).then(r => r.request('probe',
        {request: requestBody})),
    /no attribute 'probe'/, 'a build without probe() rejects');
    rig.socket.close();
    t.end();
});

test('a board that resets and comes back is reconnected, not left lost', async t => {
    // A flash, machine.reset() or the RESET button drops the board off USB; Chrome then invalidates the
    // port object ("The device has been lost") and our read loop closes the session. The permission grant
    // survives, so the next scan must open the port the device has now instead of the stale handle.
    const rig = createSocket({boardInfo: INFO, boardApi: API('1.0.0')});
    await rig.opened;
    const before = await rig.request('discover', {});
    t.equal(before, null, 'the first scan works');

    rig.port.simulateDisconnect();
    await new Promise(resolve => setImmediate(resolve));
    t.notOk(rig.socket.isOpen(), 'the session is closed after the device went away');

    const replacement = new FakeSerialPort({boardInfo: INFO, boardApi: API('1.0.0')});
    let asked = null;
    WebSerialLinkSocket.setPortReacquirerForTests(previous => {
        asked = previous;
        return Promise.resolve(replacement);
    });
    const from = rig.notifications.length;
    await rig.request('discover', {});
    t.equal(asked, rig.port, 'the stale port is offered to the re-acquirer');
    t.ok(rig.socket.isOpen(), 'the session is open again');
    const found = await rig.waitFor('didDiscoverPeripheral', from);
    t.match(found.params.name, /MiniTV/, 'the board is identified over the new port');

    WebSerialLinkSocket.setPortReacquirerForTests(null);
    rig.socket.close();
    t.end();
});

test('the board is reported gone when it does not come back', async t => {
    const rig = createSocket({boardInfo: INFO, boardApi: API('1.0.0')});
    await rig.opened;
    rig.port.simulateDisconnect();
    await new Promise(resolve => setImmediate(resolve));
    WebSerialLinkSocket.setPortReacquirerForTests(() => Promise.resolve(null));
    await t.rejects(rig.request('discover', {}), /serial port went away/, 'a clear message, not a timeout');
    WebSerialLinkSocket.setPortReacquirerForTests(null);
    rig.socket.close();
    t.end();
});

const FALLBACK_FIRMWARE = {
    chip: 'ESP32-C3',
    images: [{url: 'static/boards/c3/firmware/0510ba1bcb/micropython.bin', addr: 0}]
};

/**
 * device-link with `flash` replaced (the flash fallback tests: no esptool run).
 * @param {function(SerialPort, object, object): Promise} flash - the stand-in.
 * @returns {object} the module to hand to `setDeviceLinkForTests`.
 */
const deviceLinkWithFlash = flash => Object.assign({}, require('@spotpear/device-link'), {flash});

test('uploadFirmware with chosen files: the flasher reads them by file name instead of downloading', async t => {
    let read = null;
    WebSerialLinkSocket.setDeviceLinkForTests(deviceLinkWithFlash(async (port, firmware, options) => {
        read = await options.fetchImage(firmware.images[0].url);
        throw new Error('stop after reading');
    }));
    const rig = createSocket();
    await rig.opened;
    const files = {'micropython.bin': new Uint8Array([7, 8])};
    await rig.request('uploadFirmware', {firmware: FALLBACK_FIRMWARE, files});
    const failed = await rig.waitFor('uploadError');
    t.same(Array.from(read), [7, 8]);
    t.same(failed.params, {message: 'stop after reading', kind: 'other', url: null, touched: false});
    WebSerialLinkSocket.setDeviceLinkForTests(null);
    rig.socket.close();
    t.end();
});

test('uploadFirmware that cannot download an image reports kind "download" and the image', async t => {
    const {FirmwareDownloadError} = require('@spotpear/device-link');
    WebSerialLinkSocket.setDeviceLinkForTests(deviceLinkWithFlash(async (port, firmware, options) => {
        t.notOk(options.fetchImage, 'no files chosen: the flasher downloads as usual');
        throw new FirmwareDownloadError(firmware.images[0].url, new Error('HTTP 404'));
    }));
    const rig = createSocket();
    await rig.opened;
    await rig.request('uploadFirmware', {firmware: FALLBACK_FIRMWARE});
    const failed = await rig.waitFor('uploadError');
    t.equal(failed.params.kind, 'download');
    t.equal(failed.params.url, FALLBACK_FIRMWARE.images[0].url);
    t.match(failed.params.message, /HTTP 404/);
    WebSerialLinkSocket.setDeviceLinkForTests(null);
    rig.socket.close();
    t.end();
});

/**
 * A bare socket with its handlers wired, as io/serialport.js wires them.
 * @returns {{socket: WebSerialLinkSocket, opened: Promise, errors: Array<Error>}} the socket and what it reports
 */
const bareSocket = () => {
    const socket = new WebSerialLinkSocket('WSERIALPORT');
    const errors = [];
    const opened = new Promise(resolve => socket.setOnOpen(resolve));
    socket.setOnClose(() => {});
    socket.setOnError(error => errors.push(error));
    socket.setHandleMessage(() => {});
    return {socket, opened, errors};
};

test('open({reusePort}): the port the last session used, no chooser (connect flow decision 21)', async t => {
    const first = new FakeSerialPort({});
    WebSerialLinkSocket.setPortProviderForTests(() => Promise.resolve(first));
    const a = bareSocket();
    a.socket.open();
    await a.opened;
    a.socket.close();
    WebSerialLinkSocket.setPortProviderForTests(null);

    let asked = 0;
    let reacquiredFrom = null;
    WebSerialLinkSocket.setDeviceLinkForTests(Object.assign({}, require('@spotpear/device-link'), {
        requestPort: () => {
            asked++;
            return Promise.reject(new Error('the chooser'));
        },
        reacquirePort: previous => {
            reacquiredFrom = previous;
            return Promise.resolve(previous);
        }
    }));
    const b = bareSocket();
    b.socket.open({reusePort: true});
    await b.opened;
    t.equal(asked, 0, 'no chooser');
    t.equal(reacquiredFrom, first, 'the granted port of the last session');
    b.socket.close();

    // a plain open (a new connection from the menu) still asks: there may be several boards to choose from
    const c = bareSocket();
    c.socket.open();
    await new Promise(resolve => setTimeout(resolve, 50));
    t.equal(asked, 1);
    t.match(c.errors[0] && c.errors[0].message, /the chooser/);
    WebSerialLinkSocket.setDeviceLinkForTests(null);
    t.end();
});

test('open({reusePort}) asks after all when the last port is gone', async t => {
    let asked = 0;
    WebSerialLinkSocket.setDeviceLinkForTests(Object.assign({}, require('@spotpear/device-link'), {
        requestPort: () => {
            asked++;
            return Promise.reject(new Error('the chooser'));
        },
        reacquirePort: () => Promise.resolve(null)
    }));
    const d = bareSocket();
    d.socket.open({reusePort: true});
    await new Promise(resolve => setTimeout(resolve, 50));
    t.equal(asked, 1);
    WebSerialLinkSocket.setDeviceLinkForTests(null);
    t.end();
});

// ---- a board on stock MicroPython with a flat filesystem (the BBC micro:bit, as measured on a V2) ----

const MICROBIT_LINK = {
    board: 'bbc-microbit',
    name: 'BBC micro:bit',
    identity: 'uname',
    bannerPrefix: 'micro:bit',
    filesystem: 'flat'
};
const MICROBIT_PORT = {
    flat: true,
    machine: 'micro:bit with nRF52833',
    release: '2.1.2',
    version: 'micro:bit v2.1.2+0697c6d on 2023-10-30; MicroPython v1.18 on 2023-10-30',
    files: {'/main.py': 'print("old")\n'}
};

const discoverMicrobit = async (portOptions = {}) => {
    const rig = createSocket(Object.assign({}, MICROBIT_PORT, portOptions));
    await rig.opened;
    await rig.request('discover', {firmware: null, link: MICROBIT_LINK});
    const discovered = await rig.waitFor('didDiscoverPeripheral');
    const compatibility = await rig.waitFor('boardCompatibility');
    return Object.assign(rig, {discovered, compatibility});
};

const uploadTo = async (rig, program, config = {}) => {
    const mark = rig.notifications.length;
    await rig.request('upload', {message: Buffer.from(program).toString('base64'), encoding: 'base64', config});
    const ended = message => message.method === 'uploadSuccess' || message.method === 'uploadError';
    while (!rig.notifications.slice(mark).some(ended)) await new Promise(resolve => setTimeout(resolve, 2));
    const done = rig.notifications.slice(mark).find(ended);
    const stdout = rig.notifications.slice(mark)
        .filter(message => message.method === 'uploadStdout')
        .map(message => message.params.message)
        .join('');
    return {done, stdout};
};

test('a micro:bit is known by its banner: compatible, upload allowed, no reflash offered', async t => {
    const rig = await discoverMicrobit();
    t.equal(rig.discovered.params.name, 'micro:bit with nRF52833');
    t.match(rig.compatibility.params, {state: 'compatible',
        boardId: 'bbc-microbit',
        machine: 'micro:bit with nRF52833',
        reason: 'micro:bit with nRF52833, MicroPython 2.1.2.',
        uploadBlocked: false,
        action: null});
    t.equal(rig.port.board.mode, 'friendly');
    t.notOk(rig.notifications.some(message => message.method === 'firmwareUpdateRequired'));
    rig.socket.close();
    t.end();
});

test('upload to a micro:bit writes main.py in place and restarts the board', async t => {
    const rig = await discoverMicrobit();
    const program = `from microbit import *\n${'display.show(Image.HAPPY)\n'.repeat(40)}`;
    const {done, stdout} = await uploadTo(rig, program);
    t.equal(done.method, 'uploadSuccess');
    t.same(done.params, {aborted: false});
    t.equal(rig.port.board.readText('/main.py'), program);
    t.notOk(rig.port.board.exists('/main.py.tmp'), 'there is no temporary name on a flat filesystem');
    t.equal(rig.port.board.mainRuns, 1, 'the board restarted and ran main.py');
    t.match(stdout, new RegExp(`Written ${program.length} of ${program.length} bytes`));
    rig.socket.close();
    t.end();
});

test('a program too large for a micro:bit fails with a sentence that says so', async t => {
    const rig = await discoverMicrobit({fsTotal: 2048, fsBlockSize: 128});
    const {done} = await uploadTo(rig, `# ${'x'.repeat(60)}\n`.repeat(80));
    t.equal(done.method, 'uploadError');
    t.match(done.params.message, /^main\.py \(\d+ bytes\) does not fit on the board$/);
    t.notOk(rig.port.board.exists('/main.py'), 'half a program is not left to start');
    t.equal(rig.port.board.mode, 'friendly');
    rig.socket.close();
    t.end();
});

test('a micro:bit gets the pack drivers next to main.py, in place, and keeps one it already has', async t => {
    const rig = await discoverMicrobit();
    const program = 'from microbit import *\nimport pybit\npybit.car_stop()\n';
    const text = `# pybit\n${'def car_stop():\n    pass\n'.repeat(40)}`;
    const drivers = [{path: '/lib/pybit.py', module: 'pybit', pack: 'pybit', text}];

    let {done, stdout} = await uploadTo(rig, program, {drivers});
    t.equal(done.method, 'uploadSuccess');
    t.equal(rig.port.board.readText('/pybit.py'), text, 'the driver is at the top level, as pybit.py');
    t.notOk(rig.port.board.exists('/lib'), 'no folder was made');
    t.equal(rig.port.board.readText('/main.py'), program);
    t.match(stdout, /Uploading driver pybit.py \(\d+ bytes\)/);
    t.equal(rig.port.board.mainRuns, 1, 'the board restarted once, after main.py');

    ({done, stdout} = await uploadTo(rig, program, {drivers}));
    t.equal(done.method, 'uploadSuccess');
    t.match(stdout, /Driver pybit.py is up to date/);
    t.notMatch(stdout, /Uploading driver/);

    const changed = [{path: '/lib/pybit.py', text: `${text}x = 1\n`}];
    ({done} = await uploadTo(rig, program, {drivers: changed}));
    t.equal(done.method, 'uploadSuccess');
    t.equal(rig.port.board.readText('/pybit.py'), changed[0].text, 'a changed driver is rewritten');
    rig.socket.close();
    t.end();
});

test('a driver too large for a micro:bit fails naming it, and is not left half written', async t => {
    const rig = await discoverMicrobit({fsTotal: 2048, fsBlockSize: 128});
    const drivers = [{path: '/lib/pybit.py', text: `# ${'x'.repeat(60)}\n`.repeat(80)}];
    const {done} = await uploadTo(rig, 'import pybit\n', {drivers});
    t.equal(done.method, 'uploadError');
    t.match(done.params.message, /^pybit\.py \(\d+ bytes\) does not fit on the board$/);
    t.notOk(rig.port.board.exists('/pybit.py'));
    t.equal(rig.port.board.readText('/main.py'), 'print("old")\n', 'the program was not touched');
    rig.socket.close();
    t.end();
});

test('sprites and sounds cannot go to a board without folders: the upload says why and sends nothing', async t => {
    const rig = await discoverMicrobit();
    const drivers = [{path: '/lib/pybit.py', text: 'x = 1\n'}];
    const sounds = [{name: 'pop', bytes: Buffer.from('RIFF').toString('base64')}];
    const {done} = await uploadTo(rig, 'import pybit\n', {drivers, sounds});
    t.equal(done.method, 'uploadError');
    t.equal(done.params.message,
        'This board has no folders, so it cannot hold sounds: remove the blocks that need them.');
    t.equal(rig.port.board.readText('/main.py'), 'print("old")\n', 'the program on the board is untouched');
    t.notOk(rig.port.board.exists('/pybit.py'), 'nor was the driver sent');
    rig.socket.close();
    t.end();
});

test('a micro:bit on the SpotPear firmware gets the native modules of a driver as binary files', async t => {
    const rig = await discoverMicrobit({machine: 'micro:bit with nRF52833 (SpotPear ABI 1)'});
    const program = 'import mc_pybit\nmc_pybit.ir_value()\n';
    // every byte value, as an .mpy has
    const mpy = Uint8Array.from({length: 300}, (_, i) => (i * 7) % 256);
    const drivers = [
        {path: '/lib/mc_pybit.py', module: 'mc_pybit', pack: 'makecode-pxt-pybit', text: 'x = 1\n'},
        {path: '/lib/pybit_infrared.mpy', module: 'pybit_infrared', pack: 'makecode-pxt-pybit', bytes: mpy, abi: 1}
    ];
    let {done, stdout} = await uploadTo(rig, program, {drivers});
    t.equal(done.method, 'uploadSuccess');
    t.same(Array.from(rig.port.board.readFile('/pybit_infrared.mpy')), Array.from(mpy), 'the .mpy landed whole');
    t.match(stdout, /Uploading driver pybit_infrared.mpy \(300 bytes\)/);

    ({done, stdout} = await uploadTo(rig, program, {drivers}));
    t.equal(done.method, 'uploadSuccess');
    t.match(stdout, /Driver pybit_infrared.mpy is up to date/);
    rig.socket.close();
    t.end();
});

test('native modules are refused on a micro:bit without the SpotPear firmware they were built for', async t => {
    const rig = await discoverMicrobit();
    const drivers = [{path: '/lib/pybit_infrared.mpy', bytes: new Uint8Array([77, 6]), abi: 1}];
    const {done} = await uploadTo(rig, 'import mc_pybit\n', {drivers});
    t.equal(done.method, 'uploadError');
    t.match(done.params.message, new RegExp('^pybit_infrared\\.mpy needs the SpotPear micro:bit firmware ' +
        '\\(V2, SpotPear ABI 1\\), but this board says "micro:bit with nRF52833"'));
    t.notOk(rig.port.board.exists('/pybit_infrared.mpy'), 'nothing was sent');
    t.equal(rig.port.board.readText('/main.py'), 'print("old")\n', 'the program on the board is untouched');
    rig.socket.close();

    const other = await discoverMicrobit({machine: 'micro:bit with nRF52833 (SpotPear ABI 2)'});
    const result = await uploadTo(other, 'import mc_pybit\n', {drivers});
    t.match(result.done.params.message, /SpotPear ABI 1\), but this board says .*SpotPear ABI 2/);
    other.socket.close();
    t.end();
});

test('native modules built for an ESP32 board need its SpotPear ESP ABI, not the micro:bit\'s', async t => {
    const rig = await discoverMicrobit({machine: 'micro:bit with nRF52833 (SpotPear ABI 1)'});
    const drivers = [{path: '/lib/pybit_infrared.mpy', bytes: new Uint8Array([77, 6]), abi: 1, esp: true}];
    const {done} = await uploadTo(rig, 'import mc_pybit\n', {drivers});
    t.equal(done.method, 'uploadError');
    t.match(done.params.message, new RegExp('^pybit_infrared\\.mpy needs a SpotPear firmware with the ESP32 ' +
        'runtime for MakeCode C\\+\\+ \\(SpotPear ESP ABI 1\\), but this board says'));
    t.notOk(rig.port.board.exists('/pybit_infrared.mpy'), 'nothing was sent');
    rig.socket.close();
    t.end();
});

// ---- compiled pack drivers (devices/compiled-modules.js) ----

/**
 * `sys.implementation._mpy` of the boards as measured: SpotPear micro:bit firmware (1.18), C3 MiniTV (1.24.1 and
 * 1.29.0 alike).
 */
const MPY_MICROBIT = 6661;
const MPY_C3 = 12038;

/**
 * A stand-in for the editor's mpy-cross: a module of the right header for the version, the source after it.
 * @param {Array} calls - receives `[source, options]` of every call.
 * @param {object} [behaviour] - `fail: {message, kind, line}` rejects; `off` resolves to null; `version` overrides.
 * @returns {function} the compiler.
 */
const fakeCompiler = (calls, behaviour = {}) => (source, options) => {
    calls.push([source, options]);
    if (behaviour.fail) return Promise.reject(Object.assign(new Error(behaviour.fail.message), behaviour.fail));
    if (behaviour.off) return Promise.resolve(null);
    const version = behaviour.version || (options.micropython === '1.18' ? 5 : 6);
    const header = version === 5 ? [77, 5, 2, 31] : [77, 6, 0, 31];
    return Promise.resolve({mpy: Uint8Array.from(header.concat(Array.from(Buffer.from(source))))});
};

test('a micro:bit on the SpotPear firmware gets a pack driver compiled, and loses the old pybit.py', async t => {
    const rig = await discoverMicrobit({
        machine: 'micro:bit with nRF52833 (SpotPear ABI 1)',
        mpy: MPY_MICROBIT,
        files: {'/main.py': 'print("old")\n', '/pybit.py': 'old = 1\n'}
    });
    const calls = [];
    const text = 'def car_stop():\n    pass\n';
    const drivers = [{path: '/lib/pybit.py', module: 'pybit', pack: 'pybit', text}];
    const compileModule = fakeCompiler(calls);

    let {done, stdout} = await uploadTo(rig, 'import pybit\n', {drivers, compileModule});
    t.equal(done.method, 'uploadSuccess');
    t.same(calls[0], [text, {file: 'pybit.py', micropython: '1.18', march: 'armv7em'}]);
    t.same(Array.from(rig.port.board.readFile('/pybit.mpy').slice(0, 4)), [77, 5, 2, 31], 'pybit.mpy landed');
    t.notOk(rig.port.board.exists('/pybit.py'), 'the old pybit.py, which MicroPython would import first, is gone');
    t.match(stdout, /Compiled pybit\.py for MicroPython 1\.18\.\nUploading driver pybit\.mpy \(\d+ bytes\)/);
    t.match(stdout, /Removed pybit\.py, left over from an earlier upload\./);

    ({done, stdout} = await uploadTo(rig, 'import pybit\n', {drivers, compileModule}));
    t.equal(done.method, 'uploadSuccess');
    t.match(stdout, /Driver pybit\.mpy is up to date/, 'the same compiled bytes are not sent again');
    t.notMatch(stdout, /Uploading driver|Removed/);
    rig.socket.close();
    t.end();
});

test('a driver that does not compile goes as Python, and the upload says so with the line', async t => {
    const rig = await discoverMicrobit({
        machine: 'micro:bit with nRF52833 (SpotPear ABI 1)',
        mpy: MPY_MICROBIT,
        files: {'/main.py': 'print("old")\n', '/pybit.mpy': new Uint8Array([77, 5, 2, 31])}
    });
    const fail = {message: 'SyntaxError on line 3: invalid syntax', kind: 'SyntaxError', line: 3};
    const drivers = [{path: '/lib/pybit.py', text: 'def (:\n'}];
    const mark = rig.notifications.length;
    const {done, stdout} = await uploadTo(rig, 'import pybit\n', {drivers, compileModule: fakeCompiler([], {fail})});
    t.equal(done.method, 'uploadSuccess', 'the upload goes on');
    t.equal(rig.port.board.readText('/pybit.py'), 'def (:\n');
    t.notOk(rig.port.board.exists('/pybit.mpy'), 'an older compiled pybit.mpy does not stay behind');
    const sentence = 'pybit.py could not be compiled (SyntaxError on line 3: invalid syntax); ' +
        'it is uploaded as Python source instead.';
    t.match(stdout, sentence);
    const warning = rig.notifications.slice(mark).find(message => message.method === 'uploadWarning');
    t.same(warning.params, {message: sentence, file: 'pybit.py', kind: 'SyntaxError', line: 3});
    rig.socket.close();
    t.end();
});

test('the official micro:bit firmware, a compiler turned off, a module the board would refuse: Python', async t => {
    const program = 'import pybit\n';
    const drivers = [{path: '/lib/pybit.py', text: 'x = 1\n'}];

    const official = await discoverMicrobit();
    const calls = [];
    let result = await uploadTo(official, program, {drivers, compileModule: fakeCompiler(calls)});
    t.equal(result.done.method, 'uploadSuccess');
    t.equal(official.port.board.readText('/pybit.py'), 'x = 1\n');
    t.equal(calls.length, 0, 'a firmware that loads no .mpy files is not compiled for');
    official.socket.close();

    const off = await discoverMicrobit({mpy: MPY_MICROBIT});
    result = await uploadTo(off, program, {drivers, compileModule: fakeCompiler([], {off: true})});
    t.equal(off.port.board.readText('/pybit.py'), 'x = 1\n', 'compiled uploads turned off');
    t.notOk(off.port.board.exists('/pybit.mpy'));
    off.socket.close();

    const refused = await discoverMicrobit({mpy: MPY_MICROBIT});
    result = await uploadTo(refused, program, {drivers, compileModule: fakeCompiler([], {version: 6})});
    t.equal(refused.port.board.readText('/pybit.py'), 'x = 1\n', 'a .mpy of another version is not sent');
    t.notOk(refused.port.board.exists('/pybit.mpy'));
    refused.socket.close();
    t.end();
});

test('a fetched driver goes to a micro:bit compiled, or not at all, and says why', async t => {
    const program = 'import adafruit_bme280.basic\n';
    const text = 'class Adafruit_BME280_I2C:\n    pass\n';
    const drivers = [
        {path: '/lib/busio.py', module: 'busio', pack: 'drv-bme280', text: 'import microbit\n'},
        {path: '/lib/adafruit_bme280.py', module: 'adafruit_bme280', pack: 'drv-bme280', text, mustCompile: true}
    ];
    const spotpear = await discoverMicrobit({machine: 'micro:bit with nRF52833 (SpotPear ABI 1)', mpy: MPY_MICROBIT});
    let result = await uploadTo(spotpear, program, {drivers, compileModule: fakeCompiler([])});
    t.equal(result.done.method, 'uploadSuccess');
    t.ok(spotpear.port.board.exists('/adafruit_bme280.mpy'), 'compiled on the SpotPear firmware');
    spotpear.socket.close();

    const official = await discoverMicrobit();
    result = await uploadTo(official, program, {drivers, compileModule: fakeCompiler([])});
    t.equal(result.done.method, 'uploadError');
    t.equal(result.done.params.kind, 'driver');
    t.match(result.done.params.message, 'adafruit_bme280.py has to go to this board compiled, and its firmware ' +
        'does not load compiled modules: install the SpotPear micro:bit firmware from the board information (i) ' +
        'button.');
    t.notOk(official.port.board.exists('/busio.py'), 'nothing was sent');
    t.equal(official.port.board.readText('/main.py'), 'print("old")\n', 'the program on the board is untouched');
    official.socket.close();

    const off = await discoverMicrobit({mpy: MPY_MICROBIT});
    result = await uploadTo(off, program, {drivers, compileModule: fakeCompiler([], {off: true})});
    t.match(result.done.params.message, 'adafruit_bme280.py has to go to this board compiled: turn compiled pack ' +
        'drivers back on in the settings.');
    off.socket.close();

    const broken = await discoverMicrobit({mpy: MPY_MICROBIT});
    const fail = {message: 'SyntaxError on line 3: invalid syntax', kind: 'SyntaxError', line: 3};
    result = await uploadTo(broken, program, {drivers, compileModule: fakeCompiler([], {fail})});
    t.match(result.done.params.message, 'adafruit_bme280.py has to go to this board compiled, and it does not ' +
        'compile (SyntaxError on line 3: invalid syntax).');
    t.notOk(broken.port.board.exists('/adafruit_bme280.py'));
    broken.socket.close();
    t.end();
});

test('a driver the VM could not make for the board stops the upload before anything is sent', async t => {
    const rig = await discoverMicrobit({mpy: MPY_MICROBIT});
    const drivers = [
        {path: '/lib/busio.py', text: 'import microbit\n'},
        {path: '/lib/chip.py', module: 'chip', pack: 'drv-x', error: 'The X pack cannot go to this board: why.'}
    ];
    const {done} = await uploadTo(rig, 'import chip\n', {drivers});
    t.equal(done.method, 'uploadError');
    t.same(done.params, {message: 'The X pack cannot go to this board: why.', kind: 'driver'});
    t.notOk(rig.port.board.exists('/busio.py'), 'nothing was sent');
    rig.socket.close();
    t.end();
});

test('an ESP32 board gets the compiled driver in /lib/ with its own architecture', async t => {
    const rig = await discover({boardInfo: INFO, boardApi: API('1.2.0'), mpy: MPY_C3});
    const calls = [];
    const drivers = [{path: '/lib/ledstrip.py', text: 'def strip_show():\n    pass\n'}];
    const {done} = await uploadTo(rig, 'import ledstrip\n', {drivers, compileModule: fakeCompiler(calls)});
    t.equal(done.method, 'uploadSuccess');
    t.same(calls[0][1], {file: 'ledstrip.py', micropython: '1.24', march: 'rv32imc'});
    t.same(Array.from(rig.port.board.readFile('/lib/ledstrip.mpy').slice(0, 2)), [77, 6]);
    t.notOk(rig.port.board.exists('/lib/ledstrip.py'));
    rig.socket.close();
    t.end();
});

test('an ESP32 board on MicroPython 1.29 gets the driver from mpy-cross 1.29, though it loads .mpy 6 as 1.24 does',
    async t => {
        const rig = await discover({
            boardInfo: Object.assign({}, INFO, {micropython: '1.29.0'}),
            boardApi: API('1.2.0'),
            mpy: MPY_C3,
            release: '1.29.0',
            version: 'v1.29.0 on 2026-08-24'
        });
        const calls = [];
        const drivers = [{path: '/lib/ledstrip.py', text: 'def strip_show():\n    pass\n'}];
        const {done, stdout} = await uploadTo(rig, 'import ledstrip\n', {drivers, compileModule: fakeCompiler(calls)});
        t.equal(done.method, 'uploadSuccess');
        t.same(calls[0][1], {file: 'ledstrip.py', micropython: '1.29', march: 'rv32imc'});
        t.match(stdout, /Compiled ledstrip\.py for MicroPython 1\.29\./);
        t.same(Array.from(rig.port.board.readFile('/lib/ledstrip.mpy').slice(0, 2)), [77, 6]);
        rig.socket.close();
        t.end();
    });

test('the file manager lists and reads a micro:bit\'s files', async t => {
    const rig = await discoverMicrobit();
    t.same(await rig.request('fsList', {path: '/'}), [{name: 'main.py', size: 13, isDir: false}]);
    const read = await rig.request('fsRead', {path: '/main.py'});
    t.equal(Buffer.from(read.data, 'base64').toString(), 'print("old")\n');
    rig.socket.close();
    t.end();
});

// ---- installing MicroPython on a micro:bit through its DAPLink interface (device-link `flashHex`) ----

const HEX_V1 = Buffer.from(':v1 hex\n');
const HEX_V2 = Buffer.from(':v2 hex, a longer one\n');
const sha256 = bytes => require('crypto').createHash('sha256')
    .update(bytes)
    .digest('hex');
const MICROBIT_FIRMWARE = {
    version: '1.1.1_2.1.2',
    board: 'bbc-microbit',
    flasher: 'daplink',
    images: [
        {name: 'v1', url: 'static/boards/b/firmware/x/v1.hex', sha256: sha256(HEX_V1), usbBoardIds: ['9900', '9901']},
        {name: 'v2', url: 'static/boards/b/firmware/x/v2.hex', sha256: sha256(HEX_V2), usbBoardIds: ['9903', '9904']}
    ]
};
const HEX_FILES = {'v1.hex': new Uint8Array(HEX_V1), 'v2.hex': new Uint8Array(HEX_V2)};

/**
 * A micro:bit that does not answer like MicroPython, with a fake DAPLink interface.
 * @param {object} [daplinkOptions] - device-link `fakeDaplink` options
 * @param {boolean} [identify] - scan it first, as the connect dialog does (the scan waits out a silent board)
 * @returns {Promise<object>} the rig, with `daplink` and, when identified, `compatibility`
 */
const microbitWithoutMicropython = async (daplinkOptions = {}, identify = false) => {
    const {fakeDaplink} = require('@spotpear/device-link');
    const rig = createSocket(Object.assign({}, MICROBIT_PORT, {micropython: false}));
    const daplink = fakeDaplink(Object.assign({onFlashed: () => rig.port.board.installMicropython()}, daplinkOptions));
    WebSerialLinkSocket.setDaplinkForTests(daplink);
    await rig.opened;
    if (!identify) return Object.assign(rig, {daplink});
    // a silent board is waited for and its recovery tried; both are cut short here
    WebSerialLinkSocket.setReplOptionsForTests({timeoutMs: 150, identifyTimeoutMs: 150});
    WebSerialLinkSocket.setRecoveryOptionsForTests({
        silenceMs: 40, totalMs: 1000, sleep: ms => new Promise(resolve => setTimeout(resolve, Math.min(ms, 5)))
    });
    try {
        await rig.request('discover', {firmware: MICROBIT_FIRMWARE, link: MICROBIT_LINK});
        const compatibility = await rig.waitFor('boardCompatibility');
        return Object.assign(rig, {daplink, compatibility});
    } finally {
        WebSerialLinkSocket.setReplOptionsForTests({});
        WebSerialLinkSocket.setRecoveryOptionsForTests({});
    }
};

const installOn = async rig => {
    const mark = rig.notifications.length;
    await rig.request('uploadFirmware', {firmware: MICROBIT_FIRMWARE, files: HEX_FILES});
    const ended = message => message.method === 'uploadSuccess' || message.method === 'uploadError';
    while (!rig.notifications.slice(mark).some(ended)) await new Promise(resolve => setTimeout(resolve, 2));
    const after = rig.notifications.slice(mark);
    return {
        done: after.find(ended),
        stdout: after.filter(message => message.method === 'uploadStdout').map(message => message.params.message)
            .join(''),
        found: after.filter(message => message.method === 'didDiscoverPeripheral').pop(),
        verdict: after.filter(message => message.method === 'boardCompatibility').pop()
    };
};

test('an install through DAPLink reports each percentage once, however often the interface reports', async t => {
    // the real interface reports after every 62 bytes: some 20,000 times for one MicroPython image
    const progress = Array.from({length: 400}, (_, index) => index / 400);
    const rig = await microbitWithoutMicropython({progress});
    const {done, stdout} = await installOn(rig);
    t.equal(done.method, 'uploadSuccess');
    const lines = stdout.split('\n').filter(line => line.startsWith('Writing v2: '));
    // the test's image is 22 bytes: 401 reports are of 23 different amounts written
    t.equal(lines.length, HEX_V2.length + 1);
    t.equal(new Set(lines).size, lines.length, 'no percentage twice');
    t.equal(lines[0], 'Writing v2: 0%');
    t.equal(lines[lines.length - 1], 'Writing v2: 100%');
    WebSerialLinkSocket.setDaplinkForTests(null);
    rig.socket.close();
    t.end();
});

test('a micro:bit without MicroPython: the install writes the .hex for that board, then it is a micro:bit', async t => {
    const rig = await microbitWithoutMicropython({}, true);
    t.match(rig.compatibility.params, {state: 'no-firmware', uploadBlocked: true});
    const {done, stdout, found, verdict} = await installOn(rig);
    t.same(done, {jsonrpc: '2.0', method: 'uploadSuccess', params: {aborted: false}});
    // the board on the port has another name now: "Unknown device (no MicroPython)" was the one before
    t.same(found.params, {peripheralId: 1, name: 'micro:bit with nRF52833', rssi: -70});
    t.equal(rig.daplink.choosers, 1, 'the browser\'s list of USB devices was shown once');
    t.same(rig.daplink.flashed.map(bytes => Buffer.from(bytes).toString()), [HEX_V2.toString()],
        'the fake interface says 9904: the V2 image');
    for (const line of ['Looking for the board\'s USB interface...', 'Downloading firmware image v2...',
        'Connecting to DAPLink, the board\'s USB interface...', 'Writing v2: 50%', 'Writing v2: 100%',
        'Finished writing; the board is restarting.', '[link] micro:bit with nRF52833, MicroPython 2.1.2.']) {
        t.ok(stdout.includes(`${line}\n`), line);
    }
    t.match(verdict.params, {
        state: 'compatible',
        boardId: 'bbc-microbit',
        uploadBlocked: false,
        expectedVersion: null
    });
    // the board is used at once: an upload works on the session that was open during the install
    const upload = await uploadTo(rig, 'print("installed")\n');
    t.equal(upload.done.method, 'uploadSuccess');
    t.equal(rig.port.board.readText('/main.py'), 'print("installed")\n');
    WebSerialLinkSocket.setDaplinkForTests(null);
    rig.socket.close();
    t.end();
});

test('a V1 gets the V1 image', async t => {
    const rig = await microbitWithoutMicropython({serialNumber: '9901000012345678'});
    const {done} = await installOn(rig);
    t.equal(done.method, 'uploadSuccess');
    t.same(rig.daplink.flashed.map(bytes => Buffer.from(bytes).toString()), [HEX_V1.toString()]);
    WebSerialLinkSocket.setDaplinkForTests(null);
    rig.socket.close();
    t.end();
});

test('an install the USB interface refuses reports kind "usb", and whether the board was touched', async t => {
    for (const [failAt, touched, message] of [
        ['connect', false, 'The board\'s USB interface did not answer (Unable to claim interface)'],
        ['write', true, 'Writing v2 failed part-way (Flash error)']
    ]) {
        const rig = await microbitWithoutMicropython({failAt});
        const {done, stdout} = await installOn(rig);
        t.same(done.params, {message, kind: 'usb', url: null, touched}, failAt);
        t.ok(stdout.includes(`Failed: ${message}\n`));
        t.equal(rig.port.board.micropython, false);
        rig.socket.close();
    }
    const unknown = await microbitWithoutMicropython({serialNumber: '0240000012345678'});
    const {done} = await installOn(unknown);
    t.match(done.params, {kind: 'usb', touched: false});
    t.match(done.params.message, /board id "0240", and there is no image for it/);
    WebSerialLinkSocket.setDaplinkForTests(null);
    unknown.socket.close();
    t.end();
});

test('teardown', t => {
    WebSerialLinkSocket.setPortProviderForTests(null);
    WebSerialLinkSocket.setPortReacquirerForTests(null);
    t.end();
});

test('upload makes every folder of a fetched driver file', async t => {
    const rig = await discover({boardInfo: INFO, boardApi: API('1.2.0'), files: {}});
    const {port, request, waitFor, notifications, socket} = rig;
    const program = 'import chip.basic\n';
    const drivers = [
        {path: '/lib/chip/__init__.py', module: 'chip', pack: 'drv-test', text: ''},
        {path: '/lib/chip/basic.py', module: 'chip.basic', pack: 'drv-test', text: 'X = 1\n'}
    ];
    const mark = notifications.length;
    await request('upload', {message: Buffer.from(program).toString('base64'), encoding: 'base64', config: {drivers}});
    await waitFor('uploadSuccess', mark);
    t.equal(port.board.readText('/lib/chip/basic.py'), 'X = 1\n');
    t.equal(port.board.readText('/lib/chip/__init__.py'), '');
    t.notOk(notifications.some(message => message.method === 'uploadError'));
    socket.close();
    t.end();
});
