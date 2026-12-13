const SET_BAUDRATE = 'scratch-gui/hardware-console/setBaudrate';
const SET_EOL = 'scratch-gui/hardware-console/setEol';
const SWITCH_HEXFORM = 'scratch-gui/hardware-console/switchHexForm';
const SWITCH_AUTOSCROLL = 'scratch-gui/hardware-console/switchAutoScroll';
const SWITCH_PAUSE = 'scratch-gui/hardware-console/switchPause';
// OpenBlock / SpotPear: the raw REPL traffic of uploads and probes is shown only when asked (TODO 45).
const SWITCH_SHOW_PROTOCOL = 'scratch-gui/hardware-console/switchShowProtocol';
// OpenBlock / SpotPear: the commands sent from the console input, for Up/Down and the search (TODO 76).
const ADD_TO_HISTORY = 'scratch-gui/hardware-console/addToHistory';
const HISTORY_LIMIT = 200;

const initialState = {
    baudrate: '115200',
    eol: 'lfAndCr',
    isHexForm: false,
    isAutoScroll: true,
    isPause: false,
    isShowProtocol: false,
    history: []
};

const reducer = function (state, action) {
    if (typeof state === 'undefined') state = initialState;
    switch (action.type) {
    case SET_BAUDRATE:
        return Object.assign({}, state, {
            baudrate: action.baudrate
        });
    case SET_EOL:
        return Object.assign({}, state, {
            eol: action.eol
        });
    case SWITCH_HEXFORM:
        return Object.assign({}, state, {
            isHexForm: !state.isHexForm
        });
    case SWITCH_AUTOSCROLL:
        return Object.assign({}, state, {
            isAutoScroll: !state.isAutoScroll
        });
    case SWITCH_PAUSE:
        return Object.assign({}, state, {
            isPause: !state.isPause
        });
    case SWITCH_SHOW_PROTOCOL:
        return Object.assign({}, state, {
            isShowProtocol: !state.isShowProtocol
        });
    case ADD_TO_HISTORY: {
        const text = typeof action.text === 'string' ? action.text : '';
        if (text.trim() === '' || state.history[state.history.length - 1] === text) return state;
        return Object.assign({}, state, {
            history: state.history.concat(text).slice(-HISTORY_LIMIT)
        });
    }
    default:
        return state;
    }
};

const setBaudrate = function (baudrate) {
    return {
        type: SET_BAUDRATE,
        baudrate: baudrate
    };
};

const setEol = function (eol) {
    return {
        type: SET_EOL,
        eol: eol
    };
};

const switchHexForm = function () {
    return {
        type: SWITCH_HEXFORM
    };
};

const switchAutoScroll = function () {
    return {
        type: SWITCH_AUTOSCROLL
    };
};

const switchPause = function () {
    return {
        type: SWITCH_PAUSE
    };
};

const switchShowProtocol = function () {
    return {
        type: SWITCH_SHOW_PROTOCOL
    };
};

const addToHistory = function (text) {
    return {
        type: ADD_TO_HISTORY,
        text: text
    };
};

export {
    reducer as default,
    initialState as hardwareConsoleInitialState,
    setBaudrate,
    setEol,
    switchHexForm,
    switchAutoScroll,
    switchPause,
    switchShowProtocol,
    addToHistory,
    HISTORY_LIMIT
};
