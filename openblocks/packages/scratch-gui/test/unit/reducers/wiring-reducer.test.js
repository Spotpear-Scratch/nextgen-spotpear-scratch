import reducer, {
    changeWiring,
    loadWiring,
    redoWiring,
    settleWiring,
    undoWiring,
    wiringInitialState
} from '../../../src/reducers/wiring';

const diagram = n => ({version: 1, parts: [{id: `p${n}`, part: 'led', name: `LED ${n}`, x: n, y: 0}], wires: []});

describe('wiring reducer', () => {
    test('starts with an empty diagram that came from no user', () => {
        const state = reducer(undefined, {type: 'init'}); // eslint-disable-line no-undefined
        expect(state).toEqual(wiringInitialState);
        expect(state.diagram).toEqual({version: 1, parts: [], wires: []});
        expect(state.source).toBe('project');
    });
    test('a user edit is one undo step; undo and redo walk the history', () => {
        const [a, b, c] = [diagram(1), diagram(2), diagram(3)];
        let state = reducer(reducer(undefined, loadWiring(a)), changeWiring(b)); // eslint-disable-line no-undefined
        state = reducer(state, changeWiring(c));
        expect(state).toMatchObject({diagram: c, past: [a, b], future: [], source: 'user'});
        state = reducer(state, undoWiring());
        expect(state).toMatchObject({diagram: b, past: [a], future: [c], source: 'user'});
        state = reducer(state, redoWiring());
        expect(state).toMatchObject({diagram: c, past: [a, b], future: []});
        state = reducer(reducer(state, undoWiring()), changeWiring(a));
        expect(state.future).toEqual([]);
    });
    test('undo and redo with nothing to walk leave the state alone', () => {
        const state = reducer(undefined, loadWiring(diagram(1))); // eslint-disable-line no-undefined
        expect(reducer(state, undoWiring())).toBe(state);
        expect(reducer(state, redoWiring())).toBe(state);
        expect(reducer(state, changeWiring(state.diagram))).toBe(state);
    });
    test('the editor settling the board is no undo step and not a user edit', () => {
        const [a, b] = [diagram(1), diagram(2)];
        let state = reducer(undefined, loadWiring(a)); // eslint-disable-line no-undefined
        state = reducer(state, settleWiring(b));
        expect(state).toMatchObject({diagram: b, past: [], source: 'auto'});
        expect(reducer(state, settleWiring(b))).toBe(state);
    });
    test('a loaded project replaces the diagram and forgets the history', () => {
        let state = reducer(undefined, changeWiring(diagram(1))); // eslint-disable-line no-undefined
        state = reducer(state, loadWiring(null));
        expect(state).toEqual(wiringInitialState);
    });
    test('the history keeps the last 100 steps', () => {
        let state;
        for (let n = 0; n < 130; n++) state = reducer(state, changeWiring(diagram(n)));
        expect(state.past).toHaveLength(100);
    });
});
