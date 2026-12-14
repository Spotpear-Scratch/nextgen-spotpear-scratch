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

import {boundsOf, layoutOf, movePart, pinPlace} from '../../lib/wiring/diagram';
import {wirePath} from '../../lib/wiring/wire-path';
import {PartBody, PartPads, STATE_COLORS} from './part-shape.jsx';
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
/** A pointer that moved less than this many pixels was a click, not a drag. */
const CLICK_SLOP = 4;
const REFUSED_FLASH_MS = 1500;
/** The drag-and-drop type of a catalogue entry dragged onto the canvas; the data is the part id. */
const PART_MIME = 'application/x-spotpear-part';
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
    zoomIn: {id: 'gui.wiring.zoomIn', defaultMessage: 'Zoom in', description: 'Wiring tab toolbar button'},
    zoomOut: {id: 'gui.wiring.zoomOut', defaultMessage: 'Zoom out', description: 'Wiring tab toolbar button'},
    fit: {
        id: 'gui.wiring.fit',
        defaultMessage: 'Show everything',
        description: 'Wiring tab toolbar button: zoom so the whole diagram is visible'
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

const WiringCanvas = props => {
    const {
        canRedo,
        canUndo,
        catalogue,
        checkWire,
        diagram,
        highlight,
        lockedPart,
        onConnect,
        onDelete,
        onDropPart,
        onMovePart,
        onRedo,
        onRotate,
        onSelect,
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
    const [pending, setPending] = useState(null);
    const [hover, setHover] = useState(null);
    const [refused, setRefused] = useState(null);

    const shown = useMemo(
        () => (drag ? movePart(diagram, drag.id, drag.x, drag.y) : diagram),
        [diagram, drag]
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

    const connect = (from, to) => {
        cancelPending();
        if (onConnect(from, to) === false) setRefused({from, to});
    };

    const handlePointerDown = event => {
        if (event.button !== 0) return;
        wrapRef.current.focus();
        const world = toWorld(event.clientX, event.clientY);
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
        if (pending) cancelPending();
        const wire = event.target.closest('[data-wire]');
        if (wire) {
            onSelect({type: 'wire', id: wire.getAttribute('data-wire')});
            return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        const body = event.target.closest('[data-part]');
        const instance = body && diagram.parts.find(p => p.id === body.getAttribute('data-part'));
        if (instance) {
            onSelect({type: 'part', id: instance.id});
            gesture.current = {type: 'part', id: instance.id, start: world, x: instance.x, y: instance.y};
            return;
        }
        onSelect(null);
        gesture.current = {type: 'pan', startX: event.clientX, startY: event.clientY, x: view.x, y: view.y};
    };

    const handlePointerMove = event => {
        const current = gesture.current;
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
        if (!current) return;
        if (current.type === 'wire' && pending) {
            const over = pinUnder(event.clientX, event.clientY);
            if (over && over !== pending.from) connect(pending.from, over);
            // Dragged off into nothing: the wire is dropped. A plain click keeps it for the click on the other pad.
            else if (pending.moved) cancelPending();
        } else if (current.type === 'part') {
            if (drag && (drag.x !== current.x || drag.y !== current.y)) onMovePart(drag.id, drag.x, drag.y);
            setDrag(null);
        }
    };

    const handlePointerCancel = () => {
        gesture.current = null;
        setDrag(null);
        cancelPending();
    };

    const handleKeyDown = event => {
        if (event.target !== event.currentTarget) return;
        const command = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        if (event.key === 'Escape') {
            if (pending) cancelPending();
            else onSelect(null);
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
            onDelete();
        } else if (command && key === 'z') {
            if (event.shiftKey) onRedo();
            else onUndo();
        } else if (command && key === 'y') {
            onRedo();
        } else if (!command && key === 'r') {
            onRotate();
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
    const padStates = useMemo(() => {
        const states = {};
        highlight.forEach(ref => {
            states[ref] = 'problem';
        });
        if (pending) Object.assign(states, targets, {[pending.from]: 'source'});
        return states;
    }, [highlight, pending && pending.from, targets]);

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
        >
            <svg
                ref={svgRef}
                className={classNames(styles.canvasSvg, {[styles.canvasWiring]: pending})}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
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
                                {part ? (
                                    <PartBody
                                        part={part}
                                        layout={layoutOf(part, instance.rotation)}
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
                        const d = wirePath(from, to);
                        return (
                            <g
                                key={wire.id}
                                data-wire={wire.id}
                                fill="none"
                                strokeLinecap="round"
                                cursor="pointer"
                            >
                                {wire.id === selectedWire ? (
                                    <path
                                        d={d}
                                        stroke={STATE_COLORS.source}
                                        strokeWidth={0.62}
                                        opacity={0.55}
                                    />
                                ) : null}
                                <path
                                    d={d}
                                    stroke="rgba(0, 0, 0, 0.4)"
                                    strokeWidth={0.36}
                                />
                                <path
                                    d={d}
                                    stroke={wire.color || '#f5b700'}
                                    strokeWidth={0.26}
                                />
                                <path
                                    d={d}
                                    stroke="transparent"
                                    strokeWidth={0.9}
                                />
                            </g>
                        );
                    })}
                    {shown.parts.map(instance => (catalogue[instance.part] ? (
                        <g
                            key={instance.id}
                            transform={`translate(${instance.x} ${instance.y})`}
                        >
                            <PartPads
                                part={catalogue[instance.part]}
                                layout={layoutOf(catalogue[instance.part], instance.rotation)}
                                instanceId={instance.id}
                                name={instance.name}
                                states={padStates}
                            />
                        </g>
                    ) : null))}
                    {refusedEnds && refusedEnds[0] && refusedEnds[1] ? (
                        <path
                            className={styles.refusedWire}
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
                {tool('remove', messages.remove, onDelete, canDelete)}
                <span className={styles.toolSeparator} />
                {tool('zoomOut', messages.zoomOut, () => zoomAt(1 / 1.25))}
                <span className={styles.zoomValue}>{`${Math.round(view.zoom * 100)}%`}</span>
                {tool('zoomIn', messages.zoomIn, () => zoomAt(1.25))}
                {tool('fit', messages.fit, fit)}
            </div>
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
    canRedo: PropTypes.bool,
    canUndo: PropTypes.bool,
    catalogue: PropTypes.objectOf(PropTypes.object).isRequired,
    checkWire: PropTypes.func.isRequired,
    diagram: PropTypes.shape({
        parts: PropTypes.arrayOf(PropTypes.object),
        wires: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    highlight: PropTypes.arrayOf(PropTypes.string),
    lockedPart: PropTypes.string,
    onConnect: PropTypes.func.isRequired,
    onDelete: PropTypes.func.isRequired,
    onDropPart: PropTypes.func.isRequired,
    onMovePart: PropTypes.func.isRequired,
    onRedo: PropTypes.func.isRequired,
    onRotate: PropTypes.func.isRequired,
    onSelect: PropTypes.func.isRequired,
    onUndo: PropTypes.func.isRequired,
    selection: PropTypes.shape({type: PropTypes.string, id: PropTypes.string}),
    targetsFor: PropTypes.func.isRequired
};

WiringCanvas.defaultProps = {
    highlight: []
};

export {WiringCanvas as default, PART_MIME};
