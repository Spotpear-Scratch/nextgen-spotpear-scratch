/**
 * OpenBlock / SpotPear: select a board profile in the VM (the device library's click and the connect dialog's
 * board switch share this). Loading the device makes the VM emit DEVICE_EXTENSION_ADDED, which blocks.jsx turns
 * into the GUI's device state, program mode and toolbox. The project follows a change of board
 * (`vm.switchBoard`, docs/design-board-switch.md); the VM's `BOARD_SWITCHED` opens the summary dialog.
 */
import log from '../log.js';

/**
 * Load a device (a catalogue entry) in the VM, with its bundled extensions.
 * @param {object} vm - the VM
 * @param {object} device - a device catalogue entry (`deviceId`, `deviceExtensions`, `disabled`)
 * @returns {Promise<boolean>} whether the device is (now) loaded
 */
const selectDevice = (vm, device) => {
    const id = device && device.deviceId;
    const extensionManager = vm.extensionManager;
    if (!id || device.disabled) return Promise.resolve(false);
    if (extensionManager.isDeviceLoaded(id)) return Promise.resolve(true);
    return vm.switchBoard(device)
        .then(() => extensionManager.getDeviceExtensionsList())
        .then(() => {
            // Loading the device's bundled extensions can be slow; it runs after the device itself is selected.
            const extensions = device.deviceExtensions;
            if (extensions && extensions.length) vm.installDeviceExtensions(extensions.slice());
            return true;
        })
        .catch(err => {
            log.error('Failed to load device', id, err);
            return false;
        });
};

export {selectDevice};
