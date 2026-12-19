let _TextEncoder;
if (typeof TextEncoder === 'undefined') {
    _TextEncoder = require('text-encoding').TextEncoder;
} else {
    _TextEncoder = TextEncoder;
}
const EventEmitter = require('events');
const JSZip = require('jszip');

const Buffer = require('buffer').Buffer;
const centralDispatch = require('./dispatch/central-dispatch');
const ExtensionManager = require('./extension-support/extension-manager');
const log = require('./util/log');
const MathUtil = require('./util/math-util');
const Runtime = require('./engine/runtime');
const StringUtil = require('./util/string-util');
const formatMessage = require('format-message');

const Variable = require('./engine/variable');
const newBlockIds = require('./util/new-block-ids');

const {loadCostume} = require('./import/load-costume.js');
const {loadSound} = require('./import/load-sound.js');
const {serializeSounds, serializeCostumes} = require('./serialization/serialize-assets');
require('canvas-toBlob');

const RESERVED_NAMES = ['_mouse_', '_stage_', '_edge_', '_myself_', '_random_'];

const CORE_EXTENSIONS = [
    // 'motion',
    // 'looks',
    // 'sound',
    // 'events',
    // 'control',
    // 'sensing',
    // 'operators',
    // 'variables',
    // 'myBlocks'
];

/**
 * Handles connections between blocks, stage, and extensions.
 * @class
 */
class VirtualMachine extends EventEmitter {
    constructor () {
        super();

        /**
         * VM runtime, to store blocks, I/O devices, sprites/targets, etc.
         * @type {!Runtime}
         */
        this.runtime = new Runtime();
        centralDispatch.setService('runtime', this.runtime).catch(e => {
            log.error(`Failed to register runtime service: ${JSON.stringify(e)}`);
        });

        /**
         * The "currently editing"/selected target ID for the VM.
         * Block events from any Blockly workspace are routed to this target.
         * @type {Target}
         */
        this.editingTarget = null;

        /**
         * The currently dragging target, for redirecting IO data.
         * @type {Target}
         */
        this._dragTarget = null;

        // Runtime emits are passed along as VM emits.
        this.runtime.on(Runtime.SCRIPT_GLOW_ON, glowData => {
            this.emit(Runtime.SCRIPT_GLOW_ON, glowData);
        });
        this.runtime.on(Runtime.SCRIPT_GLOW_OFF, glowData => {
            this.emit(Runtime.SCRIPT_GLOW_OFF, glowData);
        });
        this.runtime.on(Runtime.BLOCK_GLOW_ON, glowData => {
            this.emit(Runtime.BLOCK_GLOW_ON, glowData);
        });
        this.runtime.on(Runtime.BLOCK_GLOW_OFF, glowData => {
            this.emit(Runtime.BLOCK_GLOW_OFF, glowData);
        });
        this.runtime.on(Runtime.PROJECT_START, () => {
            this.emit(Runtime.PROJECT_START);
        });
        this.runtime.on(Runtime.PROJECT_RUN_START, () => {
            this.emit(Runtime.PROJECT_RUN_START);
        });
        this.runtime.on(Runtime.PROJECT_RUN_STOP, () => {
            this.emit(Runtime.PROJECT_RUN_STOP);
        });
        this.runtime.on(Runtime.PROJECT_CHANGED, () => {
            this.emit(Runtime.PROJECT_CHANGED);
        });
        this.runtime.on(Runtime.VISUAL_REPORT, visualReport => {
            this.emit(Runtime.VISUAL_REPORT, visualReport);
        });
        this.runtime.on(Runtime.TARGETS_UPDATE, emitProjectChanged => {
            this.emitTargetsUpdate(emitProjectChanged);
        });
        this.runtime.on(Runtime.MONITORS_UPDATE, monitorList => {
            this.emit(Runtime.MONITORS_UPDATE, monitorList);
        });
        this.runtime.on(Runtime.BLOCK_DRAG_UPDATE, areBlocksOverGui => {
            this.emit(Runtime.BLOCK_DRAG_UPDATE, areBlocksOverGui);
        });
        this.runtime.on(Runtime.BLOCK_DRAG_END, (blocks, topBlockId) => {
            this.emit(Runtime.BLOCK_DRAG_END, blocks, topBlockId);
        });
        this.runtime.on(Runtime.EXTENSION_ADDED, categoryInfo => {
            this.emit(Runtime.EXTENSION_ADDED, categoryInfo);
        });
        this.runtime.on(Runtime.EXTENSION_FIELD_ADDED, (fieldName, fieldImplementation) => {
            this.emit(Runtime.EXTENSION_FIELD_ADDED, fieldName, fieldImplementation);
        });
        this.runtime.on(Runtime.BLOCKSINFO_UPDATE, categoryInfo => {
            this.emit(Runtime.BLOCKSINFO_UPDATE, categoryInfo);
        });
        this.runtime.on(Runtime.BLOCKS_NEED_UPDATE, () => {
            this.emitWorkspaceUpdate();
        });
        this.runtime.on(Runtime.TOOLBOX_EXTENSIONS_NEED_UPDATE, () => {
            this.extensionManager.refreshBlocks();
        });
        this.runtime.on(Runtime.PERIPHERAL_LIST_UPDATE, info => {
            this.emit(Runtime.PERIPHERAL_LIST_UPDATE, info);
        });
        this.runtime.on(Runtime.USER_PICKED_PERIPHERAL, info => {
            this.emit(Runtime.USER_PICKED_PERIPHERAL, info);
        });
        this.runtime.on(Runtime.PERIPHERAL_CONNECTED, () =>
            this.emit(Runtime.PERIPHERAL_CONNECTED)
        );
        this.runtime.on(Runtime.PERIPHERAL_REQUEST_ERROR, info =>
            this.emit(Runtime.PERIPHERAL_REQUEST_ERROR, info)
        );
        this.runtime.on(Runtime.PERIPHERAL_DISCONNECTED, () =>
            this.emit(Runtime.PERIPHERAL_DISCONNECTED)
        );
        this.runtime.on(Runtime.PERIPHERAL_CONNECTION_LOST_ERROR, data =>
            this.emit(Runtime.PERIPHERAL_CONNECTION_LOST_ERROR, data)
        );
        this.runtime.on(Runtime.PERIPHERAL_SCAN_TIMEOUT, () =>
            this.emit(Runtime.PERIPHERAL_SCAN_TIMEOUT)
        );
        this.runtime.on(Runtime.MIC_LISTENING, listening => {
            this.emit(Runtime.MIC_LISTENING, listening);
        });
        this.runtime.on(Runtime.EXTENSION_DATA_LOADING, loading => {
            this.emit(Runtime.EXTENSION_DATA_LOADING, loading);
        });
        this.runtime.on(Runtime.RUNTIME_STARTED, () => {
            this.emit(Runtime.RUNTIME_STARTED);
        });
        this.runtime.on(Runtime.HAS_CLOUD_DATA_UPDATE, hasCloudData => {
            this.emit(Runtime.HAS_CLOUD_DATA_UPDATE, hasCloudData);
        });
        // Hardware device events
        this.runtime.on(Runtime.PROGRAM_MODE_UPDATE, data => {
            this.emit(Runtime.PROGRAM_MODE_UPDATE, data);
        });
        this.runtime.on(Runtime.TOOLBOX_UPLOAD_FINISH, () => {
            this.emit(Runtime.TOOLBOX_UPLOAD_FINISH);
        });
        this.runtime.on(Runtime.CODE_NEED_UPDATE, () => {
            this.emit(Runtime.CODE_NEED_UPDATE);
        });
        this.runtime.on(Runtime.DEVICE_EXTENSION_ADDED, deviceInfo => {
            this.emit(Runtime.DEVICE_EXTENSION_ADDED, deviceInfo);
        });
        this.runtime.on(Runtime.DEVICE_EXTENSION_REMOVED, deviceInfo => {
            this.emit(Runtime.DEVICE_EXTENSION_REMOVED, deviceInfo);
        });
        this.runtime.on(Runtime.PACK_ADDED, entry => {
            this.emit(Runtime.PACK_ADDED, entry);
        });
        this.runtime.on(Runtime.PACK_REMOVED, entry => {
            this.emit(Runtime.PACK_REMOVED, entry);
        });
        this.runtime.on(Runtime.BOARD_COMPATIBILITY, info => {
            this._followConnectedVariant(info);
            this.emit(Runtime.BOARD_COMPATIBILITY, info);
        });
        this.runtime.on(Runtime.CAPABILITY_UPDATE, report => this.emit(Runtime.CAPABILITY_UPDATE, report));
        this.runtime.on(Runtime.CAPABILITY_CHECKING, info => this.emit(Runtime.CAPABILITY_CHECKING, info));
        this.runtime.on(Runtime.WIRING_LOADED, diagram => this.emit(Runtime.WIRING_LOADED, diagram));
        this.runtime.on(Runtime.WIRING_CHANGED, diagram => {
            this._followWiring();
            this.emit(Runtime.WIRING_CHANGED, diagram);
        });
        this.runtime.on(Runtime.REQUIRES_FIRMWARE_UPDATE, info =>
            this.emit(Runtime.REQUIRES_FIRMWARE_UPDATE, info)
        );
        this.runtime.on(Runtime.PERIPHERAL_REALTIME_CONNECTION_LOST_ERROR, data =>
            this.emit(Runtime.PERIPHERAL_REALTIME_CONNECTION_LOST_ERROR, data)
        );
        this.runtime.on(Runtime.PERIPHERAL_REALTIME_CONNECT_SUCCESS, data =>
            this.emit(Runtime.PERIPHERAL_REALTIME_CONNECT_SUCCESS, data)
        );
        this.runtime.on(Runtime.PERIPHERAL_RECIVE_DATA, data =>
            this.emit(Runtime.PERIPHERAL_RECIVE_DATA, data)
        );
        this.runtime.on(Runtime.PERIPHERAL_RECIVE_PROTOCOL_DATA, data => // OpenBlock / SpotPear (TODO 45)
            this.emit(Runtime.PERIPHERAL_RECIVE_PROTOCOL_DATA, data));
        this.runtime.on(Runtime.PERIPHERAL_UPLOAD_STDOUT, info =>
            this.emit(Runtime.PERIPHERAL_UPLOAD_STDOUT, info)
        );
        // OpenBlock / SpotPear: the upload dialog's stages and bar (docs/design-connect-flow.md 28-29)
        this.runtime.on(Runtime.PERIPHERAL_UPLOAD_STAGE, info => this.emit(Runtime.PERIPHERAL_UPLOAD_STAGE, info));
        this.runtime.on(Runtime.PERIPHERAL_UPLOAD_BYTES, info => this.emit(Runtime.PERIPHERAL_UPLOAD_BYTES, info));
        this.runtime.on(Runtime.PERIPHERAL_SET_UPLOAD_ABORT_ENABLED, enabled =>
            this.emit(Runtime.PERIPHERAL_SET_UPLOAD_ABORT_ENABLED, enabled)
        );
        this.runtime.on(Runtime.PERIPHERAL_UPLOAD_ERROR, info =>
            this.emit(Runtime.PERIPHERAL_UPLOAD_ERROR, info)
        );
        this.runtime.on(Runtime.PERIPHERAL_UPLOAD_SUCCESS, aborted =>
            this.emit(Runtime.PERIPHERAL_UPLOAD_SUCCESS, aborted)
        );
        // OpenBlock / SpotPear: what the upload dialog shows until it is closed (a driver sent as Python, a board
        // setting not stored)
        this.runtime.on(Runtime.PERIPHERAL_UPLOAD_WARNING, info => this.emit(Runtime.PERIPHERAL_UPLOAD_WARNING, info));

        this.extensionManager = new ExtensionManager(this.runtime);

        // Load core extensions
        for (const id of CORE_EXTENSIONS) {
            this.extensionManager.loadExtensionIdSync(id);
        }

        this.blockListener = this.blockListener.bind(this);
        this.flyoutBlockListener = this.flyoutBlockListener.bind(this);
        this.monitorBlockListener = this.monitorBlockListener.bind(this);
        this.variableListener = this.variableListener.bind(this);
    }

    /**
     * Start running the VM - do this before anything else.
     */
    start () {
        this.runtime.start();
    }

    /**
     * Quit the VM, clearing any handles which might keep the process alive.
     * Do not use the runtime after calling this method. This method is meant for test shutdown.
     */
    quit () {
        this.runtime.quit();
    }

    /**
     * "Green flag" handler - start all threads starting with a green flag.
     */
    greenFlag () {
        this.runtime.greenFlag();
    }

    /**
     * Set whether the VM is in "turbo mode."
     * When true, loops don't yield to redraw.
     * @param {boolean} turboModeOn Whether turbo mode should be set.
     */
    setTurboMode (turboModeOn) {
        this.runtime.turboMode = !!turboModeOn;
        if (this.runtime.turboMode) {
            this.emit(Runtime.TURBO_MODE_ON);
        } else {
            this.emit(Runtime.TURBO_MODE_OFF);
        }
    }

    /**
     * Set whether the VM is in 2.0 "compatibility mode."
     * When true, ticks go at 2.0 speed (30 TPS).
     * @param {boolean} compatibilityModeOn Whether compatibility mode is set.
     */
    setCompatibilityMode (compatibilityModeOn) {
        this.runtime.setCompatibilityMode(!!compatibilityModeOn);
    }

    /**
     * Stop all threads and running activities.
     */
    stopAll () {
        this.runtime.stopAll();
    }

    /**
     * Clear out current running project data.
     */
    clear () {
        this.runtime.dispose();
        this.editingTarget = null;
        this.emitTargetsUpdate(false /* Don't emit project change */);
        this.extensionManager.clearDevice();
    }

    /**
     * Get data for playground. Data comes back in an emitted event.
     */
    getPlaygroundData () {
        const instance = this;
        // Only send back thread data for the current editingTarget.
        const threadData = this.runtime.threads.filter(thread => thread.target === instance.editingTarget);
        // Remove the target key, since it's a circular reference.
        const filteredThreadData = JSON.stringify(threadData, (key, value) => {
            if (key === 'target' || key === 'blockContainer') return;
            return value;
        }, 2);
        this.emit('playgroundData', {
            blocks: this.editingTarget.blocks,
            threads: filteredThreadData
        });
    }

    /**
     * Post I/O data to the virtual devices.
     * @param {?string} device Name of virtual I/O device.
     * @param {object} data Any data object to post to the I/O device.
     */
    postIOData (device, data) {
        if (this.runtime.ioDevices[device]) {
            this.runtime.ioDevices[device].postData(data);
        }
    }

    setVideoProvider (videoProvider) {
        this.runtime.ioDevices.video.setProvider(videoProvider);
    }

    setCloudProvider (cloudProvider) {
        this.runtime.ioDevices.cloud.setProvider(cloudProvider);
    }

    /**
     * Tell the specified extension to scan for a peripheral.
     * @param {string} extensionId - the id of the extension or device.
     * @param {boolean} [listAll] - whether to list every connectable port rather than only known devices.
     * @param {object} [options] - OpenBlock / SpotPear: `{reusePort}`, reuse the last port (connect flow decision 21);
     * `{transport}`, how the person chose to connect (`serial`, `usb`, `ble`).
     */
    scanForPeripheral (extensionId, listAll, options) {
        this.runtime.scanForPeripheral(extensionId, listAll, options); // OpenBlock / SpotPear: options
    }

    /**
     * Connect to the extension's specified peripheral.
     * @param {string} extensionId - the id of the extension or device.
     * @param {number} peripheralId - the id of the peripheral.
     * @param {number} [baudrate] - the serial baudrate to use, for devices.
     */
    connectPeripheral (extensionId, peripheralId, baudrate) {
        this.runtime.connectPeripheral(extensionId, peripheralId, baudrate);
    }

    /**
     * Set the serial baudrate of the device's connected peripheral.
     * @param {string} extensionId - the id of the device.
     * @param {number} baudrate - the baudrate.
     */
    setPeripheralBaudrate (extensionId, baudrate) {
        this.runtime.setPeripheralBaudrate(extensionId, baudrate);
    }

    /**
     * Write data to the device's connected peripheral.
     * @param {string} extensionId - the id of the device.
     * @param {string} data - the data to write.
     */
    writeToPeripheral (extensionId, data) {
        this.runtime.writeToPeripheral(extensionId, data);
    }

    /**
     * Upload code to the device's connected peripheral.
     * @param {string} extensionId - the id of the device.
     * @param {string} code - the code to upload.
     */
    uploadToPeripheral (extensionId, code) {
        this.runtime.uploadToPeripheral(extensionId, code);
    }

    /**
     * Abort the upload to the device's connected peripheral.
     * @param {string} extensionId - the id of the device.
     */
    abortUploadToPeripheral (extensionId) {
        this.runtime.abortUploadToPeripheral(extensionId);
    }

    /**
     * Upload the realtime firmware to the device's connected peripheral.
     * @param {string} extensionId - the id of the device.
     * @param {?object} [files] - images the user chose (file name -> bytes); OpenBlock / SpotPear flash fallback
     * @param {?object} [firmware] - another firmware of the board's manifest to install (OpenBlock / SpotPear: an
     * entry of `firmware.alternatives`, the SpotPear micro:bit firmware), instead of its own
     */
    uploadFirmwareToPeripheral (extensionId, files = null, firmware = null) {
        this.runtime.uploadFirmwareToPeripheral(extensionId, files, firmware);
    }

    /**
     * Disconnect from the extension's connected peripheral.
     * @param {string} extensionId - the id of the extension.
     */
    disconnectPeripheral (extensionId) {
        this.runtime.disconnectPeripheral(extensionId);
    }

    /**
     * Returns whether the extension has a currently connected peripheral.
     * @param {string} extensionId - the id of the extension.
     * @returns {boolean} - whether the extension has a connected peripheral.
     */
    getPeripheralIsConnected (extensionId) {
        return this.runtime.getPeripheralIsConnected(extensionId);
    }

    /**
     * Load a Scratch project from a .sb, .sb2, .sb3 or json string.
     * @param {string | object} input A json string, object, or ArrayBuffer representing the project to load.
     * @returns {!Promise} Promise that resolves after targets are installed.
     */
    loadProject (input) {
        if (typeof input === 'object' && !(input instanceof ArrayBuffer) &&
          !ArrayBuffer.isView(input)) {
            // If the input is an object and not any ArrayBuffer
            // or an ArrayBuffer view (this includes all typed arrays and DataViews)
            // turn the object into a JSON string, because we suspect
            // this is a project.json as an object
            // validate expects a string or buffer as input
            // TODO not sure if we need to check that it also isn't a data view
            input = JSON.stringify(input);
        }

        const validationPromise = new Promise((resolve, reject) => {
            const validate = require('scratch-parser');
            // The second argument of false below indicates to the validator that the
            // input should be parsed/validated as an entire project (and not a single sprite)
            validate(input, false, (error, res) => {
                if (error) return reject(error);
                resolve(res);
            });
        })
            .catch(error => {
                const {SB1File, ValidationError} = require('scratch-sb1-converter');

                try {
                    const sb1 = new SB1File(input);
                    const json = sb1.json;
                    json.projectVersion = 2;
                    return Promise.resolve([json, sb1.zip]);
                } catch (sb1Error) {
                    if (sb1Error instanceof ValidationError) {
                        // The input does not validate as a Scratch 1 file.
                    } else {
                        // The project appears to be a Scratch 1 file but it
                        // could not be successfully translated into a Scratch 2
                        // project.
                        return Promise.reject(sb1Error);
                    }
                }
                // Throw original error since the input does not appear to be
                // an SB1File.
                return Promise.reject(error);
            });

        return validationPromise
            // OpenBlock / SpotPear: older saved projects are upgraded version by version first
            .then(validatedInput => this.deserializeProject(this.upgradeProject(validatedInput[0]), validatedInput[1]))
            .then(() => this.runtime.handleProjectLoaded())
            .then(() => this.reportNewerProject())
            .catch(error => {
                // Intentionally rejecting here (want errors to be handled by caller)
                if (Object.prototype.hasOwnProperty.call(error, 'validationError')) {
                    return Promise.reject(JSON.stringify(error));
                }
                return Promise.reject(error);
            });
    }

    /**
     * OpenBlock / SpotPear: upgrade a validated Scratch 3 project to the latest editor format and blocks version
     * of its board (docs/design-project-upgrades.md). The engine's report stays in `lastProjectUpgrade`.
     * @param {object} projectJSON - the validated project (left unchanged)
     * @returns {object} the project to deserialize
     */
    upgradeProject (projectJSON) {
        this.lastProjectUpgrade = null;
        if (!projectJSON || projectJSON.projectVersion !== 3) return projectJSON;
        const {upgradeProjectJSON} = require('./devices/project-upgrades');
        const {project, report} = upgradeProjectJSON(this.runtime, projectJSON);
        this.lastProjectUpgrade = report;
        return project;
    }

    /**
     * OpenBlock / SpotPear: a project saved by a newer editor, or for a newer block set of its board, was loaded
     * as it is; tell the GUI (`PROJECT_NEWER_THAN_EDITOR`, with the engine's report) so it can warn.
     */
    reportNewerProject () {
        const report = this.lastProjectUpgrade;
        if (report && report.newer) this.emit('PROJECT_NEWER_THAN_EDITOR', report);
    }

    /**
     * Load a project from the Scratch web site, by ID.
     * @param {string} id - the ID of the project to download, as a string.
     */
    downloadProjectId (id) {
        const storage = this.runtime.storage;
        if (!storage) {
            log.error('No storage module present; cannot load project: ', id);
            return;
        }
        const vm = this;
        const promise = storage.load(storage.AssetType.Project, id);
        promise.then(projectAsset => {
            if (!projectAsset) {
                log.error(`Failed to fetch project with id: ${id}`);
                return null;
            }
            return vm.loadProject(projectAsset.data);
        });
    }

    /**
     * @returns {string} Project in a Scratch 3.0 JSON representation.
     */
    saveProjectSb3 () {
        const soundDescs = serializeSounds(this.runtime);
        const costumeDescs = serializeCostumes(this.runtime);
        const projectJson = this.toJSON();

        // TODO want to eventually move zip creation out of here, and perhaps
        // into scratch-storage
        const zip = new JSZip();

        // Put everything in a zip file
        zip.file('project.json', projectJson);
        this._addFileDescsToZip(soundDescs.concat(costumeDescs), zip);

        return zip.generateAsync({
            type: 'blob',
            mimeType: 'application/x.scratch.sb3',
            compression: 'DEFLATE',
            compressionOptions: {
                level: 6 // Tradeoff between best speed (1) and best compression (9)
            }
        });
    }

    /*
     * @type {Array<object>} Array of all costumes and sounds currently in the runtime
     */
    get assets () {
        return this.runtime.targets.reduce((acc, target) => (
            acc
                .concat(target.sprite.sounds.map(sound => sound.asset))
                .concat(target.sprite.costumes.map(costume => costume.asset))
        ), []);
    }

    _addFileDescsToZip (fileDescs, zip) {
        for (let i = 0; i < fileDescs.length; i++) {
            const currFileDesc = fileDescs[i];
            zip.file(currFileDesc.fileName, currFileDesc.fileContent);
        }
    }

    /**
     * Exports a sprite in the sprite3 format.
     * @param {string} targetId ID of the target to export
     * @param {string=} optZipType Optional type that the resulting
     * zip should be outputted in. Options are: base64, binarystring,
     * array, uint8array, arraybuffer, blob, or nodebuffer. Defaults to
     * blob if argument not provided.
     * See https://stuk.github.io/jszip/documentation/api_jszip/generate_async.html#type-option
     * for more information about these options.
     * @returns {object} A generated zip of the sprite and its assets in the format
     * specified by optZipType or blob by default.
     */
    exportSprite (targetId, optZipType) {
        const soundDescs = serializeSounds(this.runtime, targetId);
        const costumeDescs = serializeCostumes(this.runtime, targetId);
        const spriteJson = this.toJSON(targetId);

        const zip = new JSZip();
        zip.file('sprite.json', spriteJson);
        this._addFileDescsToZip(soundDescs.concat(costumeDescs), zip);

        return zip.generateAsync({
            type: typeof optZipType === 'string' ? optZipType : 'blob',
            mimeType: 'application/x.scratch.sprite3',
            compression: 'DEFLATE',
            compressionOptions: {
                level: 6
            }
        });
    }

    /**
     * Export project or sprite as a Scratch 3.0 JSON representation.
     * @param {string=} optTargetId - Optional id of a sprite to serialize
     * @returns {string} Serialized state of the runtime.
     */
    toJSON (optTargetId) {
        const sb3 = require('./serialization/sb3');
        return StringUtil.stringify(sb3.serialize(this.runtime, optTargetId));
    }

    // TODO do we still need this function? Keeping it here so as not to introduce
    // a breaking change.
    /**
     * Load a project from a Scratch JSON representation.
     * @param {string} json JSON string representing a project.
     * @returns {Promise} Promise that resolves after the project has loaded
     */
    fromJSON (json) {
        log.warning('fromJSON is now just a wrapper around loadProject, please use that function instead.');
        return this.loadProject(json);
    }

    /**
     * Load a project from a Scratch JSON representation.
     * @param {string} projectJSON JSON string representing a project.
     * @param {?JSZip} zip Optional zipped project containing assets to be loaded.
     * @returns {Promise} Promise that resolves after the project has loaded
     */
    deserializeProject (projectJSON, zip) {
        // Clear the current runtime
        this.clear();
        // OpenBlock / SpotPear: the Wiring tab's diagram comes and goes with the project
        this.runtime.wiring = require('./devices/wiring').recordedWiring(projectJSON);
        this.runtime.emit(Runtime.WIRING_LOADED, this.runtime.wiring);
        this.runtime.emit(Runtime.WIRING_CHANGED, this.runtime.wiring);
        // OpenBlock / SpotPear: and so does the kit it was made from
        this.runtime.kit = require('./devices/kit').recordedKit(projectJSON);
        this.emit('KIT_CHANGED', this.runtime.kit);
        // OpenBlock / SpotPear: and the values it chose for its board's settings
        this.runtime.boardSettings = require('./devices/board-settings').recordedBoardSettings(projectJSON);
        this.emit('BOARD_SETTINGS_CHANGED');

        if (typeof performance !== 'undefined') {
            performance.mark('scratch-vm-deserialize-start');
        }
        const runtime = this.runtime;
        const deserializePromise = function () {
            const projectVersion = projectJSON.projectVersion;
            if (projectVersion === 2) {
                const sb2 = require('./serialization/sb2');
                return sb2.deserialize(projectJSON, runtime, false, zip);
            }
            if (projectVersion === 3) {
                const sb3 = require('./serialization/sb3');
                return sb3.deserialize(projectJSON, runtime, zip);
            }
            // TODO: reject with an Error (possible breaking API change!)
            // eslint-disable-next-line prefer-promise-reject-errors
            return Promise.reject('Unable to verify Scratch Project version.');
        };
        return deserializePromise()
            .then(({targets, extensions}) => {
                if (typeof performance !== 'undefined') {
                    performance.mark('scratch-vm-deserialize-end');
                    performance.measure('scratch-vm-deserialize',
                        'scratch-vm-deserialize-start', 'scratch-vm-deserialize-end');
                }
                // The device must be installed before the targets so its blocks exist in the toolbox.
                return this.installDevice(targets, projectJSON)
                    .then(() => this.installTargets(targets, extensions, true))
                    .then(() => this.installDeviceExtensions(projectJSON.deviceExtensions, targets));
            });
    }

    /**
     * OpenBlock / SpotPear: register a board loaded at runtime (from a manifest URL) so the device library can
     * offer it. Rejects a duplicate device id or an invalid manifest with an Error.
     * @param {object} manifest - the board manifest (parsed JSON)
     * @param {object} blocks - the board's block catalogue (parsed JSON)
     * @param {?string} baseUrl - the manifest's location or folder, for the firmware image URLs
     * @param {?object} [upgrades] - the board's `upgrades.json` (parsed), when its manifest names one
     * @returns {object} the registry entry (`deviceId`, `manifest`, `blocks`, ...)
     */
    addBoardFromManifest (manifest, blocks, baseUrl = null, upgrades = null) {
        return this.runtime.registerBoard(manifest, blocks, baseUrl, upgrades);
    }

    /**
     * OpenBlock / SpotPear: choose a board for the project (docs/design-board-switch.md). With another board
     * already in use, the project follows: the blocks that exist exactly on the new board take its opcodes, the
     * wiring diagram's board is exchanged and its wires moved to pads that fit, and pin values follow their
     * wires. The switch can be undone with `undoBoardSwitch` until `forgetBoardSwitch`. A switch that changed
     * the project emits `BOARD_SWITCHED` with what happened.
     * @param {object|string} device - the device descriptor (`deviceId`, `type`, `pnpidList`) or its id
     * @returns {Promise<?object>} what happened (`from`, `to`, `blocks`, `pins`, `wires`), or null when the
     * project had nothing of the old board or no board was in use
     */
    switchBoard (device) {
        const descriptor = typeof device === 'string' ? {deviceId: device} : device;
        const previous = Object.assign({}, this.runtime.getDevice());
        const boardOf = id => (id ? this.runtime.boards.get(this.runtime.analysisRealDeviceId(id)) : null);
        const from = boardOf(previous.deviceId);
        const to = boardOf(descriptor && descriptor.deviceId);
        this._boardSwitch = null;
        if (!from || !to || from.deviceId === to.deviceId) {
            return this.extensionManager.loadDeviceURL(device).then(() => null);
        }
        return this._loadDeviceAndWait(device).then(() => {
            const {summary, record} = require('./devices/board-switch').switchProject(this.runtime, from, to);
            if (!summary) return null;
            this._boardSwitch = Object.assign(record, {device: previous});
            this._afterBoardSwitch(record.wiring !== this.runtime.wiring);
            this.emit('BOARD_SWITCHED', summary);
            return summary;
        });
    }

    /**
     * OpenBlock / SpotPear: the board a block belongs to when that is not the loaded board (a block a change of
     * board left behind).
     * @param {string} opcode - a block's opcode
     * @returns {?object} that board's registry entry, or null for a block of the loaded board or of no board
     */
    otherBoardOf (opcode) {
        const {boardOfOpcode} = require('@spotpear/boards');
        const boards = this.runtime.boards.list();
        const deviceId = boardOfOpcode(opcode, boards.map(entry => entry.deviceId));
        if (!deviceId) return null;
        const loaded = this.runtime.getDevice().deviceId;
        const current = loaded && this.runtime.boards.get(this.runtime.analysisRealDeviceId(loaded));
        if (current && current.deviceId === deviceId) return null;
        return boards.find(entry => entry.deviceId === deviceId);
    }

    /**
     * OpenBlock / SpotPear: the boards other than the loaded one whose blocks the project uses (kept after a change
     * of board), and their categories for scratch-blocks, so the GUI can draw those blocks.
     * @returns {Array.<{deviceId: string, categories: Array.<object>}>} one entry per such board
     */
    otherBoardsInProject () {
        const found = new Set();
        this.runtime.targets.forEach(target => {
            if (!target.isOriginal) return;
            Object.values(target.blocks._blocks).forEach(block => {
                const other = this.otherBoardOf(block.opcode);
                if (other) found.add(other.deviceId);
            });
        });
        return Array.from(found, deviceId => ({
            deviceId,
            categories: this.extensionManager.otherBoardCategories(deviceId)
        }));
    }

    /**
     * OpenBlock / SpotPear: undo the last `switchBoard`: the old board, and the project's blocks and diagram as
     * they were.
     * @returns {Promise<boolean>} false when there is nothing to undo
     */
    undoBoardSwitch () {
        const record = this._boardSwitch;
        if (!record) return Promise.resolve(false);
        this._boardSwitch = null;
        return this._loadDeviceAndWait(record.device).then(() => {
            const wiring = this.runtime.wiring;
            require('./devices/board-switch').restoreProject(this.runtime, record);
            this._afterBoardSwitch(wiring !== this.runtime.wiring);
            return true;
        });
    }

    /**
     * OpenBlock / SpotPear: the last `switchBoard` is kept; it can no longer be undone.
     */
    forgetBoardSwitch () {
        this._boardSwitch = null;
    }

    /**
     * Load a device and settle once its blocks are registered (`DEVICE_EXTENSION_ADDED`), so a workspace that
     * names them can be drawn.
     * @param {object} device - the device descriptor
     * @returns {Promise} resolves when the device's blocks are defined
     * @private
     */
    _loadDeviceAndWait (device) {
        const added = new Promise(resolve => this.runtime.once(Runtime.DEVICE_EXTENSION_ADDED, resolve));
        return this.extensionManager.loadDeviceURL(device).then(() => added);
    }

    /**
     * What follows a change of board in the project: the diagram handed to the GUI when it changed, the
     * workspace drawn again, the project marked changed.
     * @param {boolean} wiringChanged - whether the diagram changed
     * @private
     */
    _afterBoardSwitch (wiringChanged) {
        if (wiringChanged) {
            this.runtime.emit(Runtime.WIRING_LOADED, this.runtime.wiring);
            this.runtime.emit(Runtime.WIRING_CHANGED, this.runtime.wiring);
        }
        this.emitWorkspaceUpdate();
        this.runtime.emitProjectChanged();
    }

    /**
     * OpenBlock / SpotPear: choose the variant of a board that has several (the micro:bit V1 or V2). Its pins,
     * features and API become that version's: when the board is the loaded device its blocks are built again (the
     * pin menus, the ✓ ? ✗ badges) and the capability check runs again. Emits `BOARD_VARIANT_CHANGED`.
     * @param {string} deviceId - the board's device id
     * @param {string} variantId - a variant of the board's manifest
     * @returns {Promise<boolean>} true when the variant in force changed
     */
    setBoardVariant (deviceId, variantId) {
        if (!this.runtime.boards.setVariant(deviceId, variantId)) return Promise.resolve(false);
        const loaded = this.runtime.analysisRealDeviceId(this.runtime.getDevice().deviceId || '') === deviceId;
        this.runtime.emit(Runtime.BOARD_VARIANT_CHANGED, {deviceId, variant: variantId});
        this.emit(Runtime.BOARD_VARIANT_CHANGED, {deviceId, variant: variantId});
        if (!loaded) return Promise.resolve(true);
        return this.runtime.capabilities.check()
            .then(() => this.extensionManager.refreshBlocks(true))
            .then(() => true);
    }

    /**
     * The connected board says which version of itself it is (the micro:bit's `os.uname().machine` names its
     * processor): that version becomes the one in force, whatever was chosen by hand.
     * @param {object} info - the connect policy's verdict (`deviceId`, `state`, `machine`)
     */
    _followConnectedVariant (info) {
        if (!info || info.state !== 'compatible' || !info.machine) return;
        const deviceId = this.runtime.analysisRealDeviceId(info.deviceId || '');
        const entry = this.runtime.boards.get(deviceId);
        if (!entry || !entry.variant) return;
        const variant = require('@spotpear/boards').variantOfBanner(entry.written, info.machine);
        if (variant && variant !== entry.variant) this.setBoardVariant(deviceId, variant);
    }

    /**
     * OpenBlock / SpotPear: remove a board registered at runtime; unloads it first when it is the current device.
     * @param {string} deviceId - the board's device id
     * @returns {boolean} true when a board was removed
     */
    removeBoard (deviceId) {
        if (this.runtime.getDevice().deviceId === deviceId) this.extensionManager.clearDevice();
        return this.runtime.boards.unregister(deviceId);
    }

    /**
     * OpenBlock / SpotPear: register a block pack (TODO 39). The pack and its blocks are validated, a category
     * id the board (or another pack for that board) already has is rejected, and when the pack applies to the
     * loaded device its categories are appended to the device's (`PACK_ADDED`, then `EXTENSION_ADDED` per
     * category).
     * @param {object} pack - the pack.json (parsed)
     * @param {object} blocks - the pack's blocks.json (parsed)
     * @param {object} [options] - `baseUrl`, `url`, `hash`, `source`, `icon`, `driver` (see PackRegistry.add)
     * @returns {object} the registry entry
     */
    addBlockPack (pack, blocks, options = {}) {
        const registry = this.runtime.packs;
        const {assertPack, assertBlocks} = require('@spotpear/boards');
        const validPack = assertPack(pack);
        const validBlocks = assertBlocks(blocks);
        const clashes = registry.clashes(validPack, validBlocks, this.runtime.boards.list());
        if (clashes.length) {
            throw new Error(`Block pack "${validPack.id}" reuses category ids of ${clashes.join(', ')}`);
        }
        const entry = registry.add(validPack, validBlocks, options);
        this._attachPackToDevice(entry);
        return entry;
    }

    /**
     * OpenBlock / SpotPear: register grey ✗ placeholder blocks for a recorded pack that cannot be loaded.
     * @param {object} record - the project's pack record
     * @param {string} reason - why the pack is unavailable
     * @param {object} [projectJSON] - the project, to cover opcodes the record does not list
     * @returns {object} the registry entry
     */
    addPlaceholderPack (record, reason, projectJSON = null) {
        const {placeholderBlocks} = require('./devices/pack-serialization');
        const board = this._boardOfRecord(record, projectJSON);
        const context = board && projectJSON ? {
            projectJSON,
            deviceType: board.deviceType,
            boardCategoryIds: new Set(board.entry.blocks.categories.map(category => category.id)),
            claimedCategoryIds: new Set(((projectJSON.spotpear && projectJSON.spotpear.packs) || [])
                .filter(other => other && other.id !== record.id)
                .flatMap(other => (other.categories || []).map(category => category && category.id)))
        } : {};
        const blocks = placeholderBlocks(record, context);
        const entry = this.runtime.packs.addPlaceholder(record, reason, blocks);
        this._attachPackToDevice(entry);
        return entry;
    }

    /**
     * OpenBlock / SpotPear: remove a block pack; its categories leave the loaded device (`PACK_REMOVED`).
     * @param {string} id - the pack id
     * @returns {boolean} true when a pack was removed
     */
    removeBlockPack (id) {
        const entry = this.runtime.packs.remove(id);
        if (!entry) return false;
        // A value the project saved for the pack's sake leaves with it.
        const settings = this.runtime.boardSettings;
        const source = `extension:${id}`;
        if (Object.keys(settings).some(key => settings[key].source === source)) {
            this.runtime.boardSettings = Object.fromEntries(Object.entries(settings)
                .filter(([, saved]) => saved.source !== source));
            this.emit('BOARD_SETTINGS_CHANGED');
        }
        const device = this.runtime.getDevice();
        if (device.deviceId) {
            const board = this.runtime.boards.get(this.runtime.analysisRealDeviceId(device.deviceId));
            if (board && this._packAppliesTo(entry, board.id)) {
                this.runtime.removeDeviceCategories(
                    entry.categoryIds.map(categoryId => `${device.type}_${categoryId}`));
            }
        }
        this.runtime.emit(Runtime.PACK_REMOVED, entry);
        return true;
    }

    _packAppliesTo (entry, boardId) {
        return entry.pack.boards.includes('*') || entry.pack.boards.includes(boardId);
    }

    /**
     * The board a pack record targets: the loaded device's, else the project's device.
     * @param {object} record - the pack record
     * @param {?object} projectJSON - the project being loaded
     * @returns {?{entry: object, deviceType: string}} the board registry entry and its device type
     * @private
     */
    _boardOfRecord (record, projectJSON) {
        let device = this.runtime.getDevice();
        if (!device.deviceId && projectJSON) {
            device = projectJSON.device;
            if (typeof device === 'string') device = {deviceId: device, type: projectJSON.deviceType};
        }
        if (!device || !device.deviceId || device.deviceId === 'null') return null;
        const realDeviceId = this.runtime.analysisRealDeviceId(device.deviceId);
        const entry = this.runtime.boards.get(realDeviceId);
        return entry ? {entry, deviceType: device.type || realDeviceId} : null;
    }

    /**
     * Append a registered pack's categories to the loaded device when it applies to that board.
     * @param {object} entry - the registry entry
     * @private
     */
    _attachPackToDevice (entry) {
        this.runtime.emit(Runtime.PACK_ADDED, entry);
        const device = this.runtime.getDevice();
        if (!device.deviceId) return;
        const board = this.runtime.boards.get(this.runtime.analysisRealDeviceId(device.deviceId));
        if (!board || !this._packAppliesTo(entry, board.id)) return;
        const {packDeviceInfo} = require('./devices/pack-registry');
        const categories = this.runtime.capabilities.annotate(packDeviceInfo(board.manifest, entry), board.deviceId);
        // The menus filled when a dropdown opens (pins with the placed parts, enabled engines) as in `getInfo()`.
        const loaded = this.extensionManager.loadedDeviceObject();
        if (loaded && typeof loaded.installDynamicMenus === 'function') {
            loaded.installDynamicMenus(entry.blocks, entry.id, categories);
        }
        const prepared = this.extensionManager.prepareDeviceCategories(categories);
        if (prepared) this.runtime.appendDeviceCategories(prepared);
    }

    /**
     * OpenBlock / SpotPear: run the capability check (docs section 5). `{live: true}` also probes the connected
     * board's buses for the registered packs' peripherals. The report is emitted as `CAPABILITY_UPDATE`.
     * @param {object} [options] - `live`
     * @returns {Promise<object>} the report
     */
    checkCapabilities (options = {}) {
        return this.runtime.capabilities.check(options);
    }

    /**
     * OpenBlock / SpotPear: the Wiring tab changed the project's diagram.
     * @param {?object} diagram - the diagram (`@spotpear/boards` `Diagram`), or null for none
     */
    setWiring (diagram) {
        this.runtime.wiring = diagram;
        this.runtime.emit(Runtime.WIRING_CHANGED, diagram);
        this.runtime.emitProjectChanged();
    }

    /**
     * OpenBlock / SpotPear: a diagram made outside the Wiring tab (a kit laid out, docs/design-kits.md) replaces
     * the project's. It is handed to the GUI as a loaded one, since the Wiring tab keeps its own copy and writes
     * that back (`setWiring`).
     * @param {?object} diagram - the diagram (`@spotpear/boards` `Diagram`), or null for none
     */
    replaceWiring (diagram) {
        this.runtime.wiring = diagram;
        this.runtime.emit(Runtime.WIRING_LOADED, diagram);
        this.runtime.emit(Runtime.WIRING_CHANGED, diagram);
        this.runtime.emitProjectChanged();
    }

    /**
     * OpenBlock / SpotPear: the settings of the loaded board (`manifest.settings`) with the value in force of each:
     * the person's choice, else what the project's extensions ask for, else the default.
     * @returns {{board: ?object, settings: Array.<object>, notices: Array.<object>}} the board registry entry, its
     * settings (`resolveBoardSettings` of @spotpear/boards: `id`, `setting`, `value`, `source`, `isDefault`,
     * `requests`) and what the editor should say about them (`conflict`, `overridden`, `unknown-value`)
     */
    boardSettings () {
        return require('./devices/board-settings').boardSettingsState(this.runtime);
    }

    /**
     * OpenBlock / SpotPear: the person chose a value for a setting of the board.
     * @param {string} id - the setting id
     * @param {string} value - one of its options
     */
    setBoardSetting (id, value) {
        this.runtime.boardSettings = Object.assign({}, this.runtime.boardSettings, {[id]: {value, source: 'user'}});
        this.emit('BOARD_SETTINGS_CHANGED');
        this.runtime.emitProjectChanged();
    }

    /**
     * OpenBlock / SpotPear: a setting of the board goes back to its default. While an extension of the project asks
     * for another value, the default is kept as the person's choice so that it stays in force.
     * @param {string} id - the setting id
     */
    resetBoardSetting (id) {
        const current = this.boardSettings().settings.find(setting => setting.id === id);
        const settings = Object.assign({}, this.runtime.boardSettings);
        delete settings[id];
        if (current && current.requests.length) settings[id] = {value: current.setting.default, source: 'user'};
        this.runtime.boardSettings = settings;
        this.emit('BOARD_SETTINGS_CHANGED');
        this.runtime.emitProjectChanged();
    }

    /**
     * OpenBlock / SpotPear: the project is now made from a kit (docs/design-kits.md), or from none.
     * @param {?object} kit - `{id}` of a kit of `@spotpear/boards`, or null
     */
    setKit (kit) {
        this.runtime.kit = kit ? {id: kit.id} : null;
        this.emit('KIT_CHANGED', this.runtime.kit);
        this.runtime.emitProjectChanged();
    }

    /**
     * OpenBlock / SpotPear: what follows a change of the wiring diagram inside the VM. The names of its parts are
     * remembered for blocks that go on naming a part after it left the diagram, and the palette is built again
     * when its blocks would now start on another pin or part.
     * @private
     */
    _followWiring () {
        require('./devices/wiring').partNames(this.runtime);
        const device = this.extensionManager.loadedDeviceObject();
        if (device && typeof device.pinDefaultsChanged === 'function' && device.pinDefaultsChanged()) {
            this.extensionManager.refreshBlocks(true);
        }
    }

    /**
     * OpenBlock / SpotPear: the wiring as the Code tab reads it (`codeWiring`, @spotpear/boards): the placed
     * parts' pins by name, the buses the wires imply, the pins that are spoken for and the packs the parts ask
     * for. Empty without a diagram or a board.
     * @returns {object} `{pins, buses, reserved, packs}`
     */
    wiringCode () {
        const board = this.runtime.capabilities.board();
        return require('./devices/wiring').wiringCode(this.runtime, board ? board.id : null);
    }

    /**
     * OpenBlock / SpotPear: why the wiring stops an upload (its findings of level `refuse` and `error`).
     * @returns {Array.<string>} one sentence per finding
     */
    wiringBlockers () {
        const board = this.runtime.capabilities.board();
        return require('./devices/wiring').wiringBlockers(this.runtime, board ? board.id : null);
    }

    /**
     * OpenBlock / SpotPear: the findings behind `wiringBlockers`, for a caller that says them in another language.
     * @returns {Array.<object>} the checker's findings of level `refuse` and `error`
     */
    wiringBlockingFindings () {
        const board = this.runtime.capabilities.board();
        return require('./devices/wiring').wiringBlockingFindings(this.runtime, board ? board.id : null);
    }

    /**
     * OpenBlock / SpotPear: the language pack for the texts the VM makes itself: the words of a board's blocks,
     * its categories and menus. Set it before `setLocale`, which builds the blocks again.
     * @param {?{texts: object, sentences: object}} pack - English text -> translation, or null for English
     */
    setTextPack (pack) {
        this.runtime.sayText = require('@spotpear/boards').makeTranslator(pack);
    }

    /**
     * OpenBlock / SpotPear: how many blocks of the project name a placed part in a pin menu.
     * @param {string} instance - the part's id on the diagram
     * @returns {number} the number of blocks
     */
    wiringPartUses (instance) {
        return require('./devices/wiring').partReferenceFields(this.runtime, instance).length;
    }

    /**
     * OpenBlock / SpotPear: make the blocks that name a placed part name the pin it is wired to instead (the
     * board's first pin when it is not wired), before the part leaves the diagram. Call it while the part is
     * still on the diagram.
     * @param {string} instance - the part's id on the diagram
     * @returns {number} the number of blocks changed
     */
    releaseWiringPart (instance) {
        const fields = require('./devices/wiring').partReferenceFields(this.runtime, instance);
        if (!fields.length) return 0;
        const board = this.runtime.capabilities.board();
        const pins = (board && board.manifest.pins) || [];
        const first = pins.length ? String(typeof pins[0].id === 'undefined' ? 0 : pins[0].id) : '';
        const wired = {};
        this.wiringCode().pins.forEach(pin => {
            wired[pin.ref] = pin.boardPin;
        });
        fields.forEach(({target, field}) => {
            field.value = wired[field.value] || first;
            target.blocks.resetCache();
        });
        this.emitWorkspaceUpdate();
        this.runtime.emitProjectChanged();
        return fields.length;
    }

    /**
     * OpenBlock / SpotPear: whether any block of the project comes from a pack.
     * @param {string} id - the pack id
     * @returns {boolean} true when a block of one of the pack's categories is in the project
     */
    packInUse (id) {
        const entry = this.runtime.packs.get(id);
        const device = this.runtime.getDevice();
        if (!entry || !device.type) return false;
        const prefixes = entry.categoryIds.map(categoryId => `${device.type}_${categoryId}_`);
        return this.runtime.targets.some(target => Object.values((target.blocks && target.blocks._blocks) || {})
            .some(block => prefixes.some(prefix => block.opcode.startsWith(prefix))));
    }

    /**
     * OpenBlock / SpotPear: register the packs a project recorded (`spotpear.packs`) before its device is
     * loaded, so the device's categories include them when the workspace is populated. A pack already registered
     * in this session is reused; otherwise `runtime.packResolver` (the GUI's pack store) is asked; a pack that
     * cannot be resolved gets placeholder blocks so the project still opens.
     * @param {object} projectJSON - the project
     * @returns {Promise<Array.<object>>} the registry entries, in record order
     */
    installProjectPacks (projectJSON) {
        const {recordedPacks} = require('./devices/pack-serialization');
        const records = recordedPacks(projectJSON);
        const resolver = this.runtime.packResolver;
        return records.reduce((chain, record) => chain.then(entries => {
            const existing = this.runtime.packs.get(record.id);
            if (existing) return entries.concat(existing);
            const resolve = resolver ? Promise.resolve().then(() => resolver(record)) : Promise.resolve(null);
            return resolve
                .then(resolved => {
                    if (!resolved) {
                        const reason = resolver ?
                            'The pack is not in this browser\'s pack store; add it again from the pack library.' :
                            'No pack store is available to load it from.';
                        return this.addPlaceholderPack(record, reason, projectJSON);
                    }
                    const options = Object.assign({source: 'project'}, resolved);
                    return this.addBlockPack(resolved.pack, resolved.blocks, options);
                })
                .catch(err => {
                    log.warn(`Block pack ${record.id} could not be loaded:`, err);
                    if (this.runtime.packs.has(record.id)) this.runtime.packs.remove(record.id);
                    const reason = `The pack could not be loaded: ${err.message || err}`;
                    return this.addPlaceholderPack(record, reason, projectJSON);
                })
                .then(entry => entries.concat(entry));
        }), Promise.resolve([]));
    }

    /**
     * Install the hardware device a project was saved with, if any, after the block packs it recorded; then
     * migrate blocks saved with an older shape of the board's blocks (fields that became inputs).
     * @param {Array.<Target>} targets - the targets being installed, returned for chaining
     * @param {object} projectJSON - the project: `device` is a descriptor `{deviceId, type, pnpidList}`, or in
     * old project files a bare device id with `deviceType` and `pnpIdList` alongside; `programMode` is
     * 'realtime' or 'upload'.
     * @returns {Promise<Array.<Target>>} resolves with the targets once the device is loaded
     */
    installDevice (targets, projectJSON) {
        let device = projectJSON.device;
        if (typeof device === 'string') {
            device = {deviceId: device, type: projectJSON.deviceType, pnpidList: projectJSON.pnpIdList};
        }
        if (!device || !device.deviceId || device.deviceId === 'null') {
            return Promise.resolve(targets);
        }
        this.runtime.setRealtimeMode(projectJSON.programMode !== 'upload');
        return this.installProjectPacks(projectJSON)
            .then(() => this.extensionManager.loadDeviceURL(device))
            .then(() => targets);
    }

    /**
     * Device extensions (shield/sensor libraries) are not supported, so nothing is installed; this exists so
     * project loading and the GUI can call it unconditionally.
     * @param {Array.<string>} deviceExtensions - the device extension ids the project was saved with
     * @param {Array.<Target>} targets - the installed targets, returned for chaining
     * @returns {Promise<Array.<Target>>} resolves with the targets
     */
    installDeviceExtensions (deviceExtensions, targets = null) {
        if (deviceExtensions && deviceExtensions.length > 0) {
            log.warn(`Ignoring unsupported device extensions: ${deviceExtensions.join(', ')}`);
        }
        return Promise.resolve(targets);
    }

    /**
     * Install `deserialize` results: zero or more targets after the extensions (if any) used by those targets.
     * @param {Array.<Target>} targets - the targets to be installed
     * @param {ImportedExtensionsInfo} extensions - metadata about extensions used by these targets
     * @param {boolean} wholeProject - set to true if installing a whole project, as opposed to a single sprite.
     * @returns {Promise} resolved once targets have been installed
     */
    installTargets (targets, extensions, wholeProject) {
        const extensionPromises = [];

        // Device blocks are prefixed with the device type; they are provided by the loaded device, not an extension.
        const deviceType = this.runtime.getDevice().type;
        // OpenBlock / SpotPear: blocks of another board, kept after a change of board, are not an extension
        // either (docs/design-board-switch.md decision 3).
        const boardTypes = new Set(this.runtime.boards ? this.runtime.boards.list().map(entry => entry.deviceId) : []);
        extensions.extensionIDs.forEach(extensionID => {
            if (extensionID === deviceType || boardTypes.has(extensionID)) return;
            if (!this.extensionManager.isExtensionLoaded(extensionID)) {
                const extensionURL = extensions.extensionURLs.get(extensionID) || extensionID;
                extensionPromises.push(this.extensionManager.loadExtensionURL(extensionURL));
            }
        });

        targets = targets.filter(target => !!target);

        return Promise.all(extensionPromises).then(() => {
            targets.forEach(target => {
                this.runtime.addTarget(target);
                (/** @type RenderedTarget */ target).updateAllDrawableProperties();
                // Ensure unique sprite name
                if (target.isSprite()) this.renameSprite(target.id, target.getName());
            });
            // Sort the executable targets by layerOrder.
            // Remove layerOrder property after use.
            this.runtime.executableTargets.sort((a, b) => a.layerOrder - b.layerOrder);
            targets.forEach(target => {
                delete target.layerOrder;
            });

            // Select the first target for editing, e.g., the first sprite.
            if (wholeProject && (targets.length > 1)) {
                this.editingTarget = targets[1];
            } else {
                this.editingTarget = targets[0];
            }

            if (wholeProject) {
                // A loaded project may carry dangling variable, list, or broadcast
                // references baked in by historical bugs. Reconcile each target so
                // those references resolve cleanly without renaming any legitimate
                // local-vs-global name collisions.
                targets.forEach(target => target.reconcileVariableReferences());
            } else {
                this.editingTarget.fixUpVariableReferences();
            }

            // Update the VM user's knowledge of targets and blocks on the workspace.
            this.emitTargetsUpdate(false /* Don't emit project change */);
            this.emitWorkspaceUpdate();
            this.runtime.setEditingTarget(this.editingTarget);
            this.runtime.ioDevices.cloud.setStage(this.runtime.getTargetForStage());
        });
    }

    /**
     * Add a sprite, this could be .sprite2 or .sprite3. Unpack and validate
     * such a file first.
     * @param {string | object} input A json string, object, or ArrayBuffer representing the project to load.
     * @returns {!Promise} Promise that resolves after targets are installed.
     */
    addSprite (input) {
        const errorPrefix = 'Sprite Upload Error:';
        if (typeof input === 'object' && !(input instanceof ArrayBuffer) &&
          !ArrayBuffer.isView(input)) {
            // If the input is an object and not any ArrayBuffer
            // or an ArrayBuffer view (this includes all typed arrays and DataViews)
            // turn the object into a JSON string, because we suspect
            // this is a project.json as an object
            // validate expects a string or buffer as input
            // TODO not sure if we need to check that it also isn't a data view
            input = JSON.stringify(input);
        }

        const validationPromise = new Promise((resolve, reject) => {
            const validate = require('scratch-parser');
            // The second argument of true below indicates to the parser/validator
            // that the given input should be treated as a single sprite and not
            // an entire project
            validate(input, true, (error, res) => {
                if (error) return reject(error);
                resolve(res);
            });
        });

        return validationPromise
            .then(validatedInput => {
                const projectVersion = validatedInput[0].projectVersion;
                if (projectVersion === 2) {
                    return this._addSprite2(validatedInput[0], validatedInput[1]);
                }
                if (projectVersion === 3) {
                    return this._addSprite3(validatedInput[0], validatedInput[1]);
                }
                // TODO: reject with an Error (possible breaking API change!)
                // eslint-disable-next-line prefer-promise-reject-errors
                return Promise.reject(`${errorPrefix} Unable to verify sprite version.`);
            })
            .then(() => this.runtime.emitProjectChanged())
            .catch(error => {
                // Intentionally rejecting here (want errors to be handled by caller)
                if (Object.prototype.hasOwnProperty.call(error, 'validationError')) {
                    return Promise.reject(JSON.stringify(error));
                }
                // TODO: reject with an Error (possible breaking API change!)
                // eslint-disable-next-line prefer-promise-reject-errors
                return Promise.reject(`${errorPrefix} ${error}`);
            });
    }

    /**
     * Add a single sprite from the "Sprite2" (i.e., SB2 sprite) format.
     * @param {object} sprite Object representing 2.0 sprite to be added.
     * @param {?ArrayBuffer} zip Optional zip of assets being referenced by json
     * @returns {Promise} Promise that resolves after the sprite is added
     */
    _addSprite2 (sprite, zip) {
        // Validate & parse

        const sb2 = require('./serialization/sb2');
        return sb2.deserialize(sprite, this.runtime, true, zip)
            .then(({targets, extensions}) =>
                this.installTargets(targets, extensions, false));
    }

    /**
     * Add a single sb3 sprite.
     * @param {object} sprite Object rperesenting 3.0 sprite to be added.
     * @param {?ArrayBuffer} zip Optional zip of assets being referenced by target json
     * @returns {Promise} Promise that resolves after the sprite is added
     */
    _addSprite3 (sprite, zip) {
        // Validate & parse
        const sb3 = require('./serialization/sb3');
        // OpenBlock / SpotPear: an older sprite is upgraded for the loaded device first
        const {upgradeSpriteJSON} = require('./devices/project-upgrades');
        return sb3
            .deserialize(upgradeSpriteJSON(this.runtime, sprite).project, this.runtime, zip, true)
            .then(({targets, extensions}) => this.installTargets(targets, extensions, false));
    }

    /**
     * Add a costume to the current editing target.
     * @param {string} md5ext - the MD5 and extension of the costume to be loaded.
     * @param {!object} costumeObject Object representing the costume.
     * @property {int} skinId - the ID of the costume's render skin, once installed.
     * @property {number} rotationCenterX - the X component of the costume's origin.
     * @property {number} rotationCenterY - the Y component of the costume's origin.
     * @property {number} [bitmapResolution] - the resolution scale for a bitmap costume.
     * @param {string} optTargetId - the id of the target to add to, if not the editing target.
     * @param {string} optVersion - if this is 2, load costume as sb2, otherwise load costume as sb3.
     * @returns {?Promise} - a promise that resolves when the costume has been added
     */
    addCostume (md5ext, costumeObject, optTargetId, optVersion) {
        const target = optTargetId ? this.runtime.getTargetById(optTargetId) :
            this.editingTarget;
        if (target) {
            return loadCostume(md5ext, costumeObject, this.runtime, optVersion).then(() => {
                target.addCostume(costumeObject);
                target.setCostume(
                    target.getCostumes().length - 1
                );
                this.runtime.emitProjectChanged();
            });
        }
        // If the target cannot be found by id, return a rejected promise
        // TODO: reject with an Error (possible breaking API change!)
        // eslint-disable-next-line prefer-promise-reject-errors
        return Promise.reject();
    }

    /**
     * Add a costume loaded from the library to the current editing target.
     * @param {string} md5ext - the MD5 and extension of the costume to be loaded.
     * @param {!object} costumeObject Object representing the costume.
     * @property {int} skinId - the ID of the costume's render skin, once installed.
     * @property {number} rotationCenterX - the X component of the costume's origin.
     * @property {number} rotationCenterY - the Y component of the costume's origin.
     * @property {number} [bitmapResolution] - the resolution scale for a bitmap costume.
     * @returns {?Promise} - a promise that resolves when the costume has been added
     */
    addCostumeFromLibrary (md5ext, costumeObject) {
        // TODO: reject with an Error (possible breaking API change!)
        // eslint-disable-next-line prefer-promise-reject-errors
        if (!this.editingTarget) return Promise.reject();
        return this.addCostume(md5ext, costumeObject, this.editingTarget.id, 2 /* optVersion */);
    }

    /**
     * Duplicate the costume at the given index. Add it at that index + 1.
     * @param {!int} costumeIndex Index of costume to duplicate
     * @returns {?Promise} - a promise that resolves when the costume has been decoded and added
     */
    duplicateCostume (costumeIndex) {
        const originalCostume = this.editingTarget.getCostumes()[costumeIndex];
        const clone = Object.assign({}, originalCostume);
        const md5ext = `${clone.assetId}.${clone.dataFormat}`;
        return loadCostume(md5ext, clone, this.runtime).then(() => {
            this.editingTarget.addCostume(clone, costumeIndex + 1);
            this.editingTarget.setCostume(costumeIndex + 1);
            this.emitTargetsUpdate();
        });
    }

    /**
     * Duplicate the sound at the given index. Add it at that index + 1.
     * @param {!int} soundIndex Index of sound to duplicate
     * @returns {?Promise} - a promise that resolves when the sound has been decoded and added
     */
    duplicateSound (soundIndex) {
        const originalSound = this.editingTarget.getSounds()[soundIndex];
        const clone = Object.assign({}, originalSound);
        return loadSound(clone, this.runtime, this.editingTarget.sprite.soundBank).then(() => {
            this.editingTarget.addSound(clone, soundIndex + 1);
            this.emitTargetsUpdate();
        });
    }

    /**
     * Rename a costume on the current editing target.
     * @param {int} costumeIndex - the index of the costume to be renamed.
     * @param {string} newName - the desired new name of the costume (will be modified if already in use).
     */
    renameCostume (costumeIndex, newName) {
        this.editingTarget.renameCostume(costumeIndex, newName);
        this.emitTargetsUpdate();
    }

    /**
     * Delete a costume from the current editing target.
     * @param {int} costumeIndex - the index of the costume to be removed.
     * @returns {?Function} A function to restore the deleted costume, or null,
     * if no costume was deleted.
     */
    deleteCostume (costumeIndex) {
        const deletedCostume = this.editingTarget.deleteCostume(costumeIndex);
        if (deletedCostume) {
            const target = this.editingTarget;
            this.runtime.emitProjectChanged();
            return () => {
                target.addCostume(deletedCostume);
                this.emitTargetsUpdate();
            };
        }
        return null;
    }

    /**
     * Add a sound to the current editing target.
     * @param {!object} soundObject Object representing the costume.
     * @param {string} optTargetId - the id of the target to add to, if not the editing target.
     * @returns {?Promise} - a promise that resolves when the sound has been decoded and added
     */
    addSound (soundObject, optTargetId) {
        const target = optTargetId ? this.runtime.getTargetById(optTargetId) :
            this.editingTarget;
        if (target) {
            return loadSound(soundObject, this.runtime, target.sprite.soundBank).then(() => {
                target.addSound(soundObject);
                this.emitTargetsUpdate();
            });
        }
        // If the target cannot be found by id, return a rejected promise
        return new Promise.reject();
    }

    /**
     * Rename a sound on the current editing target.
     * @param {int} soundIndex - the index of the sound to be renamed.
     * @param {string} newName - the desired new name of the sound (will be modified if already in use).
     */
    renameSound (soundIndex, newName) {
        this.editingTarget.renameSound(soundIndex, newName);
        this.emitTargetsUpdate();
    }

    /**
     * Get a sound buffer from the audio engine.
     * @param {int} soundIndex - the index of the sound to be got.
     * @returns {AudioBuffer} the sound's audio buffer.
     */
    getSoundBuffer (soundIndex) {
        const id = this.editingTarget.sprite.sounds[soundIndex]?.soundId;
        if (id && this.runtime && this.runtime.audioEngine) {
            return this.editingTarget.sprite.soundBank.getSoundPlayer(id).buffer;
        }
        return null;
    }

    /**
     * Update a sound buffer.
     * @param {int} soundIndex - the index of the sound to be updated.
     * @param {AudioBuffer} newBuffer - new audio buffer for the audio engine.
     * @param {ArrayBuffer} soundEncoding - the new (wav) encoded sound to be stored
     */
    updateSoundBuffer (soundIndex, newBuffer, soundEncoding) {
        const sound = this.editingTarget.sprite.sounds[soundIndex];
        if (sound && sound.broken) delete sound.broken;
        const id = sound ? sound.soundId : null;
        if (id && this.runtime && this.runtime.audioEngine) {
            this.editingTarget.sprite.soundBank.getSoundPlayer(id).buffer = newBuffer;
        }
        // Update sound in runtime
        if (soundEncoding) {
            // Now that we updated the sound, the format should also be updated
            // so that the sound can eventually be decoded the right way.
            // Sounds that were formerly 'adpcm', but were updated in sound editor
            // will not get decoded by the audio engine correctly unless the format
            // is updated as below.
            sound.format = '';
            const storage = this.runtime.storage;
            sound.asset = storage.createAsset(
                storage.AssetType.Sound,
                storage.DataFormat.WAV,
                soundEncoding,
                null,
                true // generate md5
            );
            sound.assetId = sound.asset.assetId;
            sound.dataFormat = storage.DataFormat.WAV;
            sound.md5 = `${sound.assetId}.${sound.dataFormat}`;
            sound.sampleCount = newBuffer.length;
            sound.rate = newBuffer.sampleRate;
        }
        // If soundEncoding is null, it's because gui had a problem
        // encoding the updated sound. We don't want to store anything in this
        // case, and gui should have logged an error.

        this.emitTargetsUpdate();
    }

    /**
     * Delete a sound from the current editing target.
     * @param {int} soundIndex - the index of the sound to be removed.
     * @returns {?Function} A function to restore the sound that was deleted,
     * or null, if no sound was deleted.
     */
    deleteSound (soundIndex) {
        const target = this.editingTarget;
        const deletedSound = this.editingTarget.deleteSound(soundIndex);
        if (deletedSound) {
            this.runtime.emitProjectChanged();
            const restoreFun = () => {
                target.addSound(deletedSound);
                this.emitTargetsUpdate();
            };
            return restoreFun;
        }
        return null;
    }

    /**
     * Get a string representation of the image from storage.
     * @param {int} costumeIndex - the index of the costume to be got.
     * @returns {string} the costume's SVG string if it's SVG,
     *     a dataURI if it's a PNG or JPG, or null if it couldn't be found or decoded.
     */
    getCostume (costumeIndex) {
        const asset = this.editingTarget.getCostumes()[costumeIndex].asset;
        if (!asset || !this.runtime || !this.runtime.storage) return null;
        const format = asset.dataFormat;
        if (format === this.runtime.storage.DataFormat.SVG) {
            return asset.decodeText();
        } else if (format === this.runtime.storage.DataFormat.PNG ||
                format === this.runtime.storage.DataFormat.JPG) {
            return asset.encodeDataURI();
        }
        log.error(`Unhandled format: ${asset.dataFormat}`);
        return null;
    }

    /**
     * Update a costume with the given bitmap
     * @param {!int} costumeIndex - the index of the costume to be updated.
     * @param {!ImageData} bitmap - new bitmap for the renderer.
     * @param {!number} rotationCenterX x of point about which the costume rotates, relative to its upper left corner
     * @param {!number} rotationCenterY y of point about which the costume rotates, relative to its upper left corner
     * @param {!number} bitmapResolution 1 for bitmaps that have 1 pixel per unit of stage,
     *     2 for double-resolution bitmaps
     */
    updateBitmap (costumeIndex, bitmap, rotationCenterX, rotationCenterY, bitmapResolution) {
        const costume = this.editingTarget.getCostumes()[costumeIndex];
        if (!(costume && this.runtime && this.runtime.renderer)) return;
        if (costume && costume.broken) delete costume.broken;

        costume.rotationCenterX = rotationCenterX;
        costume.rotationCenterY = rotationCenterY;

        // If the bitmap originally had a zero width or height, use that value
        const bitmapWidth = bitmap.sourceWidth === 0 ? 0 : bitmap.width;
        const bitmapHeight = bitmap.sourceHeight === 0 ? 0 : bitmap.height;
        // @todo: updateBitmapSkin does not take ImageData
        const canvas = document.createElement('canvas');
        canvas.width = bitmapWidth;
        canvas.height = bitmapHeight;
        const context = canvas.getContext('2d');
        context.putImageData(bitmap, 0, 0);

        // Divide by resolution because the renderer's definition of the rotation center
        // is the rotation center divided by the bitmap resolution
        this.runtime.renderer.updateBitmapSkin(
            costume.skinId,
            canvas,
            bitmapResolution,
            [rotationCenterX / bitmapResolution, rotationCenterY / bitmapResolution]
        );

        // @todo there should be a better way to get from ImageData to a decodable storage format
        canvas.toBlob(blob => {
            const reader = new FileReader();
            reader.addEventListener('loadend', () => {
                const storage = this.runtime.storage;
                costume.dataFormat = storage.DataFormat.PNG;
                costume.bitmapResolution = bitmapResolution;
                costume.size = [bitmapWidth, bitmapHeight];
                costume.asset = storage.createAsset(
                    storage.AssetType.ImageBitmap,
                    costume.dataFormat,
                    Buffer.from(reader.result),
                    null, // id
                    true // generate md5
                );
                costume.assetId = costume.asset.assetId;
                costume.md5 = `${costume.assetId}.${costume.dataFormat}`;
                this.emitTargetsUpdate();
            });
            // Bitmaps with a zero width or height return null for their blob
            if (blob){
                reader.readAsArrayBuffer(blob);
            }
        });
    }

    /**
     * Update a costume with the given SVG
     * @param {int} costumeIndex - the index of the costume to be updated.
     * @param {string} svg - new SVG for the renderer.
     * @param {number} rotationCenterX x of point about which the costume rotates, relative to its upper left corner
     * @param {number} rotationCenterY y of point about which the costume rotates, relative to its upper left corner
     * @returns {Promise<void>} resolves once the skin is updated and the costume size reflects it
     */
    async updateSvg (costumeIndex, svg, rotationCenterX, rotationCenterY) {
        const costume = this.editingTarget.getCostumes()[costumeIndex];
        if (costume && costume.broken) delete costume.broken;

        const storage = this.runtime.storage;
        // If we're in here, we've edited an svg in the vector editor,
        // so the dataFormat should be 'svg'. Commit the edited bytes synchronously;
        // they are the input SVG and do not depend on the async measurement.
        costume.dataFormat = storage.DataFormat.SVG;
        costume.bitmapResolution = 1;
        costume.asset = storage.createAsset(
            storage.AssetType.ImageVector,
            costume.dataFormat,
            (new _TextEncoder()).encode(svg),
            null,
            true // generate md5
        );
        costume.assetId = costume.asset.assetId;
        costume.md5 = `${costume.assetId}.${costume.dataFormat}`;

        if (costume && this.runtime && this.runtime.renderer) {
            costume.rotationCenterX = rotationCenterX;
            costume.rotationCenterY = rotationCenterY;
            const expectedMd5 = costume.md5;
            // Emit immediately so listeners (e.g. project-changed tracking) fire synchronously.
            this.emitTargetsUpdate();
            try {
                // updateSVGSkin resolves once the sandboxed measurement pipeline has set the
                // skin's dimensions; await it so getSkinSize reads the measured size, not a stale one.
                await this.runtime.renderer.updateSVGSkin(costume.skinId, svg, [rotationCenterX, rotationCenterY]);
            } catch (e) {
                // Measurement failed; keep the previous size. Project-changed already emitted above.
                log.error(`updateSvg: failed to measure skin for costume "${costume.name}"`, e);
                return;
            }
            // If a newer updateSvg call ran while we awaited, don't overwrite its size / emit late updates.
            if (costume.md5 !== expectedMd5) return;
            costume.size = this.runtime.renderer.getSkinSize(costume.skinId);
        }
        this.emitTargetsUpdate();
    }

    /**
     * Add a backdrop to the stage.
     * @param {string} md5ext - the MD5 and extension of the backdrop to be loaded.
     * @param {!object} backdropObject Object representing the backdrop.
     * @property {int} skinId - the ID of the backdrop's render skin, once installed.
     * @property {number} rotationCenterX - the X component of the backdrop's origin.
     * @property {number} rotationCenterY - the Y component of the backdrop's origin.
     * @property {number} [bitmapResolution] - the resolution scale for a bitmap backdrop.
     * @returns {?Promise} - a promise that resolves when the backdrop has been added
     */
    addBackdrop (md5ext, backdropObject) {
        return loadCostume(md5ext, backdropObject, this.runtime).then(() => {
            const stage = this.runtime.getTargetForStage();
            stage.addCostume(backdropObject);
            stage.setCostume(stage.getCostumes().length - 1);
            this.runtime.emitProjectChanged();
        });
    }

    /**
     * Rename a sprite.
     * @param {string} targetId ID of a target whose sprite to rename.
     * @param {string} newName New name of the sprite.
     */
    renameSprite (targetId, newName) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            if (!target.isSprite()) {
                throw new Error('Cannot rename non-sprite targets.');
            }
            const sprite = target.sprite;
            if (!sprite) {
                throw new Error('No sprite associated with this target.');
            }
            if (newName && RESERVED_NAMES.indexOf(newName) === -1) {
                const names = this.runtime.targets
                    .filter(runtimeTarget => runtimeTarget.isSprite() && runtimeTarget.id !== target.id)
                    .map(runtimeTarget => runtimeTarget.sprite.name);
                const oldName = sprite.name;
                const newUnusedName = StringUtil.unusedName(newName, names);
                sprite.name = newUnusedName;
                const allTargets = this.runtime.targets;
                for (let i = 0; i < allTargets.length; i++) {
                    const currTarget = allTargets[i];
                    currTarget.blocks.updateAssetName(oldName, newName, 'sprite');
                }

                if (newUnusedName !== oldName) this.emitTargetsUpdate();
            }
        } else {
            throw new Error('No target with the provided id.');
        }
    }

    /**
     * Delete a sprite and all its clones.
     * @param {string} targetId ID of a target whose sprite to delete.
     * @returns {Function} Returns a function to restore the sprite that was deleted
     */
    deleteSprite (targetId) {
        const target = this.runtime.getTargetById(targetId);

        if (target) {
            const targetIndexBeforeDelete = this.runtime.targets.map(t => t.id).indexOf(target.id);
            if (!target.isSprite()) {
                throw new Error('Cannot delete non-sprite targets.');
            }
            const sprite = target.sprite;
            if (!sprite) {
                throw new Error('No sprite associated with this target.');
            }
            const spritePromise = this.exportSprite(targetId, 'uint8array');
            const restoreSprite = () => spritePromise.then(spriteBuffer => this.addSprite(spriteBuffer));
            // Remove monitors from the runtime state and remove the
            // target-specific monitored blocks (e.g. local variables)
            target.deleteMonitors();
            const currentEditingTarget = this.editingTarget;
            for (let i = 0; i < sprite.clones.length; i++) {
                const clone = sprite.clones[i];
                this.runtime.stopForTarget(sprite.clones[i]);
                this.runtime.disposeTarget(sprite.clones[i]);
                // Ensure editing target is switched if we are deleting it.
                if (clone === currentEditingTarget) {
                    const nextTargetIndex = Math.min(this.runtime.targets.length - 1, targetIndexBeforeDelete);
                    if (this.runtime.targets.length > 0){
                        this.setEditingTarget(this.runtime.targets[nextTargetIndex].id);
                    } else {
                        this.editingTarget = null;
                    }
                }
            }
            // Sprite object should be deleted by GC.
            this.emitTargetsUpdate();
            return restoreSprite;
        }

        throw new Error('No target with the provided id.');
    }

    /**
     * Duplicate a sprite.
     * @param {string} targetId ID of a target whose sprite to duplicate.
     * @returns {Promise} Promise that resolves when duplicated target has
     *     been added to the runtime.
     */
    duplicateSprite (targetId) {
        const target = this.runtime.getTargetById(targetId);
        if (!target) {
            throw new Error('No target with the provided id.');
        } else if (!target.isSprite()) {
            throw new Error('Cannot duplicate non-sprite targets.');
        } else if (!target.sprite) {
            throw new Error('No sprite associated with this target.');
        }
        return target.duplicate().then(newTarget => {
            this.runtime.addTarget(newTarget);
            newTarget.goBehindOther(target);
            this.setEditingTarget(newTarget.id);
        });
    }

    /**
     * Set the audio engine for the VM/runtime
     * @param {!AudioEngine} audioEngine The audio engine to attach
     */
    attachAudioEngine (audioEngine) {
        this.runtime.attachAudioEngine(audioEngine);
    }

    /**
     * Set the renderer for the VM/runtime
     * @param {!RenderWebGL} renderer The renderer to attach
     */
    attachRenderer (renderer) {
        this.runtime.attachRenderer(renderer);
    }

    /**
     * @returns {RenderWebGL} The renderer attached to the vm
     */
    get renderer () {
        return this.runtime && this.runtime.renderer;
    }

    // @deprecated
    attachV2SVGAdapter () {
    }

    /**
     * Set the bitmap adapter for the VM/runtime, which converts scratch 2
     * bitmaps to scratch 3 bitmaps. (Scratch 3 bitmaps are all bitmap resolution 2)
     * @param {!Function} bitmapAdapter The adapter to attach
     */
    attachV2BitmapAdapter (bitmapAdapter) {
        this.runtime.attachV2BitmapAdapter(bitmapAdapter);
    }

    /**
     * Set the storage module for the VM/runtime
     * @param {!ScratchStorage} storage The storage module to attach
     */
    attachStorage (storage) {
        this.runtime.attachStorage(storage);
    }

    /**
     * set the current locale and builtin messages for the VM
     * @param {!string} locale       current locale
     * @param {!object} messages     builtin messages map for current locale
     * @returns {Promise} Promise that resolves when all the blocks have been
     *     updated for a new locale (or empty if locale hasn't changed.)
     */
    setLocale (locale, messages) {
        if (locale !== formatMessage.setup().locale) {
            formatMessage.setup({locale: locale, translations: {[locale]: messages}});
        }
        return this.extensionManager.refreshBlocks();
    }

    /**
     * get the current locale for the VM
     * @returns {string} the current locale in the VM
     */
    getLocale () {
        return formatMessage.setup().locale;
    }

    /**
     * Handle a Blockly event for the current editing target.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    blockListener (e) {
        if (this.editingTarget) {
            this.editingTarget.blocks.blocklyListen(e);
        }
    }

    /**
     * Handle a Blockly event for the flyout.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    flyoutBlockListener (e) {
        this.runtime.flyoutBlocks.blocklyListen(e);
    }

    /**
     * Handle a Blockly event for the flyout to be passed to the monitor container.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    monitorBlockListener (e) {
        // Filter events by type, since monitor blocks only need to listen to these events.
        // Monitor blocks shouldn't be destroyed when flyout blocks are deleted.
        if (['create', 'change'].indexOf(e.type) !== -1) {
            this.runtime.monitorBlocks.blocklyListen(e);
        }
    }

    /**
     * Handle a Blockly event for the variable map.
     * @param {!Blockly.Event} e Any Blockly event.
     */
    variableListener (e) {
        // Filter events by type, since blocks only needs to listen to these
        // var events.
        if (['var_create', 'var_rename', 'var_delete'].indexOf(e.type) !== -1) {
            this.runtime.getTargetForStage().blocks.blocklyListen(e);
        }
    }

    /**
     * Delete all of the flyout blocks.
     */
    clearFlyoutBlocks () {
        this.runtime.flyoutBlocks.deleteAllBlocks();
    }

    /**
     * Set an editing target. An editor UI can use this function to switch
     * between editing different targets, sprites, etc.
     * After switching the editing target, the VM may emit updates
     * to the list of targets and any attached workspace blocks
     * (see `emitTargetsUpdate` and `emitWorkspaceUpdate`).
     * @param {string} targetId Id of target to set as editing.
     */
    setEditingTarget (targetId) {
        // Has the target id changed? If not, exit.
        if (this.editingTarget && targetId === this.editingTarget.id) {
            return;
        }
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            this.editingTarget = target;
            // Emit appropriate UI updates.
            this.emitTargetsUpdate(false /* Don't emit project change */);
            this.emitWorkspaceUpdate();
            this.runtime.setEditingTarget(target);
        }
    }

    /**
     * Called when blocks are dragged from one sprite to another. Adds the blocks to the
     * workspace of the given target.
     * @param {!Array<object>} blocks Blocks to add.
     * @param {!string} targetId Id of target to add blocks to.
     * @param {?string} optFromTargetId Optional target id indicating that blocks are being
     * shared from that target. This is needed for resolving any potential variable conflicts.
     * @returns {!Promise} Promise that resolves when the extensions and blocks have been added.
     */
    shareBlocksToTarget (blocks, targetId, optFromTargetId) {
        const sb3 = require('./serialization/sb3');

        const copiedBlocks = JSON.parse(JSON.stringify(blocks));
        newBlockIds(copiedBlocks);
        const target = this.runtime.getTargetById(targetId);

        if (optFromTargetId) {
            // If the blocks are being shared from another target,
            // resolve any possible variable conflicts that may arise.
            const fromTarget = this.runtime.getTargetById(optFromTargetId);
            fromTarget.resolveVariableSharingConflictsWithTarget(copiedBlocks, target);
        }

        // Create a unique set of extensionIds that are not yet loaded
        const extensionIDs = new Set(copiedBlocks
            .map(b => sb3.getExtensionIdForOpcode(b.opcode))
            .filter(id => !!id) // Remove ids that do not exist
            .filter(id => !this.extensionManager.isExtensionLoaded(id)) // and remove loaded extensions
        );

        // Create an array promises for extensions to load
        const extensionPromises = Array.from(extensionIDs,
            id => this.extensionManager.loadExtensionURL(id)
        );

        return Promise.all(extensionPromises).then(() => {
            copiedBlocks.forEach(block => {
                target.blocks.createBlock(block);
            });
            target.blocks.updateTargetSpecificBlocks(target.isStage);
            if (!optFromTargetId) {
                // No source target means the blocks come from outside the project (e.g. the
                // backpack). Reconcile any variable, list, or broadcast references against
                // what's defined in the project, creating missing definitions on the stage.
                target.fixUpVariableReferences();
            }
        });
    }

    /**
     * Called when costumes are dragged from editing target to another target.
     * Sets the newly added costume as the current costume.
     * @param {!number} costumeIndex Index of the costume of the editing target to share.
     * @param {!string} targetId Id of target to add the costume.
     * @returns {Promise} Promise that resolves when the new costume has been loaded.
     */
    shareCostumeToTarget (costumeIndex, targetId) {
        const originalCostume = this.editingTarget.getCostumes()[costumeIndex];
        const clone = Object.assign({}, originalCostume);
        const md5ext = `${clone.assetId}.${clone.dataFormat}`;
        return loadCostume(md5ext, clone, this.runtime).then(() => {
            const target = this.runtime.getTargetById(targetId);
            if (target) {
                target.addCostume(clone);
                target.setCostume(
                    target.getCostumes().length - 1
                );
            }
        });
    }

    /**
     * Called when sounds are dragged from editing target to another target.
     * @param {!number} soundIndex Index of the sound of the editing target to share.
     * @param {!string} targetId Id of target to add the sound.
     * @returns {Promise} Promise that resolves when the new sound has been loaded.
     */
    shareSoundToTarget (soundIndex, targetId) {
        const originalSound = this.editingTarget.getSounds()[soundIndex];
        const clone = Object.assign({}, originalSound);
        const target = this.runtime.getTargetById(targetId);
        return loadSound(clone, this.runtime, target.sprite.soundBank).then(() => {
            if (target) {
                target.addSound(clone);
                this.emitTargetsUpdate();
            }
        });
    }

    /**
     * Repopulate the workspace with the blocks of the current editingTarget. This
     * allows us to get around bugs like gui#413.
     */
    refreshWorkspace () {
        if (this.editingTarget) {
            this.emitWorkspaceUpdate();
            this.runtime.setEditingTarget(this.editingTarget);
            this.emitTargetsUpdate(false /* Don't emit project change */);
        }
    }

    /**
     * Emit metadata about available targets.
     * An editor UI could use this to display a list of targets and show
     * the currently editing one.
     * @param {bool} triggerProjectChange If true, also emit a project changed event.
     * Disabled selectively by updates that don't affect project serialization.
     * Defaults to true.
     */
    emitTargetsUpdate (triggerProjectChange) {
        if (typeof triggerProjectChange === 'undefined') triggerProjectChange = true;
        this.emit('targetsUpdate', {
            // [[target id, human readable target name], ...].
            targetList: this.runtime.targets
                .filter(
                    // Don't report clones.
                    target => !Object.prototype.hasOwnProperty.call(target, 'isOriginal') || target.isOriginal
                ).map(
                    target => target.toJSON()
                ),
            // Currently editing target id.
            editingTarget: this.editingTarget ? this.editingTarget.id : null
        });
        if (triggerProjectChange) {
            this.runtime.emitProjectChanged();
        }
    }

    /**
     * Emit an Blockly/scratch-blocks compatible XML representation
     * of the current editing target's blocks.
     */
    emitWorkspaceUpdate () {
        // Create a list of broadcast message Ids according to the stage variables
        const stageVariables = this.runtime.getTargetForStage().variables;
        let messageIds = [];
        for (const varId in stageVariables) {
            if (stageVariables[varId].type === Variable.BROADCAST_MESSAGE_TYPE) {
                messageIds.push(varId);
            }
        }
        // Go through all blocks on all targets, removing referenced
        // broadcast ids from the list.
        for (let i = 0; i < this.runtime.targets.length; i++) {
            const currTarget = this.runtime.targets[i];
            const currBlocks = currTarget.blocks._blocks;
            for (const blockId in currBlocks) {
                if (currBlocks[blockId].fields.BROADCAST_OPTION) {
                    const id = currBlocks[blockId].fields.BROADCAST_OPTION.id;
                    const index = messageIds.indexOf(id);
                    if (index !== -1) {
                        messageIds = messageIds.slice(0, index)
                            .concat(messageIds.slice(index + 1));
                    }
                }
            }
        }
        // Anything left in messageIds is not referenced by a block, so delete it.
        for (let i = 0; i < messageIds.length; i++) {
            const id = messageIds[i];
            delete this.runtime.getTargetForStage().variables[id];
        }
        const globalVarMap = Object.assign({}, this.runtime.getTargetForStage().variables);
        const localVarMap = this.editingTarget.isStage ?
            Object.create(null) :
            Object.assign({}, this.editingTarget.variables);

        const globalVariables = Object.keys(globalVarMap).map(k => globalVarMap[k]);
        const localVariables = Object.keys(localVarMap).map(k => localVarMap[k]);
        const workspaceComments = Object.keys(this.editingTarget.comments)
            .map(k => this.editingTarget.comments[k])
            .filter(c => c.blockId === null);

        const xmlString = `<xml xmlns="http://www.w3.org/1999/xhtml">
                            <variables>
                                ${globalVariables.map(v => v.toXML()).join()}
                                ${localVariables.map(v => v.toXML(true)).join()}
                            </variables>
                            ${workspaceComments.map(c => c.toXML()).join()}
                            ${this.editingTarget.blocks.toXML(this.editingTarget.comments)}
                        </xml>`;

        this.emit('workspaceUpdate', {xml: xmlString});
    }

    /**
     * Get a target id for a drawable id. Useful for interacting with the renderer
     * @param {int} drawableId The drawable id to request the target id for
     * @returns {?string} The target id, if found. Will also be null if the target found is the stage.
     */
    getTargetIdForDrawableId (drawableId) {
        const target = this.runtime.getTargetByDrawableId(drawableId);
        if (target &&
            Object.prototype.hasOwnProperty.call(target, 'id') &&
            Object.prototype.hasOwnProperty.call(target, 'isStage') &&
            !target.isStage) {
            return target.id;
        }
        return null;
    }

    /**
     * Reorder target by index. Return whether a change was made.
     * @param {!string} targetIndex Index of the target.
     * @param {!number} newIndex index that the target should be moved to.
     * @returns {boolean} Whether a target was reordered.
     */
    reorderTarget (targetIndex, newIndex) {
        let targets = this.runtime.targets;
        targetIndex = MathUtil.clamp(targetIndex, 0, targets.length - 1);
        newIndex = MathUtil.clamp(newIndex, 0, targets.length - 1);
        if (targetIndex === newIndex) return false;
        const target = targets[targetIndex];
        targets = targets.slice(0, targetIndex).concat(targets.slice(targetIndex + 1));
        targets.splice(newIndex, 0, target);
        this.runtime.targets = targets;
        this.emitTargetsUpdate();
        return true;
    }

    /**
     * Reorder the costumes of a target if it exists. Return whether it succeeded.
     * @param {!string} targetId ID of the target which owns the costumes.
     * @param {!number} costumeIndex index of the costume to move.
     * @param {!number} newIndex index that the costume should be moved to.
     * @returns {boolean} Whether a costume was reordered.
     */
    reorderCostume (targetId, costumeIndex, newIndex) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const reorderSuccessful = target.reorderCostume(costumeIndex, newIndex);
            if (reorderSuccessful) {
                this.runtime.emitProjectChanged();
            }
            return reorderSuccessful;
        }
        return false;
    }

    /**
     * Reorder the sounds of a target if it exists. Return whether it occured.
     * @param {!string} targetId ID of the target which owns the sounds.
     * @param {!number} soundIndex index of the sound to move.
     * @param {!number} newIndex index that the sound should be moved to.
     * @returns {boolean} Whether a sound was reordered.
     */
    reorderSound (targetId, soundIndex, newIndex) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const reorderSuccessful = target.reorderSound(soundIndex, newIndex);
            if (reorderSuccessful) {
                this.runtime.emitProjectChanged();
            }
            return reorderSuccessful;
        }
        return false;
    }

    /**
     * Put a target into a "drag" state, during which its X/Y positions will be unaffected
     * by blocks.
     * @param {string} targetId The id for the target to put into a drag state
     */
    startDrag (targetId) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            this._dragTarget = target;
            target.startDrag();
        }
    }

    /**
     * Remove a target from a drag state, so blocks may begin affecting X/Y position again
     * @param {string} targetId The id for the target to remove from the drag state
     */
    stopDrag (targetId) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            this._dragTarget = null;
            target.stopDrag();
            this.setEditingTarget(target.sprite && target.sprite.clones[0] ?
                target.sprite.clones[0].id : target.id);
        }
    }

    /**
     * Post/edit sprite info for the current editing target or the drag target.
     * @param {object} data An object with sprite info data to set.
     */
    postSpriteInfo (data) {
        if (this._dragTarget) {
            this._dragTarget.postSpriteInfo(data);
        } else {
            this.editingTarget.postSpriteInfo(data);
        }
        // Post sprite info means the gui has changed something about a sprite,
        // either through the sprite info pane fields (e.g. direction, size) or
        // through dragging a sprite on the stage
        // Emit a project changed event.
        this.runtime.emitProjectChanged();
    }

    /**
     * Set a target's variable's value. Return whether it succeeded.
     * @param {!string} targetId ID of the target which owns the variable.
     * @param {!string} variableId ID of the variable to set.
     * @param {!*} value The new value of that variable.
     * @returns {boolean} whether the target and variable were found and updated.
     */
    setVariableValue (targetId, variableId, value) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const variable = target.lookupVariableById(variableId);
            if (variable) {
                variable.value = value;

                if (variable.isCloud) {
                    this.runtime.ioDevices.cloud.requestUpdateVariable(variable.name, variable.value);
                }

                return true;
            }
        }
        return false;
    }

    /**
     * Get a target's variable's value. Return null if the target or variable does not exist.
     * @param {!string} targetId ID of the target which owns the variable.
     * @param {!string} variableId ID of the variable to set.
     * @returns {?*} The value of the variable, or null if it could not be looked up.
     */
    getVariableValue (targetId, variableId) {
        const target = this.runtime.getTargetById(targetId);
        if (target) {
            const variable = target.lookupVariableById(variableId);
            if (variable) {
                return variable.value;
            }
        }
        return null;
    }

    /**
     * OpenBlock / SpotPear: the compiler that turns pack drivers into `.mpy` files where the board loads them
     * (devices/compiled-modules.js). The editor provides it, so the VM carries no WebAssembly.
     * @param {?function(string, object): Promise<?{mpy: Uint8Array}>} compiler - called with a driver's source and
     * `{micropython, march, file}`; resolves to null to send the source as it is. Null turns compiling off.
     */
    setModuleCompiler (compiler) {
        this.runtime.moduleCompiler = compiler || null;
    }

    /**
     * OpenBlock / SpotPear: what joins a fetched pack's package into one module, for a board whose file system has
     * no folders (the micro:bit; docs/design-driver-import-microbit.md). The editor provides it
     * (`flattenLibraries` of `@spotpear/driver-import`).
     * @param {?function(object, Array.<{as: string, text: string}>): Array.<{as: string, text: string}>} flattener -
     * called with the pack's `fetch` and its fetched files; returns the joined files or throws with the reason. Null
     * means such a pack cannot go to such a board.
     */
    setPackageFlattener (flattener) {
        this.runtime.packageFlattener = flattener || null;
    }

    /**
     * Allow VM consumer to configure the ScratchLink socket creator.
     * @param {Function} factory The custom ScratchLink socket factory.
     */
    configureScratchLinkSocketFactory (factory) {
        this.runtime.configureScratchLinkSocketFactory(factory);
    }
}

module.exports = VirtualMachine;
