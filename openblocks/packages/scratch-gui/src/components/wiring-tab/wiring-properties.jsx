/**
 * OpenBlock / SpotPear: the Wiring tab's right-hand pane: what is selected (a part with its pins and where each
 * leads, or a wire with its colour), or with nothing selected what the diagram means for the program (which board
 * pin every signal landed on, the buses the wires imply).
 */
/* eslint-disable react/jsx-no-bind -- function components: the handlers close over hook state */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {BOARD_USE_TAG, bestUnit, formatParam, paramValue} from '@spotpear/boards';

import {WIRE_COLORS} from '../../lib/wiring/diagram';
import {translateText} from '../../lib/spotpear-l10n';
import WiringIcon from './wiring-icons.jsx';
import styles from './wiring-tab.css';

const messages = defineMessages({
    title: {id: 'gui.wiring.propertiesTitle', defaultMessage: 'Details', description: 'Heading of the details pane'},
    name: {id: 'gui.wiring.partName', defaultMessage: 'Name', description: 'Label of the name box of a placed part'},
    pins: {id: 'gui.wiring.partPins', defaultMessage: 'Pins', description: 'Heading above the pins of a part'},
    free: {
        id: 'gui.wiring.pinFree',
        defaultMessage: 'not connected',
        description: 'Shown beside a pin that has no wire'
    },
    usedByBoard: {
        id: 'gui.wiring.pinUsedByBoard',
        defaultMessage: 'Used by the board: {use}',
        description: 'Line under a pin of the board in the details pane: the board itself has something on ' +
            'this pin. {use} is what, for example "LED Col 3" or "BUTTON A"'
    },
    anyUse: {
        id: 'gui.wiring.pinAnyUse',
        defaultMessage: 'any use',
        description: 'Choice in the menu beside a board pin: the pin is not kept for one function'
    },
    keptFor: {
        id: 'gui.wiring.pinKeptFor',
        defaultMessage: 'What {pin} is kept for',
        description: 'Accessibility label of the menu beside a board pin that keeps the pin for one function'
    },
    capDigital: {
        id: 'gui.wiring.capDigital',
        defaultMessage: 'Digital',
        description: 'A pin function: switching on and off, reading a button'
    },
    capTouch: {id: 'gui.wiring.capTouch', defaultMessage: 'Touch', description: 'A pin function: touch sensing'},
    pinsInUse: {
        id: 'gui.wiring.pinsInUse',
        defaultMessage: '{used} of {total} in use',
        description: 'Shown for a part with many pads (a breadboard), whose unused pads are not listed'
    },
    turn: {id: 'gui.wiring.partTurn', defaultMessage: 'Turn', description: 'Button: rotate the part'},
    flip: {id: 'gui.wiring.partFlip', defaultMessage: 'Flip', description: 'Button: mirror the part left to right'},
    copy: {id: 'gui.wiring.partCopy', defaultMessage: 'Copy', description: 'Button: copy the selected parts'},
    selectedParts: {
        id: 'gui.wiring.selectedParts',
        defaultMessage: '{count, plural, one {# part selected} other {# parts selected}}',
        description: 'Details pane of the Wiring tab when several things are selected'
    },
    selectedWires: {
        id: 'gui.wiring.selectedWires',
        defaultMessage: '{count, plural, one {# wire selected} other {# wires selected}}',
        description: 'Details pane of the Wiring tab when several things are selected'
    },
    duplicate: {
        id: 'gui.wiring.partDuplicate',
        defaultMessage: 'Duplicate',
        description: 'Button: place a second part like this one'
    },
    unit: {
        id: 'gui.wiring.paramUnit',
        defaultMessage: 'Unit of {name}',
        description: 'Accessibility label of the unit menu beside a value, for example "Unit of Resistance"'
    },
    remove: {id: 'gui.wiring.partRemove', defaultMessage: 'Delete', description: 'Button: delete the part or wire'},
    boardStays: {
        id: 'gui.wiring.boardStays',
        defaultMessage: 'This is the board chosen for the project. Choose another one in the board library.',
        description: 'Explains why the board cannot be deleted from the diagram'
    },
    layoutUnverified: {
        id: 'gui.wiring.layoutUnverified',
        defaultMessage: 'Pad positions not verified. Check the board before soldering.',
        description: 'Note in the Wiring tab for a board whose drawing was not checked against the hardware'
    },
    wire: {id: 'gui.wiring.wireTitle', defaultMessage: 'Wire', description: 'Heading when a wire is selected'},
    wireColor: {id: 'gui.wiring.wireColor', defaultMessage: 'Colour', description: 'Label of the wire colours'},
    useColor: {
        id: 'gui.wiring.wireUseColor',
        defaultMessage: 'Use colour {color}',
        description: 'Accessibility label of a wire colour swatch'
    },
    program: {
        id: 'gui.wiring.programTitle',
        defaultMessage: 'What the program sees',
        description: 'Heading of the summary of pin assignments derived from the wiring'
    },
    nothingWired: {
        id: 'gui.wiring.nothingWired',
        defaultMessage: 'Add a part from the list and wire it to the board. The pins it lands on appear here.',
        description: 'Shown while no part is wired to the board'
    },
    unbound: {
        id: 'gui.wiring.pinUnbound',
        defaultMessage: 'not on a board pin yet',
        description: 'Shown for a signal pin of a part that is not wired to the board'
    },
    bus: {
        id: 'gui.wiring.bus',
        defaultMessage: '{protocol} on {pins}',
        description: 'A bus the wiring implies, for example "I2C on SDA IO6, SCL IO7"'
    }
});

const NameBox = ({name, onRename, label}) => {
    const [text, setText] = useState(name);
    useEffect(() => setText(name), [name]);
    const commit = () => {
        if (text.trim() && text.trim() !== name) onRename(text);
        else setText(name);
    };
    return (
        <label className={styles.field}>
            <span className={styles.fieldLabel}>{label}</span>
            <input
                className={styles.textInput}
                type="text"
                value={text}
                maxLength={40}
                onChange={event => setText(event.target.value)}
                onBlur={commit}
                onKeyDown={event => {
                    if (event.key === 'Enter') event.target.blur();
                }}
            />
        </label>
    );
};

NameBox.propTypes = {
    label: PropTypes.string.isRequired,
    name: PropTypes.string.isRequired,
    onRename: PropTypes.func.isRequired
};

/**
 * One setting of a placed part, drawn from its declaration in the part file: a number with its unit and preset
 * values, a choice or a switch. A number is kept in its base unit; the box shows it in the unit that reads best.
 */
const ParamField = ({param, value, onChange, unitLabel}) => {
    const units = param.units ? Object.keys(param.units) : [];
    const shown = param.type === 'number' && units.length ? bestUnit(value, param.units) : {unit: '', value};
    const [unit, setUnit] = useState(shown.unit);
    const [text, setText] = useState(String(shown.value));
    useEffect(() => {
        setUnit(shown.unit);
        setText(String(shown.value));
    }, [value]);
    const factor = units.length ? param.units[unit] : 1;
    const commit = (nextText, nextFactor) => {
        const number = Number(nextText);
        if (nextText.trim() === '' || !Number.isFinite(number)) {
            setText(String(shown.value));
            return;
        }
        onChange(Number((number * nextFactor).toPrecision(9)));
    };

    let control;
    if (param.type === 'boolean') {
        control = (
            <input
                type="checkbox"
                checked={Boolean(value)}
                onChange={event => onChange(event.target.checked)}
            />
        );
    } else if (param.type === 'choice') {
        control = (
            <select
                className={styles.paramSelect}
                value={value}
                onChange={event => onChange(event.target.value)}
            >
                {param.options.map(option => (
                    <option
                        key={option}
                        value={option}
                    >
                        {option}
                    </option>
                ))}
            </select>
        );
    } else {
        control = (
            <span className={styles.paramNumber}>
                <input
                    className={styles.textInput}
                    type="text"
                    inputMode="decimal"
                    value={text}
                    onChange={event => setText(event.target.value)}
                    onBlur={() => commit(text, factor)}
                    onKeyDown={event => {
                        if (event.key === 'Enter') event.target.blur();
                    }}
                />
                {units.length > 1 ? (
                    <select
                        className={styles.paramSelect}
                        aria-label={unitLabel}
                        value={unit}
                        onChange={event => {
                            setUnit(event.target.value);
                            commit(text, param.units[event.target.value]);
                        }}
                    >
                        {units.map(name => (
                            <option
                                key={name}
                                value={name}
                            >
                                {name}
                            </option>
                        ))}
                    </select>
                ) : <span>{units[0] || ''}</span>}
            </span>
        );
    }
    return (
        <label className={classNames(styles.field, {[styles.fieldInline]: param.type === 'boolean'})}>
            <span className={styles.fieldLabel}>{param.label}</span>
            {control}
            {param.presets ? (
                <span className={styles.presets}>
                    {param.presets.map(preset => (
                        <button
                            key={preset}
                            type="button"
                            className={classNames(styles.paneButton, {[styles.presetOn]: preset === value})}
                            onClick={event => {
                                event.preventDefault();
                                onChange(preset);
                            }}
                        >
                            {formatParam(param, preset)}
                        </button>
                    ))}
                </span>
            ) : null}
        </label>
    );
};

ParamField.propTypes = {
    onChange: PropTypes.func.isRequired,
    param: PropTypes.shape({
        label: PropTypes.string,
        options: PropTypes.arrayOf(PropTypes.string),
        presets: PropTypes.arrayOf(PropTypes.number),
        type: PropTypes.string,
        units: PropTypes.objectOf(PropTypes.number)
    }).isRequired,
    unitLabel: PropTypes.string,
    value: PropTypes.oneOfType([PropTypes.number, PropTypes.string, PropTypes.bool]).isRequired
};

const MANY_PINS = 24;

/**
 * Whether the board has something of its own on a pin (a column of its LED display, a button).
 * @param {object} pin - a pin of the board's part
 * @returns {boolean} true when a part wired to the pin shares it with the board
 */
const usedByBoard = pin => (pin.tags || []).includes(BOARD_USE_TAG);

/**
 * A pin capability as the menu names it: an abbreviation in capitals (I2C, PWM, ADC), a word translated.
 * @param {object} intl - react-intl
 * @param {string} capability - a capability of a board pin
 * @returns {string} the name
 */
const capabilityName = (intl, capability) => {
    if (capability === 'digital') return intl.formatMessage(messages.capDigital);
    if (capability === 'touch') return intl.formatMessage(messages.capTouch);
    return capability.toUpperCase();
};

const WiringProperties = props => {
    const {
        bindings,
        catalogue,
        connectionsOf,
        diagram,
        lockedPart,
        nameOfPin,
        onColorWire,
        onConfigure,
        onCopy,
        onPinFunction,
        onDelete,
        onDuplicate,
        onFlip,
        onRename,
        onRotate,
        picked,
        selection
    } = props;
    const intl = useIntl();
    const instance = selection && selection.type === 'part' ? diagram.parts.find(p => p.id === selection.id) : null;
    const wire = selection && selection.type === 'wire' ? diagram.wires.find(w => w.id === selection.id) : null;
    const part = instance ? catalogue[instance.part] : null;
    const nameOf = id => {
        const found = diagram.parts.find(p => p.id === id);
        return found ? found.name : id;
    };

    let body;
    if (picked.parts.length + picked.wires.length > 1) {
        const movable = picked.parts.some(id => id !== lockedPart);
        body = (
            <React.Fragment>
                {picked.parts.length ? (
                    <p className={styles.groupLine}>
                        {intl.formatMessage(messages.selectedParts, {count: picked.parts.length})}
                    </p>
                ) : null}
                {picked.wires.length ? (
                    <p className={styles.groupLine}>
                        {intl.formatMessage(messages.selectedWires, {count: picked.wires.length})}
                    </p>
                ) : null}
                <div className={styles.buttonRow}>
                    <button
                        type="button"
                        className={styles.paneButton}
                        disabled={!movable}
                        onClick={onCopy}
                    >
                        {intl.formatMessage(messages.copy)}
                    </button>
                    <button
                        type="button"
                        className={styles.paneButton}
                        disabled={!movable}
                        onClick={onDuplicate}
                    >
                        {intl.formatMessage(messages.duplicate)}
                    </button>
                    <button
                        type="button"
                        className={styles.paneButton}
                        disabled={!movable && !picked.wires.length}
                        onClick={onDelete}
                    >
                        <WiringIcon
                            name="remove"
                            size={16}
                        />
                        {intl.formatMessage(messages.remove)}
                    </button>
                </div>
            </React.Fragment>
        );
    } else if (instance) {
        const pinRows = part ? part.headers.flatMap(header => header.pins)
            .map(id => ({id, others: connectionsOf(`${instance.id}:${id}`)})) : [];
        // A breadboard has far more pads than fit in the pane: only those with a wire are listed.
        const manyPins = pinRows.length > MANY_PINS;
        body = (
            <React.Fragment>
                <NameBox
                    label={intl.formatMessage(messages.name)}
                    name={instance.name}
                    onRename={name => onRename(instance.id, name)}
                />
                {part ? <p className={styles.muted}>{part.description}</p> : null}
                {part && part.params ? Object.values(part.params).map(param => (
                    <ParamField
                        key={param.id}
                        param={param}
                        unitLabel={intl.formatMessage(messages.unit, {name: param.label})}
                        value={paramValue(param, instance.config)}
                        onChange={value => onConfigure(instance.id, param.id, value)}
                    />
                )) : null}
                {part && part.layoutVerified === false ? (
                    <p className={styles.note}>{intl.formatMessage(messages.layoutUnverified)}</p>
                ) : null}
                <div className={styles.buttonRow}>
                    <button
                        type="button"
                        className={styles.paneButton}
                        onClick={onRotate}
                    >
                        <WiringIcon
                            name="rotate"
                            size={16}
                        />
                        {intl.formatMessage(messages.turn)}
                    </button>
                    <button
                        type="button"
                        className={styles.paneButton}
                        onClick={onFlip}
                    >
                        <WiringIcon
                            name="flip"
                            size={16}
                        />
                        {intl.formatMessage(messages.flip)}
                    </button>
                    <button
                        type="button"
                        className={styles.paneButton}
                        disabled={instance.id === lockedPart}
                        onClick={onDuplicate}
                    >
                        {intl.formatMessage(messages.duplicate)}
                    </button>
                    <button
                        type="button"
                        className={styles.paneButton}
                        disabled={instance.id === lockedPart}
                        onClick={onDelete}
                    >
                        <WiringIcon
                            name="remove"
                            size={16}
                        />
                        {intl.formatMessage(messages.remove)}
                    </button>
                </div>
                {instance.id === lockedPart ? (
                    <p className={styles.muted}>{intl.formatMessage(messages.boardStays)}</p>
                ) : null}
                {part ? (
                    <React.Fragment>
                        <h3 className={styles.categoryTitle}>{intl.formatMessage(messages.pins)}</h3>
                        {manyPins ? (
                            <p className={styles.muted}>
                                {intl.formatMessage(messages.pinsInUse, {
                                    used: pinRows.filter(row => row.others.length).length,
                                    total: pinRows.length
                                })}
                            </p>
                        ) : null}
                        <ul className={styles.pinList}>
                            {pinRows.filter(row => !manyPins || row.others.length).map(({id, others}) => (
                                <li
                                    key={id}
                                    className={styles.pinRow}
                                >
                                    <span className={styles.pinLabel}>{part.pins[id].label}</span>
                                    <span
                                        className={classNames(styles.pinTarget, {
                                            [styles.muted]: !others.length
                                        })}
                                    >
                                        {others.length ? others.join(', ') : intl.formatMessage(messages.free)}
                                    </span>
                                    {part.kind === 'board' && part.pins[id].caps && part.pins[id].caps.length ? (
                                        <select
                                            aria-label={intl.formatMessage(messages.keptFor, {
                                                pin: part.pins[id].label
                                            })}
                                            className={styles.pinFunction}
                                            data-pin={id}
                                            value={(instance.functions && instance.functions[id]) || ''}
                                            onChange={event => onPinFunction(
                                                instance.id, id, event.target.value || null
                                            )}
                                        >
                                            <option value="">{intl.formatMessage(messages.anyUse)}</option>
                                            {part.pins[id].caps.map(capability => (
                                                <option
                                                    key={capability}
                                                    value={capability}
                                                >
                                                    {capabilityName(intl, capability)}
                                                </option>
                                            ))}
                                        </select>
                                    ) : null}
                                    {part.kind === 'board' && part.pins[id].note ? (
                                        <span
                                            className={classNames(styles.pinUse, {
                                                [styles.pinUseBoard]: usedByBoard(part.pins[id])
                                            })}
                                            data-pin-use={id}
                                        >
                                            {usedByBoard(part.pins[id]) ?
                                                intl.formatMessage(messages.usedByBoard, {
                                                    use: translateText(part.pins[id].note, intl.locale)
                                                }) :
                                                translateText(part.pins[id].note, intl.locale)}
                                        </span>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    </React.Fragment>
                ) : null}
            </React.Fragment>
        );
    } else if (wire) {
        body = (
            <React.Fragment>
                <h3 className={styles.categoryTitle}>{intl.formatMessage(messages.wire)}</h3>
                <p className={styles.wireEnds}>
                    {nameOfPin(wire.from)}
                    <span className={styles.wireArrow}>{' ↔ '}</span>
                    {nameOfPin(wire.to)}
                </p>
                <span className={styles.fieldLabel}>{intl.formatMessage(messages.wireColor)}</span>
                <div className={styles.swatches}>
                    {WIRE_COLORS.map(color => (
                        <button
                            key={color}
                            type="button"
                            className={classNames(styles.swatch, {[styles.swatchSelected]: wire.color === color})}
                            style={{backgroundColor: color}}
                            aria-label={intl.formatMessage(messages.useColor, {color})}
                            aria-pressed={wire.color === color}
                            onClick={() => onColorWire(wire.id, color)}
                        />
                    ))}
                </div>
                <div className={styles.buttonRow}>
                    <button
                        type="button"
                        className={styles.paneButton}
                        onClick={onDelete}
                    >
                        <WiringIcon
                            name="remove"
                            size={16}
                        />
                        {intl.formatMessage(messages.remove)}
                    </button>
                </div>
            </React.Fragment>
        );
    } else {
        body = (
            <React.Fragment>
                <h3 className={styles.categoryTitle}>{intl.formatMessage(messages.program)}</h3>
                {bindings.pins.length ? (
                    <ul className={styles.pinList}>
                        {bindings.pins.map(binding => (
                            <li
                                key={`${binding.instance}:${binding.pin}`}
                                className={styles.pinRow}
                            >
                                <span className={styles.pinLabel}>
                                    {nameOfPin(`${binding.instance}:${binding.pin}`)}
                                </span>
                                <span className={classNames(styles.pinTarget, {[styles.muted]: !binding.boardPin})}>
                                    {binding.boardPin ?
                                        `→ ${binding.boardPin.label}` :
                                        intl.formatMessage(messages.unbound)}
                                </span>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className={styles.muted}>{intl.formatMessage(messages.nothingWired)}</p>
                )}
                {bindings.buses.map(bus => (
                    <p
                        key={`${bus.protocol}:${Object.values(bus.pins).join(',')}`}
                        className={styles.busRow}
                    >
                        <strong>
                            {intl.formatMessage(messages.bus, {
                                protocol: bus.protocol.toUpperCase(),
                                pins: Object.entries(bus.pins)
                                    .map(([role, pin]) => `${role.toUpperCase()} ${pin}`)
                                    .join(', ')
                            })}
                        </strong>
                        {`: ${bus.parts.map(nameOf).join(', ')}`}
                    </p>
                ))}
            </React.Fragment>
        );
    }

    return (
        <aside
            className={styles.properties}
            aria-label={intl.formatMessage(messages.title)}
        >
            <h2 className={styles.paneTitle}>{intl.formatMessage(messages.title)}</h2>
            <div className={styles.propertiesBody}>{body}</div>
        </aside>
    );
};

WiringProperties.propTypes = {
    bindings: PropTypes.shape({
        pins: PropTypes.arrayOf(PropTypes.object),
        buses: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    catalogue: PropTypes.objectOf(PropTypes.object).isRequired,
    connectionsOf: PropTypes.func.isRequired,
    diagram: PropTypes.shape({
        parts: PropTypes.arrayOf(PropTypes.object),
        wires: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    lockedPart: PropTypes.string,
    nameOfPin: PropTypes.func.isRequired,
    onColorWire: PropTypes.func.isRequired,
    onConfigure: PropTypes.func.isRequired,
    onCopy: PropTypes.func.isRequired,
    onDelete: PropTypes.func.isRequired,
    onPinFunction: PropTypes.func.isRequired,
    onDuplicate: PropTypes.func.isRequired,
    onFlip: PropTypes.func.isRequired,
    onRename: PropTypes.func.isRequired,
    onRotate: PropTypes.func.isRequired,
    picked: PropTypes.shape({
        parts: PropTypes.arrayOf(PropTypes.string),
        wires: PropTypes.arrayOf(PropTypes.string)
    }).isRequired,
    selection: PropTypes.shape({type: PropTypes.string, id: PropTypes.string})
};

export default WiringProperties;
