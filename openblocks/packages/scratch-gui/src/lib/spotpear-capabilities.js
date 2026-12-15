/**
 * OpenBlock / SpotPear: the GUI side of the capability check and the connect policy (TODO 38, 40, 41). The VM
 * owns the state (`runtime.capabilities`: the last report, the connect-policy result, the upload gate); this
 * module lets React components read it and re-render when `CAPABILITY_UPDATE`, `BOARD_COMPATIBILITY`,
 * `CAPABILITY_CHECKING` or a disconnect arrive, and launches the actions (refresh, reflash).
 */
import {useEffect, useState} from 'react';
import {translateText, translateVerdicts} from './spotpear-l10n';
import {pinPlanReasons} from './spotpear-pin-plan';

// PROJECT_CHANGED covers blocks added to or removed from the program (the upload gate depends on them).
const EVENTS = ['CAPABILITY_UPDATE', 'BOARD_COMPATIBILITY', 'CAPABILITY_CHECKING', 'PERIPHERAL_DISCONNECTED',
    'PERIPHERAL_CONNECTED', 'PACK_ADDED', 'PACK_REMOVED', 'PROJECT_CHANGED', 'WIRING_CHANGED'];

/**
 * A snapshot of what the VM knows.
 * @param {object} vm - the VM
 * @returns {{report: ?object, compatibility: ?object, checking: boolean, uploadBlock: object}} the state
 */
const capabilityState = vm => {
    const checker = vm && vm.runtime && vm.runtime.capabilities;
    if (!checker) {
        const uploadBlock = {blocked: false, reasons: [], opcodes: []};
        return {report: null, compatibility: null, checking: false, uploadBlock};
    }
    return {
        report: checker.report,
        compatibility: checker.compatibility,
        checking: checker.checking,
        uploadBlock: checker.uploadBlock()
    };
};

/**
 * Subscribe to the VM's capability events.
 * @param {object} vm - the VM
 * @param {function} listener - called with the new state on every change
 * @returns {function} unsubscribe
 */
const subscribeCapabilities = (vm, listener) => {
    if (!vm || typeof vm.on !== 'function') return () => {};
    const handler = () => listener(capabilityState(vm));
    EVENTS.forEach(event => vm.on(event, handler));
    return () => EVENTS.forEach(event => vm.removeListener(event, handler));
};

/**
 * React hook: the capability state, re-rendered on every change.
 * @param {object} vm - the VM
 * @returns {object} `{report, compatibility, checking, uploadBlock}`
 */
const useCapabilities = vm => {
    const [state, setState] = useState(() => capabilityState(vm));
    useEffect(() => {
        setState(capabilityState(vm));
        return subscribeCapabilities(vm, setState);
    }, [vm]);
    return state;
};

/**
 * Run the live check (the Refresh button). Errors are logged by the VM; the promise never rejects.
 * @param {object} vm - the VM
 * @returns {Promise<?object>} the report
 */
const refreshCapabilities = vm => {
    if (!vm || typeof vm.checkCapabilities !== 'function') return Promise.resolve(null);
    return vm.checkCapabilities({live: true}).catch(() => null);
};

/**
 * Why an upload cannot start right now, for the Upload button's tooltip and the alert.
 * @param {object} vm - the VM
 * @param {string} [locale] - the app's language; the reasons are said in it where the language pack has them
 * @returns {?string} the reasons, one per line, or null when the upload may proceed
 */
const uploadBlockedReason = (vm, locale = 'en') => {
    const {uploadBlock} = capabilityState(vm);
    // The pin plan (a pin owned by two engines, an engine nobody enabled) blocks the upload like a missing call.
    // So does a wiring diagram with a finding of level error (a part without power, two parts at one address).
    const findings = vm && typeof vm.wiringBlockingFindings === 'function' ? vm.wiringBlockingFindings() : [];
    const wiring = translateVerdicts(findings, locale)
        .map(finding => translateText(`Wiring: ${finding.message}`, locale));
    const reasons = uploadBlock.reasons.concat(pinPlanReasons())
        .map(text => translateText(text, locale))
        .concat(wiring);
    return reasons.length ? reasons.join('\n') : null;
};

/**
 * The second line of the banner: the API versions and the firmware image versions.
 * @param {object} compatibility - the connect-policy result
 * @returns {?string} text, or null when nothing is known
 */
const detailFor = compatibility => {
    if (!compatibility.boardApi && !compatibility.manifestApi) return null;
    const {boardApi, manifestApi, firmwareVersion, expectedVersion} = compatibility;
    const parts = [`Board API ${boardApi || '?'}, editor API ${manifestApi || '?'}`];
    if (firmwareVersion) parts.push(`; your image ${firmwareVersion}`);
    if (expectedVersion && expectedVersion !== firmwareVersion) {
        parts.push(compatibility.boardNewer ? `, editor's image ${expectedVersion}` : `, new image ${expectedVersion}`);
    }
    return parts.join('');
};

/**
 * The banner text and button per connect-policy state (docs section 3).
 * @param {?object} compatibility - the connect-policy result
 * @param {string} [locale] - the app's language; the texts are said in it where the language pack has them
 * @returns {?object} `{state, level, message, detail, action, actionLabel, uploadBlocked}`, or null for nothing
 */
const bannerFor = (compatibility, locale = 'en') => {
    if (!compatibility) return null;
    const {state} = compatibility;
    if (state === 'compatible' && !compatibility.updateAvailable) return null;
    return {
        state,
        level: state === 'compatible' ? 'info' : (state === 'older' ? 'warn' : 'error'),
        message: translateText(compatibility.reason, locale),
        detail: translateText(detailFor(compatibility), locale),
        action: compatibility.action,
        actionLabel: translateText(
            compatibility.actionLabel || (compatibility.action === 'reflash' ? 'Reflash' : 'Update'),
            locale
        ),
        uploadBlocked: Boolean(compatibility.uploadBlocked)
    };
};

/**
 * Whether a classification settles the "firmware out of date" note: the VM raises it whenever the board's image
 * differs from the editor's (`_checkFirmwareVersion` in web-serial-link-socket) and never withdraws it, so after a
 * flash from the editor the note stayed on screen and blocked the Upload button (seen 2026-09-10). The same
 * comparison the VM makes, the other way round.
 * @param {?object} compatibility - the connect-policy result (`BOARD_COMPATIBILITY`)
 * @returns {boolean} true when the board runs exactly the image the editor ships
 */
const firmwareNoteCleared = compatibility => Boolean(compatibility &&
    compatibility.firmwareVersion && compatibility.firmwareVersion === compatibility.expectedVersion);

export {bannerFor, capabilityState, firmwareNoteCleared, refreshCapabilities, subscribeCapabilities,
    uploadBlockedReason, useCapabilities};
