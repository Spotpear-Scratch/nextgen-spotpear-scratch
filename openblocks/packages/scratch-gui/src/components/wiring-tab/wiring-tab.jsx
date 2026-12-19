/**
 * OpenBlock / SpotPear: the Wiring tab (docs/design-wiring.md): the parts list, the diagram, the details of what
 * is selected and the checker's findings. This component turns gestures into edits of the diagram and asks the
 * rule engine (`@spotpear/boards`) about every wire before it is drawn: a refused wire is not added, and a toast
 * says why.
 */
/* eslint-disable react/jsx-no-bind -- function components: the handlers close over hook state */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {
    BOARD_USE_TAG,
    buildNets,
    checkConnection,
    checkDiagram,
    connectionTargets,
    pinFunctions,
    resolveBindings
} from '@spotpear/boards';

import {
    BOARD_INSTANCE,
    JUNCTION_PART,
    addPart,
    addWire,
    bendWire,
    colorWire,
    configurePart,
    duplicatePart,
    flipPart,
    moveParts,
    removeItems,
    removePart,
    removeWire,
    renamePart,
    rotatePart,
    setPinFunction,
    splitWire,
    wireColorFor
} from '../../lib/wiring/diagram';
import {copyItems, pasteItems, readClipboard, writeClipboard} from '../../lib/wiring/clipboard';
import {connectionLines, fileNameFor, partLines, saveDiagramPicture} from '../../lib/wiring/export';
import {applyUpdate} from '../../lib/wiring/library';
import {translateText, translateVerdicts} from '../../lib/spotpear-l10n';
import PartCatalogue, {CATEGORY_MESSAGES} from './part-catalogue.jsx';
import {PartListDetails} from './part-details.jsx';
import WiringLibrary from './wiring-library.jsx';
import WiringCanvas from './wiring-canvas.jsx';
import WiringIcon from './wiring-icons.jsx';
import WiringProblems from './wiring-problems.jsx';
import WiringProperties from './wiring-properties.jsx';
import styles from './wiring-tab.css';

/** How long a toast stays without being closed. A refusal needs reading, so it stays longer. */
const TOAST_MS = {refuse: 9000, warning: 7000};

/** Nothing selected. */
const NOTHING = {parts: [], wires: []};
/**
 * @param {?{type: string, id: string}} item - a part or a wire, or null
 * @returns {{parts: Array<string>, wires: Array<string>}} the selection that is that one thing
 */
const only = item => {
    if (!item) return NOTHING;
    return item.type === 'part' ? {parts: [item.id], wires: []} : {parts: [], wires: [item.id]};
};

const messages = defineMessages({
    refused: {
        id: 'gui.wiring.toastRefused',
        defaultMessage: 'Connection refused',
        description: 'Title of the toast shown when a wire is not allowed'
    },
    warned: {
        id: 'gui.wiring.toastWarned',
        defaultMessage: 'Connected, but check this',
        description: 'Title of the toast shown when a wire is allowed with a warning'
    },
    exportTitle: {
        id: 'gui.wiring.exportTitle',
        defaultMessage: 'Wiring of {board}',
        description: 'Title printed at the top of the saved picture of a diagram, for example ' +
            '"Wiring of SpotPear C3-1.44"'
    },
    exportParts: {
        id: 'gui.wiring.exportParts',
        defaultMessage: 'Parts',
        description: 'Heading of the parts list printed below the diagram in the saved picture'
    },
    exportConnections: {
        id: 'gui.wiring.exportConnections',
        defaultMessage: 'Connections',
        description: 'Heading of the list of wires printed below the diagram in the saved picture'
    },
    exportFailed: {
        id: 'gui.wiring.exportFailed',
        defaultMessage: 'The picture could not be made.',
        description: 'Shown when saving the diagram as a picture failed'
    },
    closeToast: {
        id: 'gui.wiring.toastClose',
        defaultMessage: 'Close',
        description: 'Accessibility label of the button that closes the wiring toast'
    },
    noBoardTitle: {
        id: 'gui.wiring.noBoardTitle',
        defaultMessage: 'Choose a board first',
        description: 'Shown on the Wiring tab while the project has no board'
    },
    noBoardText: {
        id: 'gui.wiring.noBoardText',
        defaultMessage: 'The wiring diagram starts from the board the program runs on.',
        description: 'Shown on the Wiring tab while the project has no board'
    },
    chooseBoard: {
        id: 'gui.wiring.chooseBoard',
        defaultMessage: 'Choose a board',
        description: 'Button on the Wiring tab that opens the board library'
    },
    unsupportedTitle: {
        id: 'gui.wiring.unsupportedTitle',
        defaultMessage: 'Nothing to wire on {board}',
        description: 'Shown on the Wiring tab for a board without a wiring description'
    },
    unsupportedText: {
        id: 'gui.wiring.unsupportedText',
        defaultMessage: 'This board has no pads described for wiring. Choose another board to draw a diagram.',
        description: 'Shown on the Wiring tab for a board without a wiring description'
    }
});

const WiringTab = props => {
    const {
        boardName,
        boardState,
        canImport,
        canRedo,
        canUndo,
        catalogue,
        catalogues,
        diagram,
        library,
        onBeforeRemovePart,
        onChange,
        onChangeCatalogues,
        onChooseBoard,
        onImportExtension,
        onRedo,
        onUndo,
        projectTitle,
        rules,
        target
    } = props;
    const intl = useIntl();
    // Everything selected. One thing alone is `selection`: what the details pane shows and the turn and flip
    // buttons act on.
    const [picked, setPicked] = useState(NOTHING);
    const selection = useMemo(() => {
        if (picked.parts.length + picked.wires.length !== 1) return null;
        return picked.parts.length ? {type: 'part', id: picked.parts[0]} : {type: 'wire', id: picked.wires[0]};
    }, [picked]);
    const setSelection = item => setPicked(only(item));
    const [canPaste, setCanPaste] = useState(() => Boolean(readClipboard()));
    const [highlight, setHighlight] = useState([]);
    const [toast, setToast] = useState(null);
    const [partDrag, setPartDrag] = useState(null);
    const [libraryOpen, setLibraryOpen] = useState(false);
    // The part of the parts list whose details (its ⓘ) are shown
    const [detailsOf, setDetailsOf] = useState(null);

    const nets = useMemo(() => buildNets(diagram, catalogue), [diagram, catalogue]);
    // The checker speaks English; its sentences are shown in the app's language where there is a translation.
    const verdicts = useMemo(
        () => translateVerdicts(checkDiagram(diagram, catalogue, rules), intl.locale),
        [diagram, catalogue, rules, intl.locale]
    );
    const bindings = useMemo(() => resolveBindings(diagram, catalogue), [diagram, catalogue]);
    const functions = useMemo(() => pinFunctions(diagram, catalogue, rules), [diagram, catalogue, rules]);

    // What is selected but gone (deleted, undone, another project) leaves the selection.
    useEffect(() => {
        const parts = picked.parts.filter(id => diagram.parts.some(p => p.id === id));
        const wires = picked.wires.filter(id => diagram.wires.some(w => w.id === id));
        if (parts.length !== picked.parts.length || wires.length !== picked.wires.length) setPicked({parts, wires});
    }, [diagram, picked]);

    useEffect(() => {
        if (!toast) return;
        const timer = setTimeout(() => setToast(null), TOAST_MS[toast.level] || TOAST_MS.warning);
        return () => clearTimeout(timer);
    }, [toast]);

    const nameOfPin = useCallback(ref => {
        const pin = nets.pins.get(ref);
        return pin ? `${pin.instance.name} ${pin.pin.label}` : ref;
    }, [nets]);

    /**
     * The pins of other parts on the same net, by name; a pin the board uses itself with what for, as a pin menu
     * names it: "BBC micro:bit P3 (LED Col 3)".
     */
    const connectionsOf = useCallback(ref => {
        const net = nets.netOf.get(ref);
        const own = nets.pins.get(ref);
        if (!net || !own) return [];
        return net.pins
            .filter(other => nets.pins.get(other).instance.id !== own.instance.id)
            .map(other => {
                const {pin} = nets.pins.get(other);
                const used = pin.note && (pin.tags || []).includes(BOARD_USE_TAG);
                return used ? `${nameOfPin(other)} (${translateText(pin.note, intl.locale)})` : nameOfPin(other);
            });
    }, [nets, nameOfPin, intl.locale]);

    const checkWire = useCallback((from, to) => {
        const check = checkConnection(diagram, catalogue, rules, {from, to});
        return Object.assign({}, check, {verdicts: translateVerdicts(check.verdicts, intl.locale)});
    }, [diagram, catalogue, rules, intl.locale]);
    const targetsFor = useCallback(
        from => connectionTargets(diagram, catalogue, rules, from),
        [diagram, catalogue, rules]
    );

    const select = next => {
        setSelection(next);
        setHighlight([]);
    };

    const selectMany = next => {
        setPicked(next.parts.length || next.wires.length ? next : NOTHING);
        setHighlight([]);
    };

    /** Adds a part or a wire to what is selected, or takes it out again. */
    const toggle = item => {
        const key = item.type === 'part' ? 'parts' : 'wires';
        const list = picked[key].includes(item.id) ?
            picked[key].filter(id => id !== item.id) :
            [...picked[key], item.id];
        selectMany(Object.assign({}, picked, {[key]: list}));
    };

    const handleConnect = (from, to) => {
        const check = checkWire(from, to);
        const first = check.verdicts[0];
        if (!check.allowed) {
            setToast({level: 'refuse', message: first.message, code: first.code});
            return false;
        }
        const pins = [from, to].map(ref => {
            const pin = nets.pins.get(ref);
            return pin ? pin.pin : null;
        });
        const added = addWire(diagram, from, to, wireColorFor(diagram, pins));
        onChange(added.diagram);
        setSelection({type: 'wire', id: added.id});
        setHighlight([]);
        setToast(first && first.level !== 'info' ? {level: 'warning', message: first.message, code: first.code} : null);
        return true;
    };

    /**
     * A wire from a pad to a place on another wire: a junction goes on that wire and the new wire ends there.
     * The check is the one for a wire to the pad the other wire starts at, which is on the same net.
     */
    const handleConnectToWire = (from, wireId, at, viaIndex) => {
        const wire = diagram.wires.find(w => w.id === wireId);
        if (!wire || wire.from === from || wire.to === from) return false;
        const check = checkWire(from, wire.from);
        const first = check.verdicts[0];
        if (!check.allowed) {
            setToast({level: 'refuse', message: first.message, code: first.code});
            return false;
        }
        const split = splitWire(diagram, catalogue, wireId, at, viaIndex);
        if (!split) return false;
        const pin = nets.pins.get(from);
        const added = addWire(split.diagram, from, split.pin, pin && pin.pin.type === 'io' ?
            wire.color : wireColorFor(split.diagram, [pin ? pin.pin : null, null]));
        onChange(added.diagram);
        setSelection({type: 'wire', id: added.id});
        setHighlight([]);
        setToast(first && first.level !== 'info' ? {level: 'warning', message: first.message, code: first.code} : null);
        return true;
    };

    /** The drawing as it is on the canvas, with what to collect and what to join, as a PNG or SVG file. */
    const handleExport = (svg, format) => {
        select(null);
        const texts = {
            title: intl.formatMessage(messages.exportTitle, {board: boardName}),
            partsTitle: intl.formatMessage(messages.exportParts),
            parts: partLines(diagram, catalogue),
            connectionsTitle: intl.formatMessage(messages.exportConnections),
            connections: connectionLines(diagram, catalogue, nameOfPin)
        };
        // Two frames later the selection's highlight has left the drawing that is copied.
        requestAnimationFrame(() => requestAnimationFrame(() => {
            // Named after the project, so the pictures of several projects do not replace each other.
            const name = fileNameFor(intl.formatMessage(messages.exportTitle, {board: projectTitle || boardName}));
            saveDiagramPicture(svg, diagram, catalogue, texts, name, format).catch(() => {
                setToast({level: 'refuse', message: intl.formatMessage(messages.exportFailed), code: null});
            });
        }));
    };

    const handleSplitWire = (wireId, at, viaIndex) => {
        const split = splitWire(diagram, catalogue, wireId, at, viaIndex);
        if (!split) return;
        onChange(split.diagram);
        select({type: 'part', id: split.id});
    };

    const handleAdd = (partId, at = null) => {
        const added = addPart(diagram, catalogue, partId, at);
        onChange(added.diagram);
        select({type: 'part', id: added.id});
    };

    // The board stays; a part that blocks of the program name is only removed once the person agreed.
    const handleRemovePart = id => {
        const instance = id === BOARD_INSTANCE ? null : diagram.parts.find(p => p.id === id);
        if (instance && onBeforeRemovePart(instance)) onChange(removePart(diagram, id, catalogue));
    };

    const handleDelete = () => {
        if (selection) {
            if (selection.type === 'wire') onChange(removeWire(diagram, selection.id));
            else handleRemovePart(selection.id);
            return;
        }
        // Several things: a part that blocks of the program name goes only if the person agrees to it.
        const parts = picked.parts.filter(id => {
            const instance = id === BOARD_INSTANCE ? null : diagram.parts.find(p => p.id === id);
            return instance && onBeforeRemovePart(instance);
        });
        if (parts.length || picked.wires.length) onChange(removeItems(diagram, parts, picked.wires, catalogue));
    };

    const handleRotate = () => {
        if (selection && selection.type === 'part') onChange(rotatePart(diagram, catalogue, selection.id));
    };

    const handleFlip = () => {
        if (selection && selection.type === 'part') onChange(flipPart(diagram, selection.id));
    };

    /** Puts a copied piece on the diagram and selects it. */
    const paste = (piece, at = null) => {
        const pasted = piece ? pasteItems(diagram, catalogue, piece, at) : null;
        if (!pasted || !pasted.parts.length) return;
        onChange(pasted.diagram);
        selectMany({parts: pasted.parts, wires: pasted.wires});
    };

    const handleDuplicate = () => {
        if (selection && selection.type === 'part') {
            const copied = duplicatePart(diagram, catalogue, selection.id);
            if (!copied.id) return;
            onChange(copied.diagram);
            select({type: 'part', id: copied.id});
        } else if (picked.parts.length > 1) {
            paste(copyItems(diagram, picked.parts));
        }
    };

    const handleCopy = () => {
        const piece = copyItems(diagram, picked.parts);
        if (!piece) return false;
        writeClipboard(piece);
        setCanPaste(true);
        return true;
    };

    const handleCut = () => {
        if (handleCopy()) handleDelete();
    };

    const handlePaste = (at = null) => paste(readClipboard(), at);

    const handleSelectAll = () => selectMany({
        parts: diagram.parts.map(p => p.id),
        wires: diagram.wires.map(w => w.id)
    });

    const handlePointOut = verdict => {
        const partId = verdict.parts[0];
        setSelection(partId && diagram.parts.some(p => p.id === partId) ? {type: 'part', id: partId} : null);
        setHighlight(verdict.pins);
    };

    if (boardState !== 'ready') {
        return (
            <div className={classNames(styles.wiringTab, styles.emptyState)}>
                <h2 className={styles.emptyTitle}>
                    {boardState === 'none' ?
                        intl.formatMessage(messages.noBoardTitle) :
                        intl.formatMessage(messages.unsupportedTitle, {board: boardName})}
                </h2>
                <p className={styles.emptyText}>
                    {intl.formatMessage(boardState === 'none' ? messages.noBoardText : messages.unsupportedText)}
                </p>
                <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={onChooseBoard}
                >
                    {intl.formatMessage(messages.chooseBoard)}
                </button>
            </div>
        );
    }

    return (
        <div className={styles.wiringTab}>
            <PartCatalogue
                bin={partDrag}
                catalogue={catalogue}
                categories={library.categories}
                onAdd={handleAdd}
                onOpenLibrary={() => setLibraryOpen(true)}
                onShowDetails={setDetailsOf}
            />
            {libraryOpen ? (
                <WiringLibrary
                    canImport={canImport}
                    catalogues={catalogues}
                    library={library}
                    target={target}
                    onChangeCatalogues={onChangeCatalogues}
                    onClose={() => setLibraryOpen(false)}
                    onImportExtension={request => {
                        setLibraryOpen(false);
                        onImportExtension(request);
                    }}
                    onUpdatePart={update => onChange(applyUpdate(diagram, update))}
                />
            ) : null}
            {detailsOf ? (
                <PartListDetails
                    categoryName={id => (CATEGORY_MESSAGES[id] ?
                        intl.formatMessage(CATEGORY_MESSAGES[id]) : library.categories[id] || id)}
                    library={library}
                    partId={detailsOf}
                    target={target}
                    onClose={() => setDetailsOf(null)}
                />
            ) : null}
            <div className={styles.middle}>
                <div className={styles.canvasArea}>
                    <WiringCanvas
                        canRedo={canRedo}
                        canUndo={canUndo}
                        catalogue={catalogue}
                        checkWire={checkWire}
                        diagram={diagram}
                        functions={functions}
                        highlight={highlight}
                        lockedPart={BOARD_INSTANCE}
                        nets={nets}
                        canPaste={canPaste}
                        picked={picked}
                        selection={selection}
                        targetsFor={targetsFor}
                        canJoin={Boolean(catalogue[JUNCTION_PART])}
                        onBendWire={(id, via) => onChange(bendWire(diagram, id, via))}
                        onConnect={handleConnect}
                        onConnectToWire={handleConnectToWire}
                        onSplitWire={handleSplitWire}
                        onDelete={handleDelete}
                        onDragState={setPartDrag}
                        onDropPart={handleAdd}
                        onDuplicate={handleDuplicate}
                        onFlip={handleFlip}
                        onCopy={handleCopy}
                        onCut={handleCut}
                        onMoveParts={(ids, dx, dy) => onChange(moveParts(diagram, ids, dx, dy))}
                        onPaste={handlePaste}
                        onSelectAll={handleSelectAll}
                        onSelectMany={selectMany}
                        onToggle={toggle}
                        onRedo={onRedo}
                        onRemovePart={handleRemovePart}
                        onRotate={handleRotate}
                        onSelect={select}
                        onExport={handleExport}
                        onUndo={onUndo}
                    />
                    {toast ? (
                        <div
                            className={classNames(styles.toast, styles[`toast-${toast.level}`])}
                            data-testid="wiring-toast"
                            data-level={toast.level}
                            data-code={toast.code || null}
                            role="alert"
                        >
                            <div className={styles.toastText}>
                                {toast.code ? (
                                    <strong className={styles.toastTitle}>
                                        {intl.formatMessage(
                                            toast.level === 'refuse' ? messages.refused : messages.warned
                                        )}
                                    </strong>
                                ) : null}
                                <span>{toast.message}</span>
                                {toast.code ? <code className={styles.toastCode}>{toast.code}</code> : null}
                            </div>
                            <button
                                type="button"
                                className={styles.toastClose}
                                aria-label={intl.formatMessage(messages.closeToast)}
                                onClick={() => setToast(null)}
                            >
                                <WiringIcon
                                    name="close"
                                    size={16}
                                />
                            </button>
                        </div>
                    ) : null}
                </div>
                <WiringProblems
                    verdicts={verdicts}
                    onPointOut={handlePointOut}
                />
            </div>
            <WiringProperties
                bindings={bindings}
                catalogue={catalogue}
                connectionsOf={connectionsOf}
                diagram={diagram}
                lockedPart={BOARD_INSTANCE}
                nameOfPin={nameOfPin}
                picked={picked}
                selection={selection}
                onCopy={handleCopy}
                onColorWire={(id, color) => onChange(colorWire(diagram, id, color))}
                onConfigure={(id, key, value) => onChange(configurePart(diagram, id, key, value))}
                onPinFunction={(id, pin, capability) => onChange(setPinFunction(diagram, id, pin, capability))}
                onDelete={handleDelete}
                onDuplicate={handleDuplicate}
                onFlip={handleFlip}
                onRename={(id, name) => onChange(renamePart(diagram, id, name))}
                onRotate={handleRotate}
            />
        </div>
    );
};

WiringTab.propTypes = {
    boardName: PropTypes.string,
    boardState: PropTypes.oneOf(['none', 'unsupported', 'ready']).isRequired,
    /** Whether the parts library's "Import this extension" can open the MakeCode importer */
    canImport: PropTypes.bool,
    canRedo: PropTypes.bool,
    canUndo: PropTypes.bool,
    catalogue: PropTypes.objectOf(PropTypes.object).isRequired,
    catalogues: PropTypes.arrayOf(PropTypes.object).isRequired,
    library: PropTypes.shape({
        catalogue: PropTypes.objectOf(PropTypes.object),
        categories: PropTypes.objectOf(PropTypes.string),
        collections: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    onBeforeRemovePart: PropTypes.func.isRequired,
    onChangeCatalogues: PropTypes.func.isRequired,
    projectTitle: PropTypes.string,
    diagram: PropTypes.shape({
        parts: PropTypes.arrayOf(PropTypes.object),
        wires: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    onChange: PropTypes.func.isRequired,
    onChooseBoard: PropTypes.func.isRequired,
    /** Imports a MakeCode extension: called with the request (`makecodeImport` of parts-search.js) */
    onImportExtension: PropTypes.func,
    onRedo: PropTypes.func.isRequired,
    onUndo: PropTypes.func.isRequired,
    rules: PropTypes.shape({matrix: PropTypes.arrayOf(PropTypes.object)}).isRequired,
    /** The board in use as a target of the parts listing (`targetOfBoard`) */
    target: PropTypes.string
};

export default WiringTab;
