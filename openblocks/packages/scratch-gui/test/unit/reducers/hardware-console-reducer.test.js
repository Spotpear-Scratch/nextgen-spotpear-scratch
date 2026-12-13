/* eslint-env jest */
// OpenBlock / SpotPear: the hardware console's settings (the "show protocol" view, TODO 45) and the command
// history of its input (TODO 76: what was sent, newest last, consecutive repeats collapsed, capped, kept for
// the session only).
import reducer, {
    addToHistory,
    hardwareConsoleInitialState,
    HISTORY_LIMIT,
    switchShowProtocol,
    switchPause
} from '../../../src/reducers/hardware-console';

let defaultState;

test('initial state: protocol traffic hidden, no history', () => {
    expect(reducer(defaultState, {type: 'anything'}).isShowProtocol).toBe(false);
    expect(reducer(defaultState, {type: 'anything'}).history).toEqual([]);
    expect(hardwareConsoleInitialState.isShowProtocol).toBe(false);
});

test('switchShowProtocol toggles, leaving the rest alone', () => {
    const on = reducer(defaultState, switchShowProtocol());
    expect(on.isShowProtocol).toBe(true);
    expect(on.isPause).toBe(false);
    expect(reducer(on, switchShowProtocol()).isShowProtocol).toBe(false);
    expect(reducer(on, switchPause())).toMatchObject({isShowProtocol: true, isPause: true});
});

test('history: appended by addToHistory, consecutive repeats and blanks skipped', () => {
    let state = reducer(defaultState, addToHistory('print(1)'));
    state = reducer(state, addToHistory('help()'));
    state = reducer(state, addToHistory('help()'));
    state = reducer(state, addToHistory(''));
    state = reducer(state, addToHistory('   '));
    expect(state.history).toEqual(['print(1)', 'help()']);
    state = reducer(state, addToHistory('print(1)'));
    expect(state.history).toEqual(['print(1)', 'help()', 'print(1)']);
});

test('history: capped at HISTORY_LIMIT entries, oldest dropped', () => {
    let state = defaultState;
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) state = reducer(state, addToHistory(`cmd${i}`));
    expect(state.history).toHaveLength(HISTORY_LIMIT);
    expect(state.history[0]).toBe('cmd5');
    expect(state.history[HISTORY_LIMIT - 1]).toBe(`cmd${HISTORY_LIMIT + 4}`);
});
