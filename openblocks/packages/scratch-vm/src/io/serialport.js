const Buffer = require('buffer').Buffer; // OpenBlock / SpotPear (TODO 45)
const JSONRPC = require('../util/jsonrpc');

class Serialport extends JSONRPC {

    /**
     * A serialport peripheral socket object. It handles connecting, over a
     * 'WSERIALPORT' link socket, to serial peripherals, and reading and writing data to them.
     * @param {Runtime} runtime - the Runtime for sending/receiving GUI update events.
     * @param {string} deviceId - the id of the device using this socket.
     * @param {object} peripheralOptions - the list of options for peripheral discovery.
     * @param {object} connectCallback - a callback for connection.
     * @param {object} resetCallback - a callback for resetting extension state.
     */
    constructor (runtime, deviceId, peripheralOptions, connectCallback = null, resetCallback = null) {
        super();

        this._socket = runtime.getScratchLinkSocket('WSERIALPORT');
        this._socket.setOnOpen(this.requestPeripheral.bind(this));
        this._socket.setOnClose(this.handleDisconnectError.bind(this));
        this._socket.setOnError(this._handleRequestError.bind(this));
        this._socket.setHandleMessage(this._handleMessage.bind(this));

        this._sendMessage = this._socket.sendMessage.bind(this._socket);

        this._availablePeripherals = {};
        this._connectCallback = connectCallback;
        this._connected = false;
        this._onMessage = null;
        this._resetCallback = resetCallback;
        this._discoverTimeoutID = null;
        this._deviceId = deviceId;
        this._peripheralOptions = peripheralOptions;
        this._runtime = runtime;

        // OpenBlock / SpotPear: the last port again (connect flow decision 21), the transport the person chose
        this._socket.open({
            reusePort: !!(peripheralOptions && peripheralOptions.reusePort),
            transport: (peripheralOptions && peripheralOptions.transport) || null
        });
    }

    /**
     * Request connection to the peripheral.
     * If the socket is not yet open, request when the socket promise resolves.
     */
    requestPeripheral () {
        this._availablePeripherals = {};
        if (this._discoverTimeoutID) {
            window.clearTimeout(this._discoverTimeoutID);
        }
        this._discoverTimeoutID = window.setTimeout(this._handleDiscoverTimeout.bind(this), 15000);
        this.sendRemoteRequest('discover', this._peripheralOptions)
            .catch(e => {
                this._handleRequestError(e);
            });
    }

    /**
     * Try connecting to the input peripheral id, and then call the connect
     * callback if connection is successful.
     * @param {number} id - the id of the peripheral to connect to
     * @param {object} config - communication configuration of peripheral
     */
    connectPeripheral (id, config) {
        this.sendRemoteRequest('connect', {peripheralId: id, peripheralConfig: config})
            .then(() => {
                this._connected = true;
                this._runtime.emit(this._runtime.constructor.PERIPHERAL_CONNECTED);
                if (this._connectCallback) {
                    this._connectCallback();
                }
            })
            .catch(e => {
                this._handleRequestError(e);
            });
    }

    /**
     * Close the socket.
     */
    disconnect () {
        if (this._connected) {
            this._connected = false;
        }

        if (this._socket.isOpen()) {
            this._socket.close();
        }

        if (this._discoverTimeoutID) {
            window.clearTimeout(this._discoverTimeoutID);
        }

        // Sets connection status icon to orange
        this._runtime.emit(this._runtime.constructor.PERIPHERAL_DISCONNECTED);
    }

    /**
     * @return {bool} whether the peripheral is connected.
     */
    isConnected () {
        return this._connected;
    }

    /**
     * Change the baudrate of the connected peripheral.
     * @param {number} baudRate - the new baudrate.
     * @return {Promise} - a promise from the remote request.
     */
    setBaudrate (baudRate) {
        if (baudRate) {
            const params = {baudRate};
            return this.sendRemoteRequest('updateBaudrate', params)
                .catch(e => {
                    this.handleDisconnectError(e);
                });
        }
    }

    /**
     * Set serialport start read.
     * @param {object} onMessage - callback for received data notifications.
     * @return {Promise} - a promise from the remote read request.
     */
    read (onMessage = null) {
        if (onMessage) {
            this._onMessage = onMessage;
        }
        return this.sendRemoteRequest('read')
            .catch(e => {
                this.handleDisconnectError(e);
            });
    }

    /**
     * Write data to the serialport.
     * @param {string} message - the message to send.
     * @param {string} encoding - the message encoding type.
     * @return {Promise} - a promise from the remote send request.
     */
    write (message, encoding = null) {
        const params = {message};
        if (encoding) {
            params.encoding = encoding;
        }
        return this.sendRemoteRequest('write', params)
            .catch(e => {
                this.handleDisconnectError(e);
            });
    }

    /**
     * Upload code to the peripheral.
     * @param {string} message - the code to upload.
     * @param {object} config - the configuration of upload process.
     * @param {string} encoding - the message encoding type.
     * @return {Promise} - a promise from the remote send request.
     */
    upload (message, config, encoding = null) {
        const params = {message, config};
        if (encoding) {
            params.encoding = encoding;
        }
        return this.sendRemoteRequest('upload', params)
            .catch(e => {
                this.handleDisconnectError(e);
            });
    }

    /**
     * Upload realtime firmware to the peripheral.
     * @param {object} config - the configuration of upload process, including the
     * `firmware` descriptor of the images to flash.
     * @return {Promise} - a promise from the remote send request.
     */
    uploadFirmware (config) {
        return this.sendRemoteRequest('uploadFirmware', config)
            .catch(e => {
                this.handleDisconnectError(e);
            });
    }

    /**
     * Abort the uploading process.
     * @return {Promise} - a promise from the remote send request.
     */
    abortUpload () {
        return this.sendRemoteRequest('abortUpload')
            .catch(e => {
                this.handleDisconnectError(e);
            });
    }

    // ---- SpotPear file manager and asset store (goals 5 and 6) ----
    // Each request resolves with the socket's result or rejects with its error; a lost link is still
    // reported through `handleDisconnectError` by the socket's close handler.

    /**
     * List a directory on the board.
     * @param {string} path - the directory.
     * @return {Promise<Array<{name: string, size: number, isDir: boolean}>>} its entries.
     */
    fsList (path = '/') {
        return this.sendRemoteRequest('fsList', {path});
    }

    /**
     * SpotPear: run `spotpear_board.probe(request)` on the board (the live peripheral probe).
     * @param {object} request - what to scan (`{i2c: [...], onewire: [...]}`).
     * @return {Promise<object>} the probe result.
     */
    probe (request) {
        return this.sendRemoteRequest('probe', {request});
    }

    /**
     * @param {string} path - a file or directory.
     * @return {Promise<{size: number, isDir: boolean, mtime: number}>} its stat.
     */
    fsStat (path) {
        return this.sendRemoteRequest('fsStat', {path});
    }

    /**
     * @param {string} path - the file to read.
     * @return {Promise<{path: string, bytes: number, data: string}>} its contents, base64.
     */
    fsRead (path) {
        return this.sendRemoteRequest('fsRead', {path});
    }

    /**
     * @param {string} path - the file to write.
     * @param {string} data - its contents, base64.
     * @return {Promise<{path: string, bytes: number}>} the bytes written.
     */
    fsWrite (path, data) {
        return this.sendRemoteRequest('fsWrite', {path, data});
    }

    /**
     * @param {string} path - a file or empty directory.
     * @return {Promise} resolved once removed.
     */
    fsRemove (path) {
        return this.sendRemoteRequest('fsRemove', {path});
    }

    /**
     * @param {string} path - the directory to create.
     * @return {Promise} resolved once created.
     */
    fsMkdir (path) {
        return this.sendRemoteRequest('fsMkdir', {path});
    }

    /**
     * @param {string} from - current path.
     * @param {string} to - new path.
     * @return {Promise} resolved once renamed.
     */
    fsRename (from, to) {
        return this.sendRemoteRequest('fsRename', {from, to});
    }

    /**
     * @param {string} path - a path on the filesystem to measure.
     * @return {Promise<{total: number, free: number}>} its size.
     */
    fsStatvfs (path = '/') {
        return this.sendRemoteRequest('fsStatvfs', {path});
    }

    /**
     * @return {Promise<{root: string, assets: Array<object>}>} the asset store index.
     */
    assetList () {
        return this.sendRemoteRequest('assetList');
    }

    /**
     * @param {object} entry - `{name, kind, format, width, height, source}`.
     * @param {string} data - the converted file, base64.
     * @return {Promise<object>} the stored index entry.
     */
    assetPut (entry, data) {
        return this.sendRemoteRequest('assetPut', {entry, data});
    }

    /**
     * @param {string} name - the asset to remove.
     * @return {Promise} resolved once removed.
     */
    assetRemove (name) {
        return this.sendRemoteRequest('assetRemove', {name});
    }

    /**
     * Remove `main.py` and every asset, then restart the board.
     * @return {Promise<{program: boolean, assets: number}>} what was removed.
     */
    factoryReset () {
        return this.sendRemoteRequest('factoryReset');
    }

    /**
     * @return {Promise<{path: string, text: ?string}>} the program on the board, null when there is none.
     */
    readMainPy () {
        return this.sendRemoteRequest('readMainPy');
    }

    /**
     * Handle a received call from the socket.
     * @param {string} method - a received method label.
     * @param {object} params - a received list of parameters.
     * @return {object} - optional return value.
     */
    didReceiveCall (method, params) {
        switch (method) {
        case 'didDiscoverPeripheral':
            this._availablePeripherals[params.peripheralId] = params;
            this._runtime.emit(
                this._runtime.constructor.PERIPHERAL_LIST_UPDATE,
                this._availablePeripherals
            );
            if (this._discoverTimeoutID) {
                window.clearTimeout(this._discoverTimeoutID);
            }
            break;
        case 'connectError':
            this._runtime.emit(this._runtime.constructor.PERIPHERAL_REQUEST_ERROR, {
                message: params.message
            });
            break;
        case 'peripheralUnplug':
            this.handleDisconnectError();
            break;
        case 'onMessage':
            if (this._onMessage) {
                this._onMessage(params.message);
            }
            break;
        case 'onProtocol': // OpenBlock / SpotPear: raw REPL traffic for the console's "show protocol" view (TODO 45)
            this._runtime.emit(this._runtime.constructor.PERIPHERAL_RECIVE_PROTOCOL_DATA,
                Buffer.from(params.message, 'base64'));
            break;
        case 'uploadStdout':
            this._runtime.emit(
                this._runtime.constructor.PERIPHERAL_UPLOAD_STDOUT, {
                    message: params.message
                });
            break;
        case 'uploadStage': // OpenBlock / SpotPear: the upload dialog's stages (docs/design-connect-flow.md 28)
            this._runtime.emit(this._runtime.constructor.PERIPHERAL_UPLOAD_STAGE, params);
            break;
        case 'uploadBytes': // OpenBlock / SpotPear: the upload dialog's bar (docs/design-connect-flow.md 29)
            this._runtime.emit(this._runtime.constructor.PERIPHERAL_UPLOAD_BYTES, params);
            break;
        case 'setUploadAbortEnabled':
            this._runtime.emit(
                this._runtime.constructor.PERIPHERAL_SET_UPLOAD_ABORT_ENABLED, params);
            break;
        case 'uploadError':
            this._runtime.emit(
                this._runtime.constructor.PERIPHERAL_UPLOAD_ERROR, {
                    message: params.message,
                    kind: params.kind, // OpenBlock / SpotPear: download / integrity / other (the flash fallback)
                    url: params.url
                });
            break;
        case 'uploadWarning': // OpenBlock / SpotPear: a pack driver that could not be compiled went as Python
            this._runtime.emit(this._runtime.constructor.PERIPHERAL_UPLOAD_WARNING, params);
            break;
        case 'uploadSuccess':
            this._runtime.emit(
                this._runtime.constructor.PERIPHERAL_UPLOAD_SUCCESS, params ? params.aborted : false);
            break;
        case 'firmwareUpdateRequired':
            this._runtime.requestFirmwareUpdate(Object.assign({deviceId: this._deviceId}, params));
            break;
        case 'boardCompatibility': // OpenBlock / SpotPear: connect policy (docs section 3)
            this._runtime.reportBoardCompatibility(Object.assign({deviceId: this._deviceId}, params));
            break;
        case 'fsProgress':
            // SpotPear file manager: `{op, path, done, total}` for a running write or asset put.
            this._runtime.emit('PERIPHERAL_FS_PROGRESS', Object.assign({deviceId: this._deviceId}, params));
            break;
        case 'ping':
            return 42;
        }
    }

    /**
     * Handle an error resulting from losing connection to a peripheral.
     *
     * This could be due to:
     * - the cable being unplugged
     * - the device being powered down
     *
     * Disconnect the socket, and if the extension using this socket has a
     * reset callback, call it. Finally, emit an error to the runtime.
     */
    handleDisconnectError (/* e */) {
        if (!this._connected) return;

        this.disconnect();

        if (this._resetCallback) {
            this._resetCallback();
        }

        this._runtime.emit(this._runtime.constructor.PERIPHERAL_CONNECTION_LOST_ERROR, {
            message: `Scratch lost connection to`,
            deviceId: this._deviceId
        });
    }

    /**
     * Handle an error resulting from losing connection to a peripheral realtime protocol.
     *
     * This could be due to:
     * - peripheral isn't running the realtime protocol.
     * - peripheral is not running.
     * @param {string} e - error message.
     */
    handleRealtimeDisconnectError (e) {
        this._runtime.emit(this._runtime.constructor.PERIPHERAL_REALTIME_CONNECTION_LOST_ERROR, {
            message: e,
            deviceId: this._deviceId
        });
    }

    handleRealtimeConnectSucess () {
        this._runtime.emit(this._runtime.constructor.PERIPHERAL_REALTIME_CONNECT_SUCCESS, {deviceId: this._deviceId});
    }

    _handleRequestError (e) {
        const message = (e && e.message) ? e.message : `Scratch lost connection to`;
        this._runtime.emit(this._runtime.constructor.PERIPHERAL_REQUEST_ERROR, {
            message,
            deviceId: this._deviceId
        });
    }

    _handleDiscoverTimeout () {
        if (this._discoverTimeoutID) {
            window.clearTimeout(this._discoverTimeoutID);
        }
        this._runtime.emit(this._runtime.constructor.PERIPHERAL_SCAN_TIMEOUT);
    }
}

module.exports = Serialport;
