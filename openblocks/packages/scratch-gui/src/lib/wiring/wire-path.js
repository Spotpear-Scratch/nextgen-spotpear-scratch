/**
 * OpenBlock / SpotPear: how a wire is drawn. A wire in the diagram follows the corners the router found
 * (`routeDiagram` of `@spotpear/boards`), with round corners and a small bridge where it passes over another
 * wire; a wire still being drawn is a loose curve from its pad to the pointer.
 */
/** The reach of a loose curve's handles, in pin pitches: longer for distant pads so the wire clears the parts. */
const MIN_REACH = 1.5;
const MAX_REACH = 6;
/** How far before a corner the wire starts to turn, per style, in pin pitches. */
const CORNER = {angled: 0.3, curved: 1.75};
/** Half the width of the bridge over another wire. */
const HOP = 0.26;

const WIRE_STYLES = ['curved', 'angled'];
const DEFAULT_WIRE_STYLE = 'curved';
/** The name the style is kept under (`lib/wiring/preferences`). */
const WIRE_STYLE_KEY = 'wireStyle';

const round = n => Math.round(n * 100) / 100;

/**
 * @param {{x: number, y: number, nx: ?number, ny: ?number}} a - one end; `nx`, `ny` is the way out of its part
 * @param {{x: number, y: number, nx: ?number, ny: ?number}} b - the other end; without a way out the wire
 *   arrives straight
 * @returns {string} an SVG path (`d`), in the units of the two points
 */
const wirePath = (a, b) => {
    const reach = Math.min(MAX_REACH, Math.max(MIN_REACH, Math.hypot(b.x - a.x, b.y - a.y) / 2.5));
    const handle = p => [p.x + ((p.nx || 0) * reach), p.y + ((p.ny || 0) * reach)];
    const [ax, ay] = handle(a);
    const [bx, by] = handle(b);
    return `M${round(a.x)} ${round(a.y)} C${round(ax)} ${round(ay)} ${round(bx)} ${round(by)} ` +
        `${round(b.x)} ${round(b.y)}`;
};

/**
 * Draws a routed wire.
 * @param {Array<Array<number>>} points - the wire's corners from pad to pad
 * @param {Array<Array<number>>} hops - where it passes over another wire
 * @param {string} style - `angled` (tight corners) or `curved` (wide ones)
 * @returns {{d: string, bridges: Array<string>}} the whole line, and each bridge of it as a path of its own
 */
const trace = (points, hops, style) => {
    if (points.length < 2) return {d: '', bridges: []};
    const arcs = [];
    const reach = CORNER[style] || CORNER.angled;
    const length = k => Math.hypot(points[k + 1][0] - points[k][0], points[k + 1][1] - points[k][1]);
    // How much of the two stretches that meet at a corner the turn takes: never more than half of either.
    const turn = points.map((p, k) => (
        k === 0 || k === points.length - 1 ? 0 : Math.min(reach, length(k - 1) / 2, length(k) / 2)
    ));
    let d = `M${round(points[0][0])} ${round(points[0][1])}`;
    for (let k = 0; k + 1 < points.length; k++) {
        const [ax, ay] = points[k];
        const [bx, by] = points[k + 1];
        const span = length(k);
        if (!span) continue;
        const ux = (bx - ax) / span;
        const uy = (by - ay) / span;
        const from = turn[k];
        const to = span - turn[k + 1];
        // Bridges only on a stretch that runs across the page, and only where it is straight.
        if (Math.abs(uy) < 1e-6) {
            const bridges = hops
                .filter(hop => Math.abs(hop[1] - ay) < 1e-6)
                .map(hop => (hop[0] - ax) * ux)
                .filter(at => at - HOP > from && at + HOP < to)
                .sort((p, q) => p - q);
            for (const at of bridges) {
                const start = `${round(ax + (ux * (at - HOP)))} ${round(ay)}`;
                const arc = `A${HOP} ${HOP} 0 0 ${ux > 0 ? 1 : 0} ${round(ax + (ux * (at + HOP)))} ${round(ay)}`;
                d += ` L${start} ${arc}`;
                arcs.push(`M${start} ${arc}`);
            }
        }
        d += ` L${round(ax + (ux * to))} ${round(ay + (uy * to))}`;
        if (turn[k + 1]) {
            const [cx, cy] = points[k + 2];
            const next = length(k + 1);
            d += ` Q${round(bx)} ${round(by)} ${round(bx + (((cx - bx) / next) * turn[k + 1]))} ` +
                `${round(by + (((cy - by) / next) * turn[k + 1]))}`;
        }
    }
    return {d, bridges: arcs};
};

/**
 * The line of a routed wire.
 * @param {Array<Array<number>>} points - the wire's corners from pad to pad
 * @param {Array<Array<number>>} [hops] - where it passes over another wire
 * @param {string} [style] - `angled` (tight corners) or `curved` (wide ones)
 * @returns {string} an SVG path (`d`), in the units of the points
 */
const routedPath = (points, hops = [], style = 'angled') => trace(points, hops, style).d;

/**
 * The bridges of a routed wire on their own. A wire is painted whole, in the order the wires were laid, so a
 * wire laid later covers the bridge that passes over it; the bridges are painted once more above every wire.
 * @param {Array<Array<number>>} points - the wire's corners from pad to pad
 * @param {Array<Array<number>>} [hops] - where it passes over another wire
 * @param {string} [style] - `angled` or `curved`
 * @returns {Array<string>} one SVG path (`d`) per bridge
 */
const hopPaths = (points, hops = [], style = 'angled') => trace(points, hops, style).bridges;

/**
 * The point of a wire nearest to a given point.
 * @param {Array<Array<number>>} points - the wire's corners
 * @param {number} x - the point
 * @param {number} y - the point
 * @returns {{x: number, y: number, along: number}} the point on the wire and the length of the wire up to it
 */
const nearestOnWire = (points, x, y) => {
    let best = {x: points[0][0], y: points[0][1], along: 0};
    let bestGap = Infinity;
    let walked = 0;
    for (let k = 0; k + 1 < points.length; k++) {
        const [ax, ay] = points[k];
        const [bx, by] = points[k + 1];
        const span = Math.hypot(bx - ax, by - ay);
        const t = span ?
            Math.max(0, Math.min(1, (((x - ax) * (bx - ax)) + ((y - ay) * (by - ay))) / (span * span))) : 0;
        const px = ax + ((bx - ax) * t);
        const py = ay + ((by - ay) * t);
        const gap = Math.hypot(x - px, y - py);
        if (gap < bestGap) {
            bestGap = gap;
            best = {x: px, y: py, along: walked + (span * t)};
        }
        walked += span;
    }
    return best;
};

/**
 * Where a new bend point belongs among those a wire already has.
 * @param {Array<Array<number>>} points - the wire's corners as routed
 * @param {Array<Array<number>>} via - the bend points it already has, in order
 * @param {number} x - where the wire was taken hold of
 * @param {number} y - where the wire was taken hold of
 * @returns {number} the index in `via` the new point goes to
 */
const bendIndex = (points, via, x, y) => {
    const at = nearestOnWire(points, x, y).along;
    return via.filter(([vx, vy]) => nearestOnWire(points, vx, vy).along < at).length;
};

export {
    DEFAULT_WIRE_STYLE, WIRE_STYLES, WIRE_STYLE_KEY, bendIndex, hopPaths, nearestOnWire, routedPath, wirePath
};
