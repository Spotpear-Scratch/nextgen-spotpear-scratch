/**
 * OpenBlock / SpotPear: attaches the pack layer to a VM and a ScratchBlocks instance (once, at startup):
 *  - the VM's `packResolver` (how a project's recorded packs are found: bundled, then the browser store),
 *  - the hats and shadows of every pack registered from now on (`PACK_ADDED`), defined before the VM appends the
 *    pack's categories to the device so the toolbox never references an undefined block type,
 *  - the packs remembered in this browser, registered again,
 *  - the packs of the parts on the wiring diagram, loaded as the parts are placed (`installWiringPacks`).
 */
import log from '../log';
import {defineBoardScratchBlocks} from '../boards/scratch-blocks';
import {installWiringPacks} from '../wiring/packs';
import {registerCachedPacks, resolveRecordedPack} from './pack-loader';

const installed = new WeakSet();

/**
 * @param {object} ScratchBlocks - scratch-blocks module
 * @param {object} vm - the VM
 * @returns {Promise<Array<object>>} resolves with the remembered packs once they are registered
 */
const installPackSupport = (ScratchBlocks, vm) => {
    if (!vm || !vm.runtime || !vm.runtime.packs || installed.has(vm)) return Promise.resolve([]);
    installed.add(vm);
    vm.runtime.packResolver = resolveRecordedPack;
    vm.on('PACK_ADDED', entry => {
        try {
            defineBoardScratchBlocks(ScratchBlocks, entry.blocks, vm, entry);
        } catch (err) {
            log.warn(`Could not define the blocks of pack ${entry.id}`, err);
        }
    });
    installWiringPacks(vm);
    return registerCachedPacks(vm).catch(err => {
        log.warn('Could not register the remembered packs', err);
        return [];
    });
};

export {installPackSupport};
