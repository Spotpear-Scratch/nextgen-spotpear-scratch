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
    basics: '#2f7d5b',
    power: '#883b51',
    sensors: '#6b3fa0',
    motors: '#1f6fb5',
    sound: '#1f8a9c',
    lights: '#a8457a',
    displays: '#3b5bbd',
    input: '#b06a1a',
    communication: '#62469d',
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

const STATE_COLORS = {ok: '#0fbd8c', warning: '#ffab19', source: '#4c97ff', problem: '#d93025', net: '#4c97ff'};

/**
 * How pads are labelled: with what is printed on the part, the pin's number in a program, or what the pin does.
 */
const LABEL_MODES = ['printed', 'gpio', 'function'];

const LABEL_INSET = 0.6;
const LABEL_SIZE = 0.52;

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

const artUrls = new WeakMap();

/**
 * A part's picture as an image address. An SVG shown as an image cannot run script or load anything, which is
 * why a picture from another site's catalogue is never put into the page as markup.
 * @param {object} part - the part definition
 * @returns {string} a `data:` URL
 */
const artUrl = part => {
    if (!artUrls.has(part)) artUrls.set(part, `data:image/svg+xml,${encodeURIComponent(part.artSvg)}`);
    return artUrls.get(part);
};

/**
 * The text beside a pad.
 * @param {object} pin - the pin definition
 * @param {string} mode - one of LABEL_MODES
 * @param {?string} use - what the wiring uses the pin for ("SDA"), when it is known
 * @returns {string} the label; a pin without a number or a use keeps its printed name
 */
const padLabel = (pin, mode, use) => {
    if (mode === 'gpio' && typeof pin.gpio === 'number') return `IO${pin.gpio}`;
    // A board whose manifest gives no processor numbers (the micro:bit): the name a program knows the pin by.
    if (mode === 'gpio' && typeof pin.firmwareId === 'number') return pin.label;
    if (mode === 'function' && use) return use;
    return pin.silk || pin.label;
};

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

const PartBody = ({part, layout, selected, flat, placement}) => (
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
        {part.artSvg ? (
            <image
                href={artUrl(part)}
                width={flat ? flat.width : layout.width}
                height={flat ? flat.height : layout.height}
                transform={placement}
                preserveAspectRatio="none"
                pointerEvents="none"
            />
        ) : null}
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
    // The part's layout before it was flipped or turned, and the SVG transform that places its picture: the
    // picture is drawn for the part as its file describes it. Left out when the part is neither flipped nor turned.
    flat: PropTypes.shape({width: PropTypes.number, height: PropTypes.number}),
    placement: PropTypes.string,
    layout: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number,
        outline: PropTypes.shape({shape: PropTypes.string}),
        pins: PropTypes.objectOf(PropTypes.object),
        controls: PropTypes.objectOf(PropTypes.object)
    }).isRequired,
    part: PropTypes.shape({
        artSvg: PropTypes.string,
        category: PropTypes.string,
        pins: PropTypes.objectOf(PropTypes.object),
        controls: PropTypes.objectOf(PropTypes.object)
    }).isRequired,
    selected: PropTypes.bool
};

// The pads of a part. A pad with `instanceId` carries `data-pin` (`<instance>:<pin>`), which the canvas reads to
// know what the pointer is on. `states` marks pads while a wire is being drawn, a problem is pointed out or a net
// is lit: 'source', 'ok', 'warning', 'refuse', 'problem' or 'net' by pin reference. `hot` is the pad under the
// pointer, drawn larger. `hidden` pads are not drawn: a socket's pads under the part plugged into it.
const PartPads = ({
    part, layout, instanceId, name, note, value, showLabels, labelMode, functions, hidden, hot, states
}) => (
    <g>
        {name ? (
            <text
                x={layout.width / 2}
                y={-0.5 - (value ? 0.7 : 0)}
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
        {(showLabels ? Object.keys(layout.pins) : [])
            .filter(id => layout.pins[id].labelled !== false && !(hidden && hidden.includes(id)))
            .map(id => (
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
                    {padLabel(part.pins[id], labelMode, functions && functions[`${instanceId}:${id}`])}
                </text>
            ))}
        {value ? (
            <text
                x={layout.width / 2}
                y={-0.45}
                textAnchor="middle"
                fontSize={0.52}
                fill="#575e75"
                stroke="#f7f9fd"
                strokeWidth={0.18}
                strokeLinejoin="round"
                paintOrder="stroke"
                pointerEvents="none"
            >
                {value}
            </text>
        ) : null}
        {note ? (
            <text
                x={layout.width / 2}
                y={layout.height + 0.85}
                textAnchor="middle"
                fontSize={0.48}
                fill="#b45309"
                stroke="#f7f9fd"
                strokeWidth={0.18}
                strokeLinejoin="round"
                paintOrder="stroke"
                pointerEvents="none"
            >
                {note}
            </text>
        ) : null}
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
            if (hidden && hidden.includes(id)) return null;
            const place = layout.pins[id];
            const pin = part.pins[id];
            const ref = instanceId ? `${instanceId}:${id}` : null;
            const state = ref && states ? states[ref] : null;
            const caution = pin.tags && pin.tags.length;
            return (
                <g
                    key={id}
                    data-pad-state={state || null}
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
                        r={ref && ref === hot ? 0.42 : 0.3}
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
                        />
                    ) : null}
                </g>
            );
        })}
    </g>
);

PartPads.propTypes = {
    functions: PropTypes.objectOf(PropTypes.string),
    hidden: PropTypes.arrayOf(PropTypes.string),
    hot: PropTypes.string,
    instanceId: PropTypes.string,
    labelMode: PropTypes.oneOf(LABEL_MODES),
    layout: PartBody.propTypes.layout,
    name: PropTypes.string,
    note: PropTypes.string,
    part: PartBody.propTypes.part,
    showLabels: PropTypes.bool,
    states: PropTypes.objectOf(PropTypes.string),
    // The part's settings in a few words ("4.7 kΩ"), shown under its name.
    value: PropTypes.string
};

PartPads.defaultProps = {
    labelMode: 'printed',
    showLabels: true
};

export {LABEL_MODES, PartBody, PartPads, STATE_COLORS, padLabel};
