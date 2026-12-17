/**
 * OpenBlock / SpotPear: another firmware a board's manifest offers next to its own (`firmware.alternatives`): the
 * SpotPear micro:bit firmware, the official MicroPython for the micro:bit V2 plus the loading of native modules, so
 * that MakeCode extensions with C++ run (firmware-abi.js). Installed the way the board's own firmware is.
 */
import {toFirmwareDescriptor} from '@spotpear/boards';

import {microbitVersionOf, parseSpotPearAbi} from './firmware-abi';

/**
 * The SpotPear firmware a board's manifest offers, if any.
 * @param {?object} board - the board registry entry (`manifest`)
 * @returns {?object} the `firmware.alternatives` entry with an ABI (`{id, name, version, release, abi, requires,
 * images}`), or null
 */
const spotpearFirmwareOf = board => {
    const firmware = board && board.manifest ? board.manifest.firmware : null;
    const alternatives = firmware && Array.isArray(firmware.alternatives) ? firmware.alternatives : [];
    return alternatives.find(alt => alt && typeof alt.abi === 'number' && Array.isArray(alt.images) &&
        alt.images.length) || null;
};

/**
 * The flasher's descriptor of an alternative firmware: the board's own descriptor with the alternative's images.
 * @param {object} board - the board registry entry (`manifest`, `baseUrl`)
 * @param {object} alternative - an entry of `firmware.alternatives`
 * @returns {object} the descriptor (`toFirmwareDescriptor`)
 */
const alternativeDescriptor = (board, alternative) => {
    const own = board.manifest.firmware;
    const firmware = Object.assign({}, own, {
        version: alternative.version || own.version,
        release: alternative.release || own.release,
        images: alternative.images
    });
    delete firmware.universal;
    delete firmware.alternatives;
    return toFirmwareDescriptor(Object.assign({}, board.manifest, {firmware}), board.baseUrl || null);
};

/**
 * What a connected board's firmware is, against the SpotPear firmware of its manifest.
 * @param {?object} alternative - the SpotPear firmware (`spotpearFirmwareOf`)
 * @param {?string} machine - the connected board's `os.uname().machine`
 * @returns {string} `installed` (it runs that firmware's ABI), `offer` (a V2 that could take it), `other-abi`
 * (it runs the SpotPear firmware of another ABI: offer it too), `not-v2` (a V1 or an unknown board) or `none` (the
 * manifest offers no such firmware)
 */
const spotpearFirmwareState = (alternative, machine) => {
    if (!alternative) return 'none';
    const needsV2 = (alternative.requires || []).includes('v2');
    if (needsV2 && microbitVersionOf(machine) !== 'v2') return 'not-v2';
    const abi = parseSpotPearAbi(machine);
    if (abi === alternative.abi) return 'installed';
    return abi === null ? 'offer' : 'other-abi';
};

export {alternativeDescriptor, spotpearFirmwareOf, spotpearFirmwareState};
