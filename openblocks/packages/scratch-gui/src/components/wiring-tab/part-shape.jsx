/**
 * OpenBlock / SpotPear: a part as the Wiring tab draws it, from its layout alone (no artwork): a body with the
 * name above it, and one pad per pin on the body's edge with the label printed beside it. Drawn in pin pitches.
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

const labelProps = (place, layout) => {
    switch (place.side) {
    case 'left':
        return {x: LABEL_INSET, y: place.y, textAnchor: 'start'};
    case 'right':
        return {x: layout.width - LABEL_INSET, y: place.y, textAnchor: 'end'};
    case 'top':
        return {transform: `translate(${place.x} ${LABEL_INSET}) rotate(-90)`, textAnchor: 'end'};
    default:
        return {transform: `translate(${place.x} ${layout.height - LABEL_INSET}) rotate(-90)`, textAnchor: 'start'};
    }
};

const bodyColor = part => BODY_COLORS[part.category] || DEFAULT_BODY;

const PartBody = ({part, layout, selected}) => (
    <g>
        {selected ? (
            <rect
                x={-0.3}
                y={-0.3}
                width={layout.width + 0.6}
                height={layout.height + 0.6}
                rx={0.6}
                fill="none"
                stroke={STATE_COLORS.source}
                strokeWidth={0.14}
                strokeDasharray="0.4 0.25"
            />
        ) : null}
        <rect
            width={layout.width}
            height={layout.height}
            rx={0.4}
            fill={bodyColor(part)}
            stroke="rgba(0, 0, 0, 0.35)"
            strokeWidth={0.06}
        />
    </g>
);

PartBody.propTypes = {
    layout: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number,
        pins: PropTypes.objectOf(PropTypes.object)
    }).isRequired,
    part: PropTypes.shape({
        category: PropTypes.string,
        pins: PropTypes.objectOf(PropTypes.object)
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
                {...labelProps(layout.pins[id], layout)}
            >
                {part.pins[id].label}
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
