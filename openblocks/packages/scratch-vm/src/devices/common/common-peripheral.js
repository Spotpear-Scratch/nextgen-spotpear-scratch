const Buffer = require('buffer').Buffer;

const Serialport = require('../../io/serialport');
const Base64Util = require('../../util/base64-util');

/**
 * Manage communication with a common serial peripheral over a link client socket.
 */
class CommonPeripheral {

    /**
     * Construct a common communication object.
     * @param {Runtime} runtime - the runtime
     * @param {string} deviceId - the id of the peripheral
     * @param {string} originalDeviceId - the original id of the peripheral, like xxx_arduinoUno
     * @param {Array.<string>} pnpidList - the pnp id list of the peripheral
     * @param {object} serialConfig - the serial config of the peripheral
     * @param {object} deviceOpt - the device options of the peripheral (passed to upload)
     * @param {?object} firmware - descriptor of the realtime firmware images (see the device's FIRMWARE)
     * @param {?object} link - how a board on stock MicroPython is identified and written to (`toLinkDescriptor`)
     */
    constructor (runtime, deviceId, originalDeviceId, pnpidList, serialConfig, deviceOpt, firmware = null,
        link = null) {
        /**
         * The runtime used to trigger events.
         * @type {Runtime}
         * @private
         */
        this._runtime = runtime;

        this.pnpidList = pnpidList;
        this.serialConfig = serialConfig;
        this.deviceOpt = deviceOpt;
        this.firmware = firmware;
        this.link = link;

        /**
         * The serialport connection socket for reading/writing peripheral data.
         * @type {Serialport}
         * @private
         */
        this._serialport = null;
        this._runtime.registerPeripheralExtension(deviceId, this);
        this._runtime.setRealtimeBaudrate(this.serialConfig.baudRate);

        /**
         * The id of the device this peripheral belongs to.
         */
        this._deviceId = deviceId;

        this._originalDeviceId = originalDeviceId;

        /**
         * The asset store index as last seen (`assetList` / `assetPut` / `assetRemove`), for block menus.
         * @type {Array<object>}
         */
        this.assetIndex = [];

        this.reset = this.reset.bind(this);
        this._onConnect = this._onConnect.bind(this);
        this._onMessage = this._onMessage.bind(this);
    }

    // ---- SpotPear file manager and asset store (goals 5 and 6) ----

    /**
     * The serial socket, when connected.
     * @returns {Promise<Serialport>} the socket, or a rejection when the board is not connected.
     * @private
     */
    _connectedSerialport () {
        if (!this._serialport || !this.isConnected()) {
            return Promise.reject(new Error('The board is not connected'));
        }
        return Promise.resolve(this._serialport);
    }

    /**
     * @param {string} path - the directory.
     * @returns {Promise<Array<{name: string, size: number, isDir: boolean}>>} its entries.
     */
    fsList (path = '/') {
        return this._connectedSerialport().then(port => port.fsList(path));
    }

    /**
     * SpotPear: the live peripheral probe (`spotpear_board.probe(request)`).
     * @param {object} request - what to scan.
     * @returns {Promise<object>} the probe result.
     */
    probe (request) {
        return this._connectedSerialport().then(port => port.probe(request));
    }

    /**
     * @param {string} path - a file or directory.
     * @returns {Promise<{size: number, isDir: boolean, mtime: number}>} its stat.
     */
    fsStat (path) {
        return this._connectedSerialport().then(port => port.fsStat(path));
    }

    /**
     * @param {string} path - the file to read.
     * @returns {Promise<{path: string, bytes: number, data: string}>} its contents, base64.
     */
    fsRead (path) {
        return this._connectedSerialport().then(port => port.fsRead(path));
    }

    /**
     * @param {string} path - the file to write.
     * @param {string} data - its contents, base64.
     * @returns {Promise<{path: string, bytes: number}>} the bytes written.
     */
    fsWrite (path, data) {
        return this._connectedSerialport().then(port => port.fsWrite(path, data));
    }

    /**
     * @param {string} path - a file or empty directory.
     * @returns {Promise} resolved once removed.
     */
    fsRemove (path) {
        return this._connectedSerialport().then(port => port.fsRemove(path));
    }

    /**
     * @param {string} path - the directory to create.
     * @returns {Promise} resolved once created.
     */
    fsMkdir (path) {
        return this._connectedSerialport().then(port => port.fsMkdir(path));
    }

    /**
     * @param {string} from - current path.
     * @param {string} to - new path.
     * @returns {Promise} resolved once renamed.
     */
    fsRename (from, to) {
        return this._connectedSerialport().then(port => port.fsRename(from, to));
    }

    /**
     * @param {string} path - a path on the filesystem to measure.
     * @returns {Promise<{total: number, free: number}>} its size.
     */
    fsStatvfs (path = '/') {
        return this._connectedSerialport().then(port => port.fsStatvfs(path));
    }

    /**
     * @returns {Promise<{root: string, assets: Array<object>}>} the asset store index (also cached in
     * `assetIndex` for the block menus).
     */
    assetList () {
        return this._connectedSerialport()
            .then(port => port.assetList())
            .then(result => this._setAssetIndex(result.assets, result));
    }

    /**
     * @param {object} entry - `{name, kind, format, width, height, source}`.
     * @param {string} data - the converted file, base64.
     * @returns {Promise<object>} the stored index entry.
     */
    assetPut (entry, data) {
        return this._connectedSerialport()
            .then(port => port.assetPut(entry, data))
            .then(stored => {
                const others = this.assetIndex.filter(asset => asset.name !== stored.name);
                this._setAssetIndex(others.concat([stored]));
                return stored;
            });
    }

    /**
     * @param {string} name - the asset to remove.
     * @returns {Promise} resolved once removed.
     */
    assetRemove (name) {
        return this._connectedSerialport()
            .then(port => port.assetRemove(name))
            .then(result => {
                this._setAssetIndex(this.assetIndex.filter(asset => asset.name !== name));
                return result;
            });
    }

    /**
     * Remove `main.py` and every asset, then restart the board.
     * @returns {Promise<{program: boolean, assets: number}>} what was removed.
     */
    factoryReset () {
        return this._connectedSerialport()
            .then(port => port.factoryReset())
            .then(result => {
                this._setAssetIndex([]);
                return result;
            });
    }

    /**
     * @returns {Promise<{path: string, text: ?string}>} the program on the board, null when there is none.
     */
    readMainPy () {
        return this._connectedSerialport().then(port => port.readMainPy());
    }

    /**
     * Remember the asset index and tell the GUI.
     * @param {Array<object>} assets - the index entries.
     * @param {*} [result] - what to return.
     * @returns {*} `result`, or the entries.
     * @private
     */
    _setAssetIndex (assets, result) {
        this.assetIndex = assets.slice();
        this._runtime.emit('PERIPHERAL_ASSETS_UPDATE', {deviceId: this._deviceId, assets: this.assetIndex});
        return typeof result === 'undefined' ? this.assetIndex : result;
    }

    /**
     * Called by the runtime when user wants to upload code to a peripheral.
     * @param {string} code - the code want to upload.
     */
    upload (code) {
        if (!this._serialport) return;
        const base64Str = Buffer.from(code).toString('base64');
        this._serialport.upload(base64Str, this.deviceOpt, 'base64');
    }

    /**
     * Called by the runtime when user wants to upload realtime firmware to a peripheral.
     * Reuses the serial session opened by `scan` when there is one, so the user is not asked
     * to pick the port a second time.
     * @param {?Object.<string, Uint8Array>} [files] - firmware images the user chose (file name -> bytes).
     * @param {?object} [firmware] - the descriptor (`toFirmwareDescriptor`) of another firmware of the board's
     * manifest to flash instead of its own (an entry of `firmware.alternatives`: the SpotPear micro:bit firmware)
     */
    uploadFirmware (files = null, firmware = null) {
        if (!this._serialport) {
            this.scan();
        }
        this._serialport.uploadFirmware(Object.assign({}, this.deviceOpt, {
            firmware: firmware || this.firmware,
            files
        }));
    }

    /**
     * Called by the runtime when user wants to abort the uploading process.
     */
    abortUpload () {
        if (!this._serialport) return;
        this._serialport.abortUpload();
    }

    /**
     * Called by the runtime when user wants to scan for a peripheral.
     * @param {Array.<string>} pnpidList - the array of pnp id list
     * @param {bool} listAll - whether to list all connectable devices
     * @param {object} [options] - `{reusePort}`: open the port the last session used (connect flow decision 21);
     * `{transport}`: `serial`, `usb` or `ble`, as the person chose in the connect dialog
     */
    scan (pnpidList, listAll, options) {
        if (this._serialport) {
            this._serialport.disconnect();
        }
        this._serialport = new Serialport(this._runtime, this._originalDeviceId, {
            filters: {
                pnpid: listAll ? ['*'] : (pnpidList ? pnpidList : this.pnpidList)
            },
            firmware: this.firmware,
            link: this.link,
            reusePort: Boolean(options && options.reusePort),
            transport: (options && options.transport) || null
        }, this._onConnect, this.reset);
    }

    /**
     * Called by the runtime when user wants to connect to a certain peripheral.
     * @param {number} id - the id of the peripheral to connect to.
     * @param {?number} baudrate - the baudrate.
     */
    connect (id, baudrate = null) {
        const config = Object.assign({}, this.serialConfig);
        if (baudrate) {
            config.baudRate = baudrate;
        }
        if (this._serialport) {
            this._serialport.connectPeripheral(id, {config: config});
        }
    }

    /**
     * Disconnect from the peripheral.
     */
    disconnect () {
        if (this._serialport) {
            this._serialport.disconnect();
        }

        this.reset();
    }

    /**
     * Reset all the state and timeout/interval ids.
     */
    reset () {
    }

    /**
     * Return true if connected to the peripheral.
     * @returns {boolean} - whether the peripheral is connected.
     */
    isConnected () {
        let connected = false;
        if (this._serialport) {
            connected = this._serialport.isConnected();
        }
        return connected;
    }

    /**
     * Set baudrate of the peripheral serialport.
     * @param {number} baudrate - the baudrate.
     */
    setBaudrate (baudrate) {
        if (!this._serialport) return;
        this._serialport.setBaudrate(baudrate);
    }

    /**
     * Write data to the peripheral serialport.
     * @param {string} data - the data to write.
     */
    write (data) {
        if (!this.isConnected()) return;

        const base64Str = Buffer.from(data).toString('base64');
        this._serialport.write(base64Str, 'base64');
    }

    /**
     * Send a message to the peripheral Serialport socket.
     * @param {Uint8Array} message - the message to write
     */
    send (message) {
        if (!this.isConnected()) return;

        const data = Base64Util.uint8ArrayToBase64(message);
        this._serialport.write(data, 'base64');
    }

    /**
     * Starts reading data from peripheral after serialport has connected to it.
     * @private
     */
    _onConnect () {
        this._serialport.read(this._onMessage);
    }

    /**
     * Process the data from the incoming serialport.
     * @param {object} base64 - the incoming serialport data.
     * @private
     */
    _onMessage (base64) {
        const consoleData = Buffer.from(base64, 'base64');
        this._runtime.emit(this._runtime.constructor.PERIPHERAL_RECIVE_DATA, consoleData);
    }
}

module.exports = CommonPeripheral;
