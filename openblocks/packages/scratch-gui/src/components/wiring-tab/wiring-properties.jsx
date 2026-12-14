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

import {WIRE_COLORS} from '../../lib/wiring/diagram';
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
    turn: {id: 'gui.wiring.partTurn', defaultMessage: 'Turn', description: 'Button: rotate the part'},
    remove: {id: 'gui.wiring.partRemove', defaultMessage: 'Delete', description: 'Button: delete the part or wire'},
    boardStays: {
        id: 'gui.wiring.boardStays',
        defaultMessage: 'This is the board chosen for the project. Choose another one in the board library.',
        description: 'Explains why the board cannot be deleted from the diagram'
    },
    layoutUnverified: {
        id: 'gui.wiring.layoutUnverified',
        defaultMessage: 'The order of the pads has not been checked against the real board yet. Go by the labels.',
        description: 'Warning on a board whose drawn pad positions may differ from the hardware'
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

const WiringProperties = props => {
    const {
        bindings,
        catalogue,
        connectionsOf,
        diagram,
        lockedPart,
        nameOfPin,
        onColorWire,
        onDelete,
        onRename,
        onRotate,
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
    if (instance) {
        body = (
            <React.Fragment>
                <NameBox
                    label={intl.formatMessage(messages.name)}
                    name={instance.name}
                    onRename={name => onRename(instance.id, name)}
                />
                {part ? <p className={styles.muted}>{part.description}</p> : null}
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
                        <ul className={styles.pinList}>
                            {part.headers.flatMap(header => header.pins).map(id => {
                                const others = connectionsOf(`${instance.id}:${id}`);
                                return (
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
                                    </li>
                                );
                            })}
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
    onDelete: PropTypes.func.isRequired,
    onRename: PropTypes.func.isRequired,
    onRotate: PropTypes.func.isRequired,
    selection: PropTypes.shape({type: PropTypes.string, id: PropTypes.string})
};

export default WiringProperties;
