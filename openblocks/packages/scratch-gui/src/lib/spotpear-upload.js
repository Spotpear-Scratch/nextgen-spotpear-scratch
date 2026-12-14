/**
 * OpenBlock / SpotPear: start a program upload the way the Upload button does, so the upload dialog's
 * "Upload again" repeats it exactly (docs/design-connect-flow.md decision 32): the project's sprite costumes
 * and sounds travel with the program.
 */
import {prepareSpriteBundles} from './sprite-bundles';
import {prepareSoundBundle} from './sound-bundles';

/**
 * Prepare the sprite and sound bundles, then send the program to the board.
 * @param {VirtualMachine} vm - the VM
 * @param {string} deviceId - the board
 * @param {string} code - the generated program
 * @returns {Promise} resolves once the upload has been handed to the board's link
 */
const startUpload = (vm, deviceId, code) => prepareSpriteBundles(vm, deviceId)
    .then(() => prepareSoundBundle(vm, deviceId, code))
    .then(() => vm.uploadToPeripheral(deviceId, code));

export default startUpload;
