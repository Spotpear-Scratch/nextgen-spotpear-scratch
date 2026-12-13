import defaultDeviceData from '../lib/libraries/devices/index.jsx';

const SET_DEVICE_DATA = 'scratch-gui/device-data/setDeviceData';

/**
 * The device library's catalogue. Before the VM's boards are known it holds only "Unselect device";
 * `lib/boards/catalogue.js` builds the full list (bundled boards plus the boards cached in this browser) and
 * `setDeviceData()` replaces it (dispatched by `lib/vm-listener-hoc.jsx` at startup and by
 * `containers/device-library.jsx` whenever the library opens or a board is added or removed).
 *
 * `deviceDataInitialState` exposes `deviceData` through an enumerable getter so `buildInitialState()` in
 * `reducers/gui` can spread it like every other `*InitialState` without materialising a copy.
 */
const initialState = {};
Object.defineProperty(initialState, 'deviceData', {
    enumerable: true,
    get: () => defaultDeviceData
});

const reducer = function (state, action) {
    if (typeof state === 'undefined') state = initialState;
    switch (action.type) {
    case SET_DEVICE_DATA:
        return {
            deviceData: action.deviceData
        };
    default:
        return state;
    }
};

const setDeviceData = function (data) {
    return {
        type: SET_DEVICE_DATA,
        deviceData: data
    };
};

export {
    reducer as default,
    initialState as deviceDataInitialState,
    setDeviceData
};
