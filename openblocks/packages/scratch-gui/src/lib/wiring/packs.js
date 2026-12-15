/**
 * OpenBlock / SpotPear: the block packs of the parts on the wiring diagram (docs/design-wiring.md decision 36c).
 * Placing a part that names a pack loads the pack, so its blocks are in the palette without a visit to the pack
 * library. When the last such part leaves the diagram the pack goes too, but only when the wiring had loaded it
 * and no block of the project uses it; a pack with blocks in use stays until a later change of the diagram finds
 * it unused.
 */
import {packAppliesToBoard} from '@spotpear/boards';

import log from '../log';
import {bundledPackRecord, registerPackInVM} from '../packs/pack-loader';

const loadedByWiring = new WeakMap();

/**
 * Bring the VM's packs in line with the diagram.
 * @param {object} vm - the VM
 * @returns {Promise<Array<string>>} the ids of the packs this call loaded
 */
const syncWiringPacks = vm => {
    const board = vm.runtime.capabilities.board();
    if (!board) return Promise.resolve([]);
    if (!loadedByWiring.has(vm)) loadedByWiring.set(vm, new Set());
    const mine = loadedByWiring.get(vm);
    const wanted = vm.wiringCode().packs;
    mine.forEach(id => {
        if (wanted.includes(id)) return;
        if (!vm.runtime.packs.has(id)) {
            mine.delete(id);
        } else if (!vm.packInUse(id)) {
            vm.removeBlockPack(id);
            mine.delete(id);
        }
    });
    const missing = wanted.filter(id => !vm.runtime.packs.has(id));
    return Promise.all(missing.map(id => Promise.resolve()
        .then(() => bundledPackRecord(id))
        .then(record => {
            if (!packAppliesToBoard(record.pack, board.id) || !registerPackInVM(vm, record)) return null;
            mine.add(id);
            return id;
        })
        .catch(err => {
            log.warn(`syncWiringPacks: the pack ${id} of a placed part could not be loaded`, err);
            return null;
        })
    )).then(ids => ids.filter(id => id !== null));
};

/**
 * Keep the packs in line with the diagram from now on: after every change of the diagram, and when a board is
 * loaded (a project brings its diagram before its board).
 * @param {object} vm - the VM
 */
const installWiringPacks = vm => {
    const sync = () => syncWiringPacks(vm);
    vm.on('WIRING_CHANGED', sync);
    vm.on('DEVICE_EXTENSION_ADDED', sync);
};

export {installWiringPacks, syncWiringPacks};
