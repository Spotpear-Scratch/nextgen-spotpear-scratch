/**
 * WebSerialLinkSocket over device-link's FakeSerialPort: board settings (the micro:bit's Bluetooth security,
 * devices/board-settings.js). The connect probe says which modules the settings need the firmware has, and an
 * upload stores the settings before the board restarts with the program. A file of its own:
 * util_device-link-socket.js is near tap's time limit for one file.
 */
const test = require('tap').test;
const {FakeSerialPort} = require('@spotpear/device-link');
const WebSerialLinkSocket = require('../../src/util/web-serial-link-socket');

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

/**
 * A socket over a fake micro:bit, opened.
 * @param {object} portOptions - FakeSerialPort options.
 * @returns {Promise<object>} `{port, socket, notifications, request, waitFor}`.
 */
const openSocket = async portOptions => {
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
            if (message.error) reject(new Error(message.error.message));
            else resolve(message.result);
        });
        socket.sendMessage({jsonrpc: '2.0', id, method, params});
    });
    const waitFor = method => new Promise((resolve, reject) => {
        const deadline = Date.now() + 10000;
        const poll = () => {
            const found = notifications.find(message => message.method === method);
            if (found) return resolve(found);
            if (Date.now() > deadline) return reject(new Error(`No ${method} notification`));
            setTimeout(poll, 2);
        };
        poll();
    });
    socket.open();
    await opened;
    return {port, socket, notifications, request, waitFor};
};

/**
 * A fake micro:bit, discovered with a link.
 * @param {object} link - the link descriptor.
 * @param {object} [portOptions] - FakeSerialPort options over the micro:bit's.
 * @returns {Promise<object>} the rig with `compatibility`, the `boardCompatibility` notification.
 */
const discoverWith = async (link, portOptions = {}) => {
    const rig = await openSocket(Object.assign({}, MICROBIT_PORT, portOptions));
    await rig.request('discover', {firmware: null, link});
    const compatibility = await rig.waitFor('boardCompatibility');
    return Object.assign(rig, {compatibility});
};
const discoverMicrobit = () => discoverWith(MICROBIT_LINK);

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

const SECURITY = value => ({
    id: 'ble-security',
    label: 'Bluetooth security',
    value,
    python: `import spotpear_ble\nspotpear_ble.set_security(${{open: 1, passkey: 3}[value] || 'None'})`,
    module: 'spotpear_ble',
    isDefault: value === 'just-works'
});
const BLE_LINK = Object.assign({}, MICROBIT_LINK, {modules: ['spotpear_ble']});

const discoverBle = portOptions => discoverWith(BLE_LINK, portOptions);

test('the connect probe says which of the modules the settings need the firmware has', async t => {
    const withModule = await discoverBle({modules: ['spotpear_ble']});
    t.same(withModule.compatibility.params.modules, {spotpear_ble: true});
    t.equal(withModule.port.board.mode, 'friendly');
    withModule.socket.close();
    const without = await discoverBle();
    t.same(without.compatibility.params.modules, {spotpear_ble: false});
    t.equal(without.compatibility.params.state, 'compatible', 'a missing module blocks nothing');
    without.socket.close();
    const plain = await discoverMicrobit();
    t.equal(plain.compatibility.params.modules, void 0, 'a board whose settings need no module is not asked');
    plain.socket.close();
    t.end();
});

test('an upload stores the settings on the board before it restarts with the program', async t => {
    const rig = await discoverBle({modules: ['spotpear_ble']});
    const mark = rig.notifications.length;
    const {done, stdout} = await uploadTo(rig, 'print(1)\n', {settings: [SECURITY('passkey')]});
    t.equal(done.method, 'uploadSuccess');
    t.same(rig.port.board.calls, [{module: 'spotpear_ble', name: 'set_security', args: [3]}]);
    t.equal(rig.port.board.mainRuns, 1);
    t.match(stdout, /Bluetooth security: passkey\n/);
    t.notOk(rig.notifications.slice(mark).some(message => message.method === 'uploadWarning'));

    await uploadTo(rig, 'print(2)\n', {settings: [SECURITY('just-works')]});
    t.same(rig.port.board.calls[1], {module: 'spotpear_ble', name: 'set_security', args: [null]},
        'the default is stored too: the board keeps the last value');
    rig.socket.close();
    t.end();
});

test('a firmware without the module: the upload succeeds and says the setting needs a newer firmware', async t => {
    const rig = await discoverBle();
    const mark = rig.notifications.length;
    const {done} = await uploadTo(rig, 'print(1)\n', {settings: [SECURITY('passkey')]});
    t.equal(done.method, 'uploadSuccess');
    t.equal(rig.port.board.readText('/main.py'), 'print(1)\n');
    t.equal(rig.port.board.mainRuns, 1);
    const warnings = rig.notifications.slice(mark).filter(message => message.method === 'uploadWarning');
    t.same(warnings.map(message => message.params), [{
        message: 'Bluetooth security was not set on the board: it needs a newer firmware, ' +
            'with the spotpear_ble module.',
        setting: 'ble-security',
        kind: 'firmware'
    }]);

    // the default is what such a board does anyway: nothing to say
    const again = rig.notifications.length;
    await uploadTo(rig, 'print(2)\n', {settings: [SECURITY('just-works')]});
    t.notOk(rig.notifications.slice(again).some(message => message.method === 'uploadWarning'));
    rig.socket.close();
    t.end();
});

test('teardown', t => {
    WebSerialLinkSocket.setPortProviderForTests(null);
    t.end();
});
