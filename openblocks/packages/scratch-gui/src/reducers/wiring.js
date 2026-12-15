/**
 * OpenBlock / SpotPear: the Wiring tab's diagram and its undo history. `source` says where the current diagram
 * came from, so the tab hands only the user's edits to the VM: 'project' (a project was loaded), 'auto' (the
 * editor placed or exchanged the board) or 'user'.
 */
import {emptyDiagram} from '../lib/wiring/diagram';

const LOAD = 'scratch-gui/wiring/LOAD';
const SETTLE = 'scratch-gui/wiring/SETTLE';
const CHANGE = 'scratch-gui/wiring/CHANGE';
const UNDO = 'scratch-gui/wiring/UNDO';
const REDO = 'scratch-gui/wiring/REDO';

const HISTORY_LIMIT = 100;

const initialState = {
    diagram: emptyDiagram(),
    past: [],
    future: [],
    source: 'project'
};

const reducer = function (state, action) {
    if (typeof state === 'undefined') state = initialState;
    switch (action.type) {
    case LOAD:
        return {diagram: action.diagram || emptyDiagram(), past: [], future: [], source: 'project'};
    case SETTLE:
        if (action.diagram === state.diagram) return state;
        return Object.assign({}, state, {diagram: action.diagram, source: 'auto'});
    case CHANGE:
        if (action.diagram === state.diagram) return state;
        return {
            diagram: action.diagram,
            past: [...state.past, state.diagram].slice(-HISTORY_LIMIT),
            future: [],
            source: 'user'
        };
    case UNDO:
        if (!state.past.length) return state;
        return {
            diagram: state.past[state.past.length - 1],
            past: state.past.slice(0, -1),
            future: [state.diagram, ...state.future],
            source: 'user'
        };
    case REDO:
        if (!state.future.length) return state;
        return {
            diagram: state.future[0],
            past: [...state.past, state.diagram],
            future: state.future.slice(1),
            source: 'user'
        };
    default:
        return state;
    }
};

/**
 * A project brought its diagram, or none.
 * @param {?object} diagram - the diagram, or null
 * @returns {object} the action
 */
const loadWiring = diagram => ({type: LOAD, diagram});

/**
 * The editor adjusted the diagram itself (the board was placed or exchanged): no undo step.
 * @param {object} diagram - the adjusted diagram
 * @returns {object} the action
 */
const settleWiring = diagram => ({type: SETTLE, diagram});

/**
 * The user edited the diagram: one undo step.
 * @param {object} diagram - the edited diagram
 * @returns {object} the action
 */
const changeWiring = diagram => ({type: CHANGE, diagram});

const undoWiring = () => ({type: UNDO});
const redoWiring = () => ({type: REDO});

export {
    reducer as default,
    initialState as wiringInitialState,
    changeWiring,
    loadWiring,
    redoWiring,
    settleWiring,
    undoWiring
};
