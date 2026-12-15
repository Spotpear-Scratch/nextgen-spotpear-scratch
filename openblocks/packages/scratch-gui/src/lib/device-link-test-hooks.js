/**
 * Browser-test hook for the hardware layer (development builds only; see test/playwright/file-manager.spec.js).
 *
 * Exposes on `window.__spotpearTestHooks`:
 * - `FakeSerialPort`: device-link's in-memory board behind a Web Serial port.
 * - `useFakeSerialPort(options)`: makes the VM's next connection use a fresh `FakeSerialPort` (through
 *   `WebSerialLinkSocket.setPortProviderForTests`, reached via the runtime's socket factory), keeps it as
 *   `fakePort` and returns it. What each port request asked for (`{transport}`) is kept in `portRequests`.
 * - `useFakeDaplink(options)`: makes the VM's next firmware install through a board's USB interface use
 *   device-link's `fakeDaplink` (no WebUSB, no dapjs), keeps it as `fakeDaplink` and returns it. A finished write
 *   puts MicroPython on the fake port's board, unless `options.onFlashed` says otherwise.
 *
 * Production builds strip the whole body; Jest never reaches it (NODE_ENV is `test`).
 * @param {VM} vm - the VM whose socket factory is patched.
 */
const installDeviceLinkTestHooks = vm => {
    if (typeof window === 'undefined' || process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'test') {
        return;
    }
    if (window.__spotpearTestHooks && window.__spotpearTestHooks.useFakeSerialPort) return;
    let deviceLink;
    try {
        deviceLink = require('@spotpear/device-link');
    } catch (e) {
        return;
    }
    const useFakeSerialPort = (options = {}) => {
        const port = new deviceLink.FakeSerialPort(options);
        const socket = vm.runtime.getScratchLinkSocket('WSERIALPORT');
        window.__spotpearTestHooks.portRequests = [];
        socket.constructor.setPortProviderForTests(request => {
            window.__spotpearTestHooks.portRequests.push(request || {});
            return Promise.resolve(port);
        });
        window.__spotpearTestHooks.fakePort = port;
        return port;
    };
    const useFakeDaplink = (options = {}) => {
        const fake = deviceLink.fakeDaplink(Object.assign({
            onFlashed: () => window.__spotpearTestHooks.fakePort.board.installMicropython()
        }, options));
        const socket = vm.runtime.getScratchLinkSocket('WSERIALPORT');
        socket.constructor.setDaplinkForTests(fake);
        window.__spotpearTestHooks.fakeDaplink = fake;
        return fake;
    };
    let boards = null;
    try {
        boards = require('@spotpear/boards');
    } catch (e) {
        boards = null;
    }
    window.__spotpearTestHooks = Object.assign(window.__spotpearTestHooks || {}, {
        FakeSerialPort: deviceLink.FakeSerialPort,
        useFakeSerialPort,
        useFakeDaplink,
        /** The frozen api.json of a bundled board, for a fake board that should answer `spotpear_board.api()`. */
        bundledBoardApi: id => (boards ? boards.getBundledBoard(id).api : null),
        /** The badge state an image field's `src` shows (see @spotpear/boards `badgeStateOf`). */
        boardsBadgeStateOf: src => (boards ? boards.badgeStateOf(src) : null)
    });
};

export default installDeviceLinkTestHooks;
