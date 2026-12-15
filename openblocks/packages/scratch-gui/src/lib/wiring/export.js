/**
 * OpenBlock / SpotPear: the wiring diagram as a picture (docs/design-wiring.md decision 38): the drawing as it
 * is on the canvas, with a title above it and the lists of parts and connections below, as one SVG that stands
 * on its own, and that SVG drawn into a PNG.
 */
import {buildNets, formatParam, paramValue} from '@spotpear/boards';

import {boundsOf} from './diagram';

const SCALE = 24; // pixels per pin pitch in the picture
const MARGIN = 3; // pin pitches of room around the parts, for names and wires that go round
const PAD = 24;
const TITLE_SIZE = 20;
const HEAD_SIZE = 15;
const TEXT_SIZE = 13;
const LINE = 20;
const COLUMN_GAP = 40;
const MIN_WIDTH = 640;
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const SVG_NS = 'http://www.w3.org/2000/svg';

/** What the canvas takes from its style sheet, copied onto each element so the picture needs no style sheet. */
const STYLE_PROPERTIES = [
    'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap',
    'stroke-linejoin', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing',
    'text-anchor', 'dominant-baseline', 'paint-order', 'vector-effect'
];

/** What marks an element of the canvas that is a handle or a passing state, not part of the diagram. */
const EDITOR_ONLY = ['data-remove', 'data-via', 'data-transient'];

/**
 * The parts of a diagram as a list to buy or collect from: equal parts with equal settings on one line.
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @returns {Array<string>} lines such as "2 × Resistor 220 Ω (Resistor 1, Resistor 2)"
 */
const partLines = (diagram, catalogue) => {
    const groups = new Map();
    for (const instance of diagram.parts) {
        const part = catalogue[instance.part];
        // A junction is a dot on a wire, not something to buy.
        if (part && part.id === 'junction') continue;
        const settings = part ? Object.values(part.params || {})
            .map(param => formatParam(param, paramValue(param, instance.config)))
            .join(', ') : '';
        const what = `${part ? part.name : instance.part}${settings ? ` ${settings}` : ''}`;
        if (!groups.has(what)) groups.set(what, []);
        groups.get(what).push(instance.name);
    }
    return [...groups].map(([what, names]) => {
        const named = names.filter(name => name !== what);
        return `${names.length} × ${what}${named.length ? ` (${named.join(', ')})` : ''}`;
    });
};

/**
 * The connections of a diagram as a list to work through with the soldering iron: one line per net, naming
 * every pin a wire ends on. A junction is not named, it only makes its wires one net; pins a part joins inside
 * itself (a breadboard row) are one net too, so a line reads from hole to hole.
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {function(string): string} nameOfPin - a pin reference as the tab names it ("Servo 1 SIG")
 * @returns {Array<string>} lines such as "Servo 1 GND ↔ LED − ↔ SpotPear C3-1.44 GND"
 */
const connectionLines = (diagram, catalogue, nameOfPin) => {
    const nets = buildNets(diagram, catalogue);
    const isJunction = ref => {
        const pin = nets.pins.get(ref);
        return Boolean(pin && pin.part.id === 'junction');
    };
    const lines = new Map();
    for (const wire of diagram.wires) {
        const net = nets.netOf.get(wire.from) || nets.netOf.get(wire.to);
        // A wire whose ends name no known pin is a line of its own.
        const key = net ? net.id : wire.id;
        if (!lines.has(key)) lines.set(key, []);
        const ends = lines.get(key);
        for (const ref of [wire.from, wire.to]) {
            if (!isJunction(ref) && !ends.includes(ref)) ends.push(ref);
        }
    }
    return [...lines.values()]
        .filter(ends => ends.length > 1)
        .map(ends => ends.map(nameOfPin).join(' ↔ '));
};

/**
 * A name a file can have on every system, from a title a person typed.
 * @param {string} title - the title
 * @returns {string} the title without what a file name may not hold, or `wiring` when nothing is left
 */
const fileNameFor = title => {
    // eslint-disable-next-line no-control-regex
    const name = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\.+$/, '');
    return name || 'wiring';
};

const XML_ENTITIES = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'};
const escapeXml = text => String(text).replace(/[&<>"]/g, c => XML_ENTITIES[c]);

/**
 * The width of a text in the picture's font.
 * @param {string} text - the text
 * @param {number} size - the font size in pixels
 * @param {boolean} bold - whether it is bold
 * @returns {number} pixels
 */
const widthOf = (text, size, bold = false) => {
    const context = document.createElement('canvas').getContext('2d');
    // Without a canvas (a test environment) a wide guess keeps texts apart.
    if (!context) return text.length * size * 0.62;
    context.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`;
    return context.measureText(text).width;
};

/**
 * The drawing of the canvas without what only the editor needs (the grid, the remove buttons, the bend
 * handles, a wire being drawn or just refused), every element carrying its own style.
 * @param {SVGGElement} content - the canvas group that holds the parts and wires, in pin pitches
 * @returns {string} what the group holds, as XML
 */
const standaloneContent = content => {
    const copy = content.cloneNode(true);
    const originals = content.querySelectorAll('*');
    const copies = copy.querySelectorAll('*');
    const drop = [];
    originals.forEach((original, i) => {
        const element = copies[i];
        const style = window.getComputedStyle(original);
        const isGrid = element.getAttribute('fill') === 'url(#wiring-grid)';
        if (isGrid || EDITOR_ONLY.some(name => element.hasAttribute(name)) ||
            style.display === 'none' || style.visibility === 'hidden') {
            drop.push(element);
            return;
        }
        const own = STYLE_PROPERTIES
            .map(name => [name, style.getPropertyValue(name)])
            .filter(([, value]) => value !== '')
            .map(([name, value]) => `${name}:${value}`)
            .join(';');
        element.setAttribute('style', own);
        element.removeAttribute('class');
        element.removeAttribute('cursor');
    });
    drop.forEach(element => element.remove());
    // As XML: the picture is a document of its own, read by an XML parser.
    const serializer = new XMLSerializer();
    return Array.from(copy.childNodes).map(node => serializer.serializeToString(node))
        .join('');
};

/**
 * The room the drawing takes: the parts, and the wires where they go round outside them.
 * @param {{x: number, y: number, width: number, height: number}} parts - the room the parts take
 * @param {SVGGElement} content - the canvas group that holds the parts and wires
 * @returns {{x: number, y: number, width: number, height: number}} the room of both, in pin pitches
 */
const withWires = (parts, content) => {
    let [left, top, right, bottom] = [parts.x, parts.y, parts.x + parts.width, parts.y + parts.height];
    content.querySelectorAll('[data-wire]').forEach(wire => {
        // Only a browser that lays the drawing out knows where a routed wire runs.
        if (typeof wire.getBBox !== 'function') return;
        const box = wire.getBBox();
        left = Math.min(left, box.x);
        top = Math.min(top, box.y);
        right = Math.max(right, box.x + box.width);
        bottom = Math.max(bottom, box.y + box.height);
    });
    return {x: left, y: top, width: right - left, height: bottom - top};
};

/**
 * The diagram as an SVG document.
 * @param {SVGSVGElement} svg - the canvas
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {object} texts - `{title, partsTitle, parts, connectionsTitle, connections}` (the lists as lines)
 * @returns {?{svg: string, width: number, height: number}} the document and its size in pixels, or null when
 *   there is nothing to draw
 */
const diagramSvg = (svg, diagram, catalogue, texts) => {
    const content = svg.querySelector('g[transform]');
    const parts = boundsOf(diagram, catalogue);
    if (!content || !parts) return null;
    const bounds = withWires(parts, content);
    const drawingWidth = (bounds.width + (2 * MARGIN)) * SCALE;
    const drawingHeight = (bounds.height + (2 * MARGIN)) * SCALE;
    const columnWidth = lines => Math.max(...lines.map(line => widthOf(line, TEXT_SIZE)), 0);
    const partsWidth = Math.max(columnWidth(texts.parts), widthOf(texts.partsTitle, HEAD_SIZE, true));
    const wiresWidth = Math.max(columnWidth(texts.connections), widthOf(texts.connectionsTitle, HEAD_SIZE, true));
    const listsWidth = partsWidth + COLUMN_GAP + wiresWidth;
    const inner = Math.max(MIN_WIDTH, drawingWidth, listsWidth, widthOf(texts.title, TITLE_SIZE, true));
    const width = Math.ceil(inner + (2 * PAD));
    const drawingTop = PAD + TITLE_SIZE + 12;
    const listsTop = drawingTop + drawingHeight + PAD;
    const rows = Math.max(texts.parts.length, texts.connections.length);
    const height = Math.ceil(listsTop + HEAD_SIZE + 8 + (rows * LINE) + PAD);
    const dx = PAD + ((inner - drawingWidth) / 2) - ((bounds.x - MARGIN) * SCALE);
    const dy = drawingTop - ((bounds.y - MARGIN) * SCALE);

    const column = (x, heading, lines) => [
        `<text x="${x}" y="${listsTop + HEAD_SIZE}" font-size="${HEAD_SIZE}" font-weight="bold">${
            escapeXml(heading)}</text>`,
        ...lines.map((line, i) =>
            `<text x="${x}" y="${listsTop + HEAD_SIZE + 8 + ((i + 1) * LINE) - 5}" font-size="${TEXT_SIZE}">${
                escapeXml(line)}</text>`)
    ].join('');

    const markup = [
        `<svg xmlns="${SVG_NS}" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" `,
        `viewBox="0 0 ${width} ${height}" font-family='${FONT}' fill="#1f2b3d">`,
        `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
        `<text x="${PAD}" y="${PAD + TITLE_SIZE - 4}" font-size="${TITLE_SIZE}" font-weight="bold">${
            escapeXml(texts.title)}</text>`,
        `<rect x="${PAD}" y="${drawingTop}" width="${inner}" height="${drawingHeight}" rx="8" fill="#f7f9fc" `,
        'stroke="#d5dceb"/>',
        `<svg x="${PAD}" y="${drawingTop}" width="${inner}" height="${drawingHeight}" `,
        `viewBox="${PAD} ${drawingTop} ${inner} ${drawingHeight}">`,
        `<g transform="translate(${dx} ${dy}) scale(${SCALE})">${standaloneContent(content)}</g>`,
        '</svg>',
        column(PAD, texts.partsTitle, texts.parts),
        column(PAD + partsWidth + COLUMN_GAP, texts.connectionsTitle, texts.connections),
        '</svg>'
    ].join('');
    return {svg: markup, width, height};
};

/**
 * Draws an SVG document into a PNG.
 * @param {string} svg - the document
 * @param {number} width - its width in pixels
 * @param {number} height - its height in pixels
 * @param {number} [scale] - pixels of the PNG per pixel of the document
 * @returns {Promise<Blob>} the PNG
 */
const svgToPng = (svg, width, height, scale = 2) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml;charset=utf-8'}));
    const image = new Image();
    image.onload = () => {
        URL.revokeObjectURL(url);
        const canvas = document.createElement('canvas');
        canvas.width = width * scale;
        canvas.height = height * scale;
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('the browser made no PNG'))), 'image/png');
    };
    image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('the browser could not draw the diagram'));
    };
    image.src = url;
});

/**
 * Hands a file to the person through the browser's download.
 * @param {Blob} blob - the file's content
 * @param {string} name - the file name
 */
const saveBlob = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/**
 * Saves the diagram with its lists as a picture: a PNG, or the SVG it is drawn from (sharp at any size, and
 * its texts can still be selected and searched).
 * @param {SVGSVGElement} svg - the canvas
 * @param {object} diagram - the diagram
 * @param {object} catalogue - part definitions by id
 * @param {object} texts - `{title, partsTitle, parts, connectionsTitle, connections}`
 * @param {string} fileName - the file name without its ending
 * @param {string} [format] - `png` or `svg`
 * @returns {Promise<string>} the name of the saved file
 */
const saveDiagramPicture = (svg, diagram, catalogue, texts, fileName, format = 'png') => {
    const made = diagramSvg(svg, diagram, catalogue, texts);
    if (!made) return Promise.reject(new Error('there is nothing on the diagram'));
    const name = `${fileName}.${format}`;
    if (format === 'svg') {
        const file = `<?xml version="1.0" encoding="UTF-8"?>\n${made.svg}\n`;
        saveBlob(new Blob([file], {type: 'image/svg+xml;charset=utf-8'}), name);
        return Promise.resolve(name);
    }
    return svgToPng(made.svg, made.width, made.height).then(png => {
        saveBlob(png, name);
        return name;
    });
};

export {connectionLines, diagramSvg, fileNameFor, partLines, saveDiagramPicture, svgToPng};
