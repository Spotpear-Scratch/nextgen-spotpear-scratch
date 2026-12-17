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
import {joinPlug, placePlugged, plugHost, routeDiagram} from '@spotpear/boards';

import {
    artPlacement,
    bendWire,
    boundsOf,
    layoutOf,
    itemsIn,
    moveParts,
    pinPlace,
    valueText
} from '../../lib/wiring/diagram';
import {translateText} from '../../lib/spotpear-l10n';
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
/** How far from a pad's centre a finger may land and still take the pad, in screen pixels. */
const TOUCH_REACH = 22;
/** The same when the finger is on a part's body, where it more often means the part. */
const TOUCH_REACH_ON_PART = 10;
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
    menuCopy: {id: 'gui.wiring.menuCopy', defaultMessage: 'Copy', description: 'Wiring tab context menu item'},
    menuCut: {id: 'gui.wiring.menuCut', defaultMessage: 'Cut', description: 'Wiring tab context menu item'},
    menuPaste: {id: 'gui.wiring.menuPaste', defaultMessage: 'Paste', description: 'Wiring tab context menu item'},
    menuSelectAll: {
        id: 'gui.wiring.menuSelectAll',
        defaultMessage: 'Select all',
        description: 'Wiring tab context menu item of the empty sheet: select every part and wire'
    },
    selectSeveral: {
        id: 'gui.wiring.selectSeveral',
        defaultMessage: 'Select several parts',
        description: 'Wiring tab toolbar button that stays pressed: while it is on, dragging on the sheet draws ' +
            'a box around parts to select them and clicking a part adds it to the selection'
    },
    hintSelecting: {
        id: 'gui.wiring.hintSelecting',
        defaultMessage: 'Drag a box around the parts to select, or click them one by one.',
        description: 'Hint under the wiring canvas while the "Select several parts" button is on'
    },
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
    pinType_powerOut: {
        id: 'gui.wiring.pinType.powerOut',
        defaultMessage: 'power supply',
        description: 'Kind of pin in a pad\'s information card: a pin that supplies power'
    },
    pinType_powerIn: {
        id: 'gui.wiring.pinType.powerIn',
        defaultMessage: 'power input',
        description: 'Kind of pin in a pad\'s information card: a pin through which a part is powered'
    },
    pinType_ground: {
        id: 'gui.wiring.pinType.ground',
        defaultMessage: 'ground',
        description: 'Kind of pin in a pad\'s information card: a ground pin'
    },
    pinType_out: {
        id: 'gui.wiring.pinType.out',
        defaultMessage: 'output',
        description: 'Kind of pin in a pad\'s information card: a pin that only sends a signal'
    },
    pinType_in: {
        id: 'gui.wiring.pinType.in',
        defaultMessage: 'input',
        description: 'Kind of pin in a pad\'s information card: a pin that only receives a signal'
    },
    pinType_io: {
        id: 'gui.wiring.pinType.io',
        defaultMessage: 'input or output',
        description: 'Kind of pin in a pad\'s information card: a board pin the program can use as input or output'
    },
    pinType_openDrain: {
        id: 'gui.wiring.pinType.openDrain',
        defaultMessage: 'open-drain line',
        description: 'Kind of pin in a pad\'s information card: a line that parts pull low and a resistor pulls high'
    },
    pinType_analog: {
        id: 'gui.wiring.pinType.analog',
        defaultMessage: 'analog signal',
        description: 'Kind of pin in a pad\'s information card: a pin with an analog voltage'
    },
    pinType_passive: {
        id: 'gui.wiring.pinType.passive',
        defaultMessage: 'passive',
        description: 'Kind of pin in a pad\'s information card: an end of a passive part such as a resistor'
    },
    pinType_nc: {
        id: 'gui.wiring.pinType.nc',
        defaultMessage: 'do not connect',
        description: 'Kind of pin in a pad\'s information card: a pin that must stay unconnected'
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
    exportPng: {
        id: 'gui.wiring.exportPng',
        defaultMessage: 'PNG picture',
        description: 'Menu item under "Save as picture" on the Wiring tab: saves the diagram as a PNG image'
    },
    exportSvg: {
        id: 'gui.wiring.exportSvg',
        defaultMessage: 'SVG drawing',
        description: 'Menu item under "Save as picture" on the Wiring tab: saves the diagram as an SVG drawing, ' +
            'which stays sharp at any size'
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

/** The step an arrow key moves the selected parts, in pitches. */
const ARROWS = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};

const clampZoom = zoom => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/**
 * The pad nearest to a point, for a finger that cannot hit something as small as a pad.
 * @param {Element} root - the drawing
 * @param {number} clientX - the point
 * @param {number} clientY - the point
 * @param {number} reach - how far the pad's centre may be, in screen pixels
 * @returns {?string} the pad's reference, or null when none is that near
 */
const padNear = (root, clientX, clientY, reach) => {
    let best = null;
    let bestGap = reach;
    root.querySelectorAll('[data-pin]').forEach(pad => {
        const box = pad.getBoundingClientRect();
        const gap = Math.hypot(box.left + (box.width / 2) - clientX, box.top + (box.height / 2) - clientY);
        if (gap <= bestGap) {
            bestGap = gap;
            best = pad.getAttribute('data-pin');
        }
    });
    return best;
};

/**
 * The pad at a point of the screen.
 * @param {number} clientX - the point
 * @param {number} clientY - the point
 * @param {?Element} [root] - the drawing, given for a finger: the nearest pad within reach then counts
 * @returns {?string} the pad's reference
 */
const pinUnder = (clientX, clientY, root = null) => {
    const element = document.elementFromPoint(clientX, clientY);
    const pad = element && element.closest('[data-pin]');
    if (pad) return pad.getAttribute('data-pin');
    return root ? padNear(root, clientX, clientY, TOUCH_REACH) : null;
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

/** The message that names each kind of pin in the pad's card. */
const PIN_TYPE_MESSAGES = {
    'power-out': 'pinType_powerOut',
    'power-in': 'pinType_powerIn',
    'ground': 'pinType_ground',
    'out': 'pinType_out',
    'in': 'pinType_in',
    'io': 'pinType_io',
    'open-drain': 'pinType_openDrain',
    'analog': 'pinType_analog',
    'passive': 'pinType_passive',
    'nc': 'pinType_nc'
};

const WiringCanvas = props => {
    const {
        canPaste,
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
        onCopy,
        onCut,
        onDelete,
        onDragState,
        onDropPart,
        onDuplicate,
        onFlip,
        onMoveParts,
        onPaste,
        onRedo,
        onRemovePart,
        onRotate,
        onSelect,
        onSelectAll,
        onSelectMany,
        onSplitWire,
        onExport,
        onToggle,
        onUndo,
        picked,
        selection,
        targetsFor
    } = props;
    const intl = useIntl();
    const wrapRef = useRef(null);
    const svgRef = useRef(null);
    const gesture = useRef(null);
    const [view, setView] = useState({zoom: 1, x: 40, y: 40});
    // The parts being dragged and how far, in pitches.
    const [drag, setDrag] = useState(null);
    // The box being drawn around parts, from corner to corner in pitches, and whether boxes are drawn at all.
    const [marquee, setMarquee] = useState(null);
    const [selecting, setSelecting] = useState(false);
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
    // The fingers on the sheet, by pointer id, and where the pointer was last seen on it (for pasting there).
    const fingers = useRef(new Map());
    const pointerWorld = useRef(null);

    // A part plugged into a socket is drawn in it, so it follows its socket while that is dragged.
    const shown = useMemo(() => {
        const moved = drag ? moveParts(diagram, drag.ids, drag.dx, drag.dy) : diagram;
        return placePlugged(bend ? bendWire(moved, bend.id, bend.via) : moved, catalogue);
    }, [diagram, drag, bend, catalogue]);
    // A plugged part is drawn over the part it sits in, and the socket's pads under it are left out: the plugged
    // part's pads stand for both.
    const {drawn, covered} = useMemo(() => {
        const plugs = shown.plugs || [];
        const plugOf = id => plugs.find(plug => plug.part === id);
        // How many sockets deep a part sits.
        const depth = id => {
            let steps = 0;
            for (let plug = plugOf(id); plug && steps <= plugs.length; plug = plugOf(plug.into.part)) steps++;
            return steps;
        };
        const hidden = {};
        for (const plug of plugs) {
            if ('reason' in joinPlug(plug, shown.parts, catalogue)) continue;
            const host = shown.parts.find(p => p.id === plug.into.part);
            const socket = catalogue[host.part].headers.find(header => header.id === plug.into.header);
            hidden[host.id] = [...(hidden[host.id] || []), ...socket.pins];
        }
        return {
            drawn: shown.parts
                .map((instance, index) => ({instance, index, depth: depth(instance.id)}))
                .sort((a, b) => (a.depth - b.depth) || (a.index - b.index))
                .map(entry => entry.instance),
            covered: hidden
        };
    }, [shown, catalogue]);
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

    const severalPicked = picked.parts.length + picked.wires.length > 1;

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
        setMarquee(null);
        const rect = wrapRef.current.getBoundingClientRect();
        // A menu opened on one of several selected parts is for all of them.
        const grouped = Boolean(target) && target.type === 'part' && severalPicked && picked.parts.includes(target.id);
        if (!grouped) onSelect(target ? {type: target.type, id: target.id} : null);
        setMenu({target, grouped, x: clientX - rect.left, y: clientY - rect.top, world: toWorld(clientX, clientY)});
    };

    /** Two fingers on the sheet: whatever one finger had begun is dropped, and the two move and scale the view. */
    const startPinch = () => {
        const [a, b] = [...fingers.current.values()];
        cancelLongPress();
        reportDrag(null);
        setDrag(null);
        setBend(null);
        setMarquee(null);
        cancelPending();
        gesture.current = {
            type: 'pinch',
            gap: Math.hypot(a.x - b.x, a.y - b.y) || 1,
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
            view
        };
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
        const touch = event.pointerType === 'touch';
        if (touch) {
            fingers.current.set(event.pointerId, {x: event.clientX, y: event.clientY});
            if (fingers.current.size === 2) startPinch();
            if (fingers.current.size > 1) return;
        }
        wrapRef.current.focus();
        const world = toWorld(event.clientX, event.clientY);
        // Adding to what is selected: the toolbar's button, or Shift or Ctrl held.
        const several = selecting || event.shiftKey || event.ctrlKey || event.metaKey;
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
        let ref = pad ? pad.getAttribute('data-pin') : null;
        if (!ref && touch) {
            const onPart = Boolean(event.target.closest('[data-part]'));
            ref = padNear(svgRef.current, event.clientX, event.clientY, onPart ? TOUCH_REACH_ON_PART : TOUCH_REACH);
        }
        if (ref && (pending || !several)) {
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
            if (several) {
                onToggle({type: 'wire', id: wire.getAttribute('data-wire')});
                return;
            }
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
            if (several) {
                onToggle({type: 'part', id: instance.id});
                return;
            }
            // One of several selected parts takes the others along; any other part becomes the selection.
            const grouped = severalPicked && picked.parts.includes(instance.id);
            if (!grouped) onSelect({type: 'part', id: instance.id});
            // A part plugged into a socket moves with it: taking hold of it takes the part with the socket.
            const ids = (grouped ? picked.parts : [instance.id]).map(id => plugHost(diagram, id));
            gesture.current = {type: 'part', ids: ids.filter((id, i) => ids.indexOf(id) === i), start: world};
            return;
        }
        if (several) {
            gesture.current = {type: 'marquee', start: world};
            setMarquee({x0: world.x, y0: world.y, x1: world.x, y1: world.y});
            return;
        }
        onSelect(null);
        gesture.current = {type: 'pan', startX: event.clientX, startY: event.clientY, x: view.x, y: view.y};
    };

    const handlePointerMove = event => {
        const current = gesture.current;
        const touch = event.pointerType === 'touch';
        if (touch && fingers.current.has(event.pointerId)) {
            fingers.current.set(event.pointerId, {x: event.clientX, y: event.clientY});
        }
        if (current && current.type === 'pinch') {
            if (fingers.current.size < 2) return;
            const [a, b] = [...fingers.current.values()];
            const rect = svgRef.current.getBoundingClientRect();
            const zoom = clampZoom(current.view.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / current.gap));
            const k = zoom / current.view.zoom;
            // The point of the sheet that was between the fingers stays between them.
            setView({
                zoom,
                x: ((a.x + b.x) / 2) - rect.left - ((current.x - rect.left - current.view.x) * k),
                y: ((a.y + b.y) / 2) - rect.top - ((current.y - rect.top - current.view.y) * k)
            });
            return;
        }
        pointerWorld.current = toWorld(event.clientX, event.clientY);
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
            const over = pinUnder(event.clientX, event.clientY, touch ? svgRef.current : null);
            setHover(over && over !== pending.from ? over : null);
            return;
        }
        if (!current) return;
        if (current.type === 'part') {
            const world = toWorld(event.clientX, event.clientY);
            setDrag({
                ids: current.ids,
                dx: Math.round(world.x - current.start.x),
                dy: Math.round(world.y - current.start.y)
            });
            if (current.ids.some(id => id !== lockedPart)) {
                reportDrag(binUnder(event.clientX, event.clientY) ? 'over' : 'dragging');
            }
        } else if (current.type === 'marquee') {
            const world = toWorld(event.clientX, event.clientY);
            setMarquee({x0: current.start.x, y0: current.start.y, x1: world.x, y1: world.y});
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
        fingers.current.delete(event.pointerId);
        // The view follows two fingers until both are lifted: the one that stays does not start anything.
        if (current && current.type === 'pinch' && fingers.current.size > 0) return;
        gesture.current = null;
        cancelLongPress();
        if (!current) return;
        if (current.type === 'wire' && pending) {
            const over = pinUnder(event.clientX, event.clientY, event.pointerType === 'touch' ? svgRef.current : null);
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
            if (binned && current.ids.length > 1) onDelete();
            else if (binned) onRemovePart(current.ids[0]);
            else if (drag && (drag.dx || drag.dy)) onMoveParts(drag.ids, drag.dx, drag.dy);
            setDrag(null);
        } else if (current.type === 'marquee') {
            if (marquee) {
                onSelectMany(itemsIn(diagram, catalogue, {
                    x: Math.min(marquee.x0, marquee.x1),
                    y: Math.min(marquee.y0, marquee.y1),
                    width: Math.abs(marquee.x1 - marquee.x0),
                    height: Math.abs(marquee.y1 - marquee.y0)
                }));
            }
            setMarquee(null);
        } else if (current.type === 'bend' && bend) {
            onBendWire(bend.id, bend.via);
            setBend(null);
        }
    };

    const handlePointerCancel = event => {
        fingers.current.delete(event.pointerId);
        gesture.current = null;
        cancelLongPress();
        reportDrag(null);
        setDrag(null);
        setBend(null);
        setMarquee(null);
        cancelPending();
    };

    const handlePointerLeave = () => {
        pointerWorld.current = null;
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
            else if (selecting) setSelecting(false);
            else onSelect(null);
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
            onDelete();
        } else if (command && key === 'c') {
            onCopy();
        } else if (command && key === 'x') {
            onCut();
        } else if (command && key === 'v') {
            onPaste(pointerWorld.current);
        } else if (command && key === 'a') {
            onSelectAll();
        } else if (!command && Object.hasOwn(ARROWS, event.key) && picked.parts.length) {
            onMoveParts(picked.parts, ...ARROWS[event.key]);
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
    let hint = intl.formatMessage(messages.hintIdle);
    if (pending) hint = intl.formatMessage(messages.hintPending);
    else if (selecting) hint = intl.formatMessage(messages.hintSelecting);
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
    const pickedParts = useMemo(() => new Set(picked.parts), [picked]);
    const pickedWires = useMemo(() => new Set(picked.wires), [picked]);
    const canDelete = picked.wires.length > 0 || picked.parts.some(id => id !== lockedPart);
    const canCopy = picked.parts.some(id => id !== lockedPart);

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
        const kind = PIN_TYPE_MESSAGES[pin.type];
        const electrical = [kind ? intl.formatMessage(messages[kind]) : pin.type];
        if (typeof pin.volts === 'number') electrical.push(`${pin.volts} V`);
        tipLines.push(electrical.join(' · '));
        if (pin.caps && pin.caps.length) {
            tipLines.push(intl.formatMessage(messages.tipCan, {list: pin.caps.join(', ')}));
        }
        if (pin.note) tipLines.push(translateText(pin.note, intl.locale));
    }

    const removable = [hotPart, selectedPart].filter((id, i, all) => (
        id && id !== lockedPart && all.indexOf(id) === i && !drag && !pending
    ));
    const menuWire = menu && menu.target && menu.target.type === 'wire' ?
        diagram.wires.find(w => w.id === menu.target.id) : null;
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

    /** The kinds of picture, in a menu below the toolbar button. */
    const toggleExportMenu = event => {
        const wrap = wrapRef.current.getBoundingClientRect();
        const button = event.currentTarget.getBoundingClientRect();
        setMenu(open => (open && open.target && open.target.type === 'export' ? null : {
            target: {type: 'export'},
            grouped: false,
            x: button.left - wrap.left,
            y: (button.bottom - wrap.top) + 6,
            world: null
        }));
    };

    const tool = (name, message, onClick, enabled = true, pressed = null) => (
        <button
            type="button"
            className={classNames(styles.toolButton, {[styles.toolButtonOn]: pressed})}
            aria-label={intl.formatMessage(message)}
            aria-pressed={pressed === null ? null : pressed}
            data-tool={name}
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
                className={classNames(styles.canvasSvg, {
                    [styles.canvasWiring]: pending,
                    [styles.canvasSelecting]: selecting && !pending
                })}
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
                    {drawn.map(instance => {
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
                                        selected={pickedParts.has(instance.id)}
                                    />
                                ) : (
                                    <g>
                                        <rect
                                            width={MISSING_SIZE.width}
                                            height={MISSING_SIZE.height}
                                            rx={0.4}
                                            fill="#eef1f7"
                                            stroke={pickedParts.has(instance.id) ? STATE_COLORS.source : '#9aa3b5'}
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
                                {pickedWires.has(wire.id) || lit ? (
                                    <path
                                        d={d}
                                        stroke={STATE_COLORS.source}
                                        strokeWidth={WIRE_WIDTH + 0.3}
                                        opacity={pickedWires.has(wire.id) ? 0.55 : 0.35}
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
                    {drawn.map(instance => (catalogue[instance.part] ? (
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
                                hidden={covered[instance.id]}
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
                    {marquee ? (
                        <rect
                            data-transient
                            x={Math.min(marquee.x0, marquee.x1)}
                            y={Math.min(marquee.y0, marquee.y1)}
                            width={Math.abs(marquee.x1 - marquee.x0)}
                            height={Math.abs(marquee.y1 - marquee.y0)}
                            fill="rgba(76, 151, 255, 0.12)"
                            stroke={STATE_COLORS.source}
                            strokeWidth={0.06}
                            strokeDasharray="0.3 0.2"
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
                {tool('select', messages.selectSeveral, () => setSelecting(on => !on), true, selecting)}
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
                {tool('picture', messages.exportPicture, toggleExportMenu, diagram.parts.length > 0)}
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
                    {menu.target ? null : (
                        <React.Fragment>
                            {menuItem(messages.menuPaste, () => onPaste(menu.world), canPaste)}
                            {menuItem(messages.menuSelectAll, onSelectAll, diagram.parts.length > 0)}
                        </React.Fragment>
                    )}
                    {menu.target && menu.target.type === 'export' ? (
                        <React.Fragment>
                            {menuItem(messages.exportPng, () => onExport(svgRef.current, 'png'))}
                            {menuItem(messages.exportSvg, () => onExport(svgRef.current, 'svg'))}
                        </React.Fragment>
                    ) : null}
                    {menu.target && menu.target.type === 'part' ? (
                        <React.Fragment>
                            {menu.grouped ? null : menuItem(messages.menuTurn, onRotate)}
                            {menu.grouped ? null : menuItem(messages.menuFlip, onFlip)}
                            {menuItem(messages.menuCopy, onCopy, canCopy)}
                            {menuItem(messages.menuCut, onCut, canCopy)}
                            {menuItem(messages.menuDuplicate, onDuplicate, canCopy)}
                            {menuItem(messages.menuRemove, onDelete, canDelete)}
                        </React.Fragment>
                    ) : null}
                    {menu.target && menu.target.type === 'wire' ? (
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
                    ) : null}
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
    canPaste: PropTypes.bool,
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
    onCopy: PropTypes.func.isRequired,
    onCut: PropTypes.func.isRequired,
    onDelete: PropTypes.func.isRequired,
    onDragState: PropTypes.func.isRequired,
    onDropPart: PropTypes.func.isRequired,
    onDuplicate: PropTypes.func.isRequired,
    onFlip: PropTypes.func.isRequired,
    onMoveParts: PropTypes.func.isRequired,
    onPaste: PropTypes.func.isRequired,
    onRedo: PropTypes.func.isRequired,
    onRemovePart: PropTypes.func.isRequired,
    onRotate: PropTypes.func.isRequired,
    onSelect: PropTypes.func.isRequired,
    onSelectAll: PropTypes.func.isRequired,
    onSelectMany: PropTypes.func.isRequired,
    onSplitWire: PropTypes.func.isRequired,
    onExport: PropTypes.func.isRequired,
    onToggle: PropTypes.func.isRequired,
    onUndo: PropTypes.func.isRequired,
    picked: PropTypes.shape({
        parts: PropTypes.arrayOf(PropTypes.string),
        wires: PropTypes.arrayOf(PropTypes.string)
    }).isRequired,
    selection: PropTypes.shape({type: PropTypes.string, id: PropTypes.string}),
    targetsFor: PropTypes.func.isRequired
};

WiringCanvas.defaultProps = {
    functions: {},
    highlight: []
};

export {WiringCanvas as default, BIN_ATTRIBUTE, PART_MIME};
