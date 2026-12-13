import keyMirror from 'keymirror';

/**
 * Names for device programming framework types.
 * `arduino`, `python` and `microbit` are kept so project files and VM device
 * descriptors written by OpenBlock still resolve; only `spotpear` (and the
 * generic `microPython`) have a GUI-side implementation in this package.
 * @enum {string}
 */
const DeviceType = keyMirror({
    /**
     * Arduino programming framework
     */
    arduino: null,

    /**
     * Standard Python programming framework
     */
    python: null,

    /**
     * MicroPython programming framework
     */
    microPython: null,

    /**
     * micro:bit programming framework
     * Upload tools, etc. are different from standard MicroPython
     */
    microbit: null,

    /**
     * SpotPear programming framework
     * Upload tools, etc. are different from standard MicroPython
     */
    spotpear: null
});

/**
 * Map a device type to the code editor language id used by the code editor.
 * @param {DeviceType} deviceType - the type of the selected device.
 * @returns {string} the code editor language id, or 'null' when there is no code view.
 */
const getLanguageFromDeviceType = deviceType => {
    if (deviceType === DeviceType.arduino) {
        return 'cpp';
    } else if (deviceType === DeviceType.python) {
        return 'python';
    } else if (deviceType === DeviceType.microPython ||
        deviceType === DeviceType.microbit ||
        deviceType === DeviceType.spotpear) {
        return 'python';
    } else if (deviceType) {
        // Boards defined by a manifest use their device id as type; they are all MicroPython boards.
        return 'python';
    }
    return 'null';
};

export {getLanguageFromDeviceType, DeviceType};
