/**
 * How the GUI reaches the file and asset operations of the connected board (SpotPear goals 5 and 6).
 *
 * The VM registers a device's peripheral (`CommonPeripheral`) under the device id; it carries
 * `fsList`, `fsStat`, `fsRead`, `fsWrite`, `fsRemove`, `fsMkdir`, `fsRename`, `fsStatvfs`, `assetList`,
 * `assetPut`, `assetRemove`, `factoryReset` and `readMainPy`, each returning a promise that rejects with the
 * board's error message. File contents cross the JSON-RPC boundary as base64.
 */

/**
 * The peripheral of a device, or null when the device is not loaded.
 * @param {VM} vm - the VM.
 * @param {string} deviceId - the device id (possibly vendor-prefixed).
 * @returns {?object} the peripheral.
 */
const getDevicePeripheral = (vm, deviceId) => {
    if (!vm || !vm.runtime || !deviceId) return null;
    const realId = vm.runtime.analysisRealDeviceId ? vm.runtime.analysisRealDeviceId(deviceId) : deviceId;
    return (vm.runtime.peripheralExtensions && vm.runtime.peripheralExtensions[realId]) || null;
};

/**
 * The display size of the current board, for costume conversion.
 * @param {VM} vm - the VM.
 * @param {string} deviceId - the device id.
 * @returns {{width: number, height: number}} the box (128 x 128 without a manifest).
 */
const getDeviceDisplay = (vm, deviceId) => {
    const fallback = {width: 128, height: 128};
    if (!vm || !vm.runtime || !vm.runtime.boards || !deviceId) return fallback;
    const realId = vm.runtime.analysisRealDeviceId ? vm.runtime.analysisRealDeviceId(deviceId) : deviceId;
    const entry = vm.runtime.boards.has && vm.runtime.boards.has(realId) ? vm.runtime.boards.get(realId) : null;
    const display = entry && entry.DeviceClass && entry.DeviceClass.DISPLAY;
    return display || fallback;
};

/**
 * The sprite conversion settings of the current board (`display.spriteBox`, `display.swapGB` of its manifest).
 * @param {VM} vm - the VM.
 * @param {string} deviceId - the device id.
 * @returns {{box: {width: number, height: number}, swapGB: boolean}} the settings (64 x 64, no exchange without a
 * manifest).
 */
const getDeviceSprites = (vm, deviceId) => {
    const fallback = {box: {width: 64, height: 64}, swapGB: false};
    if (!vm || !vm.runtime || !vm.runtime.boards || !deviceId) return fallback;
    const realId = vm.runtime.analysisRealDeviceId ? vm.runtime.analysisRealDeviceId(deviceId) : deviceId;
    const entry = vm.runtime.boards.has && vm.runtime.boards.has(realId) ? vm.runtime.boards.get(realId) : null;
    const settings = entry && entry.DeviceClass && entry.DeviceClass.SPRITES;
    return settings || fallback;
};

/**
 * The sound settings of the current board: the rate project sounds are encoded at unless the Sounds
 * tab chose another for a sound (docs/design-engines-and-packs.md decision 10).
 * @returns {{rate: number}} the settings (16 kHz for every board today).
 */
const getDeviceSounds = () => ({rate: 16000});

/**
 * Call a file operation on the device, rejecting with a readable error when there is no connected board.
 * @param {VM} vm - the VM.
 * @param {string} deviceId - the device id.
 * @param {string} method - the operation (`fsList`, `assetPut`, ...).
 * @param {...*} args - its arguments.
 * @returns {Promise} the operation's result.
 */
const callDevice = (vm, deviceId, method, ...args) => {
    const peripheral = getDevicePeripheral(vm, deviceId);
    if (!peripheral || typeof peripheral[method] !== 'function') {
        return Promise.reject(new Error('The board is not connected'));
    }
    return peripheral[method](...args);
};

/**
 * Base64 text for bytes (chunked so large files do not blow the argument list).
 * @param {Uint8Array} bytes - the data.
 * @returns {string} base64.
 */
const bytesToBase64 = bytes => {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
};

/**
 * Bytes for base64 text.
 * @param {string} text - base64.
 * @returns {Uint8Array} the data.
 */
const base64ToBytes = text => {
    const binary = atob(text || '');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
};

/**
 * Read a File / Blob chosen by the user.
 * @param {Blob} file - the file.
 * @returns {Promise<Uint8Array>} its bytes.
 */
const readFileBytes = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result));
    reader.onerror = () => reject(reader.error || new Error(`Could not read ${file.name}`));
    reader.readAsArrayBuffer(file);
});

/**
 * Hand bytes to the browser as a download.
 * @param {string} name - the file name.
 * @param {Uint8Array} bytes - the contents.
 */
const downloadBytes = (name, bytes) => {
    const blob = new Blob([bytes], {type: 'application/octet-stream'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export {
    base64ToBytes,
    bytesToBase64,
    callDevice,
    downloadBytes,
    getDeviceDisplay,
    getDevicePeripheral,
    getDeviceSounds,
    getDeviceSprites,
    readFileBytes
};
