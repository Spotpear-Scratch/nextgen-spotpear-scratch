/**
 * OpenBlock / SpotPear: how a wire is drawn between two pads: a curve that leaves each pad straight out of its
 * side of the part, like a jumper wire plugged into a header.
 */
const NORMALS = {left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1]};

/** The reach of the curve's handles, in pin pitches: longer for distant pads so the wire clears the parts. */
const MIN_REACH = 1.5;
const MAX_REACH = 6;

const round = n => Math.round(n * 100) / 100;

/**
 * @param {{x: number, y: number, side: ?string}} a - one end; `side` is the edge its pad sits on
 * @param {{x: number, y: number, side: ?string}} b - the other end; without a side the wire arrives straight
 * @returns {string} an SVG path (`d`), in the units of the two points
 */
const wirePath = (a, b) => {
    const reach = Math.min(MAX_REACH, Math.max(MIN_REACH, Math.hypot(b.x - a.x, b.y - a.y) / 2.5));
    const handle = p => {
        const normal = NORMALS[p.side];
        return normal ? [p.x + (normal[0] * reach), p.y + (normal[1] * reach)] : [p.x, p.y];
    };
    const [ax, ay] = handle(a);
    const [bx, by] = handle(b);
    return `M${round(a.x)} ${round(a.y)} C${round(ax)} ${round(ay)} ${round(bx)} ${round(by)} ` +
        `${round(b.x)} ${round(b.y)}`;
};

export {wirePath};
