const dispatch = require('../dispatch/central-dispatch');
const log = require('../util/log');
const maybeFormatMessage = require('../util/maybe-format-message');

const BlockType = require('./block-type');

// These extensions are currently built into the VM repository but should not be loaded at startup.
// TODO: move these out into a separate repository?
// TODO: change extension spec so that library info, including extension ID, can be collected through static methods

const builtinExtensions = {
    // This is an example that isn't loaded with the other core blocks,
    // but serves as a reference for loading core blocks as extensions.
    coreExample: () => require('../blocks/scratch3_core_example'),
    // These are the non-core built-in extensions.
    pen: () => require('../extensions/scratch3_pen'),
    wedo2: () => require('../extensions/scratch3_wedo2'),
    music: () => require('../extensions/scratch3_music'),
    microbit: () => require('../extensions/scratch3_microbit'),
    text2speech: () => require('../extensions/scratch3_text2speech'),
    translate: () => require('../extensions/scratch3_translate'),
    videoSensing: () => require('../extensions/scratch3_video_sensing'),
    ev3: () => require('../extensions/scratch3_ev3'),
    makeymakey: () => require('../extensions/scratch3_makeymakey'),
    boost: () => require('../extensions/scratch3_boost'),
    gdxfor: () => require('../extensions/scratch3_gdx_for'),
    faceSensing: () => require('../extensions/scratch3_face_sensing')
};

// OpenBlock / SpotPear: hardware devices come from board manifests (`runtime.boards`, see devices/board-registry).
// A device reports one getInfo() entry per block category and its class exposes `DEVICE_ID`, plus static
// `LIBRARY_INFO` (device library metadata) and `FIRMWARE`.

/**
 * @typedef {object} ArgumentInfo - Information about an extension block argument
 * @property {ArgumentType} type - the type of value this argument can take
 * @property {*|undefined} default - the default value of this argument (default: blank)
 */

/**
 * @typedef {object} ConvertedBlockInfo - Raw extension block data paired with processed data ready for scratch-blocks
 * @property {ExtensionBlockMetadata} info - the raw block info
 * @property {object} json - the scratch-blocks JSON definition for this block
 * @property {string} xml - the scratch-blocks XML definition for this block
 */

/**
 * @typedef {object} CategoryInfo - Information about a block category
 * @property {string} id - the unique ID of this category
 * @property {string} name - the human-readable name of this category
 * @property {string|undefined} blockIconURI - optional URI for the block icon image
 * @property {string} color1 - the primary color for this category, in '#rrggbb' format
 * @property {string} color2 - the secondary color for this category, in '#rrggbb' format
 * @property {string} color3 - the tertiary color for this category, in '#rrggbb' format
 * @property {Array.<ConvertedBlockInfo>} blocks - the blocks, separators, etc. in this category
 * @property {Array.<object>} menus - the menus provided by this category
 */

/**
 * @typedef {object} PendingExtensionWorker - Information about an extension worker still initializing
 * @property {string} extensionURL - the URL of the extension to be loaded by this worker
 * @property {Function} resolve - function to call on successful worker startup
 * @property {Function} reject - function to call on failed worker startup
 */

class ExtensionManager {
    constructor (runtime) {
        /**
         * The ID number to provide to the next extension worker.
         * @type {int}
         */
        this.nextExtensionWorker = 0;

        /**
         * FIFO queue of extensions which have been requested but not yet loaded in a worker,
         * along with promise resolution functions to call once the worker is ready or failed.
         * @type {Array.<PendingExtensionWorker>}
         */
        this.pendingExtensions = [];

        /**
         * Map of worker ID to workers which have been allocated but have not yet finished initialization.
         * @type {Array.<PendingExtensionWorker>}
         */
        this.pendingWorkers = [];

        /**
         * Map of loaded extension URLs/IDs (equivalent for built-in extensions) to service name.
         * @type {Map.<string,string>}
         * @private
         */
        this._loadedExtensions = new Map();

        /**
         * Map of the loaded device id to its service name. Only one device can be loaded at a time.
         * @type {Map.<string,string>}
         * @private
         */
        this._loadedDevice = new Map();

        /**
         * Keep a reference to the runtime so we can construct internal extension objects.
         * TODO: remove this in favor of extensions accessing the runtime as a service.
         * @type {Runtime}
         */
        this.runtime = runtime;

        dispatch.setService('extensions', this).catch(e => {
            log.error(`ExtensionManager was unable to register extension service: ${JSON.stringify(e)}`);
        });
    }

    /**
     * Check whether an extension is registered or is in the process of loading. This is intended to control loading or
     * adding extensions so it may return `true` before the extension is ready to be used. Use the promise returned by
     * `loadExtensionURL` if you need to wait until the extension is truly ready.
     * @param {string} extensionID - the ID of the extension.
     * @returns {boolean} - true if loaded, false otherwise.
     */
    isExtensionLoaded (extensionID) {
        return this._loadedExtensions.has(extensionID);
    }

    /**
     * Check whether a device is loaded.
     * @param {string} deviceID - the ID of the device.
     * @returns {boolean} - true if loaded, false otherwise.
     */
    isDeviceLoaded (deviceID) {
        return this._loadedDevice.has(deviceID);
    }

    /**
     * Get the list of devices that can be loaded, for the device library.
     * @returns {Promise<Array.<object>>} resolves with one descriptor per built-in device
     * (`deviceId`, `type`, `name`, `pnpidList`, `isLoaded`, ...).
     */
    getDeviceList () {
        const devices = this.runtime.boards.list().map(board => {
            const {deviceId} = board;
            return Object.assign(
                {deviceId, type: deviceId, name: deviceId, hide: false},
                board.DeviceClass.LIBRARY_INFO,
                {isLoaded: this.isDeviceLoaded(deviceId), bundled: board.bundled}
            );
        });
        return Promise.resolve(devices);
    }

    /**
     * Load a built-in device, replacing the current one.
     * @param {object|string} device - the device descriptor `{deviceId, type, pnpidList}` or a bare device id.
     * A missing or `'null'` device id clears the current device.
     * @returns {Promise} resolved once the device is loaded and initialized or rejected on failure
     */
    loadDeviceURL (device) {
        if (typeof device === 'string') {
            device = {deviceId: device};
        }
        if (!device || !device.deviceId || device.deviceId === 'null') {
            this.clearDevice();
            return Promise.resolve();
        }

        const deviceId = device.deviceId;
        const realDeviceId = this.runtime.analysisRealDeviceId(deviceId);
        if (!this.runtime.boards.has(realDeviceId)) {
            return Promise.reject(new Error(`Error while loading device: can not find device ${deviceId}`));
        }
        if (this.isDeviceLoaded(deviceId)) {
            log.warn(`Rejecting attempt to load a device twice with ID ${deviceId}`);
            return Promise.resolve();
        }

        const Device = this.runtime.boards.get(realDeviceId).DeviceClass;
        const libraryInfo = Device.LIBRARY_INFO || {};

        // Disconnect the previous device before switching.
        this.runtime.disconnectPeripheral(this.runtime.getDevice().deviceId);

        // The device must be known to the runtime before registration: category ids are prefixed with its type.
        this.runtime.setDevice({
            deviceId,
            type: device.type || libraryInfo.type || realDeviceId,
            pnpIdList: device.pnpidList || device.pnpIdList || libraryInfo.pnpidList || []
        });
        const deviceInstance = new Device(this.runtime, deviceId);
        const serviceName = this._registerInternalExtension(deviceInstance);
        this._loadedDevice.clear();
        this._loadedDevice.set(deviceId, serviceName);
        return Promise.resolve();
    }

    /**
     * OpenBlock / SpotPear: prepare category metadata for the loaded device the way `getInfo()` results are
     * (category ids prefixed with the device type, blocks and menus sanitised), for categories added later.
     * @param {Array.<object>} categories - raw category metadata
     * @returns {?Array.<object>} the prepared categories, or null when no device is loaded
     */
    prepareDeviceCategories (categories) {
        const {deviceId} = this.runtime.getDevice();
        if (!deviceId || !this._loadedDevice.has(deviceId)) return null;
        const serviceName = this._loadedDevice.get(deviceId);
        return this._prepareExtensionInfo(serviceName, categories, {deviceId});
    }

    /**
     * OpenBlock / SpotPear: the categories of a board that is not the loaded device, prepared and converted for
     * scratch-blocks, so blocks a project kept from that board can be drawn (docs/design-board-switch.md
     * decision 3). Nothing is registered: the blocks stay out of the toolbox and the runtime, and no peripheral
     * is made for the board.
     * @param {string} deviceId - the board's device id
     * @returns {Array.<object>} the categories (`CategoryInfo`), empty for an unknown board
     */
    otherBoardCategories (deviceId) {
        const entry = this.runtime.boards.get(deviceId);
        if (!entry) return [];
        const serviceName = `device_other_${entry.deviceId}`;
        let device = dispatch.services[serviceName];
        if (!device) {
            // The device's methods without its constructor, which would open a peripheral for the board.
            device = Object.create(entry.DeviceClass.prototype);
            device.runtime = this.runtime;
            dispatch.setServiceSync(serviceName, device);
        }
        const categories = device.buildInfo().map(category => this._prepareCategoryInfo(
            serviceName, Object.assign({}, category, {id: `${entry.deviceId}_${category.id}`})));
        return this.runtime.otherBoardCategories(categories);
    }

    /**
     * OpenBlock / SpotPear: the object of the loaded device (its `getInfo()` and menu methods).
     * @returns {?object} the device, or null when none is loaded
     */
    loadedDeviceObject () {
        const {deviceId} = this.runtime.getDevice();
        if (!deviceId || !this._loadedDevice.has(deviceId)) return null;
        return dispatch.services[this._loadedDevice.get(deviceId)] || null;
    }

    /**
     * Unload the current device, if any.
     */
    clearDevice () {
        const {deviceId} = this.runtime.getDevice();
        if (!deviceId) return;

        this.runtime.disconnectPeripheral(deviceId);
        this.runtime.clearDevice();
        this._loadedDevice.clear();
        this.runtime.emit(this.runtime.constructor.DEVICE_EXTENSION_REMOVED, {deviceId});
    }

    /**
     * Device extensions (shield/sensor libraries loaded from an external resource server) are not
     * supported; these methods exist so the GUI can call them safely.
     * @returns {Promise<Array>} resolves with an empty list.
     */
    getDeviceExtensionsList () {
        return Promise.resolve([]);
    }

    /**
     * @returns {boolean} always false, device extensions are not supported.
     */
    isDeviceExtensionLoaded () {
        return false;
    }

    /**
     * @param {string} deviceExtensionId - the ID of the device extension.
     * @returns {Promise} always rejected, device extensions are not supported.
     */
    loadDeviceExtension (deviceExtensionId) {
        return Promise.reject(new Error(`Device extensions are not supported: ${deviceExtensionId}`));
    }

    /**
     * No device extensions can be loaded, so there is nothing to clear.
     */
    clearDeviceExtension () {
    }

    /**
     * Get the extension or device id behind a service name.
     * @param {string} serviceName - the name of the service, `extension_<n>_<id>` or `device_<n>_<id>`.
     * @returns {{extensionId: ?string, deviceId: ?string}} the id, in the matching field.
     */
    getIdFromServiceName (serviceName) {
        const [kind, , id] = serviceName.split('_');
        if (kind === 'device') {
            return {extensionId: null, deviceId: id};
        }
        return {extensionId: id, deviceId: null};
    }

    /**
     * Synchronously load an internal extension (core or non-core) by ID. This call will
     * fail if the provided id is not does not match an internal extension.
     * @param {string} extensionId - the ID of an internal extension
     */
    loadExtensionIdSync (extensionId) {
        if (!Object.prototype.hasOwnProperty.call(builtinExtensions, extensionId)) {
            log.warn(`Could not find extension ${extensionId} in the built in extensions.`);
            return;
        }

        /** @TODO dupe handling for non-builtin extensions. See commit 670e51d33580e8a2e852b3b038bb3afc282f81b9 */
        if (this.isExtensionLoaded(extensionId)) {
            const message = `Rejecting attempt to load a second extension with ID ${extensionId}`;
            log.warn(message);
            return;
        }

        const extension = builtinExtensions[extensionId]();
        const extensionInstance = new extension(this.runtime);
        const serviceName = this._registerInternalExtension(extensionInstance);
        this._loadedExtensions.set(extensionId, serviceName);
    }

    /**
     * Load an extension by URL or internal extension ID
     * @param {string} extensionURL - the URL for the extension to load OR the ID of an internal extension
     * @returns {Promise} resolved once the extension is loaded and initialized or rejected on failure
     */
    loadExtensionURL (extensionURL) {
        if (Object.prototype.hasOwnProperty.call(builtinExtensions, extensionURL)) {
            /** @TODO dupe handling for non-builtin extensions. See commit 670e51d33580e8a2e852b3b038bb3afc282f81b9 */
            if (this.isExtensionLoaded(extensionURL)) {
                const message = `Rejecting attempt to load a second extension with ID ${extensionURL}`;
                log.warn(message);
                return Promise.resolve();
            }

            const extension = builtinExtensions[extensionURL]();
            const extensionInstance = new extension(this.runtime);
            const serviceName = this._registerInternalExtension(extensionInstance);
            this._loadedExtensions.set(extensionURL, serviceName);
            return Promise.resolve();
        }

        return new Promise((resolve, reject) => {
            // If we `require` this at the global level it breaks non-webpack targets, including tests
            const worker = new Worker('./extension-worker.js');

            this.pendingExtensions.push({extensionURL, resolve, reject});
            dispatch.addWorker(worker);
        });
    }

    /**
     * Regenerate blockinfo for any loaded extensions
     * @param {boolean} [deviceOnly] - OpenBlock / SpotPear: only for the loaded device
     * @returns {Promise} resolved once all the extensions have been reinitialized
     */
    refreshBlocks (deviceOnly = false) {
        const allServiceNames = (deviceOnly ? [] : Array.from(this._loadedExtensions.values()))
            .concat(Array.from(this._loadedDevice.values()));
        const allPromises = allServiceNames.map(serviceName =>
            dispatch.call(serviceName, 'getInfo')
                .then(info => {
                    info = this._prepareExtensionInfo(serviceName, info, this.getIdFromServiceName(serviceName));
                    dispatch.call('runtime', '_refreshExtensionPrimitives', info);
                })
                .catch(e => {
                    log.error(`Failed to refresh built-in extension primitives: ${JSON.stringify(e)}`);
                })
        );
        return Promise.all(allPromises);
    }

    allocateWorker () {
        const id = this.nextExtensionWorker++;
        const workerInfo = this.pendingExtensions.shift();
        this.pendingWorkers[id] = workerInfo;
        return [id, workerInfo.extensionURL];
    }

    /**
     * Synchronously collect extension metadata from the specified service and begin the extension registration process.
     * @param {string} serviceName - the name of the service hosting the extension.
     */
    registerExtensionServiceSync (serviceName) {
        const info = dispatch.callSync(serviceName, 'getInfo');
        this._registerExtensionInfo(serviceName, info);
    }

    /**
     * Collect extension metadata from the specified service and begin the extension registration process.
     * @param {string} serviceName - the name of the service hosting the extension.
     */
    registerExtensionService (serviceName) {
        dispatch.call(serviceName, 'getInfo').then(info => {
            this._registerExtensionInfo(serviceName, info);
        });
    }

    /**
     * Called by an extension worker to indicate that the worker has finished initialization.
     * @param {int} id - the worker ID.
     * @param {*?} e - the error encountered during initialization, if any.
     */
    onWorkerInit (id, e) {
        const workerInfo = this.pendingWorkers[id];
        delete this.pendingWorkers[id];
        if (e) {
            workerInfo.reject(e);
        } else {
            workerInfo.resolve(id);
        }
    }

    /**
     * Register an internal (non-Worker) extension object
     * @param {object} extensionObject - the extension object to register
     * @returns {string} The name of the registered extension service
     */
    _registerInternalExtension (extensionObject) {
        const fakeWorkerId = this.nextExtensionWorker++;
        // A device reports one getInfo() entry per category, so it is identified by its DEVICE_ID instead.
        const serviceName = extensionObject.DEVICE_ID ?
            `device_${fakeWorkerId}_${extensionObject.DEVICE_ID}` :
            `extension_${fakeWorkerId}_${extensionObject.getInfo().id}`;
        dispatch.setServiceSync(serviceName, extensionObject);
        dispatch.callSync('extensions', 'registerExtensionServiceSync', serviceName);
        return serviceName;
    }

    /**
     * Sanitize extension info then register its primitives with the VM.
     * @param {string} serviceName - the name of the service hosting the extension
     * @param {ExtensionInfo} extensionInfo - the extension's metadata
     * @private
     */
    _registerExtensionInfo (serviceName, extensionInfo) {
        const id = this.getIdFromServiceName(serviceName);
        extensionInfo = this._prepareExtensionInfo(serviceName, extensionInfo, id);
        dispatch.call('runtime', '_registerExtensionPrimitives', extensionInfo, id).catch(e => {
            log.error(`Failed to register primitives for extension on service ${serviceName}:`, e);
        });
    }

    /**
     * Modify the provided text as necessary to ensure that it may be used as an attribute value in valid XML.
     * @param {string} text - the text to be sanitized
     * @returns {string} - the sanitized text
     * @private
     */
    _sanitizeID (text) {
        return text.toString().replace(/[<"&]/, '_');
    }

    /**
     * Apply minor cleanup and defaults for optional extension fields.
     * TODO: make the ID unique in cases where two copies of the same extension are loaded.
     * @param {string} serviceName - the name of the service hosting this extension block
     * @param {ExtensionInfo|Array.<ExtensionInfo>} extensionInfo - the extension info to be sanitized, or one
     * entry per category for a device
     * @param {?{extensionId: ?string, deviceId: ?string}} id - which extension or device the info belongs to
     * @returns {ExtensionInfo|Array.<ExtensionInfo>} - a new extension info object with cleaned-up values
     * @private
     */
    _prepareExtensionInfo (serviceName, extensionInfo, id) {
        if (id && id.deviceId) {
            // Device category ids are prefixed with the device type so their opcodes become
            // `<type>_<category>_<opcode>`, which is what the code generators expect.
            const deviceType = this.runtime.getDevice().type;
            return extensionInfo.map(category => {
                if (!/^[a-z0-9]+$/i.test(category.id)) {
                    throw new Error('Invalid category id');
                }
                category = Object.assign({}, category, {id: `${deviceType}_${category.id}`});
                return this._prepareCategoryInfo(serviceName, category);
            });
        }
        extensionInfo = Object.assign({}, extensionInfo);
        if (!/^[a-z0-9]+$/i.test(extensionInfo.id)) {
            throw new Error('Invalid extension id');
        }
        return this._prepareCategoryInfo(serviceName, extensionInfo);
    }

    /**
     * Apply defaults to one block category and prepare its blocks and menus.
     * @param {string} serviceName - the name of the service hosting this category's blocks
     * @param {ExtensionInfo} extensionInfo - a copy of the category info, safe to modify
     * @returns {ExtensionInfo} - the same object with cleaned-up values
     * @private
     */
    _prepareCategoryInfo (serviceName, extensionInfo) {
        extensionInfo.name = extensionInfo.name || extensionInfo.id;
        extensionInfo.blocks = extensionInfo.blocks || [];
        extensionInfo.targetTypes = extensionInfo.targetTypes || [];
        extensionInfo.blocks = extensionInfo.blocks.reduce((results, blockInfo) => {
            try {
                let result;
                switch (blockInfo) {
                case '---': // separator
                    result = '---';
                    break;
                default: // an ExtensionBlockMetadata object
                    result = this._prepareBlockInfo(serviceName, blockInfo);
                    break;
                }
                results.push(result);
            } catch (e) {
                // TODO: more meaningful error reporting
                log.error(`Error processing block: ${e.message}, Block:\n${JSON.stringify(blockInfo)}`);
            }
            return results;
        }, []);
        extensionInfo.menus = extensionInfo.menus || {};
        extensionInfo.menus = this._prepareMenuInfo(serviceName, extensionInfo.menus);
        return extensionInfo;
    }

    /**
     * Prepare extension menus. e.g. setup binding for dynamic menu functions.
     * @param {string} serviceName - the name of the service hosting this extension block
     * @param {Array.<MenuInfo>} menus - the menu defined by the extension.
     * @returns {Array.<MenuInfo>} - a menuInfo object with all preprocessing done.
     * @private
     */
    _prepareMenuInfo (serviceName, menus) {
        const menuNames = Object.getOwnPropertyNames(menus);
        for (let i = 0; i < menuNames.length; i++) {
            const menuName = menuNames[i];
            let menuInfo = menus[menuName];

            // If the menu description is in short form (items only) then normalize it to general form: an object with
            // its items listed in an `items` property.
            if (!menuInfo.items) {
                menuInfo = {
                    items: menuInfo
                };
                menus[menuName] = menuInfo;
            }
            // If `items` is a string, it should be the name of a function in the extension object. Calling the
            // function should return an array of items to populate the menu when it is opened.
            if (typeof menuInfo.items === 'string') {
                const menuItemFunctionName = menuInfo.items;
                const serviceObject = dispatch.services[serviceName];
                // Bind the function here so we can pass a simple item generation function to Scratch Blocks later.
                menuInfo.items = this._getExtensionMenuItems.bind(this, serviceObject, menuItemFunctionName);
            }
        }
        return menus;
    }

    /**
     * Fetch the items for a particular extension menu, providing the target ID for context.
     * @param {object} extensionObject - the extension object providing the menu.
     * @param {string} menuItemFunctionName - the name of the menu function to call.
     * @returns {Array} menu items ready for scratch-blocks.
     * @private
     */
    _getExtensionMenuItems (extensionObject, menuItemFunctionName) {
        // Fetch the items appropriate for the target currently being edited. This assumes that menus only
        // collect items when opened by the user while editing a particular target.
        const editingTarget = this.runtime.getEditingTarget() || this.runtime.getTargetForStage();
        const editingTargetID = editingTarget ? editingTarget.id : null;
        const extensionMessageContext = this.runtime.makeMessageContextForTarget(editingTarget);

        // OpenBlock / SpotPear: a board's menus are written in English and said in the app's language here
        // ("none", "Servo 1 (not on the diagram)"); pin and part names have no translation and stay.
        const say = extensionObject === this.loadedDeviceObject() && this.runtime.sayText ?
            this.runtime.sayText : (text => text);

        // TODO: Fix this to use dispatch.call when extensions are running in workers.
        const menuFunc = extensionObject[menuItemFunctionName];
        const menuItems = menuFunc.call(extensionObject, editingTargetID).map(
            item => {
                item = maybeFormatMessage(item, extensionMessageContext);
                switch (typeof item) {
                case 'object':
                    return [
                        say(maybeFormatMessage(item.text, extensionMessageContext)),
                        item.value
                    ];
                case 'string':
                    return [item, item];
                default:
                    return item;
                }
            });

        if (!menuItems || menuItems.length < 1) {
            throw new Error(`Extension menu returned no items: ${menuItemFunctionName}`);
        }
        return menuItems;
    }

    /**
     * Apply defaults for optional block fields.
     * @param {string} serviceName - the name of the service hosting this extension block
     * @param {ExtensionBlockMetadata} blockInfo - the block info from the extension
     * @returns {ExtensionBlockMetadata} - a new block info object which has values for all relevant optional fields.
     * @private
     */
    _prepareBlockInfo (serviceName, blockInfo) {
        blockInfo = Object.assign({}, {
            blockType: BlockType.COMMAND,
            terminal: false,
            blockAllThreads: false,
            arguments: {}
        }, blockInfo);
        blockInfo.opcode = blockInfo.opcode && this._sanitizeID(blockInfo.opcode);
        blockInfo.text = blockInfo.text || blockInfo.opcode;

        switch (blockInfo.blockType) {
        case BlockType.EVENT:
            if (blockInfo.func) {
                log.warn(`Ignoring function "${blockInfo.func}" for event block ${blockInfo.opcode}`);
            }
            break;
        case BlockType.BUTTON:
            if (blockInfo.opcode) {
                log.warn(`Ignoring opcode "${blockInfo.opcode}" for button with text: ${blockInfo.text}`);
            }
            break;
        default: {
            if (!blockInfo.opcode) {
                throw new Error('Missing opcode for block');
            }

            const funcName = blockInfo.func ? this._sanitizeID(blockInfo.func) : blockInfo.opcode;

            const getBlockInfo = blockInfo.isDynamic ?
                args => args && args.mutation && args.mutation.blockInfo :
                () => blockInfo;
            const callBlockFunc = (() => {
                if (dispatch._isRemoteService(serviceName)) {
                    return (args, util, realBlockInfo) =>
                        dispatch.call(serviceName, funcName, args, util, realBlockInfo);
                }

                // avoid promise latency if we can call direct
                const serviceObject = dispatch.services[serviceName];
                if (!serviceObject[funcName]) {
                    if (serviceObject.DEVICE_ID) {
                        // Device blocks are only ever turned into code; they have no realtime implementation.
                        return () => {};
                    }
                    // The function might show up later as a dynamic property of the service object
                    log.warn(`Could not find extension block function called ${funcName}`);
                }
                return (args, util, realBlockInfo) =>
                    serviceObject[funcName](args, util, realBlockInfo);
            })();

            blockInfo.func = (args, util) => {
                const realBlockInfo = getBlockInfo(args);
                // TODO: filter args using the keys of realBlockInfo.arguments? maybe only if sandboxed?
                return callBlockFunc(args, util, realBlockInfo);
            };
            break;
        }
        }

        return blockInfo;
    }
}

module.exports = ExtensionManager;
