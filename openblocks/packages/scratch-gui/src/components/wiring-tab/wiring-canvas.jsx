/**
 * OpenBlock / SpotPear: the Wiring tab's drawing area (docs/design-wiring.md): parts on a grid of pin pitches,
 * wires between their pads, and the gestures that edit them. A wire is drawn by dragging from one pad to another,
 * or by clicking one pad and then the other; while it is drawn every other pad shows whether it would be accepted.
 * The component draws and reports gestures; what a gesture changes is decided by its parent.
 */
/* eslint-disable react/jsx-no-bind -- function components: the handlers close over hook state */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {routeDiagram} from '@spotpear/boards';

import {
    artPlacement,
    bendWire,
    boundsOf,
    layoutOf,
    movePart,
    pinPlace,
    valueText
} from '../../lib/wiring/diagram';
import {readPreference, usePreference, writePreference} from '../../lib/wiring/preferences';
import {
    DEFAULT_WIRE_STYLE,
    WIRE_STYLE_KEY,
    bendIndex,
    nearestOnWire,
    hopPaths,
    routedPath,
    wirePath
} from '../../lib/wiring/wire-path';
import {LABEL_MODES, PartBody, PartPads, STATE_COLORS} from './part-shape.jsx';
import WiringIcon from './wiring-icons.jsx';
import styles from './wiring-tab.css';

/** Screen pixels per pin pitch at 100 %. */
const PITCH = 22;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 3;
/** Fitting the diagram never enlarges it beyond this. */
const FIT_ZOOM = 1.5;
/** Free pitches around the diagram when it is fitted. */
const FIT_MARGIN = 3;
/** How often the router tries again for fewer crossings: little while something is dragged, more at rest. */
const ROUTE_ROUNDS = {moving: 2, resting: 8};
/** The strip above a part that wires keep out of: its name and value are written there. In pitches. */
const NAME_ROOM = 2;
/** Bend points sit on the router's grid: every half pitch. */
const BEND_GRID = 0.5;
/** A pointer that moved less than this many pixels was a click, not a drag. */
const CLICK_SLOP = 4;
const REFUSED_FLASH_MS = 1500;
/** How thick a wire is drawn, in pin pitches. */
const WIRE_WIDTH = 0.14;
/** The drag-and-drop type of a catalogue entry dragged onto the canvas; the data is the part id. */
const PART_MIME = 'application/x-spotpear-part';
/** A part narrower than this many pitches is drawn without its name above it (a junction dot). */
const MIN_NAMED_WIDTH = 3;
/** A part that is little more than its pad can be taken hold of this far from its centre, in pitches. */
const GRAB_RADIUS = 0.9;
/** A finger held still this long opens the menu a right click opens. */
const LONG_PRESS_MS = 550;
/** The parts list carries this attribute: a placed part dropped on it is deleted. */
const BIN_ATTRIBUTE = 'data-wiring-bin';
/** The size of a part the catalogue no longer has, in pitches. */
const MISSING_SIZE = {width: 7, height: 4};

const messages = defineMessages({
    undo: {id: 'gui.wiring.undo', defaultMessage: 'Undo', description: 'Wiring tab toolbar button'},
    redo: {id: 'gui.wiring.redo', defaultMessage: 'Redo', description: 'Wiring tab toolbar button'},
    rotate: {
        id: 'gui.wiring.rotate',
        defaultMessage: 'Turn the selected part',
        description: 'Wiring tab toolbar button: rotate the selected part a quarter turn'
    },
    remove: {
        id: 'gui.wiring.remove',
        defaultMessage: 'Delete the selection',
        description: 'Wiring tab toolbar button: delete the selected part or wire'
    },
    flip: {
        id: 'gui.wiring.flip',
        defaultMessage: 'Flip the selected part',
        description: 'Wiring tab toolbar button: mirror the selected part left to right'
    },
    menuTurn: {id: 'gui.wiring.menuTurn', defaultMessage: 'Turn', description: 'Wiring tab context menu item'},
    menuFlip: {id: 'gui.wiring.menuFlip', defaultMessage: 'Flip', description: 'Wiring tab context menu item'},
    menuDuplicate: {
        id: 'gui.wiring.menuDuplicate',
        defaultMessage: 'Duplicate',
        description: 'Wiring tab context menu item: place a second part like this one'
    },
    menuRemove: {id: 'gui.wiring.menuRemove', defaultMessage: 'Remove', description: 'Wiring tab context menu item'},
    menuJunction: {
        id: 'gui.wiring.menuJunction',
        defaultMessage: 'Add junction here',
        description: 'Wiring tab context menu item of a wire: put a dot on it that other wires can join'
    },
    menuRemoveBend: {
        id: 'gui.wiring.menuRemoveBend',
        defaultMessage: 'Remove this bend',
        description: 'Wiring tab context menu item of a point a wire was pulled to'
    },
    menuStraighten: {
        id: 'gui.wiring.menuStraighten',
        defaultMessage: 'Let the wire find its own way',
        description: 'Wiring tab context menu item of a wire: forget every point it was pulled to'
    },
    removePart: {
        id: 'gui.wiring.removePart',
        defaultMessage: 'Remove {name}',
        description: 'Label of the round X button on a placed part'
    },
    labels: {
        id: 'gui.wiring.labels',
        defaultMessage: 'Pin names',
        description: 'Accessibility label of the menu that chooses how pads are labelled'
    },
    labelsPrinted: {
        id: 'gui.wiring.labelsPrinted',
        defaultMessage: 'Printed name',
        description: 'Pad labels: what is printed on the board'
    },
    labelsGpio: {
        id: 'gui.wiring.labelsGpio',
        defaultMessage: 'GPIO number',
        description: 'Pad labels: the processor pin number'
    },
    labelsFunction: {
        id: 'gui.wiring.labelsFunction',
        defaultMessage: 'Function',
        description: 'Pad labels: what the pin is used for (SDA, PWM...)'
    },
    tipPrinted: {
        id: 'gui.wiring.tipPrinted',
        defaultMessage: 'Printed: {name}',
        description: 'Line of a pad\'s information card: the text printed beside the pad'
    },
    tipFunction: {
        id: 'gui.wiring.tipFunction',
        defaultMessage: 'Used as {name}',
        description: 'Line of a pad\'s information card: what the wiring uses the pin for'
    },
    tipCan: {
        id: 'gui.wiring.tipCan',
        defaultMessage: 'Can do: {list}',
        description: 'Line of a pad\'s information card: what a board pin is capable of'
    },
    unverified: {
        id: 'gui.wiring.unverifiedShort',
        defaultMessage: 'Pad positions not verified',
        description: 'Short note under a board whose drawing was not checked against the hardware'
    },
    zoomIn: {id: 'gui.wiring.zoomIn', defaultMessage: 'Zoom in', description: 'Wiring tab toolbar button'},
    zoomOut: {id: 'gui.wiring.zoomOut', defaultMessage: 'Zoom out', description: 'Wiring tab toolbar button'},
    fit: {
        id: 'gui.wiring.fit',
        defaultMessage: 'Show everything',
        description: 'Wiring tab toolbar button: zoom so the whole diagram is visible'
    },
    exportPicture: {
        id: 'gui.wiring.exportPicture',
        defaultMessage: 'Save as picture',
        description: 'Toolbar button on the Wiring tab: saves the diagram with its parts list as an image file'
    },
    canvas: {
        id: 'gui.wiring.canvasLabel',
        defaultMessage: 'Wiring diagram',
        description: 'Accessibility label of the wiring canvas'
    },
    hintIdle: {
        id: 'gui.wiring.hintIdle',
        defaultMessage: 'Drag from one pin to another to connect them. Drag a part to move it.',
        description: 'Hint under the wiring canvas when nothing is going on'
    },
    hintPending: {
        id: 'gui.wiring.hintPending',
        defaultMessage: 'Choose the pin to connect to. Esc cancels.',
        description: 'Hint under the wiring canvas while a wire is being drawn'
    },
    hintAccept: {
        id: 'gui.wiring.hintAccept',
        defaultMessage: 'This connection is fine.',
        description: 'Hint under the wiring canvas when the wire being drawn is over a pin that accepts it'
    },
    missingPart: {
        id: 'gui.wiring.missingPart',
        defaultMessage: 'unknown part',
        description: 'Shown on a placed part whose description the editor does not have'
    }
});

const clampZoom = zoom => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

const pinUnder = (clientX, clientY) => {
    const element = document.elementFromPoint(clientX, clientY);
    const pad = element && element.closest('[data-pin]');
    return pad ? pad.getAttribute('data-pin') : null;
};

/**
 * @param {object} part - a part definition
 * @returns {boolean} whether the part is little more than its pad (a junction dot)
 */
const isSmall = part => Math.max(layoutOf(part).width, layoutOf(part).height) < MIN_NAMED_WIDTH;

const binUnder = (clientX, clientY) => {
    const element = document.elementFromPoint(clientX, clientY);
    return Boolean(element && element.closest(`[${BIN_ATTRIBUTE}]`));
};

/**
 * What a pointer event is on.
 * @param {Element} element - the event's target
 * @returns {?{type: string, id: string, via: ?number}} the part or wire (and the bend point of it), or null
 *   on the empty sheet
 */
const targetOf = element => {
    const wire = element.closest('[data-wire]');
    if (wire) {
        const handle = element.closest('[data-via]');
        const target = {type: 'wire', id: wire.getAttribute('data-wire')};
        if (handle) target.via = Number(handle.getAttribute('data-via'));
        return target;
    }
    const part = element.closest('[data-part]');
    return part ? {type: 'part', id: part.getAttribute('data-part')} : null;
};

const LABEL_MESSAGES = {printed: 'labelsPrinted', gpio: 'labelsGpio', function: 'labelsFunction'};

const WiringCanvas = props => {
    const {
        canRedo,
        canUndo,
        catalogue,
        checkWire,
        diagram,
        functions,
        highlight,
        lockedPart,
        canJoin,
        nets,
        onBendWire,
        onConnect,
        onConnectToWire,
        onDelete,
        onDragState,
        onDropPart,
        onDuplicate,
        onFlip,
        onMovePart,
        onRedo,
        onRemovePart,
        onRotate,
        onSelect,
        onSplitWire,
        onExport,
        onUndo,
        selection,
        targetsFor
    } = props;
    const intl = useIntl();
    const wrapRef = useRef(null);
    const svgRef = useRef(null);
    const gesture = useRef(null);
    const [view, setView] = useState({zoom: 1, x: 40, y: 40});
    const [drag, setDrag] = useState(null);
    // The wire being pulled into a new line: its id and the points it is pinned to meanwhile.
    const [bend, setBend] = useState(null);
    const [wireStyle] = usePreference(WIRE_STYLE_KEY, DEFAULT_WIRE_STYLE);
    const [pending, setPending] = useState(null);
    const [hover, setHover] = useState(null);
    const [refused, setRefused] = useState(null);
    // The pad and the part under an idle pointer, and the open context menu.
    const [hotPin, setHotPin] = useState(null);
    const [hotPart, setHotPart] = useState(null);
    const [menu, setMenu] = useState(null);
    const [labelMode, setLabelMode] = useState(() => {
        const stored = readPreference('labels', 'printed');
        return LABEL_MODES.includes(stored) ? stored : 'printed';
    });
    const longPress = useRef(null);
    const pressStart = useRef({x: 0, y: 0});
    const dragState = useRef(null);

    const shown = useMemo(() => {
        const moved = drag ? movePart(diagram, drag.id, drag.x, drag.y) : diagram;
        return bend ? bendWire(moved, bend.id, bend.via) : moved;
    }, [diagram, drag, bend]);
    const moving = Boolean(drag || bend);
    const routes = useMemo(
        () => routeDiagram(shown, catalogue, {
            rounds: moving ? ROUTE_ROUNDS.moving : ROUTE_ROUNDS.resting,
            headroom: NAME_ROOM
        }),
        [shown, catalogue, moving]
    );

    const toWorld = (clientX, clientY) => {
        const rect = svgRef.current.getBoundingClientRect();
        return {
            x: (clientX - rect.left - view.x) / (view.zoom * PITCH),
            y: (clientY - rect.top - view.y) / (view.zoom * PITCH)
        };
    };

    const zoomAt = (factor, clientX = null, clientY = null) => setView(v => {
        const rect = svgRef.current.getBoundingClientRect();
        const px = clientX === null ? rect.width / 2 : clientX - rect.left;
        const py = clientY === null ? rect.height / 2 : clientY - rect.top;
        const zoom = clampZoom(v.zoom * factor);
        const k = zoom / v.zoom;
        return {zoom, x: px - ((px - v.x) * k), y: py - ((py - v.y) * k)};
    });

    const fit = () => {
        const bounds = boundsOf(diagram, catalogue);
        const rect = svgRef.current.getBoundingClientRect();
        if (!bounds || !rect.width || !rect.height) return;
        const zoom = Math.min(FIT_ZOOM, clampZoom(Math.min(
            rect.width / ((bounds.width + (2 * FIT_MARGIN)) * PITCH),
            rect.height / ((bounds.height + (2 * FIT_MARGIN)) * PITCH)
        )));
        setView({
            zoom,
            x: ((rect.width - (bounds.width * zoom * PITCH)) / 2) - (bounds.x * zoom * PITCH),
            y: ((rect.height - (bounds.height * zoom * PITCH)) / 2) - (bounds.y * zoom * PITCH)
        });
    };

    // The first parts to appear (the board, or a loaded project's diagram) are brought into view.
    const hasParts = diagram.parts.length > 0;
    useEffect(() => {
        if (hasParts) fit();
    }, [hasParts]);

    // React attaches wheel listeners as passive; the canvas must stop the page from scrolling or zooming instead.
    useEffect(() => {
        const element = wrapRef.current;
        const handleWheel = event => {
            event.preventDefault();
            if (event.ctrlKey || event.metaKey) {
                zoomAt(Math.exp(-event.deltaY * (event.deltaMode ? 0.05 : 0.0025)), event.clientX, event.clientY);
            } else {
                setView(v => Object.assign({}, v, {x: v.x - event.deltaX, y: v.y - event.deltaY}));
            }
        };
        element.addEventListener('wheel', handleWheel, {passive: false});
        return () => element.removeEventListener('wheel', handleWheel);
    }, []);

    useEffect(() => {
        if (!refused) return;
        const timer = setTimeout(() => setRefused(null), REFUSED_FLASH_MS);
        return () => clearTimeout(timer);
    }, [refused]);

    const cancelPending = () => {
        setPending(null);
        setHover(null);
    };

    const cancelLongPress = () => {
        clearTimeout(longPress.current);
        longPress.current = null;
    };
    useEffect(() => cancelLongPress, []);

    const reportDrag = state => {
        if (dragState.current === state) return;
        dragState.current = state;
        onDragState(state);
    };

    /**
     * Opens the menu for what is at a point, and selects it so the menu's items act on it.
     * @param {?{type: string, id: string}} target - the part or wire, or null on the empty sheet
     * @param {number} clientX - where the menu opens
     * @param {number} clientY - where the menu opens
     */
    const openMenu = (target, clientX, clientY) => {
        gesture.current = null;
        setDrag(null);
        setBend(null);
        reportDrag(null);
        cancelPending();
        if (!target) {
            setMenu(null);
            return;
        }
        const rect = wrapRef.current.getBoundingClientRect();
        onSelect({type: target.type, id: target.id});
        setMenu({target, x: clientX - rect.left, y: clientY - rect.top, world: toWorld(clientX, clientY)});
    };

    const connect = (from, to) => {
        cancelPending();
        if (onConnect(from, to) === false) setRefused({from, to});
    };

    /**
     * Where a point lies on a wire as it is drawn: the nearest point of the wire and how many of its bend points
     * come before it.
     * @param {string} id - the wire
     * @param {{x: number, y: number}} world - a point on the sheet
     * @returns {?{at: {x: number, y: number}, viaIndex: number}} the place, or null for a wire that is not drawn
     */
    const placeOnWire = (id, world) => {
        const wire = shown.wires.find(w => w.id === id);
        const route = routes[id];
        if (!wire || !route) return null;
        const at = nearestOnWire(route.points, world.x, world.y);
        return {at: {x: at.x, y: at.y}, viaIndex: bendIndex(route.points, wire.via || [], world.x, world.y)};
    };

    /**
     * Ends the wire being drawn on another wire: a junction is put there.
     * @param {string} from - the pad the new wire starts at
     * @param {string} id - the wire it was dropped on
     * @param {{x: number, y: number}} world - where on the sheet
     */
    const connectToWire = (from, id, world) => {
        const place = placeOnWire(id, world);
        cancelPending();
        if (place) onConnectToWire(from, id, place.at, place.viaIndex);
    };

    const handlePointerDown = event => {
        setMenu(null);
        if (event.button !== 0) return;
        wrapRef.current.focus();
        const world = toWorld(event.clientX, event.clientY);
        const remove = event.target.closest('[data-remove]');
        if (remove) {
            onRemovePart(remove.getAttribute('data-remove'));
            return;
        }
        if (event.pointerType !== 'mouse') {
            const target = targetOf(event.target);
            const {clientX, clientY} = event;
            cancelLongPress();
            pressStart.current = {x: clientX, y: clientY};
            longPress.current = setTimeout(() => openMenu(target, clientX, clientY), LONG_PRESS_MS);
        }
        const pad = event.target.closest('[data-pin]');
        if (pad) {
            const ref = pad.getAttribute('data-pin');
            if (pending && pending.from !== ref) {
                connect(pending.from, ref);
                return;
            }
            event.currentTarget.setPointerCapture(event.pointerId);
            gesture.current = {type: 'wire', startX: event.clientX, startY: event.clientY};
            setPending({from: ref, x: world.x, y: world.y, moved: false});
            return;
        }
        const wire = event.target.closest('[data-wire]');
        if (wire && pending) {
            connectToWire(pending.from, wire.getAttribute('data-wire'), world);
            return;
        }
        if (pending) cancelPending();
        event.currentTarget.setPointerCapture(event.pointerId);
        if (wire) {
            const handle = event.target.closest('[data-via]');
            onSelect({type: 'wire', id: wire.getAttribute('data-wire')});
            gesture.current = {
                type: 'bend',
                id: wire.getAttribute('data-wire'),
                start: world,
                startX: event.clientX,
                startY: event.clientY,
                // The bend point taken hold of; a new one is made when the wire itself is pulled.
                index: handle ? Number(handle.getAttribute('data-via')) : null
            };
            return;
        }
        const body = event.target.closest('[data-part]');
        const instance = body && diagram.parts.find(p => p.id === body.getAttribute('data-part'));
        if (instance) {
            onSelect({type: 'part', id: instance.id});
            gesture.current = {
                type: 'part',
                id: instance.id,
                start: world,
                x: instance.x,
                y: instance.y
            };
            return;
        }
        onSelect(null);
        gesture.current = {type: 'pan', startX: event.clientX, startY: event.clientY, x: view.x, y: view.y};
    };

    const handlePointerMove = event => {
        const current = gesture.current;
        if (longPress.current &&
            Math.hypot(event.clientX - pressStart.current.x, event.clientY - pressStart.current.y) > CLICK_SLOP) {
            cancelLongPress();
        }
        if (!current && !pending) {
            const pin = event.target.closest('[data-pin]');
            const part = event.target.closest('[data-part]');
            setHotPin(pin ? pin.getAttribute('data-pin') : null);
            setHotPart(part ? part.getAttribute('data-part') : null);
        }
        if (pending) {
            const world = toWorld(event.clientX, event.clientY);
            const moved = pending.moved || Boolean(current && current.type === 'wire' &&
                Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > CLICK_SLOP);
            setPending({from: pending.from, x: world.x, y: world.y, moved});
            const over = pinUnder(event.clientX, event.clientY);
            setHover(over && over !== pending.from ? over : null);
            return;
        }
        if (!current) return;
        if (current.type === 'part') {
            const world = toWorld(event.clientX, event.clientY);
            setDrag({
                id: current.id,
                x: Math.round(current.x + world.x - current.start.x),
                y: Math.round(current.y + world.y - current.start.y)
            });
            if (current.id !== lockedPart) reportDrag(binUnder(event.clientX, event.clientY) ? 'over' : 'dragging');
        } else if (current.type === 'bend') {
            const wire = diagram.wires.find(w => w.id === current.id);
            const route = routes[current.id];
            if (!wire || !route) return;
            if (!bend && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) <= CLICK_SLOP) {
                return;
            }
            const world = toWorld(event.clientX, event.clientY);
            const point = [Math.round(world.x / BEND_GRID) * BEND_GRID, Math.round(world.y / BEND_GRID) * BEND_GRID];
            const via = [...(wire.via || [])];
            if (current.index === null) {
                current.index = bendIndex(route.points, via, current.start.x, current.start.y);
                current.added = true;
            }
            via.splice(current.index, current.added ? 0 : 1, point);
            setBend({id: current.id, via});
        } else if (current.type === 'pan') {
            setView(v => Object.assign({}, v, {
                x: current.x + event.clientX - current.startX,
                y: current.y + event.clientY - current.startY
            }));
        }
    };

    const handlePointerUp = event => {
        const current = gesture.current;
        gesture.current = null;
        cancelLongPress();
        if (!current) return;
        if (current.type === 'wire' && pending) {
            const over = pinUnder(event.clientX, event.clientY);
            const element = over ? null : document.elementFromPoint(event.clientX, event.clientY);
            const wire = element && element.closest('[data-wire]');
            if (over && over !== pending.from) connect(pending.from, over);
            else if (wire && pending.moved) {
                connectToWire(pending.from, wire.getAttribute('data-wire'), toWorld(event.clientX, event.clientY));
            // Dragged off into nothing: the wire is dropped. A plain click keeps it for the click on the other pad.
            } else if (pending.moved) cancelPending();
        } else if (current.type === 'part') {
            // Dropped on the parts list: the part goes back, as a block dragged to the palette does.
            const binned = dragState.current === 'over' && binUnder(event.clientX, event.clientY);
            reportDrag(null);
            if (binned) onRemovePart(current.id);
            else if (drag && (drag.x !== current.x || drag.y !== current.y)) onMovePart(drag.id, drag.x, drag.y);
            setDrag(null);
        } else if (current.type === 'bend' && bend) {
            onBendWire(bend.id, bend.via);
            setBend(null);
        }
    };

    const handlePointerCancel = () => {
        gesture.current = null;
        cancelLongPress();
        reportDrag(null);
        setDrag(null);
        setBend(null);
        cancelPending();
    };

    const handlePointerLeave = () => {
        setHotPin(null);
        setHotPart(null);
    };

    const handleContextMenu = event => {
        event.preventDefault();
        cancelLongPress();
        openMenu(targetOf(event.target), event.clientX, event.clientY);
    };

    const chooseLabels = event => {
        setLabelMode(event.target.value);
        writePreference('labels', event.target.value);
    };

    const handleKeyDown = event => {
        if (event.target !== event.currentTarget) return;
        const command = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        if (event.key === 'Escape') {
            if (menu) setMenu(null);
            else if (pending) cancelPending();
            else onSelect(null);
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
            onDelete();
        } else if (command && key === 'z') {
            if (event.shiftKey) onRedo();
            else onUndo();
        } else if (command && key === 'y') {
            onRedo();
        } else if (command && key === 'd') {
            onDuplicate();
        } else if (!command && key === 'r') {
            onRotate();
        } else if (!command && key === 'f') {
            onFlip();
        } else {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
    };

    const handleDragOver = event => {
        if (!Array.from(event.dataTransfer.types).includes(PART_MIME)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
    };

    const handleDrop = event => {
        const partId = event.dataTransfer.getData(PART_MIME);
        if (!partId) return;
        event.preventDefault();
        onDropPart(partId, toWorld(event.clientX, event.clientY));
    };

    const targets = useMemo(
        () => (pending ? targetsFor(pending.from) : null),
        [pending && pending.from, targetsFor]
    );
    // Everything joined to the pad under an idle pointer is lit: its net, through wires and inside parts.
    const litNet = useMemo(() => {
        const net = hotPin && !pending && !drag ? nets.netOf.get(hotPin) : null;
        return new Set(net && net.pins.length > 1 ? net.pins : []);
    }, [hotPin, Boolean(pending), Boolean(drag), nets]);
    const padStates = useMemo(() => {
        const states = {};
        litNet.forEach(ref => {
            states[ref] = 'net';
        });
        highlight.forEach(ref => {
            states[ref] = 'problem';
        });
        if (pending) Object.assign(states, targets, {[pending.from]: 'source'});
        return states;
    }, [highlight, litNet, pending && pending.from, targets]);

    const hoverCheck = useMemo(
        () => (pending && hover ? checkWire(pending.from, hover) : null),
        [pending && pending.from, hover, checkWire]
    );
    let hint = intl.formatMessage(pending ? messages.hintPending : messages.hintIdle);
    let hintLevel = null;
    if (hoverCheck) {
        const first = hoverCheck.verdicts[0];
        hint = first ? first.message : intl.formatMessage(messages.hintAccept);
        hintLevel = first ? first.level : 'ok';
    }

    const pendingFrom = pending && pinPlace(shown, catalogue, pending.from);
    const pendingTo = pending && ((hover && pinPlace(shown, catalogue, hover)) || {x: pending.x, y: pending.y});
    const refusedEnds = refused && [pinPlace(shown, catalogue, refused.from), pinPlace(shown, catalogue, refused.to)];
    const selectedPart = selection && selection.type === 'part' ? selection.id : null;
    const selectedWire = selection && selection.type === 'wire' ? selection.id : null;
    const canDelete = Boolean(selectedWire || (selectedPart && selectedPart !== lockedPart));

    // The card of the pad under the pointer, or of the pad a wire is being drawn from.
    const tipRef = hotPin && !drag && !menu ? hotPin : null;
    const tipPin = tipRef ? nets.pins.get(tipRef) : null;
    const tipPlace = tipPin ? pinPlace(shown, catalogue, tipRef) : null;
    const tipLines = [];
    if (tipPin) {
        const {pin} = tipPin;
        if (pin.silk && pin.silk !== pin.label) {
            tipLines.push(intl.formatMessage(messages.tipPrinted, {name: pin.silk}));
        }
        if (typeof pin.gpio === 'number') tipLines.push(`GPIO ${pin.gpio}`);
        if (functions[tipRef]) tipLines.push(intl.formatMessage(messages.tipFunction, {name: functions[tipRef]}));
        const electrical = [pin.type];
        if (typeof pin.volts === 'number') electrical.push(`${pin.volts} V`);
        tipLines.push(electrical.join(' · '));
        if (pin.caps && pin.caps.length) {
            tipLines.push(intl.formatMessage(messages.tipCan, {list: pin.caps.join(', ')}));
        }
        if (pin.note) tipLines.push(pin.note);
    }

    const removable = [hotPart, selectedPart].filter((id, i, all) => (
        id && id !== lockedPart && all.indexOf(id) === i && !drag && !pending
    ));
    const menuWire = menu && menu.target.type === 'wire' ? diagram.wires.find(w => w.id === menu.target.id) : null;
    const menuItem = (message, onClick, enabled = true) => (
        <button
            type="button"
            role="menuitem"
            className={styles.menuItem}
            disabled={!enabled}
            onClick={() => {
                setMenu(null);
                // The keys (Delete, R, F) go on working on what the menu was opened for.
                wrapRef.current.focus();
                onClick();
            }}
        >
            {intl.formatMessage(message)}
        </button>
    );

    const tool = (name, message, onClick, enabled = true) => (
        <button
            type="button"
            className={styles.toolButton}
            aria-label={intl.formatMessage(message)}
            title={intl.formatMessage(message)}
            disabled={!enabled}
            onClick={onClick}
        >
            <WiringIcon name={name} />
        </button>
    );

    return (
        <div
            ref={wrapRef}
            className={styles.canvas}
            tabIndex={0}
            role="application"
            aria-label={intl.formatMessage(messages.canvas)}
            onKeyDown={handleKeyDown}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            onContextMenu={handleContextMenu}
        >
            <svg
                ref={svgRef}
                className={classNames(styles.canvasSvg, {[styles.canvasWiring]: pending})}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                onPointerLeave={handlePointerLeave}
            >
                <defs>
                    <pattern
                        id="wiring-grid"
                        x={-0.5}
                        y={-0.5}
                        width={1}
                        height={1}
                        patternUnits="userSpaceOnUse"
                    >
                        <circle
                            cx={0.5}
                            cy={0.5}
                            r={0.07}
                            fill="#c3cde0"
                        />
                    </pattern>
                </defs>
                <g transform={`translate(${view.x} ${view.y}) scale(${view.zoom * PITCH})`}>
                    <rect
                        x={-500}
                        y={-500}
                        width={1000}
                        height={1000}
                        fill="url(#wiring-grid)"
                    />
                    {shown.parts.map(instance => {
                        const part = catalogue[instance.part];
                        return (
                            <g
                                key={instance.id}
                                data-part={instance.id}
                                transform={`translate(${instance.x} ${instance.y})`}
                                cursor="move"
                            >
                                {part && isSmall(part) ? (
                                    <circle
                                        cx={layoutOf(part).width / 2}
                                        cy={layoutOf(part).height / 2}
                                        r={GRAB_RADIUS}
                                        fill="transparent"
                                    />
                                ) : null}
                                {part ? (
                                    <PartBody
                                        part={part}
                                        layout={layoutOf(part, instance)}
                                        flat={layoutOf(part)}
                                        placement={artPlacement(part, instance)}
                                        selected={instance.id === selectedPart}
                                    />
                                ) : (
                                    <g>
                                        <rect
                                            width={MISSING_SIZE.width}
                                            height={MISSING_SIZE.height}
                                            rx={0.4}
                                            fill="#eef1f7"
                                            stroke={instance.id === selectedPart ? STATE_COLORS.source : '#9aa3b5'}
                                            strokeWidth={0.1}
                                            strokeDasharray="0.4 0.25"
                                        />
                                        <text
                                            x={MISSING_SIZE.width / 2}
                                            y={MISSING_SIZE.height / 2}
                                            textAnchor="middle"
                                            fontSize={0.55}
                                            fill="#575e75"
                                            pointerEvents="none"
                                        >
                                            <tspan
                                                x={MISSING_SIZE.width / 2}
                                                fontWeight="bold"
                                            >{instance.name}</tspan>
                                            <tspan
                                                x={MISSING_SIZE.width / 2}
                                                dy="1.3em"
                                            >{intl.formatMessage(messages.missingPart)}</tspan>
                                        </text>
                                    </g>
                                )}
                            </g>
                        );
                    })}
                    {shown.wires.map(wire => {
                        const from = pinPlace(shown, catalogue, wire.from);
                        const to = pinPlace(shown, catalogue, wire.to);
                        if (!from || !to) return null;
                        const route = routes[wire.id];
                        const d = route ? routedPath(route.points, route.hops, wireStyle) : wirePath(from, to);
                        const lit = litNet.has(wire.from);
                        return (
                            <g
                                key={wire.id}
                                data-wire={wire.id}
                                fill="none"
                                strokeLinecap="round"
                                cursor="pointer"
                            >
                                {wire.id === selectedWire || lit ? (
                                    <path
                                        d={d}
                                        stroke={STATE_COLORS.source}
                                        strokeWidth={WIRE_WIDTH + 0.3}
                                        opacity={wire.id === selectedWire ? 0.55 : 0.35}
                                    />
                                ) : null}
                                <path
                                    d={d}
                                    stroke="rgba(0, 0, 0, 0.4)"
                                    strokeWidth={WIRE_WIDTH + 0.06}
                                />
                                <path
                                    d={d}
                                    stroke={wire.color || '#f5b700'}
                                    strokeWidth={WIRE_WIDTH}
                                />
                                <path
                                    d={d}
                                    stroke="transparent"
                                    strokeWidth={0.8}
                                />
                                {wire.id === selectedWire ? (wire.via || []).map(([x, y], index) => (
                                    <circle
                                        key={`${index}:${x}:${y}`}
                                        data-via={index}
                                        cx={x}
                                        cy={y}
                                        r={0.3}
                                        fill="#ffffff"
                                        stroke={STATE_COLORS.source}
                                        strokeWidth={0.1}
                                        cursor="move"
                                    />
                                )) : null}
                            </g>
                        );
                    })}
                    {shown.parts.map(instance => (catalogue[instance.part] ? (
                        <g
                            key={instance.id}
                            data-part={instance.id}
                            transform={`translate(${instance.x} ${instance.y})`}
                        >
                            <PartPads
                                part={catalogue[instance.part]}
                                layout={layoutOf(catalogue[instance.part], instance)}
                                instanceId={instance.id}
                                name={isSmall(catalogue[instance.part]) ? null : instance.name}
                                value={valueText(catalogue[instance.part], instance)}
                                note={catalogue[instance.part].layoutVerified === false ?
                                    intl.formatMessage(messages.unverified) : null}
                                labelMode={labelMode}
                                functions={functions}
                                hot={hotPin}
                                states={padStates}
                            />
                        </g>
                    ) : null))}
                    {shown.parts.filter(instance => removable.includes(instance.id)).map(instance => {
                        const part = catalogue[instance.part];
                        const width = part ? layoutOf(part, instance).width : MISSING_SIZE.width;
                        return (
                            <g
                                key={`remove-${instance.id}`}
                                data-part={instance.id}
                                data-remove={instance.id}
                                transform={`translate(${instance.x + width} ${instance.y})`}
                                cursor="pointer"
                                role="button"
                                aria-label={intl.formatMessage(messages.removePart, {name: instance.name})}
                            >
                                <circle
                                    r={0.5}
                                    fill="#855cd6"
                                    stroke="#ffffff"
                                    strokeWidth={0.08}
                                />
                                <path
                                    d="M-0.2 -0.2L0.2 0.2M0.2 -0.2L-0.2 0.2"
                                    stroke="#ffffff"
                                    strokeWidth={0.11}
                                    strokeLinecap="round"
                                />
                            </g>
                        );
                    })}
                    <g
                        data-hops
                        fill="none"
                        strokeLinecap="butt"
                        pointerEvents="none"
                    >
                        {shown.wires.flatMap(wire => {
                            const route = routes[wire.id];
                            if (!route || !route.hops.length) return [];
                            return hopPaths(route.points, route.hops, wireStyle).map((d, i) => (
                                <React.Fragment key={`${wire.id}:${i}`}>
                                    <path
                                        d={d}
                                        stroke="rgba(0, 0, 0, 0.4)"
                                        strokeWidth={WIRE_WIDTH + 0.06}
                                    />
                                    <path
                                        d={d}
                                        stroke={wire.color || '#f5b700'}
                                        strokeWidth={WIRE_WIDTH}
                                    />
                                </React.Fragment>
                            ));
                        })}
                    </g>
                    {refusedEnds && refusedEnds[0] && refusedEnds[1] ? (
                        <path
                            className={styles.refusedWire}
                            data-transient
                            d={wirePath(refusedEnds[0], refusedEnds[1])}
                            fill="none"
                            stroke={STATE_COLORS.problem}
                            strokeWidth={0.22}
                            strokeDasharray="0.45 0.3"
                            strokeLinecap="round"
                            pointerEvents="none"
                        />
                    ) : null}
                    {pendingFrom ? (
                        <path
                            data-transient
                            d={wirePath(pendingFrom, pendingTo)}
                            fill="none"
                            stroke={hintLevel === 'refuse' ? STATE_COLORS.problem : STATE_COLORS.source}
                            strokeWidth={0.22}
                            strokeDasharray="0.45 0.3"
                            strokeLinecap="round"
                            pointerEvents="none"
                        />
                    ) : null}
                </g>
            </svg>
            <div className={styles.toolbar}>
                {tool('undo', messages.undo, onUndo, canUndo)}
                {tool('redo', messages.redo, onRedo, canRedo)}
                <span className={styles.toolSeparator} />
                {tool('rotate', messages.rotate, onRotate, Boolean(selectedPart))}
                {tool('flip', messages.flip, onFlip, Boolean(selectedPart))}
                {tool('remove', messages.remove, onDelete, canDelete)}
                <span className={styles.toolSeparator} />
                {tool('zoomOut', messages.zoomOut, () => zoomAt(1 / 1.25))}
                <span className={styles.zoomValue}>{`${Math.round(view.zoom * 100)}%`}</span>
                {tool('zoomIn', messages.zoomIn, () => zoomAt(1.25))}
                {tool('fit', messages.fit, fit)}
                <span className={styles.toolSeparator} />
                <select
                    className={styles.labelSelect}
                    aria-label={intl.formatMessage(messages.labels)}
                    title={intl.formatMessage(messages.labels)}
                    value={labelMode}
                    onChange={chooseLabels}
                >
                    {LABEL_MODES.map(mode => (
                        <option
                            key={mode}
                            value={mode}
                        >
                            {intl.formatMessage(messages[LABEL_MESSAGES[mode]])}
                        </option>
                    ))}
                </select>
                <span className={styles.toolSeparator} />
                {tool('picture', messages.exportPicture, () => onExport(svgRef.current), diagram.parts.length > 0)}
            </div>
            {tipPin && tipPlace ? (
                <div
                    className={styles.pinTip}
                    style={{
                        left: `${view.x + (tipPlace.x * view.zoom * PITCH)}px`,
                        top: `${view.y + (tipPlace.y * view.zoom * PITCH)}px`
                    }}
                    role="tooltip"
                >
                    <strong>{`${tipPin.instance.name} ${tipPin.pin.label}`}</strong>
                    {tipLines.map(line => <span key={line}>{line}</span>)}
                </div>
            ) : null}
            {menu ? (
                <div
                    className={styles.contextMenu}
                    style={{left: `${menu.x}px`, top: `${menu.y}px`}}
                    role="menu"
                >
                    {menu.target.type === 'part' ? (
                        <React.Fragment>
                            {menuItem(messages.menuTurn, onRotate)}
                            {menuItem(messages.menuFlip, onFlip)}
                            {menuItem(messages.menuDuplicate, onDuplicate, menu.target.id !== lockedPart)}
                            {menuItem(messages.menuRemove, onDelete, menu.target.id !== lockedPart)}
                        </React.Fragment>
                    ) : (
                        <React.Fragment>
                            {menuItem(messages.menuJunction, () => {
                                const place = placeOnWire(menu.target.id, menu.world);
                                if (place) onSplitWire(menu.target.id, place.at, place.viaIndex);
                            }, canJoin)}
                            {menuWire && menuWire.via && typeof menu.target.via === 'number' ? menuItem(
                                messages.menuRemoveBend,
                                () => onBendWire(menuWire.id, menuWire.via.filter((_, k) => k !== menu.target.via))
                            ) : null}
                            {menuWire && menuWire.via ? menuItem(
                                messages.menuStraighten,
                                () => onBendWire(menuWire.id, [])
                            ) : null}
                            {menuItem(messages.menuRemove, onDelete)}
                        </React.Fragment>
                    )}
                </div>
            ) : null}
            <div
                className={classNames(styles.hint, hintLevel && styles[`hint-${hintLevel}`])}
                role="status"
            >
                {hint}
            </div>
        </div>
    );
};

WiringCanvas.propTypes = {
    canJoin: PropTypes.bool,
    canRedo: PropTypes.bool,
    canUndo: PropTypes.bool,
    catalogue: PropTypes.objectOf(PropTypes.object).isRequired,
    checkWire: PropTypes.func.isRequired,
    diagram: PropTypes.shape({
        parts: PropTypes.arrayOf(PropTypes.object),
        wires: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    functions: PropTypes.objectOf(PropTypes.string),
    highlight: PropTypes.arrayOf(PropTypes.string),
    lockedPart: PropTypes.string,
    nets: PropTypes.shape({
        pins: PropTypes.instanceOf(Map),
        netOf: PropTypes.instanceOf(Map)
    }).isRequired,
    onBendWire: PropTypes.func.isRequired,
    onConnect: PropTypes.func.isRequired,
    onConnectToWire: PropTypes.func.isRequired,
    onDelete: PropTypes.func.isRequired,
    onDragState: PropTypes.func.isRequired,
    onDropPart: PropTypes.func.isRequired,
    onDuplicate: PropTypes.func.isRequired,
    onFlip: PropTypes.func.isRequired,
    onMovePart: PropTypes.func.isRequired,
    onRedo: PropTypes.func.isRequired,
    onRemovePart: PropTypes.func.isRequired,
    onRotate: PropTypes.func.isRequired,
    onSelect: PropTypes.func.isRequired,
    onSplitWire: PropTypes.func.isRequired,
    onExport: PropTypes.func.isRequired,
    onUndo: PropTypes.func.isRequired,
    selection: PropTypes.shape({type: PropTypes.string, id: PropTypes.string}),
    targetsFor: PropTypes.func.isRequired
};

WiringCanvas.defaultProps = {
    functions: {},
    highlight: []
};

export {WiringCanvas as default, BIN_ATTRIBUTE, PART_MIME};
