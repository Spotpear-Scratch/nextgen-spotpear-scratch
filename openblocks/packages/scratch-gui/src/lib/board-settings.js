/**
 * OpenBlock / SpotPear: the Board settings dialog's side of the board settings (`manifest.settings`, the micro:bit's
 * Bluetooth security). The VM keeps the values and works out the one in force (`vm.boardSettings()`); this module
 * turns that into what the dialog shows, says whether the selected board has settings (the Settings menu offers the
 * dialog only then) and opens the dialog.
 */
import {useEffect, useState} from 'react';

const OPEN_EVENT = 'spotpear-open-board-settings';

// What changes the board, the settings in force or what the connected board can apply.
const EVENTS = ['BOARD_SETTINGS_CHANGED', 'PACK_ADDED', 'PACK_REMOVED', 'BOARD_COMPATIBILITY',
    'PERIPHERAL_CONNECTED', 'PERIPHERAL_DISCONNECTED', 'DEVICE_EXTENSION_ADDED', 'DEVICE_EXTENSION_REMOVED'];

/**
 * Whether a board of the registry declares settings.
 * @param {object} vm - the VM
 * @param {?string} deviceId - the selected device
 * @returns {boolean} true when the dialog has something to show
 */
const hasBoardSettings = (vm, deviceId) => {
    const boards = vm && vm.runtime && vm.runtime.boards;
    const board = boards && deviceId ? boards.get(vm.runtime.analysisRealDeviceId(deviceId)) : null;
    return Boolean(board && board.manifest.settings && board.manifest.settings.length);
};

/**
 * Where a value came from, as the dialog says it.
 * @param {string} source - `default`, `user` or `extension:<pack id>`
 * @param {object} vm - the VM, for the extension's name
 * @returns {{kind: string, name: ?string}} `default`, `user` or `extension` with the pack's name
 */
const sourceOf = (source, vm) => {
    if (source === 'default' || source === 'user') return {kind: source, name: null};
    const id = source.replace(/^extension:/, '');
    const entry = vm.runtime.packs && vm.runtime.packs.get(id);
    return {kind: 'extension', name: entry && entry.pack ? entry.pack.name : id};
};

/**
 * What the Board settings dialog shows for the selected board.
 * @param {object} vm - the VM
 * @returns {?object} `{boardName, connected, settings}`, or null when the board has no settings. Each setting:
 * `{id, label, description, value, isDefault, source: {kind, name}, options: [{value, label, description}], raw:
 * the raw names and values of the option in force, module, firmwareMissing, notices}`; a notice is
 * `{kind, names, value, values}` with the extensions' names
 */
const boardSettingsView = vm => {
    if (!vm || typeof vm.boardSettings !== 'function') return null;
    const {board, settings, notices} = vm.boardSettings();
    if (!board || !settings.length) return null;
    const checker = vm.runtime.capabilities;
    const compatibility = checker && checker.compatibility;
    const connected = compatibility && compatibility.boardId === board.id ? compatibility : null;
    const nameOf = source => (source === 'user' ? null : sourceOf(source, vm).name);
    return {
        boardName: board.manifest.name,
        connected: Boolean(connected),
        settings: settings.map(entry => {
            const {setting} = entry;
            const module = setting.requires ? setting.requires.module : null;
            const option = setting.options.find(item => item.value === entry.value);
            return {
                id: entry.id,
                label: setting.label,
                description: setting.description || null,
                value: entry.value,
                isDefault: entry.isDefault,
                source: sourceOf(entry.source, vm),
                options: setting.options.map(item => ({
                    value: item.value,
                    label: item.label,
                    description: item.description || null,
                    isDefault: item.value === setting.default
                })),
                raw: (option && option.raw) || [],
                module,
                firmwareMissing: Boolean(module && connected && connected.modules &&
                    connected.modules[module] === false),
                notices: notices.filter(notice => notice.setting === entry.id).map(notice => ({
                    kind: notice.kind,
                    names: notice.sources.map(nameOf),
                    value: notice.value,
                    values: notice.values || null
                }))
            };
        })
    };
};

/**
 * React hook: the dialog's view, again on every change and whenever `open` changes.
 * @param {object} vm - the VM
 * @param {boolean} open - whether the dialog is open
 * @returns {?object} `boardSettingsView`
 */
const useBoardSettings = (vm, open) => {
    const [view, setView] = useState(() => boardSettingsView(vm));
    useEffect(() => {
        if (!vm || typeof vm.on !== 'function') return;
        const update = () => setView(boardSettingsView(vm));
        update();
        EVENTS.forEach(event => vm.on(event, update));
        return () => EVENTS.forEach(event => vm.removeListener(event, update));
    }, [vm, open]);
    return view;
};

/** Open the Board settings dialog (the Settings menu's item). */
const openBoardSettings = () => window.dispatchEvent(new CustomEvent(OPEN_EVENT));

/**
 * Listen for `openBoardSettings()`.
 * @param {function} handler - called when the dialog is asked for
 * @returns {function} stop listening
 */
const onOpenBoardSettings = handler => {
    window.addEventListener(OPEN_EVENT, handler);
    return () => window.removeEventListener(OPEN_EVENT, handler);
};

export {boardSettingsView, hasBoardSettings, onOpenBoardSettings, openBoardSettings, useBoardSettings};
