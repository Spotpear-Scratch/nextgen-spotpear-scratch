/**
 * OpenBlock / SpotPear: the version of a board that has several (the micro:bit V1 and V2). Which one is in force
 * lives in the VM's board registry (`vm.setBoardVariant`); the choice belongs to the person's hardware, not to
 * the project, so it is remembered in the browser and put in force again at the next start.
 */
import {useEffect, useState} from 'react';
import {boardVariants} from '@spotpear/boards';

const STORAGE_KEY = 'spotpear.boardVariants';

/** The choices made on this page, for a browser without local storage. */
let session = null;

/**
 * @returns {object} board id -> the variant id chosen for it
 */
const storedVariants = () => {
    if (session) return session;
    try {
        const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
        session = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    } catch (error) {
        session = {};
    }
    return session;
};

/**
 * @param {string} boardId - the board's id (its folder)
 * @param {string} variantId - the variant chosen for it
 */
const storeVariant = (boardId, variantId) => {
    session = Object.assign({}, storedVariants(), {[boardId]: variantId});
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch (error) {
        // Kept for this page only.
    }
};

/**
 * The registry entry of a device.
 * @param {object} vm - the VM
 * @param {?string} deviceId - a device id, as the store or a project has it
 * @returns {?object} the entry, or null
 */
const boardOf = (vm, deviceId) => {
    const runtime = vm && vm.runtime;
    if (!runtime || !runtime.boards || !deviceId) return null;
    return runtime.boards.get(runtime.analysisRealDeviceId(deviceId)) || null;
};

/**
 * The versions of a board and the one in force.
 * @param {object} vm - the VM
 * @param {?string} deviceId - a device id
 * @returns {{deviceId: ?string, variants: Array<object>, variant: ?string}} `variants` is empty for a board with
 * one version
 */
const variantState = (vm, deviceId) => {
    const board = boardOf(vm, deviceId);
    if (!board) return {deviceId: null, variants: [], variant: null};
    return {deviceId: board.deviceId, variants: boardVariants(board.written), variant: board.variant};
};

/**
 * Put the remembered versions in force. Safe to call more than once; a remembered version a board no longer has
 * is left alone.
 * @param {object} vm - the VM
 * @returns {Promise} resolved once the boards are as remembered
 */
const applyStoredVariants = vm => {
    const boards = vm && vm.runtime && vm.runtime.boards ? vm.runtime.boards.list() : [];
    const stored = storedVariants();
    return Promise.all(boards.map(board => {
        const wanted = stored[board.id];
        if (!wanted || wanted === board.variant) return null;
        if (!boardVariants(board.written).some(variant => variant.id === wanted)) return null;
        return vm.setBoardVariant(board.deviceId, wanted);
    }));
};

const remembering = new WeakSet();

/**
 * Remember every version that comes into force, also the one a connected board reports about itself (a micro:bit
 * says which processor it has, and the VM follows). Attached once per VM.
 * @param {object} vm - the VM
 */
const rememberVariants = vm => {
    if (!vm || typeof vm.on !== 'function' || remembering.has(vm)) return;
    remembering.add(vm);
    vm.on('BOARD_VARIANT_CHANGED', ({deviceId, variant}) => {
        const board = boardOf(vm, deviceId);
        if (board) storeVariant(board.id, variant);
    });
};

/**
 * Choose the version of a board and remember it.
 * @param {object} vm - the VM
 * @param {string} deviceId - a device id
 * @param {string} variantId - a variant of the board
 * @returns {Promise<boolean>} true when the version in force changed
 */
const chooseVariant = (vm, deviceId, variantId) => {
    const board = boardOf(vm, deviceId);
    if (!board) return Promise.resolve(false);
    storeVariant(board.id, variantId);
    return vm.setBoardVariant(board.deviceId, variantId);
};

/**
 * The versions of the selected board as component state, following `BOARD_VARIANT_CHANGED`.
 * @param {object} vm - the VM
 * @param {?string} deviceId - the selected device
 * @returns {{deviceId: ?string, variants: Array<object>, variant: ?string}} see `variantState`
 */
const useBoardVariant = (vm, deviceId) => {
    const [state, setState] = useState(() => variantState(vm, deviceId));
    useEffect(() => {
        setState(variantState(vm, deviceId));
        if (!vm || typeof vm.on !== 'function') return () => {};
        const update = () => setState(variantState(vm, deviceId));
        vm.on('BOARD_VARIANT_CHANGED', update);
        return () => vm.removeListener('BOARD_VARIANT_CHANGED', update);
    }, [vm, deviceId]);
    return state;
};

export {
    applyStoredVariants,
    chooseVariant,
    rememberVariants,
    storedVariants,
    useBoardVariant,
    variantState
};
