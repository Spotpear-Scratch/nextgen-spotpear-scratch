/**
 * OpenBlock / SpotPear: the startup step for `?boardurl=` (design-packs-and-capabilities.md "Boards from a URL"
 * decision 4): add the board the address names, refresh the device library and select the board the way the
 * library does (`loadDeviceURL`, then the device id in the store).
 */
import log from '../log.js';
import {buildDeviceCatalogue} from './catalogue';
import {addBoardFromStartupUrl} from './board-url-param';

/**
 * Select a device library entry: what DeviceLibrary.requestLoadDevice does.
 * @param {object} vm - the VM
 * @param {object} item - the catalogue entry
 * @param {Function} onDeviceSelected - `(deviceId) => void`, the store update
 * @returns {Promise<void>} resolved once the device is loaded and selected
 */
const selectBoard = (vm, item, onDeviceSelected) => {
    const manager = vm.extensionManager;
    if (!item || item.disabled) return Promise.resolve();
    const select = () => {
        if (item.deviceExtensions && item.deviceExtensions.length) {
            vm.installDeviceExtensions(item.deviceExtensions.slice());
        }
        if (onDeviceSelected) onDeviceSelected(item.deviceId);
    };
    if (manager.isDeviceLoaded(item.deviceId)) {
        select();
        return Promise.resolve();
    }
    return manager.loadDeviceURL(item).then(select);
};

/**
 * @param {object} vm - the VM
 * @param {Function} onSetDeviceData - the store update for the device library
 * @param {Function} onDeviceSelected - `(deviceId) => void`
 * @param {object} [deps] - test hooks passed to `addBoardFromStartupUrl`
 * @returns {Promise<?string>} the selected board's device id, null when the address names none or it failed
 */
const addBoardFromAddress = (vm, onSetDeviceData, onDeviceSelected, deps = {}) =>
    addBoardFromStartupUrl(vm, deps)
        .then(deviceId => {
            if (!deviceId) return null;
            const data = buildDeviceCatalogue(vm);
            onSetDeviceData(data);
            const item = data.find(entry => entry.deviceId === deviceId);
            return selectBoard(vm, item, onDeviceSelected).then(() => deviceId);
        })
        .catch(err => {
            log.warn('The board named in the address was not added', err);
            return null;
        });

export {addBoardFromAddress, selectBoard};
