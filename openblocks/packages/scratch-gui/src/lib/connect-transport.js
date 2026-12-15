/**
 * OpenBlock / SpotPear: how the connect dialog reaches a board, by USB cable or by Bluetooth
 * (docs/design-connect-flow.md, decisions 35-39; mock-up approved on 2026-12-16).
 *
 * The dialog asks only when the answer matters: the browser has a cable route and Bluetooth, and the board can be
 * reached over Bluetooth (its manifest has `ble-direct`, or the person said they use a Bluetooth bridge). What was
 * chosen is remembered per board, in the browser's local storage; where that is not available the dialog asks each
 * time.
 */

const PREFIX = 'spotpear.connect.';
const BRIDGE_KEY = `${PREFIX}bleBridge`;

/** The two answers: by cable (Web Serial, or the WebUSB polyfill on Android) or by Bluetooth. */
const CONNECT_BY = Object.freeze({cable: 'cable', bluetooth: 'bluetooth'});

const browserNavigator = () => (typeof navigator === 'undefined' ? null : navigator);

const storage = () => {
    try {
        return typeof window === 'undefined' ? null : window.localStorage;
    } catch (error) {
        return null; // a sandboxed frame may refuse local storage
    }
};

const read = key => {
    const store = storage();
    try {
        return store ? store.getItem(key) : null;
    } catch (error) {
        return null;
    }
};

const write = (key, value) => {
    const store = storage();
    try {
        if (!store) return;
        if (value === null) store.removeItem(key);
        else store.setItem(key, value);
    } catch (error) {
        // Not kept: the dialog asks again next time.
    }
};

/**
 * @returns {boolean} whether the person said they use a Bluetooth bridge (Settings > Bluetooth bridge)
 */
const usesBluetoothBridge = () => read(BRIDGE_KEY) === 'true';

/**
 * @param {boolean} value - whether the person uses a Bluetooth bridge
 */
const setUsesBluetoothBridge = value => write(BRIDGE_KEY, value ? 'true' : null);

/**
 * Whether the connect dialog asks how the board is connected.
 * @param {?object} manifest - the selected board's manifest
 * @param {object} [options] - where the answer comes from
 * @param {?object} [options.nav] - the browser's navigator
 * @param {boolean} [options.bridge] - the person uses a Bluetooth bridge
 * @returns {boolean} true when both routes exist in this browser and the board can be reached over Bluetooth
 */
const offersTransportChoice = (manifest, {nav = browserNavigator(), bridge = usesBluetoothBridge()} = {}) => {
    if (!nav || !manifest) return false;
    const hasCable = 'serial' in nav || 'usb' in nav;
    if (!hasCable || !('bluetooth' in nav)) return false;
    const features = manifest.features || [];
    return features.includes('ble-direct') || Boolean(bridge);
};

/**
 * The transport device-link opens for an answer. The cable is named outright, so a stored `spotpear.transport`
 * override does not turn the "USB cable" answer into Bluetooth.
 * @param {?string} connectBy - a CONNECT_BY value, or null (the dialog did not ask)
 * @param {?object} [nav] - the browser's navigator
 * @returns {?string} `serial`, `usb`, `ble`, or null (device-link decides)
 */
const transportFor = (connectBy, nav = browserNavigator()) => {
    if (connectBy === CONNECT_BY.bluetooth) return 'ble';
    if (connectBy === CONNECT_BY.cable) return nav && 'serial' in nav ? 'serial' : 'usb';
    return null;
};

/**
 * What was chosen last for a board, and whether to use it without asking.
 * @param {string} boardId - the manifest id
 * @returns {{last: ?string, remember: boolean}} the last answer and the remember choice
 */
const rememberedChoice = boardId => {
    const last = read(`${PREFIX}${boardId}.last`);
    return {
        last: Object.values(CONNECT_BY).includes(last) ? last : null,
        remember: read(`${PREFIX}${boardId}.remember`) === 'true'
    };
};

/**
 * Keep an answer for a board.
 * @param {string} boardId - the manifest id
 * @param {string} connectBy - a CONNECT_BY value
 * @param {boolean} remember - use it next time without asking
 */
const rememberChoice = (boardId, connectBy, remember) => {
    write(`${PREFIX}${boardId}.last`, connectBy);
    write(`${PREFIX}${boardId}.remember`, remember ? 'true' : null);
};

/**
 * Ask again next time (the dialog's "Connect another way").
 * @param {string} boardId - the manifest id
 */
const forgetChoice = boardId => write(`${PREFIX}${boardId}.remember`, null);

/**
 * Whether a connection cannot install board software: a board reached straight over Bluetooth runs only the
 * serial service, it has no reset lines and no bootloader to write to. A bridge drives the board's reset lines
 * and can.
 * @param {?object} connection - the verdict's `connection` (device-link `describeConnection`)
 * @returns {boolean} true when installing needs the USB cable
 */
const needsCable = connection => Boolean(connection && connection.bluetooth && connection.bluetooth.via === 'direct');

export {
    CONNECT_BY,
    forgetChoice,
    needsCable,
    offersTransportChoice,
    rememberChoice,
    rememberedChoice,
    setUsesBluetoothBridge,
    transportFor,
    usesBluetoothBridge
};
