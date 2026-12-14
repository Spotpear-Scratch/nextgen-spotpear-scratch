/**
 * The block packs of the parts on the wiring diagram: loaded when a part asks for one, removed when no part
 * does any more, unless blocks still use it or the wiring did not load it.
 */
import {syncWiringPacks} from '../../../../src/lib/wiring/packs';

const C3 = 'spotpear-c3-minitv-144';

/**
 * A stand-in VM.
 * @param {object} state - `wanted` (pack ids of the diagram), `board` (id or null), `used` (pack ids with blocks)
 * @returns {object} the VM, with `registered` (a Set of pack ids)
 */
const fakeVm = state => {
    const registered = new Set(state.registered || []);
    return {
        registered,
        runtime: {
            capabilities: {board: () => (state.board ? {id: state.board} : null)},
            packs: {has: id => registered.has(id)}
        },
        wiringCode: () => ({packs: state.wanted}),
        packInUse: id => (state.used || []).includes(id),
        addBlockPack: pack => registered.add(pack.id),
        removeBlockPack: id => registered.delete(id)
    };
};

describe('syncWiringPacks', () => {
    test('a placed servo loads the servo pack; removing it removes the pack again', async () => {
        const state = {board: C3, wanted: ['c3-header-servo']};
        const vm = fakeVm(state);
        expect(await syncWiringPacks(vm)).toEqual(['c3-header-servo']);
        expect([...vm.registered]).toEqual(['c3-header-servo']);
        expect(await syncWiringPacks(vm)).toEqual([]);
        state.wanted = [];
        await syncWiringPacks(vm);
        expect([...vm.registered]).toEqual([]);
    });

    test('a pack whose blocks are in the program stays, and goes once they are gone', async () => {
        const state = {board: C3, wanted: ['c3-header-servo']};
        const vm = fakeVm(state);
        await syncWiringPacks(vm);
        state.wanted = [];
        state.used = ['c3-header-servo'];
        await syncWiringPacks(vm);
        expect([...vm.registered]).toEqual(['c3-header-servo']);
        state.used = [];
        await syncWiringPacks(vm);
        expect([...vm.registered]).toEqual([]);
    });

    test('a pack the person added is never removed by the wiring', async () => {
        const state = {board: C3, wanted: ['c3-header-servo'], registered: ['c3-header-servo']};
        const vm = fakeVm(state);
        expect(await syncWiringPacks(vm)).toEqual([]);
        state.wanted = [];
        await syncWiringPacks(vm);
        expect([...vm.registered]).toEqual(['c3-header-servo']);
    });

    test('nothing is loaded without a board, for another board, or for a pack that is not bundled', async () => {
        expect(await syncWiringPacks(fakeVm({board: null, wanted: ['c3-header-servo']}))).toEqual([]);
        const other = fakeVm({board: 'spotpear-s3-lcd-128-box', wanted: ['c3-header-servo']});
        expect(await syncWiringPacks(other)).toEqual([]);
        expect([...other.registered]).toEqual([]);
        const unknown = fakeVm({board: C3, wanted: ['no-such-pack']});
        expect(await syncWiringPacks(unknown)).toEqual([]);
    });
});
