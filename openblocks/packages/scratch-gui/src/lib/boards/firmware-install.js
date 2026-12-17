/**
 * OpenBlock / SpotPear: a firmware install started from the editor (Board information's Install, the banner's
 * Reflash / Update, the alert's Upload firmware), shown in the upload window in its firmware mode: what is
 * installed, whether the board's files go with it, and the descriptor to install again with.
 */
import {alternativeDescriptor} from './alternative-firmware';

/**
 * What an install writes, for the upload window.
 * @param {?object} board - the board registry entry (`manifest`, `baseUrl`)
 * @param {?object} [alternative] - an entry of `firmware.alternatives` (the SpotPear micro:bit firmware) to install
 * instead of the board's own firmware
 * @returns {{kind: string, version: ?string, erases: boolean, descriptor: ?object}} `kind`: `spotpearMicrobit`
 * (the alternative), `micropython` (the board's maker's own MicroPython, the micro:bit) or `spotpear` (SpotPear
 * Blocks firmware); `erases`: the install wipes the board's files (an image written through the board's USB
 * interface chip replaces the whole flash; esptool writes the bootloader, the partition table and the app, and
 * leaves the filesystem); `descriptor`: the flasher's descriptor, null for the board's own (the VM has it)
 */
const firmwareInstallOf = (board, alternative = null) => {
    const manifest = board && board.manifest ? board.manifest : {};
    const own = manifest.firmware || {};
    const erases = own.flasher === 'daplink';
    if (alternative && board) {
        return {
            kind: 'spotpearMicrobit',
            version: alternative.version || own.version || null,
            erases,
            descriptor: alternativeDescriptor(board, alternative)
        };
    }
    // a board on its maker's own MicroPython (the micro:bit) is known by its banner, as the connect dialog says
    const stock = Boolean(manifest.connection && manifest.connection.probe &&
        manifest.connection.probe.identity === 'uname');
    return {kind: stock ? 'micropython' : 'spotpear', version: own.version || null, erases, descriptor: null};
};

/**
 * Start an install: the VM writes the firmware and reports through the upload events.
 * @param {object} vm - the VM
 * @param {string} deviceId - the device id
 * @param {{descriptor: ?object}} install - from `firmwareInstallOf`
 */
const startFirmwareInstall = (vm, deviceId, install) => {
    vm.uploadFirmwareToPeripheral(deviceId, null, (install && install.descriptor) || null);
};

export {firmwareInstallOf, startFirmwareInstall};
