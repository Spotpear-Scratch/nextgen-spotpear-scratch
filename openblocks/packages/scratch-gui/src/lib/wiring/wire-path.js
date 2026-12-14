/**
 * OpenBlock / SpotPear: how a wire is drawn between two pads: a curve that leaves each pad straight out of the
 * part, like a jumper wire plugged into a header.
 */
/** The reach of the curve's handles, in pin pitches: longer for distant pads so the wire clears the parts. */
const MIN_REACH = 1.5;
const MAX_REACH = 6;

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

export {wirePath};
