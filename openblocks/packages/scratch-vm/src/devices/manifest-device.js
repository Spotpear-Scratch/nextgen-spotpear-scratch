const Buffer = require('buffer').Buffer;
const {toDeviceInfo, toFirmwareDescriptor, toLibraryInfo} = require('@spotpear/boards');

const CommonPeripheral = require('./common/common-peripheral');
const {packDeviceInfo} = require('./pack-registry');
const {driversForProgram} = require('./drivers');
const {spriteBundlesForProgram} = require('./sprites');
const {soundsForProgram} = require('./sounds');
const {projectSprites, projectCostumes, projectBackdrops, projectSounds} = require('./project-menus');
const {enabledEngineItems} = require('./workspace-engines');

/**
 * Menus that list the board's flash asset store (goal 5). A category menu becomes dynamic when its
 * catalogue entry carries `"dynamic": "assets" | "assets:image" | "assets:sound"` (the schema hook
 * proposed to `@spotpear/boards`), or, until the block validator accepts that key, when it is named
 * `assets`, `assetImages` or `assetSounds` with an empty `items` list. The device's method named
 * here is called by scratch-blocks each time the dropdown opens (see `_prepareMenuInfo`).
 */
const ASSET_MENU_FUNCTIONS = {
    'assets': 'assetMenuAll',
    'assets:image': 'assetMenuImages',
    'assets:sound': 'assetMenuSounds'
};
const ASSET_MENU_NAMES = {
    assets: 'assets',
    assetImages: 'assets:image',
    assetSounds: 'assets:sound'
};

/**
 * Which asset menu (if any) a catalogue menu asks for.
 * @param {string} name - the menu name
 * @param {?object} menu - the catalogue entry (`{items, acceptReporters, dynamic?}`)
 * @returns {?string} the device method to call, or null for a static menu
 */
const assetMenuFunction = function (name, menu) {
    if (!menu) return null;
    const key = menu.dynamic ||
        ((!menu.items || menu.items.length === 0) ? ASSET_MENU_NAMES[name] : null);
    return key ? (ASSET_MENU_FUNCTIONS[key] || null) : null;
};

/** The device methods behind the `project:<kind>` menu sources (devices/project-menus.js, TODO 27). */
const PROJECT_MENU_FUNCTIONS = {
    sprites: 'projectSpritesMenu',
    costumes: 'projectCostumesMenu',
    backdrops: 'projectBackdropsMenu',
    sounds: 'projectSoundsMenu'
};

/**
 * The device method behind an `engines:<protocol>:enabled` menu source (devices/workspace-engines.js, TODO 66).
 * @param {string} protocol - the protocol (`audio` for the sound outputs)
 * @returns {string} the method name
 */
const enabledEnginesFunctionName = protocol => `enabledEnginesMenu_${protocol.replace(/-/g, '_')}`;

/**
 * Which device method (if any) fills a catalogue menu when its dropdown opens: the asset store menus, the
 * project name menus, the enabled-engine menus.
 * @param {string} name - the menu name
 * @param {?object} menu - the catalogue entry (`{items, acceptReporters, source?, dynamic?}`)
 * @returns {?{fn: string, protocol: ?string}} the method to call (and the protocol for engine menus), or null
 */
const dynamicMenuFunction = function (name, menu) {
    const asset = assetMenuFunction(name, menu);
    if (asset) return {fn: asset, protocol: null};
    const source = menu && typeof menu.source === 'string' ? menu.source : '';
    if (source.startsWith('project:')) {
        const fn = PROJECT_MENU_FUNCTIONS[source.slice('project:'.length)];
        return fn ? {fn, protocol: null} : null;
    }
    const enabled = /^engines:([a-z0-9-]+):enabled$/.exec(source);
    if (enabled) return {fn: enabledEnginesFunctionName(enabled[1]), protocol: enabled[1]};
    return null;
};

/**
 * The size of the board's display for asset conversion: the manifest's `display: {width, height}` when
 * present, else a `display-<w>x<h>` feature, else 128 x 128.
 * @param {object} manifest - a board manifest
 * @returns {{width: number, height: number}} the box costumes are fitted into
 */
const displayBox = function (manifest) {
    const display = manifest.display;
    if (display && display.width > 0 && display.height > 0) {
        return {width: display.width, height: display.height};
    }
    for (const feature of (manifest.features || [])) {
        const match = /^display-(\d+)x(\d+)$/.exec(feature);
        if (match) return {width: parseInt(match[1], 10), height: parseInt(match[2], 10)};
    }
    return {width: 128, height: 128};
};

/**
 * Sprite conversion settings of a board.
 * @param {object} manifest - the board manifest.
 * @returns {{box: {width: number, height: number}, swapGB: boolean}} the sprite box and channel exchange.
 */
const spriteSettings = function (manifest) {
    const display = manifest.display || {};
    const screen = displayBox(manifest);
    const box = display.spriteBox && display.spriteBox.width > 0 && display.spriteBox.height > 0 ?
        {width: display.spriteBox.width, height: display.spriteBox.height} :
        {width: Math.floor(screen.width / 2), height: Math.floor(screen.height / 2)};
    return {box, swapGB: display.swapGB === true};
};

/**
 * Build the VM device class for a board described by a manifest and a block catalogue (`@spotpear/boards`).
 * The class has the shape the extension manager expects of a device: an instance `DEVICE_ID`, static
 * `LIBRARY_INFO` (device library metadata) and `FIRMWARE` (flash images), and `getInfo()` returning one
 * extension-metadata entry per block category. Device blocks are turned into code, not executed, so the
 * class has no block implementation methods.
 * @param {object} manifest - a validated board manifest
 * @param {object} blocks - the board's validated block catalogue
 * @param {?string} baseUrl - the manifest's location or folder, to resolve the firmware image URLs
 * @returns {typeof ManifestDevice} the device class
 */
const createManifestDeviceClass = function (manifest, blocks, baseUrl) {
    const libraryInfo = toLibraryInfo(manifest);
    const firmware = toFirmwareDescriptor(manifest, baseUrl);
    const pnpidList = libraryInfo.pnpidList;
    const serialConfig = libraryInfo.serialConfig;
    const deviceOpt = {type: manifest.deviceId};

    class ManifestPeripheral extends CommonPeripheral {
        /**
         * @param {Runtime} runtime - the runtime
         * @param {string} deviceId - the id of the device
         * @param {string} originalDeviceId - the original id of the peripheral, like xxx_arduinoUno
         */
        constructor (runtime, deviceId, originalDeviceId) {
            super(runtime, deviceId, originalDeviceId, pnpidList, serialConfig, deviceOpt, firmware);
        }

        /**
         * Upload a program, preceded by the driver modules of the packs it imports (written to `/lib/` when
         * missing or changed; see devices/drivers.js).
         * @param {string} code - the program.
         */
        upload (code) {
            if (!this._serialport) return;
            const drivers = driversForProgram(this._runtime, manifest.id, code);
            const sprites = spriteBundlesForProgram(this._runtime, code);
            const sounds = soundsForProgram(this._runtime, code);
            const base64Str = Buffer.from(code).toString('base64');
            this._serialport.upload(base64Str, Object.assign({}, this.deviceOpt, {drivers, sprites, sounds}), 'base64');
        }
    }

    class ManifestDevice {
        /**
         * @returns {string} - the ID of this device.
         */
        get DEVICE_ID () {
            return manifest.deviceId;
        }

        /**
         * @returns {?object} - descriptor of the realtime firmware images for this device, null without firmware.
         */
        static get FIRMWARE () {
            return firmware;
        }

        /**
         * @returns {object} - metadata used by the device library.
         */
        static get LIBRARY_INFO () {
            return Object.assign({}, libraryInfo, {
                pnpidList: pnpidList.slice(),
                programMode: libraryInfo.programMode.slice()
            });
        }

        /**
         * @returns {object} - the board's manifest.
         */
        static get MANIFEST () {
            return manifest;
        }

        /**
         * @returns {object} - the board's block catalogue.
         */
        static get BLOCKS () {
            return blocks;
        }

        /**
         * @returns {{width: number, height: number}} - the display size costumes are converted for.
         */
        static get DISPLAY () {
            return displayBox(manifest);
        }

        /**
         * @returns {{box: {width: number, height: number}, swapGB: boolean}} - how sprite costumes are converted:
         * the box they are scaled into (`display.spriteBox`, default half the display) and whether the panel
         * shows green and blue exchanged (`display.swapGB`).
         */
        static get SPRITES () {
            return spriteSettings(manifest);
        }

        /**
         * @param {Runtime} runtime - the runtime.
         * @param {string} originalDeviceId - the original id of the peripheral, like xxx_arduinoUno
         */
        constructor (runtime, originalDeviceId) {
            this.runtime = runtime;
            this._peripheral = new ManifestPeripheral(this.runtime, this.DEVICE_ID, originalDeviceId);
        }

        /**
         * @returns {Array.<object>} metadata for this device and its blocks, one entry per category: the board's
         * categories followed by those of the block packs registered for this board. Fresh objects on every call:
         * the extension manager annotates what it receives.
         */
        getInfo () {
            const info = toDeviceInfo(manifest, blocks);
            if (this.runtime.packs) {
                this.runtime.packs.forBoard(manifest.id).forEach(entry => {
                    info.push(...packDeviceInfo(manifest, entry));
                });
            }
            // Capability badges and hover tooltips (devices/capabilities.js) on every block, board and pack.
            if (this.runtime.capabilities) this.runtime.capabilities.annotate(info, manifest.deviceId);
            // Menus filled when the dropdown opens (the asset store, the project's names, the enabled engines):
            // replace the static items with the name of the device method, for the board's categories and the
            // packs' (each pack's categories follow the board's, in registration order).
            const catalogues = [blocks].concat(
                this.runtime.packs ? this.runtime.packs.forBoard(manifest.id).map(entry => entry.blocks) : []);
            let offset = 0;
            catalogues.forEach(catalogue => {
                catalogue.categories.forEach((category, i) => {
                    const target = info[offset + i];
                    Object.keys(category.menus || {}).forEach(name => {
                        const dynamic = dynamicMenuFunction(name, category.menus[name]);
                        if (!dynamic || !target || !target.menus || !target.menus[name]) return;
                        if (dynamic.protocol !== null && typeof this[dynamic.fn] !== 'function') {
                            this[dynamic.fn] = targetId => this.enabledEnginesMenu(dynamic.protocol, targetId);
                        }
                        target.menus[name].items = dynamic.fn;
                    });
                });
                offset += catalogue.categories.length;
            });
            return info;
        }

        /**
         * `project:sprites`: the project's sprite names (devices/project-menus.js).
         * @returns {Array<{text: string, value: string}>} the items
         */
        projectSpritesMenu () {
            return projectSprites(this.runtime);
        }

        /**
         * `project:costumes`: the costume names of the project's sprites, the editing sprite's first.
         * @param {?string} targetId - the target being edited
         * @returns {Array<{text: string, value: string}>} the items
         */
        projectCostumesMenu (targetId) {
            return projectCostumes(this.runtime, targetId);
        }

        /**
         * `project:backdrops`: the stage's costume names (devices/project-menus.js).
         * @returns {Array.<{text: string, value: string}>} the items
         */
        projectBackdropsMenu () {
            return projectBackdrops(this.runtime);
        }

        /**
         * `project:sounds`: the sound names of the project, the editing target's first.
         * @param {?string} targetId - the target being edited
         * @returns {Array<{text: string, value: string}>} the items
         */
        projectSoundsMenu (targetId) {
            return projectSounds(this.runtime, targetId);
        }

        /**
         * `engines:<protocol>:enabled`: the instances that exist for the editing target's blocks
         * (devices/workspace-engines.js). `getInfo()` installs one `enabledEnginesMenu_<protocol>` method per
         * protocol the catalogues name.
         * @param {string} protocol - the protocol (`audio` for the sound outputs)
         * @param {?string} targetId - the target being edited
         * @returns {Array<{text: string, value: string}>} the items
         */
        enabledEnginesMenu (protocol, targetId) {
            const target = (targetId && this.runtime.getTargetById(targetId)) ||
                this.runtime.getEditingTarget() || null;
            return enabledEngineItems(this.runtime, manifest, blocks, protocol, target);
        }

        /**
         * The peripheral behind this device, which carries the file and asset operations
         * (`fsList`, `fsRead`, ..., `assetList`, `assetPut`, `assetRemove`, `factoryReset`, `readMainPy`).
         * @returns {CommonPeripheral} the peripheral.
         */
        get peripheral () {
            return this._peripheral;
        }

        /**
         * Menu items for the assets of a kind, from the index the peripheral last saw. A dropdown needs at
         * least one option, so an empty store yields a placeholder.
         * @param {?string} kind - `image`, `sound` or null for all
         * @returns {Array<{text: string, value: string}>} the items
         */
        assetMenu (kind) {
            const items = this._peripheral.assetIndex
                .filter(asset => !kind || asset.kind === kind)
                .map(asset => ({text: asset.name, value: asset.name}));
            return items.length > 0 ? items : [{text: '(no assets)', value: ''}];
        }

        assetMenuAll () {
            return this.assetMenu(null);
        }

        assetMenuImages () {
            return this.assetMenu('image');
        }

        assetMenuSounds () {
            return this.assetMenu('sound');
        }
    }

    return ManifestDevice;
};

module.exports = createManifestDeviceClass;
