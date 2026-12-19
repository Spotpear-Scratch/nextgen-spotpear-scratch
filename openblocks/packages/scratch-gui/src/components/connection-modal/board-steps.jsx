/**
 * OpenBlock / SpotPear: the steps of the connection dialog for a hardware board (docs/design-connect-flow.md).
 * The container (containers/connection-modal.jsx) drives the identification and decides the step from the
 * VM's connect-policy verdict (lib/connect-flow.js); these components only render and call back.
 *
 * Decisions 9-22 (the redesign the user approved on 2026-12-13): the verdict first (a coloured icon, a heading
 * and one sentence), versions at a glance with the full table under Details, one recommended button per step,
 * "Stay offline" for every way out that leaves without connecting.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';

import Box from '../box/box.jsx';
import {copyEditorAddress} from '../../lib/spotpear-browser';
import {otherSoftware} from '../../lib/connect-flow';
import {translateText} from '../../lib/spotpear-l10n';
import backIcon from './icons/back.svg';
import flashIcon from './icons/flash-chip.svg'; // the chip with an arrow down into it (the user's design)
import refreshIcon from './icons/refresh.svg';
import styles from './connection-modal.css';

/** The glyph of a dialog button: the back arrow, the flash glyph or the refresh arrows, left of the label. */
const ButtonGlyph = ({src, back}) => (
    <img
        alt=""
        className={classNames(styles.buttonIconLeft, {[styles.buttonIconBack]: back})}
        draggable={false}
        src={src}
    />
);
ButtonGlyph.propTypes = {back: PropTypes.bool, src: PropTypes.string.isRequired};

/** The way out of the older-style steps (the flash fallback, the files check): it leaves without a board. */
const BackToEditorButton = ({onClick, className}) => (
    <button
        className={classNames(styles.connectionButton, className)}
        data-testid="connect-back"
        onClick={onClick}
    >
        <ButtonGlyph
            back
            src={backIcon}
        />
        <FormattedMessage
            defaultMessage="Stay offline"
            description="Button of the connection dialog that closes it and keeps working without a board"
            id="gui.connection.stayOffline"
        />
    </button>
);
BackToEditorButton.propTypes = {className: PropTypes.string, onClick: PropTypes.func};

const VARIANT_CLASS = {primary: styles.btnPrimary, secondary: styles.btnSecondary, quiet: styles.btnQuiet};

/**
 * A button of the redesigned steps: one `primary` per step (decision 12).
 * @param {object} props - `variant` primary | secondary | quiet, `left` (pushed to the left), `testId`, `onClick`
 * @returns {React.ReactElement} the button
 */
const ActionButton = ({children, disabled, left, onClick, testId, variant}) => (
    <button
        className={classNames(styles.btn, VARIANT_CLASS[variant], {[styles.btnLeft]: left})}
        data-primary={variant === 'primary' ? 'true' : null}
        data-testid={testId}
        disabled={disabled}
        onClick={onClick}
    >
        {children}
    </button>
);
ActionButton.propTypes = {
    children: PropTypes.node,
    disabled: PropTypes.bool,
    left: PropTypes.bool,
    onClick: PropTypes.func,
    testId: PropTypes.string,
    variant: PropTypes.oneOf(['primary', 'secondary', 'quiet']).isRequired
};

/** "Stay offline" (decision 13): closes the dialog, the editor keeps working without a board. */
const StayOfflineButton = ({onClick, variant = 'secondary', left}) => (
    <ActionButton
        left={left}
        testId="connect-back"
        variant={variant}
        onClick={onClick}
    >
        <FormattedMessage
            defaultMessage="Stay offline"
            description="Button of the connection dialog that closes it and keeps working without a board"
            id="gui.connection.stayOffline"
        />
    </ActionButton>
);
StayOfflineButton.propTypes = {left: PropTypes.bool, onClick: PropTypes.func, variant: PropTypes.string};

const TONE_CLASS = {
    ok: styles.toneOk,
    update: styles.toneUpdate,
    blocked: styles.toneBlocked,
    newer: styles.toneNewer,
    plain: styles.tonePlain
};
/** A chip with an arrow down into it: the install glyph. */
const CHIP_PATH = 'M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM12 9v6M9.5 12.5L12 15l2.5-2.5';
const TONE_INK = {ok: '#0B7A57', update: '#8A5300', blocked: '#B3261E', newer: '#1F5FBF', plain: '#6B45BF'};

/**
 * The verdict's round icon (decision 10), drawn in the tone's ink.
 * @param {object} props - `tone`, `glyph`: check | up | bang | info | clock | chip
 * @returns {React.ReactElement} the icon
 */
const VerdictGlyph = ({glyph, tone}) => {
    const ink = TONE_INK[tone] || TONE_INK.plain;
    const paths = {
        check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
        up: <React.Fragment><path d="M12 19V5" /><path d="M6 11l6-6 6 6" /></React.Fragment>,
        bang: <React.Fragment><path d="M12 6v8" /><path d="M12 18.5v.01" /></React.Fragment>,
        info: <React.Fragment><path d="M12 11v7" /><path d="M12 6.5v.01" /></React.Fragment>,
        clock: <path d="M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM12 8v4.5l3 2" />,
        chip: <path d={CHIP_PATH} />
    };
    return (
        <svg
            aria-hidden="true"
            fill="none"
            height="24"
            stroke={ink}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2.4"
            viewBox="0 0 24 24"
            width="24"
        >
            {paths[glyph] || paths.info}
        </svg>
    );
};
VerdictGlyph.propTypes = {glyph: PropTypes.string, tone: PropTypes.string};

/**
 * The verdict that opens every board step: the icon, the heading (the step's `connect-outcome`) and a sentence.
 * @param {object} props - `tone`, `glyph`, `outcome`, `state`, `stage`, `title`, `text`
 * @returns {React.ReactElement} the verdict
 */
const Verdict = ({glyph, outcome, stage, state, text, title, tone}) => (
    <div className={classNames(styles.verdict, TONE_CLASS[tone] || TONE_CLASS.plain)}>
        <div className={styles.verdictIcon}>
            <VerdictGlyph
                glyph={glyph}
                tone={tone}
            />
        </div>
        <div className={styles.verdictBody}>
            <h2
                className={styles.verdictTitle}
                data-outcome={outcome}
                data-stage={stage || null}
                data-state={state || null}
                data-testid="connect-outcome"
                data-tone={tone}
            >
                {title}
            </h2>
            {text ? (
                <p
                    className={styles.verdictText}
                    data-testid="version-verdict"
                >
                    {text}
                </p>
            ) : null}
        </div>
    </div>
);
Verdict.propTypes = {
    glyph: PropTypes.string,
    outcome: PropTypes.string.isRequired,
    stage: PropTypes.string,
    state: PropTypes.string,
    text: PropTypes.node,
    title: PropTypes.node.isRequired,
    tone: PropTypes.string.isRequired
};

/** A redesigned board step: the frame (decision 9) and its footer of buttons. */
const BoardStep = ({children, footer}) => (
    <Box className={styles.body}>
        <div className={styles.boardFrame}>{children}</div>
        {footer ? <div className={styles.boardFooter}>{footer}</div> : null}
    </Box>
);
BoardStep.propTypes = {children: PropTypes.node, footer: PropTypes.node};

/**
 * Versions at a glance (decision 11): "Board 1.7.0 → This editor 1.9.0", each image and build date under it.
 * @param {object} props - `board` and `editor`: `{label, value, meta}`; `newer` draws ≠ instead of the arrow
 * @returns {React.ReactElement} the line
 */
const VersionsLine = ({board, editor, newer}) => {
    const column = side => (
        <div className={styles.versionsCol}>
            <span className={styles.versionsLabel}>{side.label}</span>
            <span className={styles.versionsValue}>{side.value || '—'}</span>
            {side.meta ? <span className={styles.versionsMeta}>{side.meta}</span> : null}
        </div>
    );
    return (
        <div
            className={styles.versionsLine}
            data-testid="versions-line"
        >
            {column(board)}
            {newer ? (
                <span
                    aria-hidden="true"
                    style={{fontSize: '1.125rem', fontWeight: 'bold', color: '#855CD6'}}
                >
                    {'≠'}
                </span>
            ) : (
                <svg
                    aria-hidden="true"
                    fill="none"
                    height="16"
                    stroke="#855CD6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    viewBox="0 0 28 16"
                    width="28"
                >
                    <path d="M2 8h22" />
                    <path d="M18 2l6 6-6 6" />
                </svg>
            )}
            {column(editor)}
        </div>
    );
};
const SIDE = PropTypes.shape({label: PropTypes.node, value: PropTypes.node, meta: PropTypes.node});
VersionsLine.propTypes = {board: SIDE.isRequired, editor: SIDE.isRequired, newer: PropTypes.bool};

/** The image and build date under a version, "3eab37bc00 · 2026-12-13". */
const imageMeta = side => [side && side.image, side && side.built].filter(Boolean).join(' · ') || null;

/** The chevron of a fold-out button. */
const Chevron = ({open}) => (
    <svg
        aria-hidden="true"
        fill="none"
        height="12"
        stroke="#6B45BF"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
        viewBox="0 0 12 12"
        width="12"
    >
        {open ? <path d="M2 4l4 4 4-4" /> : <path d="M4 2l4 4-4 4" />}
    </svg>
);
Chevron.propTypes = {open: PropTypes.bool};

/**
 * A fold-out: the button and, once opened, its content (Details, Show the log).
 * @param {object} props - `label`, `testId`, `children`
 * @returns {React.ReactElement} the fold-out
 */
const FoldOut = ({children, defaultOpen, label, testId}) => {
    const [open, setOpen] = useState(Boolean(defaultOpen));
    const toggle = useCallback(() => setOpen(value => !value), []);
    return (
        <React.Fragment>
            <button
                aria-expanded={open}
                className={styles.linkButton}
                data-testid={testId}
                onClick={toggle}
            >
                <Chevron open={open} />
                {label}
            </button>
            {open ? children : null}
        </React.Fragment>
    );
};
FoldOut.propTypes = {
    children: PropTypes.node,
    defaultOpen: PropTypes.bool,
    label: PropTypes.node.isRequired,
    testId: PropTypes.string
};

/**
 * The two-column table of a board and the editor's image (under Details, and in the connected step).
 * @param {object} props - `columns` from `versionColumns`
 * @returns {React.ReactElement} the table
 */
const VersionTable = ({columns}) => {
    const dash = '—';
    const cell = value => (value ? value : dash);
    return (
        <table
            className={styles.versionTable}
            data-testid="version-table"
        >
            <thead>
                <tr>
                    <th />
                    <th>
                        <FormattedMessage
                            defaultMessage="Board"
                            description="Column of the version dialog: what the connected board reports"
                            id="gui.connection.version.board"
                        />
                    </th>
                    <th>
                        <FormattedMessage
                            defaultMessage="This editor"
                            description="Column of the version dialog: the image this editor ships"
                            id="gui.connection.version.thisEditor"
                        />
                    </th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <td>
                        <FormattedMessage
                            defaultMessage="Name"
                            description="Row of the version dialog"
                            id="gui.connection.version.name"
                        />
                    </td>
                    <td data-testid="version-board-name">{cell(columns.board.name)}</td>
                    <td>{cell(columns.editor.name)}</td>
                </tr>
                <tr>
                    <td>
                        <FormattedMessage
                            defaultMessage="Firmware"
                            description="Row of the version dialog: the firmware image version"
                            id="gui.connection.version.firmware"
                        />
                    </td>
                    <td data-testid="version-board-image">{cell(columns.board.image)}</td>
                    <td data-testid="version-editor-image">{cell(columns.editor.image)}</td>
                </tr>
                <tr>
                    <td>
                        <FormattedMessage
                            defaultMessage="Built"
                            description="Row of the version dialog: the build date"
                            id="gui.connection.version.built"
                        />
                    </td>
                    <td>{cell(columns.board.built)}</td>
                    <td>{cell(columns.editor.built)}</td>
                </tr>
                <tr>
                    <td>
                        <FormattedMessage
                            defaultMessage="API"
                            description="Row of the version dialog: the board API version"
                            id="gui.connection.version.api"
                        />
                    </td>
                    <td data-testid="version-board-api">{cell(columns.board.api)}</td>
                    <td data-testid="version-editor-api">{cell(columns.editor.api)}</td>
                </tr>
            </tbody>
        </table>
    );
};
VersionTable.propTypes = {
    columns: PropTypes.shape({board: PropTypes.object, editor: PropTypes.object}).isRequired
};

const DETAILS_LABEL = (
    <FormattedMessage
        defaultMessage="Details"
        description="Fold-out of the connection dialog that shows the full version table"
        id="gui.connection.details"
    />
);

/** A spinner and a line of text: identifying, reconnecting. */
const SpinnerRow = ({children}) => (
    <div className={styles.spinnerRow}>
        <svg
            aria-hidden="true"
            className={styles.spinner}
            fill="none"
            height="22"
            viewBox="0 0 22 22"
            width="22"
        >
            <circle
                cx="11"
                cy="11"
                r="8.5"
                stroke="hsla(260, 45%, 90%, 1)"
                strokeWidth="3"
            />
            <path
                d="M11 2.5a8.5 8.5 0 0 1 8.5 8.5"
                stroke="#855CD6"
                strokeLinecap="round"
                strokeWidth="3"
            />
        </svg>
        <span>{children}</span>
    </div>
);
SpinnerRow.propTypes = {children: PropTypes.node};

/** The two ways to reach a board (lib/connect-transport.js CONNECT_BY), as drawn on the transport step's tiles. */
const TRANSPORT_GLYPHS = {
    cable: 'M9 2v4M15 2v4M7 6h10v5a5 5 0 0 1-10 0zM12 16v6',
    bluetooth: 'M7 7l10 10-5 5V2l5 5L7 17'
};

const TransportGlyph = ({kind}) => (
    <svg
        aria-hidden="true"
        fill="none"
        height="28"
        stroke="#6B45BF"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2.2"
        viewBox="0 0 24 24"
        width="28"
    >
        <path d={TRANSPORT_GLYPHS[kind]} />
    </svg>
);
TransportGlyph.propTypes = {kind: PropTypes.oneOf(['cable', 'bluetooth']).isRequired};

const TRANSPORT_WORDS = {
    cable: {
        name: (
            <FormattedMessage
                defaultMessage="USB cable"
                description="Tile of the connection dialog: the board is connected with a USB cable"
                id="gui.connection.transport.cable"
            />
        ),
        text: (
            <FormattedMessage
                defaultMessage="Fastest. Also installs and updates the board software."
                description="Text of the USB cable tile of the connection dialog"
                id="gui.connection.transport.cableText"
            />
        ),
        connect: (
            <FormattedMessage
                defaultMessage="Connect with USB cable"
                description="Button of the connection dialog that connects to the board through the USB cable"
                id="gui.connection.transport.connectCable"
            />
        )
    },
    bluetooth: {
        name: (
            <FormattedMessage
                defaultMessage="Bluetooth"
                description="Tile of the connection dialog: the board is reached over Bluetooth"
                id="gui.connection.transport.bluetooth"
            />
        ),
        text: (
            <FormattedMessage
                defaultMessage="No cable. Sending a program takes a few seconds."
                description="Text of the Bluetooth tile of the connection dialog"
                id="gui.connection.transport.bluetoothText"
            />
        ),
        connect: (
            <FormattedMessage
                defaultMessage="Connect with Bluetooth"
                description="Button of the connection dialog that connects to the board over Bluetooth"
                id="gui.connection.transport.connectBluetooth"
            />
        )
    }
};

/** What the Bluetooth tile reaches: the board itself, a bridge, or either. */
const BLUETOOTH_REACH = {
    direct: (
        <FormattedMessage
            defaultMessage="Straight to the board"
            description="Chip of the Bluetooth tile: the board has Bluetooth itself"
            id="gui.connection.transport.reachDirect"
        />
    ),
    bridge: (
        <FormattedMessage
            defaultMessage="Through a bridge"
            description="Chip of the Bluetooth tile: the board is reached through a Bluetooth bridge"
            id="gui.connection.transport.reachBridge"
        />
    ),
    both: (
        <FormattedMessage
            defaultMessage="The board or a bridge"
            description="Chip of the Bluetooth tile: the board has Bluetooth itself, or a bridge is used"
            id="gui.connection.transport.reachBoth"
        />
    )
};

/**
 * How is the board connected (docs/design-connect-flow.md decisions 35-39): a tile for the USB cable and one for
 * Bluetooth, the last answer marked, and "Remember this" to skip the question next time.
 * @param {object} props - `boardName`, `last` and `remember` (lib/connect-transport.js `rememberedChoice`),
 * `bluetoothReach` (direct | bridge | both), `onChoose(connectBy, remember)`, `onCancel`
 * @returns {React.ReactElement} the step
 */
const TransportStep = props => {
    const [selected, setSelected] = useState(props.last || 'cable');
    const [remember, setRemember] = useState(props.remember);
    const handleConnect = useCallback(() => props.onChoose(selected, remember), [props.onChoose, selected, remember]);
    const handleRemember = useCallback(event => setRemember(event.target.checked), []);
    return (
        <BoardStep
            footer={(
                <React.Fragment>
                    <StayOfflineButton onClick={props.onCancel} />
                    <ActionButton
                        testId="connect-transport-go"
                        variant="primary"
                        onClick={handleConnect}
                    >
                        {TRANSPORT_WORDS[selected].connect}
                    </ActionButton>
                </React.Fragment>
            )}
        >
            <Verdict
                glyph="info"
                outcome="transport"
                text={(
                    <FormattedMessage
                        defaultMessage="The browser will then show a list to pick the board from."
                        description="Sentence under the heading of the connection dialog's transport step"
                        id="gui.connection.transport.text"
                    />
                )}
                title={(
                    <FormattedMessage
                        defaultMessage="How is the board connected?"
                        description="Heading of the connection dialog step that asks for the USB cable or Bluetooth"
                        id="gui.connection.transport.title"
                    />
                )}
                tone="plain"
            />
            <div
                className={styles.transportTiles}
                role="radiogroup"
            >
                {['cable', 'bluetooth'].map(kind => (
                    <button
                        aria-checked={selected === kind}
                        className={classNames(styles.transportTile,
                            {[styles.transportTileSelected]: selected === kind})}
                        data-testid={`connect-transport-${kind}`}
                        key={kind}
                        role="radio"
                        // eslint-disable-next-line react/jsx-no-bind
                        onClick={() => setSelected(kind)}
                    >
                        <TransportGlyph kind={kind} />
                        <span className={styles.transportTileName}>{TRANSPORT_WORDS[kind].name}</span>
                        <span className={styles.transportTileText}>{TRANSPORT_WORDS[kind].text}</span>
                        <span className={styles.transportTileChips}>
                            {props.last === kind ? (
                                <span className={classNames(styles.transportChip, styles.transportChipLast)}>
                                    <FormattedMessage
                                        defaultMessage="Last used"
                                        description="Chip of the connection dialog's transport tile used last time"
                                        id="gui.connection.transport.lastUsed"
                                    />
                                </span>
                            ) : null}
                            {kind === 'bluetooth' ? (
                                <span className={styles.transportChip}>{BLUETOOTH_REACH[props.bluetoothReach]}</span>
                            ) : null}
                        </span>
                    </button>
                ))}
            </div>
            <label className={styles.transportRemember}>
                <input
                    checked={remember}
                    data-testid="connect-transport-remember"
                    type="checkbox"
                    onChange={handleRemember}
                />
                <FormattedMessage
                    defaultMessage="Remember this for the {board}"
                    description="Check box of the connection dialog: next time connect the same way without asking"
                    id="gui.connection.transport.remember"
                    values={{board: props.boardName}}
                />
            </label>
        </BoardStep>
    );
};
TransportStep.propTypes = {
    bluetoothReach: PropTypes.oneOf(['direct', 'bridge', 'both']).isRequired,
    boardName: PropTypes.node,
    last: PropTypes.oneOf(['cable', 'bluetooth']),
    onCancel: PropTypes.func.isRequired,
    onChoose: PropTypes.func.isRequired,
    remember: PropTypes.bool
};

const IDENTIFYING_TEXT = (
    <FormattedMessage
        defaultMessage="Looking for the board and checking it…"
        description="Text of the connection dialog while the board on the port is identified"
        id="gui.connection.identifying"
    />
);

/** Over Bluetooth: what to look for in the browser's list, and what to try when the board is not in it. */
const BluetoothHints = () => (
    <React.Fragment>
        <Verdict
            glyph="info"
            outcome="pickBluetooth"
            text={(
                <FormattedMessage
                    defaultMessage="Turn the board on and keep it close. Its name starts with {board}; a bridge shows as {bridge}." // eslint-disable-line @stylistic/max-len
                    description="Text of the connection dialog while the browser lists Bluetooth devices"
                    id="gui.connection.bluetooth.text"
                    values={{board: <strong>{'SpotPear'}</strong>, bridge: <strong>{'SpotPear-Bridge'}</strong>}}
                />
            )}
            title={(
                <FormattedMessage
                    defaultMessage="Pick the board in the browser's list"
                    description="Heading of the connection dialog while the browser lists Bluetooth devices"
                    id="gui.connection.bluetooth.title"
                />
            )}
            tone="plain"
        />
        <div
            className={styles.boardStepDetail}
            data-testid="bluetooth-tips"
        >
            <strong>
                <FormattedMessage
                    defaultMessage="Board not in the list?"
                    description="Heading of the tips for a board the browser's Bluetooth list does not show"
                    id="gui.connection.bluetooth.notListed"
                />
            </strong>
            <ul className={styles.transportTips}>
                <li>
                    <FormattedMessage
                        defaultMessage="It is on, and no other tab or phone is connected to it."
                        description="Tip for a board the browser's Bluetooth list does not show"
                        id="gui.connection.bluetooth.tipOn"
                    />
                </li>
                <li>
                    <FormattedMessage
                        defaultMessage="Bluetooth is switched on in this computer's settings."
                        description="Tip for a board the browser's Bluetooth list does not show"
                        id="gui.connection.bluetooth.tipSettings"
                    />
                </li>
            </ul>
        </div>
    </React.Fragment>
);

const USE_CABLE_LABEL = (
    <FormattedMessage
        defaultMessage="Use the USB cable instead"
        description="Button of the connection dialog that connects through the USB cable instead of Bluetooth"
        id="gui.connection.bluetooth.useCable"
    />
);
const ANOTHER_WAY_LABEL = (
    <FormattedMessage
        defaultMessage="Connect another way"
        description="Button of the connection dialog that asks again how the board is connected"
        id="gui.connection.transport.anotherWay"
    />
);
/**
 * @param {?string} connectBy - how the dialog is connecting (CONNECT_BY)
 * @returns {React.ReactElement} "Use the USB cable instead" over Bluetooth, else "Connect another way"
 */
const otherWayLabel = connectBy => (connectBy === 'bluetooth' ? USE_CABLE_LABEL : ANOTHER_WAY_LABEL);

/** Back to the other route: over Bluetooth to the cable, by cable to the question. */
const OtherWayButton = ({connectBy, onClick}) => (
    <ActionButton
        testId="connect-other-way"
        variant="secondary"
        onClick={onClick}
    >
        {otherWayLabel(connectBy)}
    </ActionButton>
);
OtherWayButton.propTypes = {connectBy: PropTypes.string, onClick: PropTypes.func.isRequired};

/**
 * Looking for the board on the port and identifying it. Over Bluetooth: what to pick in the browser's list, the
 * cable as a link under the tips and *Show the list again*; by cable, when Bluetooth was offered, *Connect another
 * way*.
 * @param {object} props - `connectBy`, `switchingTo`, `onCancel`, `onOtherWay`, `onRetry`
 * @returns {React.ReactElement} the step
 */
const IdentifyStep = props => {
    const bluetooth = props.connectBy === 'bluetooth' && !props.switchingTo;
    const anotherWay = !bluetooth && Boolean(props.onOtherWay);
    return (
        <BoardStep
            footer={(
                <React.Fragment>
                    <StayOfflineButton
                        left={bluetooth || anotherWay}
                        variant={bluetooth || anotherWay ? 'quiet' : 'secondary'}
                        onClick={props.onCancel}
                    />
                    {anotherWay ? (
                        <OtherWayButton
                            connectBy={props.connectBy}
                            onClick={props.onOtherWay}
                        />
                    ) : null}
                    {bluetooth ? (
                        <ActionButton
                            testId="connect-list-again"
                            variant="primary"
                            onClick={props.onRetry}
                        >
                            <FormattedMessage
                                defaultMessage="Show the list again"
                                description="Button of the connection dialog that opens the browser's Bluetooth list again" // eslint-disable-line @stylistic/max-len
                                id="gui.connection.bluetooth.listAgain"
                            />
                        </ActionButton>
                    ) : null}
                </React.Fragment>
            )}
        >
            {bluetooth ? <BluetoothHints /> : null}
            {bluetooth && props.onOtherWay ? (
                <button
                    className={styles.linkButton}
                    data-testid="connect-other-way"
                    onClick={props.onOtherWay}
                >
                    {USE_CABLE_LABEL}
                </button>
            ) : null}
            <SpinnerRow>
                {props.switchingTo ? (
                    <FormattedMessage
                        defaultMessage="Switching the editor to {board}…"
                        description="Text of the connection dialog while the editor switches to the detected board"
                        id="gui.connection.switching"
                        values={{board: props.switchingTo}}
                    />
                ) : IDENTIFYING_TEXT}
            </SpinnerRow>
        </BoardStep>
    );
};
IdentifyStep.propTypes = {
    connectBy: PropTypes.oneOf(['cable', 'bluetooth']),
    onCancel: PropTypes.func.isRequired,
    onOtherWay: PropTypes.func,
    onRetry: PropTypes.func,
    switchingTo: PropTypes.string
};

/**
 * Installing board software needs the USB cable (a board reached straight over Bluetooth): say so where an update
 * or a reflash is offered (decision 39).
 * @returns {React.ReactElement} the note
 */
const CableNote = () => (
    <p
        className={classNames(styles.boardStepDetail, styles.cableNote)}
        data-testid="connect-needs-cable"
    >
        <FormattedMessage
            defaultMessage="Installing board software needs the {cable}: plug it in and connect again with “USB cable”. The board works as it is meanwhile." // eslint-disable-line @stylistic/max-len
            description="Note of the connection dialog for a board reached over Bluetooth: updates need the USB cable"
            id="gui.connection.needsCable"
            values={{
                cable: (
                    <strong>
                        <FormattedMessage
                            defaultMessage="USB cable"
                            description="Tile of the connection dialog: the board is connected with a USB cable"
                            id="gui.connection.transport.cable"
                        />
                    </strong>
                )
            }}
        />
    </p>
);

/**
 * How the board is reached, for the connected step: "USB cable", or Bluetooth straight to the board or through a
 * bridge, with the device's name.
 * @param {object} props - `connection` (device-link `describeConnection`)
 * @returns {?React.ReactElement} the line, or null when the verdict did not say
 */
const ConnectionLine = ({connection}) => {
    if (!connection) return null;
    const {bluetooth} = connection;
    let route;
    if (!bluetooth) {
        route = TRANSPORT_WORDS.cable.name;
    } else if (bluetooth.via === 'bridge') {
        route = (
            <FormattedMessage
                defaultMessage="Bluetooth, through a bridge"
                description="How the board is reached: over Bluetooth through a bridge"
                id="gui.connection.viaBridge"
            />
        );
    } else {
        route = (
            <FormattedMessage
                defaultMessage="Bluetooth, straight to the board"
                description="How the board is reached: over Bluetooth, the board's own"
                id="gui.connection.viaDirect"
            />
        );
    }
    return (
        <div
            className={styles.boardStepDetail}
            data-testid="connected-via"
            data-via={bluetooth ? bluetooth.via : 'cable'}
        >
            {route}
            {bluetooth && bluetooth.name ? ` · ${bluetooth.name}` : null}
        </div>
    );
};
ConnectionLine.propTypes = {
    connection: PropTypes.shape({
        transport: PropTypes.string,
        bluetooth: PropTypes.shape({via: PropTypes.string, name: PropTypes.string})
    })
};

const UNKNOWN_SOFTWARE_TITLE = (
    <FormattedMessage
        defaultMessage="This board has other software"
        description="Heading for a board without the SpotPear Blocks firmware"
        id="gui.connection.unknownSoftware.titleOther"
    />
);

const INSTALL_LABEL = (
    <FormattedMessage
        defaultMessage="Install SpotPear Blocks firmware"
        description="Button that installs the selected board's SpotPear Blocks firmware"
        id="gui.connection.installFirmware"
    />
);

/**
 * Something on the port that SpotPear Blocks will not install over: a board without an image to install, or a
 * board that says it is another one than the selected board on its maker's MicroPython (a micro:bit is selected,
 * an ESP32 answers). The step says what was found and leaves the board alone.
 * @param {object} props - `compatibility`, `onCancel`
 * @returns {React.ReactElement} the step
 */
const NothingToInstallStep = props => {
    const intl = useIntl();
    const {compatibility} = props;
    const silent = !compatibility || compatibility.state === 'no-firmware';
    return (
        <BoardStep footer={<StayOfflineButton onClick={props.onCancel} />}>
            <Verdict
                glyph="bang"
                outcome="unknownSoftware"
                state={compatibility ? compatibility.state : null}
                text={silent ? (
                    <FormattedMessage
                        defaultMessage="It does not answer like a board with MicroPython. SpotPear Blocks cannot install MicroPython on this board: put it on the board another way, then connect again." // eslint-disable-line @stylistic/max-len
                        description="Explanation for a board without MicroPython that the editor has no firmware for"
                        id="gui.connection.unknownSoftware.textNoInstall"
                    />
                ) : (
                    <FormattedMessage
                        defaultMessage="{reason} Choose the board you have, or plug in the right one."
                        description="Explanation for a board that is not the selected one, when the editor has no firmware for the selected one. {reason} is a full sentence saying what the board is." // eslint-disable-line @stylistic/max-len
                        id="gui.connection.unknownSoftware.textNotThisBoard"
                        values={{reason: translateText(compatibility.reason, intl.locale)}}
                    />
                )}
                title={UNKNOWN_SOFTWARE_TITLE}
                tone="blocked"
            />
        </BoardStep>
    );
};
NothingToInstallStep.propTypes = {compatibility: PropTypes.object, onCancel: PropTypes.func.isRequired};

/**
 * A board that runs its maker's own MicroPython (the micro:bit) and does not answer like MicroPython: offer to
 * install it. The install goes through the board's USB interface, which the browser asks about in its own list.
 * @param {object} props - `compatibility`, `onCancel`, `onFlash`
 * @returns {React.ReactElement} the step
 */
const InstallMicroPythonStep = props => (
    <BoardStep
        footer={(
            <React.Fragment>
                <StayOfflineButton onClick={props.onCancel} />
                {props.spotpearFirmware && props.onFlashSpotpear ? (
                    <ActionButton
                        testId="connect-flash-spotpear"
                        variant="secondary"
                        onClick={props.onFlashSpotpear}
                    >
                        <FormattedMessage
                            defaultMessage="Install SpotPear micro:bit firmware"
                            description="Button that installs the SpotPear micro:bit firmware (MicroPython that loads extensions with C++) instead of the official one" // eslint-disable-line @stylistic/max-len
                            id="gui.connection.installSpotpearFirmware"
                        />
                    </ActionButton>
                ) : null}
                <ActionButton
                    testId="connect-flash"
                    variant="primary"
                    onClick={props.onFlash}
                >
                    <FormattedMessage
                        defaultMessage="Install MicroPython"
                        description="Button that installs MicroPython on a board that runs its maker's own MicroPython (the micro:bit)" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.installMicroPython"
                    />
                </ActionButton>
            </React.Fragment>
        )}
    >
        <Verdict
            glyph="up"
            outcome="unknownSoftware"
            state={props.compatibility ? props.compatibility.state : null}
            text={(
                <FormattedMessage
                    defaultMessage="SpotPear Blocks programs this board through MicroPython. Installing it takes about half a minute and replaces the program on the board." // eslint-disable-line @stylistic/max-len
                    description="Explanation for a board that needs MicroPython installed (the micro:bit)"
                    id="gui.connection.installMicroPython.text"
                />
            )}
            title={(
                <FormattedMessage
                    defaultMessage="This board does not run MicroPython"
                    description="Heading for a board that needs MicroPython installed (the micro:bit)"
                    id="gui.connection.installMicroPython.title"
                />
            )}
            tone="update"
        />
        <p
            className={classNames(styles.boardStepDetail, styles.boardStepWarning)}
            data-testid="connect-erase-warning"
        >
            <FormattedMessage
                defaultMessage="Installing erases every file on the micro:bit: the program and any files saved on it. Keep a copy of what you need first." // eslint-disable-line @stylistic/max-len
                description="Warning before installing MicroPython or the SpotPear firmware on a micro:bit: the files on the board are erased" // eslint-disable-line @stylistic/max-len
                id="gui.connection.installMicroPython.erases"
            />
        </p>
        <p
            className={styles.boardStepDetail}
            data-testid="connect-usb-hint"
        >
            <FormattedMessage
                defaultMessage="The browser will show a list of USB devices: choose your board in it and press Connect." // eslint-disable-line @stylistic/max-len
                description="Hint before installing MicroPython through the board's USB interface: the browser's WebUSB chooser appears" // eslint-disable-line @stylistic/max-len
                id="gui.connection.installMicroPython.usbHint"
            />
        </p>
        {props.spotpearFirmware && props.onFlashSpotpear ? (
            <p
                className={styles.boardStepDetail}
                data-testid="connect-spotpear-firmware-hint"
            >
                <FormattedMessage
                    defaultMessage="Or install the SpotPear micro:bit firmware {version}: the same MicroPython, and it also loads MakeCode extensions with C++. For the micro:bit V2 only." // eslint-disable-line @stylistic/max-len
                    description="Why one would install the SpotPear micro:bit firmware instead of the official MicroPython (the micro:bit)" // eslint-disable-line @stylistic/max-len
                    id="gui.connection.installSpotpearFirmware.why"
                    values={{version: props.spotpearFirmware.version || ''}}
                />
            </p>
        ) : null}
    </BoardStep>
);
InstallMicroPythonStep.propTypes = {
    compatibility: PropTypes.object,
    onCancel: PropTypes.func.isRequired,
    onFlash: PropTypes.func.isRequired,
    onFlashSpotpear: PropTypes.func,
    spotpearFirmware: PropTypes.shape({version: PropTypes.string})
};

/** Nothing that answers like our firmware: offer the selected board's image (decision 18). */
const UnknownSoftwareStep = props => {
    // another MicroPython board than the selected one: installing the selected board's MicroPython is no answer
    const anotherBoard = props.stock && props.compatibility && props.compatibility.state === 'unknown-build';
    if (!props.canFlash || anotherBoard) {
        return (
            <NothingToInstallStep
                compatibility={props.compatibility}
                onCancel={props.onCancel}
            />
        );
    }
    if (props.stock) {
        return (
            <InstallMicroPythonStep
                compatibility={props.compatibility}
                spotpearFirmware={props.spotpearFirmware}
                onCancel={props.onCancel}
                onFlash={props.onFlash}
                onFlashSpotpear={props.onFlashSpotpear}
            />
        );
    }
    const sw = otherSoftware(props.compatibility);
    const is2025 = sw.kind === 'spotpear2025';
    const banner = (props.compatibility && (props.compatibility.name || props.compatibility.machine)) || '';
    const version2025 = (/\(version ([^)]+)\)/.exec(banner) || [])[1] || null;
    return (
        <BoardStep
            footer={(
                <React.Fragment>
                    <StayOfflineButton onClick={props.onCancel} />
                    <ActionButton
                        disabled={!props.canFlash}
                        testId="connect-flash"
                        variant="primary"
                        onClick={props.onFlash}
                    >
                        {INSTALL_LABEL}
                    </ActionButton>
                </React.Fragment>
            )}
        >
            <Verdict
                glyph="up"
                outcome="unknownSoftware"
                state={props.compatibility ? props.compatibility.state : null}
                text={is2025 ? (
                    <FormattedMessage
                        defaultMessage="SpotPear Blocks needs its own firmware on the board. Installing it takes about a minute. Programs saved on the board by the 2025 editor are not kept." // eslint-disable-line @stylistic/max-len
                        description="Explanation for a board on the 2025 SpotPear firmware"
                        id="gui.connection.unknownSoftware.text2025"
                    />
                ) : (
                    <FormattedMessage
                        defaultMessage="SpotPear Blocks needs its own firmware on this board. Installing it takes about a minute and replaces the software on the board." // eslint-disable-line @stylistic/max-len
                        description="Explanation for a board with software other than SpotPear Blocks firmware"
                        id="gui.connection.unknownSoftware.textOther"
                    />
                )}
                title={is2025 ? (
                    <FormattedMessage
                        defaultMessage="This {product} runs the 2025 SpotPear firmware"
                        description="Heading for a board on the 2025 SpotPear firmware"
                        id="gui.connection.unknownSoftware.title2025"
                        values={{product: sw.product || 'board'}}
                    />
                ) : UNKNOWN_SOFTWARE_TITLE}
                tone="update"
            />
            <VersionsLine
                board={{
                    label: 'Board',
                    value: is2025 ? '2025 firmware' : 'Other software',
                    meta: is2025 ? version2025 : null
                }}
                editor={{label: 'SpotPear Blocks', value: props.editor.api, meta: imageMeta(props.editor)}}
            />
            {props.detail ? (
                <FoldOut
                    label={DETAILS_LABEL}
                    testId="connect-details"
                >
                    <p className={styles.boardStepDetail}>{props.detail}</p>
                </FoldOut>
            ) : null}
        </BoardStep>
    );
};
UnknownSoftwareStep.propTypes = {
    canFlash: PropTypes.bool,
    compatibility: PropTypes.object,
    detail: PropTypes.string,
    editor: PropTypes.object.isRequired,
    onCancel: PropTypes.func.isRequired,
    onFlash: PropTypes.func.isRequired,
    onFlashSpotpear: PropTypes.func,
    spotpearFirmware: PropTypes.shape({version: PropTypes.string}),
    stock: PropTypes.bool
};

/**
 * The chip sits in the ROM's download mode (BOOT0 low at reset): the ladder reset it once and it came back the
 * same way (docs/design-board-recovery.md, decisions 17-18). Try again once the key is released, or flash it.
 */
const InBootloaderStep = props => (
    <BoardStep
        footer={(
            <React.Fragment>
                <StayOfflineButton
                    left
                    variant="quiet"
                    onClick={props.onCancel}
                />
                <ActionButton
                    disabled={!props.canFlash}
                    testId="connect-flash"
                    variant="secondary"
                    onClick={props.onFlash}
                >
                    {INSTALL_LABEL}
                </ActionButton>
                <ActionButton
                    testId="connect-retry"
                    variant="primary"
                    onClick={props.onRetry}
                >
                    <FormattedMessage
                        defaultMessage="Try again"
                        description="Button that identifies the board again after the BOOT0 key was released"
                        id="gui.connection.inBootloader.tryAgain"
                    />
                </ActionButton>
            </React.Fragment>
        )}
    >
        <Verdict
            glyph="bang"
            outcome="inBootloader"
            text={(
                <FormattedMessage
                    defaultMessage="This board is in its ROM download mode (the BOOT0 emergency / reflash mode): its BOOT0 key is held down or GPIO0 is tied low, so it did not start its firmware. The editor reset it once and it came back the same way. Release the key and try again to boot normally, or flash the SpotPear Blocks firmware for {board} and then release it." // eslint-disable-line @stylistic/max-len
                    description="Explanation shown for a board sitting in the ESP32 ROM download mode"
                    id="gui.connection.inBootloader.text"
                    values={{board: props.boardName || '?'}}
                />
            )}
            title={(
                <FormattedMessage
                    defaultMessage="Board in BOOT0 reflash mode"
                    description="Title of the connection dialog step for a board sitting in the ESP32 ROM download mode"
                    id="gui.connection.inBootloader.title"
                />
            )}
            tone="update"
        />
    </BoardStep>
);
InBootloaderStep.propTypes = {
    boardName: PropTypes.string,
    canFlash: PropTypes.bool,
    onCancel: PropTypes.func.isRequired,
    onFlash: PropTypes.func,
    onRetry: PropTypes.func
};

/** Our firmware, but a board id this editor has no profile for. */
const UnknownBoardStep = props => (
    <BoardStep
        footer={(
            <StayOfflineButton
                variant="primary"
                onClick={props.onCancel}
            />
        )}
    >
        <Verdict
            glyph="info"
            outcome="unknownBoard"
            text={(
                <FormattedMessage
                    defaultMessage="This board runs the SpotPear Blocks firmware and calls itself {boardId} ({name}, image {image}, API {api}), but this editor has no profile for it. It may be added from its URL on the boards page." // eslint-disable-line @stylistic/max-len
                    description="Explanation shown for a board whose id is not in the editor's board list"
                    id="gui.connection.unknownBoard.text"
                    values={{
                        boardId: props.compatibility.boardId || '?',
                        name: props.compatibility.boardName || '?',
                        image: props.compatibility.firmwareVersion || '?',
                        api: props.compatibility.boardApi || '?'
                    }}
                />
            )}
            title={(
                <FormattedMessage
                    defaultMessage="Unknown board"
                    description="Title of the connection dialog step for a board id the editor does not know"
                    id="gui.connection.unknownBoard.title"
                />
            )}
            tone="newer"
        />
    </BoardStep>
);
UnknownBoardStep.propTypes = {
    compatibility: PropTypes.object.isRequired,
    onCancel: PropTypes.func.isRequired
};

/** The board on the cable is another profile this editor knows: switch, with the project prompts (decision 8). */
class SwitchBoardStep extends React.Component {
    constructor (props) {
        super(props);
        this.state = {stage: 'ask'}; // ask | save | replace
        this.handleSwitch = this.handleSwitch.bind(this);
        this.handleSaved = this.handleSaved.bind(this);
        this.handleSkipSave = this.handleSkipSave.bind(this);
    }
    handleSwitch () {
        if (this.props.projectChanged) {
            this.setState({stage: 'save'});
        } else if (this.props.projectHasBlocks) {
            this.setState({stage: 'replace'});
        } else {
            // a new, unchanged project: nothing to lose, switch silently
            this.props.onSwitchBoard();
        }
    }
    handleSaved () {
        if (this.props.onSaveProject) this.props.onSaveProject();
        this.setState({stage: 'replace'});
    }
    handleSkipSave () {
        this.setState({stage: 'replace'});
    }
    renderFooter () {
        const {canFlash} = this.props;
        const {stage} = this.state;
        if (stage === 'save') {
            return (
                <React.Fragment>
                    <ActionButton
                        testId="connect-skip-save"
                        variant="secondary"
                        onClick={this.handleSkipSave}
                    >
                        <FormattedMessage
                            defaultMessage="Continue without saving"
                            description="Button that skips saving before the board switch"
                            id="gui.connection.switchBoard.skipSave"
                        />
                    </ActionButton>
                    <ActionButton
                        testId="connect-save"
                        variant="primary"
                        onClick={this.handleSaved}
                    >
                        <FormattedMessage
                            defaultMessage="Save to your computer"
                            description="Button that downloads the project before the board switch"
                            id="gui.connection.switchBoard.saveButton"
                        />
                    </ActionButton>
                </React.Fragment>
            );
        }
        if (stage === 'replace') {
            return (
                <React.Fragment>
                    <StayOfflineButton onClick={this.props.onCancel} />
                    <ActionButton
                        testId="connect-replace"
                        variant="primary"
                        onClick={this.props.onSwitchBoard}
                    >
                        <FormattedMessage
                            defaultMessage="Replace the project and switch"
                            description="Button that confirms the project replacement and the board switch"
                            id="gui.connection.switchBoard.replaceButton"
                        />
                    </ActionButton>
                </React.Fragment>
            );
        }
        return (
            <React.Fragment>
                <ActionButton
                    testId="connect-keep"
                    variant="secondary"
                    onClick={this.props.onCancel}
                >
                    <FormattedMessage
                        defaultMessage="1. Return to editor"
                        description="Button of the switch-board step that keeps the selected board and closes the dialog" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.switchBoard.keep"
                    />
                </ActionButton>
                <ActionButton
                    testId="connect-switch"
                    variant="primary"
                    onClick={this.handleSwitch}
                >
                    <FormattedMessage
                        defaultMessage="2. Switch"
                        description="Button of the switch-board step that switches the editor to the detected board"
                        id="gui.connection.switchBoard.switch"
                    />
                </ActionButton>
                <ActionButton
                    disabled={!canFlash}
                    testId="connect-reflash"
                    variant="secondary"
                    onClick={this.props.onFlash}
                >
                    <FormattedMessage
                        defaultMessage="3. Reflash"
                        description="Button of the switch-board step that flashes the selected board's software onto the connected board" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.switchBoard.reflash"
                    />
                </ActionButton>
            </React.Fragment>
        );
    }
    render () {
        const {target, compatibility, selectedName, editor, canFlash} = this.props;
        const {stage} = this.state;
        return (
            <BoardStep footer={this.renderFooter()}>
                <Verdict
                    glyph="info"
                    outcome="switchBoard"
                    stage={stage}
                    text={stage === 'ask' ? (
                        <FormattedMessage
                            defaultMessage="{name}, image {image}, API {api}"
                            description="What the connected board reported, under the switch-board step's title"
                            id="gui.connection.switchBoard.detected"
                            values={{
                                name: compatibility.boardName || '?',
                                image: compatibility.firmwareVersion || '?',
                                api: compatibility.boardApi || '?'
                            }}
                        />
                    ) : null}
                    title={(
                        <FormattedMessage
                            defaultMessage="The board you connected to identifies as a {detected}, but the project is set up for {selected}." // eslint-disable-line @stylistic/max-len
                            description="Title of the connection dialog step when the connected board is another known board" // eslint-disable-line @stylistic/max-len
                            id="gui.connection.switchBoard.title"
                            values={{detected: target.name, selected: selectedName}}
                        />
                    )}
                    tone="update"
                />
                <div className={styles.boardStepText}>
                    {stage === 'ask' && (
                        // docs/design-connect-flow.md decision 8: the three ways out, each with its button.
                        <ol
                            className={styles.boardStepOptions}
                            data-testid="switch-options"
                        >
                            <li className={styles.boardStepOption}>
                                <FormattedMessage
                                    defaultMessage="Keep the editor's board, {selected}, as it is and disconnect from the {detected}." // eslint-disable-line @stylistic/max-len
                                    description="First option of the switch-board step"
                                    id="gui.connection.switchBoard.option.keep"
                                    values={{detected: target.name, selected: selectedName}}
                                />
                            </li>
                            <li className={styles.boardStepOption}>
                                <FormattedMessage
                                    defaultMessage="Switch the editor to {detected}. A fresh project opens with the palette for this board." // eslint-disable-line @stylistic/max-len
                                    description="Second option of the switch-board step"
                                    id="gui.connection.switchBoard.option.switch"
                                    values={{detected: target.name}}
                                />
                            </li>
                            <li className={styles.boardStepOption}>
                                <FormattedMessage
                                    defaultMessage="Reflash the connected board to match the editor's board, {selected} (image {image}, API {api})." // eslint-disable-line @stylistic/max-len
                                    description="Third option of the switch-board step"
                                    id="gui.connection.switchBoard.option.reflash"
                                    values={{
                                        selected: selectedName,
                                        image: (editor && editor.image) || '?',
                                        api: (editor && editor.api) || '?'
                                    }}
                                />
                                <div className={styles.boardStepWarning}>
                                    <FormattedMessage
                                        defaultMessage="NOTE: flashing the wrong software onto a board can result in permanent hardware damage. This editor cannot detect which hardware board is connected; please confirm it visually before proceeding." // eslint-disable-line @stylistic/max-len
                                        description="Warning under the reflash option of the switch-board step"
                                        id="gui.connection.switchBoard.reflashWarning"
                                    />
                                </div>
                                {this.props.needsCable ? <CableNote /> : null}
                                {canFlash || this.props.needsCable ? null : (
                                    <div className={styles.boardStepDetail}>
                                        <FormattedMessage
                                            defaultMessage="No software image is bundled for {selected} yet."
                                            description="Shown when the selected board has no firmware image to flash"
                                            id="gui.connection.switchBoard.noImage"
                                            values={{selected: selectedName}}
                                        />
                                    </div>
                                )}
                            </li>
                        </ol>
                    )}
                    {stage === 'save' && (
                        <FormattedMessage
                            defaultMessage="Your project has unsaved changes. Save it to your computer first?"
                            description="Save prompt of the switch-board step"
                            id="gui.connection.switchBoard.save"
                        />
                    )}
                    {stage === 'replace' && (
                        <FormattedMessage
                            defaultMessage="The project will be replaced with a blank one because the board changed. Continue?" // eslint-disable-line @stylistic/max-len
                            description="Replace warning of the switch-board step"
                            id="gui.connection.switchBoard.replace"
                        />
                    )}
                </div>
            </BoardStep>
        );
    }
}
SwitchBoardStep.propTypes = {
    canFlash: PropTypes.bool,
    compatibility: PropTypes.object.isRequired,
    editor: PropTypes.shape({image: PropTypes.string, api: PropTypes.string}),
    needsCable: PropTypes.bool,
    onCancel: PropTypes.func.isRequired,
    onFlash: PropTypes.func,
    onSaveProject: PropTypes.func,
    onSwitchBoard: PropTypes.func.isRequired,
    projectChanged: PropTypes.bool,
    projectHasBlocks: PropTypes.bool,
    selectedName: PropTypes.string,
    target: PropTypes.shape({name: PropTypes.string, deviceId: PropTypes.string}).isRequired
};

const UPDATE_BOARD_LABEL = (
    <FormattedMessage
        defaultMessage="Update board"
        description="Button that installs the editor's newer firmware onto the board"
        id="gui.connection.updateBoard"
    />
);
const USE_AS_IT_IS_LABEL = (
    <FormattedMessage
        defaultMessage="Use as it is"
        description="Button that connects to the board without changing its firmware"
        id="gui.connection.useAsItIs"
    />
);

/** The verdict of each version case (decisions 14-17): heading, sentence, icon. */
const VERSION_TEXT = {
    upToDate: {
        glyph: 'check',
        title: (
            <FormattedMessage
                defaultMessage="Your board is up to date"
                description="Heading of the version step for a board on the editor's own firmware"
                id="gui.connection.version.upToDate"
            />
        ),
        text: (
            <FormattedMessage
                defaultMessage="Connecting to it…"
                description="Sentence under the up-to-date heading while the editor connects by itself"
                id="gui.connection.version.connecting"
            />
        )
    },
    updateRecommended: {
        glyph: 'up',
        title: (
            <FormattedMessage
                defaultMessage="Update recommended"
                description="Heading of the version step for a board whose firmware is older than the editor's"
                id="gui.connection.version.updateRecommended"
            />
        ),
        text: (
            <FormattedMessage
                defaultMessage="This board runs an older SpotPear Blocks firmware than this editor's. It works, but some blocks may not. Updating takes about a minute." // eslint-disable-line @stylistic/max-len
                description="Sentence under the update-recommended heading"
                id="gui.connection.version.updateRecommendedText"
            />
        )
    },
    mustUpdate: {
        glyph: 'bang',
        title: (
            <FormattedMessage
                defaultMessage="This board needs an update"
                description="Heading of the version step for a board whose firmware is too old for the editor"
                id="gui.connection.version.mustUpdate"
            />
        ),
        text: (
            <FormattedMessage
                defaultMessage="Its firmware is too old for this editor, so uploading programs is blocked until it is updated. Updating takes about a minute; programs saved on the board stay." // eslint-disable-line @stylistic/max-len
                description="Sentence under the must-update heading"
                id="gui.connection.version.mustUpdateText"
            />
        )
    },
    boardNewer: {
        glyph: 'info',
        title: (
            <FormattedMessage
                defaultMessage="Your board is newer than this editor"
                description="Heading of the version step for a board whose firmware is newer than the editor's"
                id="gui.connection.version.boardNewer"
            />
        ),
        text: (
            <FormattedMessage
                defaultMessage="Programs should work. Blocks added to the board since this editor was made will not show up here. Reload the editor to get its latest version." // eslint-disable-line @stylistic/max-len
                description="Sentence under the board-newer heading"
                id="gui.connection.version.boardNewerText"
            />
        )
    }
};

/** The version step (decisions 11-17): the verdict, versions at a glance, Details, the buttons of the case. */
const VersionStep = props => {
    const {columns, compatibility} = props;
    const verdict = props.verdict || {kind: 'updateRecommended', tone: 'update', canConnect: true, primary: 'flash'};
    const words = VERSION_TEXT[verdict.kind] || VERSION_TEXT.updateRecommended;
    // Over Bluetooth straight to the board nothing can be installed: "Use as it is" leads instead.
    const flashFirst = verdict.primary === 'flash' && !(props.needsCable && verdict.canConnect);
    const flashButton = (
        <ActionButton
            disabled={!props.canFlash}
            key="flash"
            testId="connect-flash"
            variant={flashFirst ? 'primary' : 'secondary'}
            onClick={props.onFlash}
        >
            {verdict.kind === 'boardNewer' && columns.editor.api && columns.editor.api !== columns.board.api ? (
                <FormattedMessage
                    defaultMessage="Install {version}"
                    description="Button that installs the editor's own (older) firmware onto a newer board"
                    id="gui.connection.installVersion"
                    values={{version: columns.editor.api}}
                />
            ) : null}
            {verdict.kind === 'boardNewer' && !(columns.editor.api && columns.editor.api !== columns.board.api) ? (
                <FormattedMessage
                    defaultMessage="Install older"
                    description="Button that installs the editor's own, older build of the same API onto a newer board"
                    id="gui.connection.installOlder"
                />
            ) : null}
            {verdict.kind === 'boardNewer' ? null : UPDATE_BOARD_LABEL}
        </ActionButton>
    );
    const connectButton = verdict.canConnect ? (
        <ActionButton
            key="connect"
            testId="connect-ok"
            variant={flashFirst ? 'secondary' : 'primary'}
            onClick={props.onOk}
        >
            {USE_AS_IT_IS_LABEL}
        </ActionButton>
    ) : null;
    const three = Boolean(connectButton);
    return (
        <BoardStep
            footer={(
                <React.Fragment>
                    <StayOfflineButton
                        left={three}
                        variant={three ? 'quiet' : 'secondary'}
                        onClick={props.onCancel}
                    />
                    {flashFirst ? [connectButton, flashButton] : [flashButton, connectButton]}
                </React.Fragment>
            )}
        >
            <Verdict
                glyph={words.glyph}
                outcome="version"
                state={compatibility.state}
                text={words.text}
                title={words.title}
                tone={verdict.tone}
            />
            <VersionsLine
                board={{label: 'Board', value: columns.board.api, meta: imageMeta(columns.board)}}
                editor={{label: 'This editor', value: columns.editor.api, meta: imageMeta(columns.editor)}}
                newer={verdict.kind === 'boardNewer'}
            />
            {props.needsCable ? <CableNote /> : null}
            <FoldOut
                label={DETAILS_LABEL}
                testId="connect-details"
            >
                <VersionTable columns={columns} />
                {compatibility.reason ? <p className={styles.boardStepDetail}>{compatibility.reason}</p> : null}
            </FoldOut>
        </BoardStep>
    );
};
VersionStep.propTypes = {
    canFlash: PropTypes.bool,
    needsCable: PropTypes.bool,
    columns: PropTypes.object.isRequired,
    compatibility: PropTypes.object.isRequired,
    onCancel: PropTypes.func.isRequired,
    onFlash: PropTypes.func.isRequired,
    onOk: PropTypes.func.isRequired,
    verdict: PropTypes.shape({
        kind: PropTypes.string, tone: PropTypes.string, canConnect: PropTypes.bool, primary: PropTypes.string
    })
};

const STAGE_LABELS = [
    <FormattedMessage
        defaultMessage="Download"
        description="Flash stage: the firmware images are downloaded"
        id="gui.connection.stage.download"
        key="download"
    />,
    <FormattedMessage
        defaultMessage="Connect"
        description="Flash stage: the editor connects to the board's bootloader"
        id="gui.connection.stage.connect"
        key="connect"
    />,
    <FormattedMessage
        defaultMessage="Write"
        description="Flash stage: the firmware is written"
        id="gui.connection.stage.write"
        key="write"
    />,
    <FormattedMessage
        defaultMessage="Restart"
        description="Flash stage: the board restarts on its new firmware"
        id="gui.connection.stage.restart"
        key="restart"
    />
];

/**
 * The four stages of an install (decision 19) or of a program upload (decision 28): done, current, failed, still
 * to come.
 * @param {object} props - `current`: the stage under way (0-3; 4 = all done); every stage before it is done;
 * `failed` marks the current one with a red cross; `labels` (the install's by default); `testId`
 * @returns {React.ReactElement} the list
 */
const FlashStages = ({current, failed, labels = STAGE_LABELS, testId = 'flash-stages'}) => (
    <ol
        className={styles.stages}
        data-testid={testId}
    >
        {labels.map((label, index) => {
            let state = index < current ? 'done' : (index === current ? 'current' : 'todo');
            if (state === 'current' && failed) state = 'failed';
            return (
                <li
                    className={classNames(styles.stage, {
                        [styles.stageDone]: state === 'done',
                        [styles.stageCurrent]: state === 'current',
                        [styles.stageFailed]: state === 'failed'
                    })}
                    data-stage-state={state}
                    key={index}
                >
                    <svg
                        aria-hidden="true"
                        fill="none"
                        height="16"
                        viewBox="0 0 16 16"
                        width="16"
                    >
                        {state === 'done' ? (
                            <path
                                d="M3 8.5l3 3 7-7"
                                stroke="#0B7A57"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth="2.4"
                            />
                        ) : null}
                        {state === 'failed' ? (
                            <path
                                d="M4 4l8 8M12 4l-8 8"
                                stroke="#B3261E"
                                strokeLinecap="round"
                                strokeWidth="2.4"
                            />
                        ) : null}
                        {state === 'current' || state === 'todo' ? (
                            <circle
                                cx="8"
                                cy="8"
                                r="6"
                                stroke={state === 'current' ? '#855CD6' : '#B8BCCB'}
                                strokeWidth="2.2"
                            />
                        ) : null}
                    </svg>
                    {label}
                </li>
            );
        })}
    </ol>
);
FlashStages.propTypes = {
    current: PropTypes.number.isRequired,
    failed: PropTypes.bool,
    labels: PropTypes.arrayOf(PropTypes.node),
    testId: PropTypes.string
};

/** Installing the firmware (decision 19): the stages, one bar, the log folded away, no buttons. */
const FlashingStep = props => (
    <BoardStep
        footer={(
            <span className={styles.boardStepDetail}>
                <FormattedMessage
                    defaultMessage="Every image is checked against its sha256 before anything is written. An install cannot be stopped half way." // eslint-disable-line @stylistic/max-len
                    description="Note at the bottom of the connection dialog while the firmware is written"
                    id="gui.connection.flashing.note"
                />
            </span>
        )}
    >
        <Verdict
            glyph="chip"
            outcome="flashing"
            text={(
                <FormattedMessage
                    defaultMessage="Keep the board plugged in. It restarts by itself when this is done."
                    description="Instruction shown while the firmware is written"
                    id="gui.connection.flashing.keepPlugged"
                />
            )}
            title={props.stock ? (
                <FormattedMessage
                    defaultMessage="Installing MicroPython"
                    description="Title of the connection dialog step while MicroPython is written to a board that runs its maker's own (the micro:bit)" // eslint-disable-line @stylistic/max-len
                    id="gui.connection.flashing.installingMicroPython"
                />
            ) : (
                <FormattedMessage
                    defaultMessage="Installing SpotPear Blocks firmware {version}"
                    description="Title of the connection dialog step while the firmware is written"
                    id="gui.connection.flashing.installing"
                    values={{version: props.version || ''}}
                />
            )}
            tone="plain"
        />
        <FlashStages current={Math.max(0, props.stage)} />
        <div>
            <div
                aria-label="Installing the firmware"
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={props.percent}
                className={styles.progress}
                role="progressbar"
            >
                <div
                    className={styles.progressFill}
                    data-percent={props.percent}
                    data-testid="flash-percent"
                    style={{width: `${props.percent}%`}}
                />
            </div>
            <div className={styles.progressRow}>
                <span>{STAGE_LABELS[Math.max(0, props.stage)]}</span>
                <strong>{`${props.percent}%`}</strong>
            </div>
        </div>
        <FoldOut
            label={(
                <FormattedMessage
                    defaultMessage="Show the log"
                    description="Fold-out of the connection dialog that shows the flasher's log"
                    id="gui.connection.flashing.showLog"
                />
            )}
            testId="flash-log-toggle"
        >
            <pre
                className={styles.flashLog}
                data-testid="flash-log"
            >
                {props.lines.join('\n')}
            </pre>
        </FoldOut>
    </BoardStep>
);
FlashingStep.propTypes = {
    lines: PropTypes.arrayOf(PropTypes.string).isRequired,
    percent: PropTypes.number.isRequired,
    stage: PropTypes.number,
    stock: PropTypes.bool,
    version: PropTypes.string
};

/** Installed: the board restarts and the editor reconnects; the dialog closes by itself (decision 20). */
const ReconnectingStep = props => (
    <BoardStep footer={<StayOfflineButton onClick={props.onCancel} />}>
        <Verdict
            glyph="check"
            outcome="reconnecting"
            text={(
                <FormattedMessage
                    defaultMessage="Written and verified. The board is restarting; the editor connects as soon as it answers, then this closes by itself." // eslint-disable-line @stylistic/max-len
                    description="Sentence of the connection dialog after the firmware was written"
                    id="gui.connection.reconnecting.text"
                />
            )}
            title={props.stock ? (
                <FormattedMessage
                    defaultMessage="MicroPython installed"
                    description="Heading of the connection dialog after MicroPython was written to a board that runs its maker's own (the micro:bit)" // eslint-disable-line @stylistic/max-len
                    id="gui.connection.reconnecting.titleMicroPython"
                />
            ) : (
                <FormattedMessage
                    defaultMessage="Firmware {version} installed"
                    description="Heading of the connection dialog after the firmware was written"
                    id="gui.connection.reconnecting.title"
                    values={{version: props.version || ''}}
                />
            )}
            tone="ok"
        />
        <FlashStages current={3} />
        <SpinnerRow>
            <FormattedMessage
                defaultMessage="Reconnecting to the board…"
                description="Line of the connection dialog while the board restarts after a flash"
                id="gui.connection.reconnecting.line"
            />
        </SpinnerRow>
    </BoardStep>
);
ReconnectingStep.propTypes = {
    onCancel: PropTypes.func.isRequired,
    stock: PropTypes.bool,
    version: PropTypes.string
};

/** The board did not answer after the install (decision 21): it is fine; what to do; Try again. */
const NotBackStep = props => (
    <BoardStep
        footer={(
            <React.Fragment>
                <StayOfflineButton onClick={props.onCancel} />
                <ActionButton
                    testId="connect-retry"
                    variant="primary"
                    onClick={props.onRetry}
                >
                    <FormattedMessage
                        defaultMessage="Try again"
                        description="Button that looks for the board again after an install"
                        id="gui.connection.notBack.tryAgain"
                    />
                </ActionButton>
            </React.Fragment>
        )}
    >
        <Verdict
            glyph="clock"
            outcome="notBack"
            text={(
                <FormattedMessage
                    defaultMessage="The firmware was installed and verified, so the board is fine. It did not answer within {seconds} seconds of restarting." // eslint-disable-line @stylistic/max-len
                    description="Sentence of the connection dialog when the board did not come back after a flash"
                    id="gui.connection.notBack.text"
                    values={{seconds: props.seconds}}
                />
            )}
            title={(
                <FormattedMessage
                    defaultMessage="The board has not come back yet"
                    description="Heading of the connection dialog when the board did not come back after a flash"
                    id="gui.connection.notBack.title"
                />
            )}
            tone="update"
        />
        <ol className={styles.stepsList}>
            <li>
                <FormattedMessage
                    defaultMessage="Check the USB cable is still in."
                    description="First thing to do when the board did not come back after a flash"
                    id="gui.connection.notBack.step1"
                />
            </li>
            <li>
                <FormattedMessage
                    defaultMessage="Unplug the board, wait two seconds, plug it back in."
                    description="Second thing to do when the board did not come back after a flash"
                    id="gui.connection.notBack.step2"
                />
            </li>
            <li>
                <FormattedMessage
                    defaultMessage="Press Try again. The editor finds the board by itself; Chrome asks for the port only if it has forgotten it." // eslint-disable-line @stylistic/max-len
                    description="Third thing to do when the board did not come back after a flash"
                    id="gui.connection.notBack.step3"
                />
            </li>
        </ol>
    </BoardStep>
);
NotBackStep.propTypes = {onCancel: PropTypes.func.isRequired, onRetry: PropTypes.func.isRequired, seconds: PropTypes.number}; // eslint-disable-line @stylistic/max-len

/**
 * The flasher refused the board before writing anything: its chip is not the one the firmware is built for, or its
 * flash memory is smaller than the firmware needs (device-link `ChipMismatchError`, `FlashSizeError`). Installing
 * again cannot help, so the step offers only the way out.
 * @param {object} props - `kind` chip | flashSize, `board` and `firmware` (chip names or sizes: what the board has
 * and what the firmware needs), `boardName` (the board chosen in the editor), `onCancel`
 * @returns {React.ReactElement} the step
 */
const FlashRefusedStep = props => (
    <BoardStep footer={<StayOfflineButton onClick={props.onCancel} />}>
        <Verdict
            glyph="bang"
            outcome={props.kind === 'chip' ? 'flashWrongChip' : 'flashTooSmall'}
            text={props.kind === 'chip' ? (
                <FormattedMessage
                    defaultMessage="The board on the cable has an {board} chip, but the firmware for {boardName} is built for an {firmware}. Nothing was written, so the board still runs what it ran before." // eslint-disable-line @stylistic/max-len
                    description="Sentence of the connection dialog when the flasher refused the board because its chip is not the one the firmware is built for. {board} and {firmware} are chip names such as ESP32-C3; {boardName} is the board chosen in the editor." // eslint-disable-line @stylistic/max-len
                    id="gui.connection.flashRefused.chipText"
                    values={{board: props.board, boardName: props.boardName, firmware: props.firmware}}
                />
            ) : (
                <FormattedMessage
                    defaultMessage="The board on the cable has {board} of flash memory, but the firmware for {boardName} needs {firmware}. Nothing was written, so the board still runs what it ran before." // eslint-disable-line @stylistic/max-len
                    description="Sentence of the connection dialog when the flasher refused the board because its flash memory is smaller than the firmware needs. {board} and {firmware} are sizes such as 4 MB; {boardName} is the board chosen in the editor." // eslint-disable-line @stylistic/max-len
                    id="gui.connection.flashRefused.sizeText"
                    values={{board: props.board, boardName: props.boardName, firmware: props.firmware}}
                />
            )}
            title={(
                <FormattedMessage
                    defaultMessage="This firmware is not for the board on the cable"
                    description="Heading of the connection dialog when the flasher refused the board (another chip, or too little flash memory)" // eslint-disable-line @stylistic/max-len
                    id="gui.connection.flashRefused.title"
                />
            )}
            tone="blocked"
        />
        <ol className={styles.stepsList}>
            <li>
                <FormattedMessage
                    defaultMessage="Check that the board you chose in the editor is the one on the cable."
                    description="First thing to do when the flasher refused the board"
                    id="gui.connection.flashRefused.step1"
                />
            </li>
            <li>
                <FormattedMessage
                    defaultMessage="A board that looks the same can have a different chip or less memory. If yours is not in the board list, this editor has no firmware for it yet." // eslint-disable-line @stylistic/max-len
                    description="Second thing to know when the flasher refused the board: look-alike boards differ"
                    id="gui.connection.flashRefused.step2"
                />
            </li>
        </ol>
    </BoardStep>
);
FlashRefusedStep.propTypes = {
    board: PropTypes.string.isRequired,
    boardName: PropTypes.string,
    firmware: PropTypes.string.isRequired,
    kind: PropTypes.oneOf(['chip', 'flashSize']).isRequired,
    onCancel: PropTypes.func.isRequired
};

/**
 * The firmware could not be downloaded, or a download did not match the board's manifest (the flash fallback,
 * docs/design-repo-migration.md decision 7). The board was not touched: device-link checks every image before it
 * puts the board into its bootloader. Offers "Try again", the image's GitHub release and a file chooser.
 */
const FlashFailedStep = props => {
    const integrity = props.kind === 'integrity';
    return (
        <Box className={styles.body}>
            <Box className={classNames(styles.activityArea, styles.boardStep, styles.boardStepTall)}>
                <div
                    className={styles.boardStepTitle}
                    data-testid="connect-outcome"
                    data-outcome={integrity ? 'flashIntegrity' : 'flashDownload'}
                >
                    {integrity ? (
                        <FormattedMessage
                            defaultMessage="A firmware file is not the expected one"
                            description="Title of the connection dialog step when a downloaded firmware image does not match the board's manifest" // eslint-disable-line @stylistic/max-len
                            id="gui.connection.flashIntegrity.title"
                        />
                    ) : (
                        <FormattedMessage
                            defaultMessage="The firmware could not be downloaded"
                            description="Title of the connection dialog step when a firmware image could not be downloaded" // eslint-disable-line @stylistic/max-len
                            id="gui.connection.flashDownload.title"
                        />
                    )}
                </div>
                <div className={styles.boardStepText}>
                    {integrity ? (
                        <FormattedMessage
                            defaultMessage="{image} does not match this editor's board manifest (its checksum differs). Nothing was written to the board." // eslint-disable-line @stylistic/max-len
                            description="Explanation when a downloaded firmware image does not match the board's manifest" // eslint-disable-line @stylistic/max-len
                            id="gui.connection.flashIntegrity.text"
                            values={{image: props.imageName || '?'}}
                        />
                    ) : (
                        <FormattedMessage
                            defaultMessage="{image} could not be downloaded ({reason}). Your board was not touched: it still runs its current software." // eslint-disable-line @stylistic/max-len
                            description="Explanation when a firmware image could not be downloaded"
                            id="gui.connection.flashDownload.text"
                            values={{image: props.imageName || '?', reason: props.message || '?'}}
                        />
                    )}
                </div>
                <div className={classNames(styles.boardStepTitle, styles.fallbackHeading)}>
                    <FormattedMessage
                        defaultMessage="Or flash files you downloaded yourself"
                        description="Heading of the connection dialog's way to flash firmware files the user downloaded"
                        id="gui.connection.flashFallback.heading"
                    />
                </div>
                <ol className={styles.boardStepOptions}>
                    <li className={styles.boardStepOption}>
                        <FormattedMessage
                            defaultMessage="Download the files of {release} (GitHub)"
                            description="Step 1 of flashing downloaded firmware: the link to the image's GitHub release"
                            id="gui.connection.flashFallback.download"
                            values={{
                                release: (
                                    <a
                                        data-testid="flash-release-link"
                                        href={props.releaseHref}
                                        rel="noopener noreferrer"
                                        target="_blank"
                                    >
                                        {props.releaseTag || props.releaseHref}
                                    </a>
                                )
                            }}
                        />
                    </li>
                    <li className={styles.boardStepOption}>
                        <label className={classNames(styles.connectionButton, styles.fileButton)}>
                            <input
                                hidden
                                multiple
                                accept=".bin"
                                data-testid="flash-choose-files"
                                type="file"
                                onChange={props.onChooseFiles}
                            />
                            <FormattedMessage
                                defaultMessage="Choose the files…"
                                description="Button that opens a file chooser for firmware files the user downloaded"
                                id="gui.connection.flashFallback.choose"
                            />
                        </label>
                    </li>
                </ol>
                <div className={styles.boardStepDetail}>
                    {integrity ? (
                        <FormattedMessage
                            defaultMessage="A mismatch usually means a cached page and a newer site: reloading the editor also fixes it." // eslint-disable-line @stylistic/max-len
                            description="Hint when a downloaded firmware image does not match the board's manifest"
                            id="gui.connection.flashIntegrity.hint"
                        />
                    ) : (
                        <FormattedMessage
                            defaultMessage="Pick {images} together. Each is checked against the board's manifest before anything is written." // eslint-disable-line @stylistic/max-len
                            description="Hint on which firmware files to choose"
                            id="gui.connection.flashFallback.hint"
                            values={{images: props.imageNames.join(', ')}}
                        />
                    )}
                </div>
            </Box>
            <Box className={styles.bottomArea}>
                <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                    <BackToEditorButton onClick={props.onCancel} />
                    <button
                        className={styles.connectionButton}
                        data-testid="connect-retry"
                        onClick={props.onRetry}
                    >
                        <ButtonGlyph src={refreshIcon} />
                        <FormattedMessage
                            defaultMessage="Try again"
                            description="Button that downloads the firmware again"
                            id="gui.connection.flashFallback.tryAgain"
                        />
                    </button>
                </div>
            </Box>
        </Box>
    );
};
FlashFailedStep.propTypes = {
    imageName: PropTypes.string,
    imageNames: PropTypes.arrayOf(PropTypes.string).isRequired,
    kind: PropTypes.oneOf(['download', 'integrity']).isRequired,
    message: PropTypes.string,
    onCancel: PropTypes.func.isRequired,
    onChooseFiles: PropTypes.func.isRequired,
    onRetry: PropTypes.func.isRequired,
    releaseHref: PropTypes.string,
    releaseTag: PropTypes.string
};

const HEX_FAILED_TITLES = {
    download: (
        <FormattedMessage
            defaultMessage="The firmware could not be downloaded"
            description="Title of the connection dialog step when a firmware image could not be downloaded" // eslint-disable-line @stylistic/max-len
            id="gui.connection.flashDownload.title"
        />
    ),
    integrity: (
        <FormattedMessage
            defaultMessage="A firmware file is not the expected one"
            description="Title of the connection dialog step when a downloaded firmware image does not match the board's manifest" // eslint-disable-line @stylistic/max-len
            id="gui.connection.flashIntegrity.title"
        />
    ),
    usb: (
        <FormattedMessage
            defaultMessage="MicroPython could not be installed over USB"
            description="Title of the connection dialog step when the board's USB interface refused the install (the micro:bit)" // eslint-disable-line @stylistic/max-len
            id="gui.connection.flashUsb.title"
        />
    )
};
const HEX_FAILED_OUTCOMES = {download: 'flashDownload', integrity: 'flashIntegrity', usb: 'flashUsb'};

/**
 * MicroPython could not be installed through the board's USB interface (the micro:bit): the file could not be
 * downloaded or is not the expected one, the browser has no WebUSB, no board was chosen, or the interface
 * refused. Offers "Try again" and the way that needs none of that: copy one file onto the board's drive.
 * @param {object} props - `kind` download | integrity | usb, `message`, `touched`, `file` `{name, href}`,
 * `imageName`, `releaseHref`, `releaseTag`, `onCancel`, `onRetry`
 * @returns {React.ReactElement} the step
 */
const HexInstallFailedStep = props => (
    <Box className={styles.body}>
        <Box className={classNames(styles.activityArea, styles.boardStep, styles.boardStepTall)}>
            <div
                className={styles.boardStepTitle}
                data-outcome={HEX_FAILED_OUTCOMES[props.kind]}
                data-testid="connect-outcome"
            >
                {HEX_FAILED_TITLES[props.kind]}
            </div>
            <div
                className={styles.boardStepText}
                data-testid="flash-failed-text"
            >
                {props.kind === 'integrity' ? (
                    <FormattedMessage
                        defaultMessage="{image} does not match this editor's board manifest (its checksum differs). Nothing was written to the board." // eslint-disable-line @stylistic/max-len
                        description="Explanation when a downloaded firmware image does not match the board's manifest" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.flashIntegrity.text"
                        values={{image: props.imageName || '?'}}
                    />
                ) : null}
                {props.kind === 'download' ? (
                    <FormattedMessage
                        defaultMessage="{image} could not be downloaded ({reason}). Your board was not touched: it still runs its current software." // eslint-disable-line @stylistic/max-len
                        description="Explanation when a firmware image could not be downloaded"
                        id="gui.connection.flashDownload.text"
                        values={{image: props.imageName || '?', reason: props.message || '?'}}
                    />
                ) : null}
                {props.kind === 'usb' && props.touched ? (
                    <FormattedMessage
                        defaultMessage="{reason}. The board may now hold part of the file: it runs nothing until an install succeeds." // eslint-disable-line @stylistic/max-len
                        description="Explanation when writing MicroPython through the board's USB interface stopped part-way. {reason} is what the USB interface reported." // eslint-disable-line @stylistic/max-len
                        id="gui.connection.flashUsb.textTouched"
                        values={{reason: props.message || '?'}}
                    />
                ) : null}
                {props.kind === 'usb' && !props.touched ? (
                    <FormattedMessage
                        defaultMessage="{reason}. Your board was not touched: it still runs its current software."
                        description="Explanation when the board's USB interface could not be used to install MicroPython. {reason} is what went wrong." // eslint-disable-line @stylistic/max-len
                        id="gui.connection.flashUsb.text"
                        values={{reason: props.message || '?'}}
                    />
                ) : null}
            </div>
            <div className={classNames(styles.boardStepTitle, styles.fallbackHeading)}>
                <FormattedMessage
                    defaultMessage="Or copy the file onto the board yourself"
                    description="Heading of the connection dialog's way to install MicroPython by copying a file onto the board's USB drive" // eslint-disable-line @stylistic/max-len
                    id="gui.connection.hexFallback.heading"
                />
            </div>
            <ol className={styles.boardStepOptions}>
                <li className={styles.boardStepOption}>
                    <FormattedMessage
                        defaultMessage="Download {file} (it is also in {release} on GitHub)."
                        description="Step 1 of installing MicroPython by hand: the link to the .hex file, and the GitHub release that holds it too" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.hexFallback.download"
                        values={{
                            file: (
                                <a
                                    download={props.file.name}
                                    data-testid="flash-universal-link"
                                    href={props.file.href}
                                >
                                    {props.file.name}
                                </a>
                            ),
                            release: (
                                <a
                                    data-testid="flash-release-link"
                                    href={props.releaseHref}
                                    rel="noopener noreferrer"
                                    target="_blank"
                                >
                                    {props.releaseTag || props.releaseHref}
                                </a>
                            )
                        }}
                    />
                </li>
                <li className={styles.boardStepOption}>
                    <FormattedMessage
                        defaultMessage="Copy it onto the drive the board shows on your computer (a micro:bit is called MICROBIT). The board restarts when the copy ends." // eslint-disable-line @stylistic/max-len
                        description="Step 2 of installing MicroPython by hand: copy the .hex onto the board's USB drive"
                        id="gui.connection.hexFallback.copy"
                    />
                </li>
                <li className={styles.boardStepOption}>
                    <FormattedMessage
                        defaultMessage="Come back here and connect again."
                        description="Step 3 of installing MicroPython by hand"
                        id="gui.connection.hexFallback.connect"
                    />
                </li>
            </ol>
        </Box>
        <Box className={styles.bottomArea}>
            <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                <BackToEditorButton onClick={props.onCancel} />
                <button
                    className={styles.connectionButton}
                    data-testid="connect-retry"
                    onClick={props.onRetry}
                >
                    <ButtonGlyph src={refreshIcon} />
                    <FormattedMessage
                        defaultMessage="Try again"
                        description="Button that downloads the firmware again"
                        id="gui.connection.flashFallback.tryAgain"
                    />
                </button>
            </div>
        </Box>
    </Box>
);
HexInstallFailedStep.propTypes = {
    file: PropTypes.shape({href: PropTypes.string.isRequired, name: PropTypes.string.isRequired}).isRequired,
    imageName: PropTypes.string,
    kind: PropTypes.oneOf(['download', 'integrity', 'usb']).isRequired,
    message: PropTypes.string,
    onCancel: PropTypes.func.isRequired,
    onRetry: PropTypes.func.isRequired,
    releaseHref: PropTypes.string,
    releaseTag: PropTypes.string,
    touched: PropTypes.bool
};

/** The status of a chosen firmware file, as shown next to its name. */
const FILE_STATUS = {
    ok: '✓',
    missing: '✗',
    mismatch: '✗',
    extra: '–'
};

/** The files the user chose, checked against the manifest (lib/firmware-fallback.js `checkChosenFiles`). */
const FilesReadyStep = props => (
    <Box className={styles.body}>
        <Box className={classNames(styles.activityArea, styles.boardStep, styles.boardStepTall)}>
            <div
                className={styles.boardStepTitle}
                data-testid="connect-outcome"
                data-outcome={props.ready ? 'filesReady' : 'filesWrong'}
            >
                {props.ready ? (
                    <FormattedMessage
                        defaultMessage="Your files are ready"
                        description="Title of the connection dialog step when the chosen firmware files match the manifest" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.filesReady.title"
                    />
                ) : (
                    <FormattedMessage
                        defaultMessage="These files cannot be flashed"
                        description="Title of the connection dialog step when a chosen firmware file is missing or does not match" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.filesWrong.title"
                    />
                )}
            </div>
            <ul
                className={styles.fileRows}
                data-testid="flash-file-rows"
            >
                {props.rows.map(row => (
                    <li
                        className={classNames(styles.fileRow, {
                            [styles.fileRowBad]: row.status === 'missing' || row.status === 'mismatch'
                        })}
                        data-status={row.status}
                        key={row.name}
                    >
                        <span className={styles.fileRowMark}>{FILE_STATUS[row.status]}</span>
                        {row.name}
                        {row.status === 'missing' && (
                            <FormattedMessage
                                defaultMessage=" (not chosen)"
                                description="After a firmware file name: the file was not among the chosen files"
                                id="gui.connection.filesReady.missing"
                            />
                        )}
                        {row.status === 'mismatch' && (
                            <FormattedMessage
                                defaultMessage=" (does not match the manifest)"
                                description="After a firmware file name: its size or checksum differs from the manifest"
                                id="gui.connection.filesReady.mismatch"
                            />
                        )}
                        {row.status === 'extra' && (
                            <FormattedMessage
                                defaultMessage=" (not part of this image: ignored)"
                                description="After a chosen file name that is not one of the firmware images"
                                id="gui.connection.filesReady.extra"
                            />
                        )}
                    </li>
                ))}
            </ul>
            <div className={styles.boardStepText}>
                {props.ready ? (
                    <FormattedMessage
                        defaultMessage="They match the manifest of this editor's {board} image{version}."
                        description="Explanation when the chosen firmware files match the manifest"
                        id="gui.connection.filesReady.text"
                        values={{
                            board: props.boardName || '',
                            version: props.version ? (
                                <FormattedMessage
                                    defaultMessage=", version {version}"
                                    description="Put after the word image in the explanation that the chosen firmware files match, when the image's version is known" // eslint-disable-line @stylistic/max-len
                                    id="gui.connection.filesReady.version"
                                    values={{version: props.version}}
                                />
                            ) : ''
                        }}
                    />
                ) : (
                    <FormattedMessage
                        defaultMessage="Go back and choose the files of the release linked there, all together."
                        description="Explanation when a chosen firmware file is missing or does not match"
                        id="gui.connection.filesWrong.text"
                    />
                )}
            </div>
        </Box>
        <Box className={styles.bottomArea}>
            <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                <button
                    className={styles.connectionButton}
                    data-testid="flash-files-back"
                    onClick={props.onBack}
                >
                    <ButtonGlyph
                        back
                        src={backIcon}
                    />
                    <FormattedMessage
                        defaultMessage="Back"
                        description="Button that returns from the chosen firmware files to the previous step"
                        id="gui.connection.filesReady.back"
                    />
                </button>
                <button
                    className={styles.connectionButton}
                    data-testid="flash-files"
                    disabled={!props.ready}
                    onClick={props.onFlash}
                >
                    <ButtonGlyph src={flashIcon} />
                    <FormattedMessage
                        defaultMessage="Flash {board}"
                        description="Button that flashes the chosen firmware files"
                        id="gui.connection.filesReady.flash"
                        values={{board: props.boardName || ''}}
                    />
                </button>
            </div>
        </Box>
    </Box>
);
FilesReadyStep.propTypes = {
    boardName: PropTypes.string,
    onBack: PropTypes.func.isRequired,
    onFlash: PropTypes.func.isRequired,
    ready: PropTypes.bool.isRequired,
    rows: PropTypes.arrayOf(PropTypes.shape({name: PropTypes.string, status: PropTypes.string})).isRequired,
    version: PropTypes.string
};

/**
 * This browser has none of Web Serial, WebUSB or Web Bluetooth (TODO 24, lib/spotpear-browser.js): say so instead
 * of a connect attempt that fails. Projects can still be built and saved.
 */
const NoBrowserStep = props => {
    const [copied, setCopied] = useState(false);
    const handleCopy = useCallback(() => {
        copyEditorAddress().then(setCopied);
    }, []);
    return (
        <Box className={styles.body}>
            <Box className={classNames(styles.activityArea, styles.boardStep)}>
                <div
                    className={styles.boardStepTitle}
                    data-testid="connect-outcome"
                    data-outcome="noBrowser"
                >
                    <FormattedMessage
                        defaultMessage="This browser cannot reach boards"
                        description="Title of the connection dialog in a browser without Web Serial, WebUSB or Web Bluetooth" // eslint-disable-line @stylistic/max-len
                        id="gui.connection.noBrowser.title"
                    />
                </div>
                <div className={styles.boardStepText}>
                    <FormattedMessage
                        defaultMessage="SpotPear Blocks talks to boards over USB with Web Serial, which Firefox and Safari do not have." // eslint-disable-line @stylistic/max-len
                        description="Why a browser without Web Serial cannot reach a board"
                        id="gui.connection.noBrowser.text"
                    />
                </div>
                <div className={styles.boardStepText}>
                    <FormattedMessage
                        defaultMessage="Open this page in {desktop} on a computer, or in {android}."
                        description="Which browsers can reach a board"
                        id="gui.connection.noBrowser.which"
                        values={{
                            desktop: <strong>{'Chrome, Edge or Opera'}</strong>,
                            android: <strong>{'Chrome on Android'}</strong>
                        }}
                    />
                </div>
                <div className={styles.boardStepDetail}>
                    <FormattedMessage
                        defaultMessage="You can still build, save and open projects here; connecting, uploading and flashing need one of those browsers." // eslint-disable-line @stylistic/max-len
                        description="What still works in a browser without Web Serial"
                        id="gui.connection.noBrowser.detail"
                    />
                </div>
            </Box>
            <Box className={styles.bottomArea}>
                <div className={classNames(styles.bottomAreaItem, styles.buttonRow)}>
                    <button
                        className={styles.connectionButton}
                        data-testid="copy-editor-address"
                        onClick={handleCopy}
                    >
                        {copied ? (
                            <FormattedMessage
                                defaultMessage="Address copied"
                                description="The copy-address button after the editor's address was copied"
                                id="gui.connection.noBrowser.copied"
                            />
                        ) : (
                            <FormattedMessage
                                defaultMessage="Copy the editor's address"
                                description="Button that copies the editor's address to open it in another browser"
                                id="gui.connection.noBrowser.copy"
                            />
                        )}
                    </button>
                    <button
                        className={styles.connectionButton}
                        data-testid="connect-back"
                        onClick={props.onCancel}
                    >
                        <FormattedMessage
                            defaultMessage="Keep working without a board"
                            description="Button that closes the connection dialog in a browser that cannot reach boards"
                            id="gui.connection.noBrowser.keepWorking"
                        />
                    </button>
                </div>
            </Box>
        </Box>
    );
};
NoBrowserStep.propTypes = {onCancel: PropTypes.func.isRequired};

export {
    ActionButton,
    BackToEditorButton,
    BoardStep,
    CableNote,
    ConnectionLine,
    FlashStages,
    STAGE_LABELS as FLASH_STAGE_LABELS,
    FoldOut,
    Verdict,
    FilesReadyStep,
    FlashFailedStep,
    FlashingStep,
    FlashRefusedStep,
    HexInstallFailedStep,
    NoBrowserStep,
    NotBackStep,
    ReconnectingStep,
    IdentifyStep,
    SwitchBoardStep,
    TransportStep,
    UnknownBoardStep,
    UnknownSoftwareStep,
    InBootloaderStep,
    VersionStep,
    VersionTable,
    otherWayLabel
};
