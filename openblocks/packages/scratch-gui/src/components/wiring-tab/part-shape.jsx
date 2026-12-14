/**
 * OpenBlock / SpotPear: a part as the Wiring tab draws it, from its layout alone (no artwork): a body (a
 * rectangle, a circle or a polygon) with the name above it, its keys, and one pad per pin with the label printed
 * beside it. Drawn in pin pitches.
 * The body and the pads are separate layers so wires can run between them: over bodies, under pads and labels
 * (a label has an outline in the colour behind it, so it stays readable on top of a wire).
 */
import PropTypes from 'prop-types';
import React from 'react';

const BODY_COLORS = {
    controllers: '#2f3b52',
    sensors: '#6b3fa0',
    actuators: '#1f6fb5',
    lighting: '#a8457a',
    basic: '#2f7d5b',
    prototyping: '#6f7a90'
};
const DEFAULT_BODY = '#4a5670';

const PAD_COLORS = {
    'power-out': '#d93025',
    'power-in': '#d93025',
    'ground': '#111111',
    'nc': '#9aa3b5'
};
const DEFAULT_PAD = '#e8c55a';

const STATE_COLORS = {ok: '#0fbd8c', warning: '#ffab19', source: '#4c97ff', problem: '#d93025'};

const LABEL_INSET = 0.6;
const LABEL_SIZE = 0.52;

/**
 * What a pad's tooltip says: the facts the rules work with.
 * @param {object} pin - the pin definition
 * @returns {string} one line per fact
 */
const describePin = pin => {
    const lines = [pin.label];
    if (typeof pin.gpio === 'number') lines.push(`GPIO ${pin.gpio}`);
    const electrical = [pin.type];
    if (typeof pin.volts === 'number') electrical.push(`${pin.volts} V`);
    if (pin.role) electrical.push(pin.role);
    lines.push(electrical.join(' · '));
    if (pin.caps && pin.caps.length) lines.push(pin.caps.join(', '));
    if (pin.tags && pin.tags.length) lines.push(`⚠ ${pin.tags.join(', ')}`);
    if (pin.note) lines.push(pin.note);
    return lines.join('\n');
};

/** How far inside its pad a label sits: beside it, or a line below it when the text lies flat under the pad. */
const LABEL_BELOW = 0.95;
/** A row whose pads are this far apart has room for flat labels under them. */
const FLAT_ROOM = 2;

/**
 * Where a pad's label goes: inside the body, on the far side of the pad from where its wire leaves.
 * @param {{x: number, y: number, nx: number, ny: number, room: number}} place - the pad's place
 * @returns {object} SVG text attributes
 */
const labelProps = place => {
    const {x, y, nx, ny, room} = place;
    if (Math.abs(nx) > 0.92) return {x: x - (nx * LABEL_INSET), y, textAnchor: nx > 0 ? 'end' : 'start'};
    if (Math.abs(ny) > 0.92) {
        if (room >= FLAT_ROOM) return {x, y: y - (ny * LABEL_BELOW), textAnchor: 'middle'};
        // A tight row: the labels stand on end.
        return {
            transform: `translate(${x} ${y - (ny * LABEL_INSET)}) rotate(-90)`,
            textAnchor: ny > 0 ? 'start' : 'end'
        };
    }
    // A pad on a curve or a slope: towards the middle of the body, read from the side it is on.
    return {
        x: x - (nx * LABEL_BELOW),
        y: y - (ny * LABEL_BELOW),
        textAnchor: nx > 0.3 ? 'end' : (nx < -0.3 ? 'start' : 'middle')
    };
};

/**
 * A body's outline as an SVG element.
 * @param {object} layout - the part's layout
 * @param {number} grow - how far outside the outline to draw, in pin pitches
 * @param {object} props - SVG attributes
 * @returns {React.ReactElement} a rect, circle or polygon
 */
const outlineShape = (layout, grow, props) => {
    const {outline, width, height} = layout;
    if (outline.shape === 'circle') {
        return (
            <circle
                cx={outline.cx}
                cy={outline.cy}
                r={outline.r + grow}
                {...props}
            />
        );
    }
    if (outline.shape === 'polygon') {
        // The stroke carries the growth, so the corners stay where the part says they are.
        return (
            <polygon
                points={outline.points.map(point => point.join(',')).join(' ')}
                strokeLinejoin="round"
                {...props}
            />
        );
    }
    return (
        <rect
            x={-grow}
            y={-grow}
            width={width + (2 * grow)}
            height={height + (2 * grow)}
            rx={0.4 + grow}
            {...props}
        />
    );
};

const bodyColor = part => BODY_COLORS[part.category] || DEFAULT_BODY;

/**
 * A polygon cannot be grown by a number the way a rectangle can: it is scaled about the middle of its box.
 * @param {object} layout - the part's layout
 * @returns {string} an SVG transform that makes the outline stand 0.3 pitches off the body
 */
const selectionGrowth = layout => {
    const {width, height} = layout;
    const scaleX = (width + 0.6) / width;
    const scaleY = (height + 0.6) / height;
    return `translate(${(width / 2) * (1 - scaleX)} ${(height / 2) * (1 - scaleY)}) scale(${scaleX} ${scaleY})`;
};

/**
 * What a key's tooltip says.
 * @param {object} control - the control's definition
 * @returns {string} one line per fact
 */
const describeControl = control => {
    const lines = [control.label];
    if (typeof control.gpio === 'number') lines.push(`GPIO ${control.gpio}`);
    if (control.note) lines.push(control.note);
    return lines.join('\n');
};

const CONTROL_SIZE = 0.9;

const PartBody = ({part, layout, selected}) => (
    <g>
        {selected ? outlineShape(layout, 0.3, {
            fill: 'none',
            stroke: STATE_COLORS.source,
            strokeWidth: 0.14,
            strokeDasharray: '0.4 0.25',
            transform: layout.outline.shape === 'polygon' ? selectionGrowth(layout) : null
        }) : null}
        {outlineShape(layout, 0, {
            fill: bodyColor(part),
            stroke: 'rgba(0, 0, 0, 0.35)',
            strokeWidth: 0.06
        })}
        {Object.keys(layout.controls).map(id => {
            const control = part.controls[id];
            const {x, y} = layout.controls[id];
            return (
                <g key={id}>
                    <rect
                        x={x - (CONTROL_SIZE / 2)}
                        y={y - (CONTROL_SIZE / 2)}
                        width={CONTROL_SIZE}
                        height={CONTROL_SIZE}
                        rx={control.kind === 'button' ? 0.18 : CONTROL_SIZE / 2}
                        fill="rgba(0, 0, 0, 0.35)"
                        stroke="rgba(255, 255, 255, 0.55)"
                        strokeWidth={0.06}
                    />
                    <circle
                        cx={x}
                        cy={y}
                        r={0.2}
                        fill="rgba(255, 255, 255, 0.75)"
                    />
                    <title>{describeControl(control)}</title>
                </g>
            );
        })}
    </g>
);

PartBody.propTypes = {
    layout: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number,
        outline: PropTypes.shape({shape: PropTypes.string}),
        pins: PropTypes.objectOf(PropTypes.object),
        controls: PropTypes.objectOf(PropTypes.object)
    }).isRequired,
    part: PropTypes.shape({
        category: PropTypes.string,
        pins: PropTypes.objectOf(PropTypes.object),
        controls: PropTypes.objectOf(PropTypes.object)
    }).isRequired,
    selected: PropTypes.bool
};

// The pads of a part. A pad with `instanceId` carries `data-pin` (`<instance>:<pin>`), which the canvas reads to
// know what the pointer is on. `states` marks pads while a wire is being drawn or a problem is pointed out:
// 'source', 'ok', 'warning', 'refuse' or 'problem' by pin reference.
const PartPads = ({part, layout, instanceId, name, showLabels, states}) => (
    <g>
        {name ? (
            <text
                x={layout.width / 2}
                y={-0.5}
                textAnchor="middle"
                fontSize={0.62}
                fontWeight="bold"
                fill="#575e75"
                stroke="#f7f9fd"
                strokeWidth={0.2}
                strokeLinejoin="round"
                paintOrder="stroke"
                pointerEvents="none"
            >
                {name}
            </text>
        ) : null}
        {showLabels ? Object.keys(layout.pins).map(id => (
            <text
                key={id}
                dy="0.35em"
                fontSize={LABEL_SIZE}
                fill="#ffffff"
                stroke={bodyColor(part)}
                strokeWidth={0.16}
                strokeLinejoin="round"
                paintOrder="stroke"
                pointerEvents="none"
                {...labelProps(layout.pins[id])}
            >
                {part.pins[id].silk || part.pins[id].label}
            </text>
        )) : null}
        {showLabels ? Object.keys(layout.controls).map(id => (
            <text
                key={`control-${id}`}
                x={layout.controls[id].x}
                y={layout.controls[id].y + 1.05}
                textAnchor="middle"
                fontSize={LABEL_SIZE * 0.9}
                fill="rgba(255, 255, 255, 0.85)"
                pointerEvents="none"
            >
                {part.controls[id].label}
            </text>
        )) : null}
        {Object.keys(layout.pins).map(id => {
            const place = layout.pins[id];
            const pin = part.pins[id];
            const ref = instanceId ? `${instanceId}:${id}` : null;
            const state = ref && states ? states[ref] : null;
            const caution = pin.tags && pin.tags.length;
            return (
                <g
                    key={id}
                    opacity={state === 'refuse' ? 0.3 : 1}
                >
                    {state && state !== 'refuse' ? (
                        <circle
                            cx={place.x}
                            cy={place.y}
                            r={0.52}
                            fill="none"
                            stroke={STATE_COLORS[state]}
                            strokeWidth={0.14}
                        />
                    ) : null}
                    <circle
                        cx={place.x}
                        cy={place.y}
                        r={0.3}
                        fill={PAD_COLORS[pin.type] || DEFAULT_PAD}
                        stroke={caution ? '#ff8c1a' : '#ffffff'}
                        strokeWidth={caution ? 0.1 : 0.07}
                    />
                    {ref ? (
                        <circle
                            cx={place.x}
                            cy={place.y}
                            r={0.5}
                            fill="transparent"
                            cursor="crosshair"
                            data-pin={ref}
                        >
                            <title>{describePin(pin)}</title>
                        </circle>
                    ) : null}
                </g>
            );
        })}
    </g>
);

PartPads.propTypes = {
    instanceId: PropTypes.string,
    layout: PartBody.propTypes.layout,
    name: PropTypes.string,
    part: PartBody.propTypes.part,
    showLabels: PropTypes.bool,
    states: PropTypes.objectOf(PropTypes.string)
};

PartPads.defaultProps = {
    showLabels: true
};

export {PartBody, PartPads, STATE_COLORS, describePin};
