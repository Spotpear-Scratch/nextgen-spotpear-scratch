/**
 * OpenBlock / SpotPear: kits in the editor (docs/design-kits.md). A kit is a board with parts already joined to
 * it and the packs that drive them, listed in the device library next to its board. Choosing one selects the
 * board, adds the kit's packs, lays its parts out on the Wiring tab and records the kit in the project; the
 * version question then compares the board's versions for what the kit uses (`compareVariants`).
 */
import {
    compareVariants,
    getBundledPack,
    kitDiagram,
    kitUses,
    loadBundledKits,
    loadBundledPacks,
    loadBundledParts,
    localizeKit,
    svgDataUrl,
    withPartVariant
} from '@spotpear/boards';

import log from '../log.js';
import {bundledPackRecord, registerPackInVM} from '../packs/pack-loader';
import {putCachedPack} from '../packs/pack-store';
import {selectDevice} from './select-device';

/**
 * A bundled kit by id.
 * @param {string} id - the kit's id
 * @returns {?object} `{id, kit, icon}`, or null
 */
const bundledKit = id => loadBundledKits().find(entry => entry.id === id) || null;

/**
 * The device library entries of the kits, each after its board's entry.
 * @param {Array<object>} entries - the library's entries (`buildDeviceCatalogue`)
 * @param {string} locale - the app's language
 * @returns {Array<object>} the entries with the kits whose board is listed
 */
const withKitEntries = (entries, locale) => {
    const out = [];
    entries.forEach(entry => {
        out.push(entry);
        loadBundledKits().filter(bundled => bundled.kit.board.id === entry.boardId)
            .forEach(bundled => {
                const kit = localizeKit(bundled.kit, locale);
                out.push(Object.assign({}, entry, {
                    name: kit.name,
                    description: kit.description || entry.description,
                    manufactor: kit.vendor || entry.manufactor,
                    learnMore: kit.learnMoreUrl || entry.learnMore,
                    iconURL: bundled.icon ? svgDataUrl(bundled.icon) : entry.iconURL,
                    kitId: bundled.id,
                    removable: false,
                    tags: entry.tags.concat('kit')
                }));
            });
    });
    return out;
};

/**
 * What the kit uses of its board, from the bundled parts and packs.
 * @param {object} kit - the kit
 * @param {object} manifest - the board's manifest as written
 * @returns {object} `KitUses`
 */
const usesOf = (kit, manifest) => {
    const bundledIds = new Set(loadBundledPacks().map(pack => pack.id));
    const packs = (kit.packs || []).filter(id => bundledIds.has(id)).map(getBundledPack);
    return kitUses(kit, loadBundledParts(), packs, manifest);
};

/**
 * The comparison of a board's versions, for the kit a project is made from or for the board alone.
 * @param {object} vm - the VM
 * @param {string} deviceId - the selected device
 * @param {?string} kitId - the project's kit, or null
 * @param {string} locale - the app's language
 * @returns {?object} `{boardName, variants, comparison, same, kitName, kitDescription, recommended}`, or null for a
 * board with one version
 */
const variantComparison = (vm, deviceId, kitId, locale) => {
    const runtime = vm && vm.runtime;
    const board = runtime && runtime.boards ? runtime.boards.get(runtime.analysisRealDeviceId(deviceId)) : null;
    if (!board) return null;
    const manifest = board.written;
    const all = manifest.variants || [];
    if (all.length < 2) return null;
    const bundled = kitId ? bundledKit(kitId) : null;
    const kit = bundled && bundled.kit.board.id === board.id ? localizeKit(bundled.kit, locale) : null;
    const ids = kit && kit.board.variants ? kit.board.variants : all.map(variant => variant.id);
    const uses = kit ? Object.assign({}, usesOf(kit, manifest), {notes: kit.notes}) : {};
    const comparison = compareVariants(manifest, uses, {variants: ids});
    const part = loadBundledParts()[board.id];
    const variants = ids.map(id => all.find(variant => variant.id === id)).filter(Boolean)
        .map(variant => {
            const drawn = part ? withPartVariant(part, variant.id) : null;
            return {
                id: variant.id,
                name: variant.name,
                looks: variant.looks,
                art: drawn && drawn.artSvg ? svgDataUrl(drawn.artSvg) : null
            };
        });
    return {
        boardName: manifest.name,
        variants,
        comparison,
        same: [...new Set(comparison.same.map(entry => entry.what))],
        kitName: kit ? kit.name : null,
        kitDescription: kit ? kit.description : null,
        recommended: kit ? kit.board.recommended : null
    };
};

/**
 * Choose a kit: its board, then its packs (remembered in the browser like packs added by hand), its parts on the
 * Wiring tab and the kit's record in the project.
 * @param {object} vm - the VM
 * @param {object} entry - the kit's device library entry (`kitId`, and its board's fields)
 * @returns {Promise<boolean>} whether the board is (now) loaded
 */
const selectKit = (vm, entry) => {
    const bundled = bundledKit(entry.kitId);
    if (!bundled) return Promise.resolve(false);
    const kit = bundled.kit;
    return selectDevice(vm, entry).then(loaded => {
        if (!loaded) return false;
        return Promise.all((kit.packs || []).map(id => bundledPackRecord(id)
            .then(record => {
                registerPackInVM(vm, record);
                return putCachedPack({id: record.id, source: 'bundled'});
            })
            .catch(err => log.warn(`Kit ${kit.id}: pack ${id} was not added`, err))))
            .then(() => {
                const diagram = kitDiagram(kit, loadBundledParts(), vm.runtime.wiring);
                if (diagram) vm.replaceWiring(diagram);
                vm.setKit({id: kit.id});
                vm.emit('KIT_CHOSEN', {id: kit.id});
                return true;
            });
    });
};

export {bundledKit, selectKit, variantComparison, withKitEntries};
