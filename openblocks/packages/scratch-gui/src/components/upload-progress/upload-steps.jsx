/**
 * OpenBlock / SpotPear: the program upload dialog in the board-step frame (docs/design-connect-flow.md decisions
 * 27-34; mock-up docs/private/mockups/mock-upload.png, approved at the bench on 2026-12-14): the verdict, four
 * named stages, one bar, the log folded away. A firmware install started from the editor (Board information, the
 * banner, the alert) uses the same window in its firmware mode: what is installed, whether the board's files go,
 * the install's stages (Download, Connect, Write, Restart, as in the connection dialog) and what to do next.
 */
import React from 'react';
import PropTypes from 'prop-types';
import {FormattedMessage} from 'react-intl';
import Ansi from 'ansi-to-react';

import {
    ActionButton,
    BoardStep,
    FLASH_STAGE_LABELS,
    FlashStages,
    FoldOut,
    Verdict
} from '../connection-modal/board-steps.jsx';
import styles from '../connection-modal/connection-modal.css';

/** The stages in order (decision 28); the link socket's `uploadStage` names them. */
const STAGES = ['stop', 'send', 'check', 'restart'];

const STAGE_LABELS = [
    <FormattedMessage
        defaultMessage="Stop"
        description="Upload stage: the program on the board is stopped"
        id="gui.uploadProgress.stage.stop"
        key="stop"
    />,
    <FormattedMessage
        defaultMessage="Send"
        description="Upload stage: the program and its files are sent to the board"
        id="gui.uploadProgress.stage.send"
        key="send"
    />,
    <FormattedMessage
        defaultMessage="Check"
        description="Upload stage: the size of the program on the board is checked"
        id="gui.uploadProgress.stage.check"
        key="check"
    />,
    <FormattedMessage
        defaultMessage="Restart"
        description="Upload stage: the board restarts with the new program"
        id="gui.uploadProgress.stage.restart"
        key="restart"
    />
];

/**
 * The known causes of a failed upload (decision 32), read from the link's error.
 * @param {{kind: ?string, message: ?string}} error - the `uploadError` notification's params
 * @returns {string} check | firmware | driver | noAnswer | portLost | full | other
 */
const uploadCause = error => {
    const message = (error && error.message) || '';
    if (error && error.kind === 'check') return 'check';
    if (error && error.kind === 'firmware') return 'firmware';
    if (error && error.kind === 'driver') return 'driver';
    if (/ENOSPC|Errno 28/.test(message)) return 'full';
    if (/lost|disconnect|NetworkError|port is closed|unplug/i.test(message)) return 'portLost';
    if (/timeout|timed out|did not answer|no reply|not answering/i.test(message)) return 'noAnswer';
    return 'other';
};

const CAUSE_TEXT = {
    noAnswer: (
        <FormattedMessage
            defaultMessage="The board stopped answering while the program was sent. Its previous program is still there; unplug it, plug it back in and upload again." // eslint-disable-line @stylistic/max-len
            description="Upload dialog: the board stopped answering during the upload"
            id="gui.uploadProgress.cause.noAnswer"
        />
    ),
    portLost: (
        <FormattedMessage
            defaultMessage="The connection to the board was lost. Plug it back in, connect, and upload again."
            description="Upload dialog: the serial port went away during the upload"
            id="gui.uploadProgress.cause.portLost"
        />
    ),
    full: (
        <FormattedMessage
            defaultMessage="The board's storage is full. Delete files in Files on device, then upload again."
            description="Upload dialog: the board ran out of storage during the upload"
            id="gui.uploadProgress.cause.full"
        />
    ),
    check: (
        <FormattedMessage
            defaultMessage="The program on the board is not the size that was sent, so the board kept its previous program. Upload again." // eslint-disable-line @stylistic/max-len
            description="Upload dialog: the size check after sending failed"
            id="gui.uploadProgress.cause.check"
        />
    ),
    firmware: (
        <FormattedMessage
            defaultMessage="This program's C++ needs a newer firmware than the board has, so nothing was sent. Update the board's firmware, then upload again." // eslint-disable-line @stylistic/max-len
            description="Upload dialog: a native module (MakeCode C++) needs a newer firmware of the same kind"
            id="gui.uploadProgress.cause.firmware"
        />
    ),
    driver: (
        <FormattedMessage
            defaultMessage="A pack's driver cannot go to this board as it is, so nothing was sent. The log below says why and what to do." // eslint-disable-line @stylistic/max-len
            description="Upload dialog: a pack driver cannot be sent to this board (on the micro:bit: a fetched driver that must be joined into one module and compiled); the log has the reason in English" // eslint-disable-line @stylistic/max-len
            id="gui.uploadProgress.cause.driver"
        />
    ),
    other: (
        <FormattedMessage
            defaultMessage="Something went wrong. The log below says what the board answered."
            description="Upload dialog: an upload failure with no known cause"
            id="gui.uploadProgress.cause.other"
        />
    )
};

/**
 * The known causes of a failed firmware install, read from the link's error (`flashFailure`).
 * @param {{kind: ?string, touched: ?boolean}} error - the `uploadError` notification's params
 * @returns {string} notWritten (the download or its check failed, or the USB interface refused before writing) |
 * partial (the USB interface stopped during the write) | wrongChip, flashTooSmall (the flasher refused the board:
 * the firmware is not for it) | other
 */
const firmwareCause = error => {
    const kind = error && error.kind;
    if (kind === 'chip') return 'wrongChip';
    if (kind === 'flashSize') return 'flashTooSmall';
    if (kind === 'usb') return error.touched ? 'partial' : 'notWritten';
    if (kind === 'download' || kind === 'integrity') return 'notWritten';
    return 'other';
};

const FIRMWARE_CAUSE_TEXT = {
    // a refusal names what the board has and what the firmware needs (`causeValues`: `{board, firmware}`)
    wrongChip: values => (
        <FormattedMessage
            defaultMessage="This board has an {board} chip, but this firmware is for an {firmware}. Nothing was written, so the board still runs its previous firmware. Check that the board you chose is the one on the cable." // eslint-disable-line @stylistic/max-len
            description="Firmware install window: the flasher refused the board because its chip is not the one the firmware is built for. {board} and {firmware} are chip names such as ESP32-C3." // eslint-disable-line @stylistic/max-len
            id="gui.uploadProgress.firmware.cause.wrongChip"
            values={values}
        />
    ),
    flashTooSmall: values => (
        <FormattedMessage
            defaultMessage="This board has {board} of flash memory, but this firmware needs {firmware}. Nothing was written, so the board still runs its previous firmware. Check that the board you chose is the one on the cable." // eslint-disable-line @stylistic/max-len
            description="Firmware install window: the flasher refused the board because its flash memory is smaller than the firmware needs. {board} and {firmware} are sizes such as 4 MB." // eslint-disable-line @stylistic/max-len
            id="gui.uploadProgress.firmware.cause.flashTooSmall"
            values={values}
        />
    ),
    notWritten: (
        <FormattedMessage
            defaultMessage="Nothing was written, so the board still runs its previous firmware. The log below says why."
            description="Firmware install window: the download, its check or the USB interface failed before anything was written" // eslint-disable-line @stylistic/max-len
            id="gui.uploadProgress.firmware.cause.notWritten"
        />
    ),
    partial: (
        <FormattedMessage
            defaultMessage="The write stopped part way, so the board may not start. Unplug it, plug it back in and install again." // eslint-disable-line @stylistic/max-len
            description="Firmware install window: the USB interface stopped during the write"
            id="gui.uploadProgress.firmware.cause.partial"
        />
    ),
    portLost: (
        <FormattedMessage
            defaultMessage="The connection to the board was lost during the install. Plug it back in, connect, and install again." // eslint-disable-line @stylistic/max-len
            description="Firmware install window: the serial port went away during the install"
            id="gui.uploadProgress.firmware.cause.portLost"
        />
    ),
    noAnswer: (
        <FormattedMessage
            defaultMessage="The board stopped answering during the install. Unplug it, plug it back in and install again." // eslint-disable-line @stylistic/max-len
            description="Firmware install window: nothing was heard from the install for a long time"
            id="gui.uploadProgress.firmware.cause.noAnswer"
        />
    ),
    other: (
        <FormattedMessage
            defaultMessage="The install did not finish. The log below says what happened."
            description="Firmware install window: an install failure with no known cause"
            id="gui.uploadProgress.firmware.cause.other"
        />
    )
};

/**
 * The firmware window's heading while installing and once installed, by what is installed.
 * @param {{kind: string, version: ?string}} firmware - the install (`firmwareInstallOf`)
 * @param {boolean} installed - once installed
 * @returns {React.ReactElement} the heading
 */
const firmwareTitle = (firmware, installed) => {
    const values = {version: firmware.version || ''};
    if (firmware.kind === 'spotpearMicrobit') {
        return installed ? (
            <FormattedMessage
                defaultMessage="SpotPear micro:bit firmware {version} installed"
                description="Heading of the firmware install window once the SpotPear micro:bit firmware is on the board" // eslint-disable-line @stylistic/max-len
                id="gui.uploadProgress.firmware.title.installedSpotpearMicrobit"
                values={values}
            />
        ) : (
            <FormattedMessage
                defaultMessage="Installing the SpotPear micro:bit firmware {version}"
                description="Heading of the firmware install window while the SpotPear micro:bit firmware is written"
                id="gui.uploadProgress.firmware.title.installingSpotpearMicrobit"
                values={values}
            />
        );
    }
    if (firmware.kind === 'micropython') {
        return installed ? (
            <FormattedMessage
                defaultMessage="MicroPython installed"
                description="Heading of the firmware install window once MicroPython is on a board that runs its maker's own (the micro:bit)" // eslint-disable-line @stylistic/max-len
                id="gui.uploadProgress.firmware.title.installedMicroPython"
            />
        ) : (
            <FormattedMessage
                defaultMessage="Installing MicroPython"
                description="Heading of the firmware install window while MicroPython is written to a board that runs its maker's own (the micro:bit)" // eslint-disable-line @stylistic/max-len
                id="gui.uploadProgress.firmware.title.installingMicroPython"
            />
        );
    }
    return installed ? (
        <FormattedMessage
            defaultMessage="Firmware {version} installed"
            description="Heading of the firmware install window once the SpotPear Blocks firmware is on the board"
            id="gui.uploadProgress.firmware.title.installed"
            values={values}
        />
    ) : (
        <FormattedMessage
            defaultMessage="Installing SpotPear Blocks firmware {version}"
            description="Heading of the firmware install window while the SpotPear Blocks firmware is written"
            id="gui.uploadProgress.firmware.title.installing"
            values={values}
        />
    );
};

/**
 * The firmware window's sentence under the heading, while installing and once installed.
 * @param {{erases: boolean}} firmware - the install (`firmwareInstallOf`)
 * @param {boolean} installed - once installed
 * @returns {React.ReactElement} the sentence
 */
const firmwareText = (firmware, installed) => {
    if (firmware.erases) {
        return installed ? (
            <FormattedMessage
                defaultMessage="The board restarted with the new firmware. Its files were erased: upload your program again." // eslint-disable-line @stylistic/max-len
                description="Firmware install window once installed through the board's USB interface, which erased the board's files" // eslint-disable-line @stylistic/max-len
                id="gui.uploadProgress.firmware.text.installedErased"
            />
        ) : (
            <FormattedMessage
                defaultMessage="Keep the board plugged in. Installing erases every file on the board, your program included; the board restarts by itself when this is done." // eslint-disable-line @stylistic/max-len
                description="Firmware install window while the firmware is written through the board's USB interface, which erases the board's files" // eslint-disable-line @stylistic/max-len
                id="gui.uploadProgress.firmware.text.installingErases"
            />
        );
    }
    return installed ? (
        <FormattedMessage
            defaultMessage="The board restarted with the new firmware. The files saved on it are still there."
            description="Firmware install window once an ESP32 board's firmware is replaced: its filesystem is not written" // eslint-disable-line @stylistic/max-len
            id="gui.uploadProgress.firmware.text.installedKept"
        />
    ) : (
        <FormattedMessage
            defaultMessage="Keep the board plugged in. Only the firmware is replaced: the files saved on the board stay. The board restarts by itself when this is done." // eslint-disable-line @stylistic/max-len
            description="Firmware install window while an ESP32 board's firmware is written: its filesystem is not touched" // eslint-disable-line @stylistic/max-len
            id="gui.uploadProgress.firmware.text.installingKept"
        />
    );
};

const FIRMWARE_FAILED_TITLE = (
    <FormattedMessage
        defaultMessage="The install stopped"
        description="Heading of the firmware install window after a failed install"
        id="gui.uploadProgress.firmware.title.error"
    />
);

/**
 * "3.1 of 5.2 KB", or "300 of 700 bytes" for a file under 1 KB.
 * @param {number} written - bytes so far
 * @param {number} total - the file's size
 * @returns {string} the amount
 */
const amount = (written, total) => {
    if (total < 1024) return `${written} of ${total} bytes`;
    const kb = n => (n / 1024).toFixed(1);
    return `${kb(written)} of ${kb(total)} KB`;
};

/**
 * The bar and the line under it (decision 29).
 * @param {object} props - the bar's props
 * @param {string} [props.ariaLabel] - what the bar measures, for a screen reader
 * @param {React.ReactNode} [props.label] - the line under the bar, on the left
 * @param {boolean} [props.ok] - green: uploaded or installed
 * @param {number} props.percent - 0..100
 * @param {React.ReactNode} [props.right] - the line under the bar, on the right
 * @returns {React.ReactElement} the bar
 */
const UploadBar = ({ariaLabel = 'Uploading the program', label, ok, percent, right}) => (
    <div>
        <div
            aria-label={ariaLabel}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={percent}
            className={styles.progress}
            role="progressbar"
        >
            <div
                className={styles.progressFill}
                data-percent={percent}
                data-testid="upload-percent"
                style={{width: `${percent}%`, background: ok ? '#0B7A57' : null}}
            />
        </div>
        <div className={styles.progressRow}>
            <span>{label}</span>
            <strong>{right}</strong>
        </div>
    </div>
);
UploadBar.propTypes = {
    ariaLabel: PropTypes.string,
    label: PropTypes.node,
    ok: PropTypes.bool,
    percent: PropTypes.number.isRequired,
    right: PropTypes.node
};

const closeLabel = (countdown, autoCloseCount) => (
    <React.Fragment>
        <FormattedMessage
            defaultMessage="Close"
            description="Button in bottom to close after upload"
            id="gui.uploadProgress.close"
        />
        {countdown && autoCloseCount !== 0 ? ` (${autoCloseCount / 1000}s)` : null}
    </React.Fragment>
);

const VERDICTS = {
    uploading: {
        glyph: 'up',
        tone: 'plain',
        title: (
            <FormattedMessage
                defaultMessage="Uploading your program"
                description="Title of the upload dialog while the program is sent"
                id="gui.uploadProgress.title.uploading"
            />
        ),
        text: (
            <FormattedMessage
                defaultMessage="Keep the board plugged in. The program on the board now stays until the new one is written in full." // eslint-disable-line @stylistic/max-len
                description="Upload dialog: what happens while the program is sent"
                id="gui.uploadProgress.text.uploading"
            />
        )
    },
    success: {
        glyph: 'check',
        tone: 'ok',
        title: (
            <FormattedMessage
                defaultMessage="Program uploaded"
                description="Title of the upload dialog once the program is on the board"
                id="gui.uploadProgress.title.success"
            />
        ),
        text: (
            <FormattedMessage
                defaultMessage="It is running on the board now."
                description="Upload dialog: the program runs after the upload"
                id="gui.uploadProgress.text.success"
            />
        )
    },
    aborted: {
        glyph: 'info',
        tone: 'update',
        title: (
            <FormattedMessage
                defaultMessage="Upload stopped; the board restarted with its previous program."
                description="Title of the upload dialog after Stop upload"
                id="gui.uploadProgress.title.aborted"
            />
        ),
        text: null
    },
    error: {
        glyph: 'bang',
        tone: 'blocked',
        title: (
            <FormattedMessage
                defaultMessage="The upload stopped"
                description="Title of the upload dialog after a failed upload"
                id="gui.uploadProgress.title.error"
            />
        ),
        text: null
    }
};

/**
 * The firmware window's body: the upload window's frame, the install's words and stages.
 * @param {object} props - `firmware` (`firmwareInstallOf`), `phase`, `flashStage` (0-3, 4 once installed),
 * `flashPercent`, `cause` (`firmwareCause`, portLost), `causeValues` (a refusal's `{board, firmware}`), `log`,
 * `onCancel`, `onRetry`
 * @returns {React.ReactElement} the step
 */
const FirmwareStep = props => {
    const failed = props.phase === 'error' || props.phase === 'timeout';
    const installed = props.phase === 'success';
    let cause = null;
    if (failed) cause = props.phase === 'timeout' ? 'noAnswer' : (props.cause || 'other');
    if (cause && !FIRMWARE_CAUSE_TEXT[cause]) cause = 'other';
    // a refusal without its values (an older link) reads as the generic failure
    if (typeof FIRMWARE_CAUSE_TEXT[cause] === 'function' && !props.causeValues) cause = 'other';
    let causeText = cause ? FIRMWARE_CAUSE_TEXT[cause] : null;
    if (typeof causeText === 'function') causeText = causeText(props.causeValues);
    const stage = installed ? FLASH_STAGE_LABELS.length : Math.min(Math.max(0, props.flashStage || 0), 3);
    const percent = installed ? 100 : (props.flashPercent || 0);
    let footer = null;
    if (failed) {
        footer = (
            <React.Fragment>
                <ActionButton
                    left
                    testId="upload-close"
                    variant="secondary"
                    onClick={props.onCancel}
                >
                    {closeLabel(false)}
                </ActionButton>
                <ActionButton
                    testId="upload-retry"
                    variant="primary"
                    onClick={props.onRetry}
                >
                    <FormattedMessage
                        defaultMessage="Install again"
                        description="Button of the firmware install window that starts the install again"
                        id="gui.uploadProgress.firmware.retry"
                    />
                </ActionButton>
            </React.Fragment>
        );
    } else if (installed) {
        footer = (
            <ActionButton
                testId="upload-close"
                variant="primary"
                onClick={props.onCancel}
            >
                {closeLabel(false)}
            </ActionButton>
        );
    }
    let outcome = 'installing';
    if (failed) outcome = 'installFailed';
    else if (installed) outcome = 'installed';
    return (
        <BoardStep footer={footer}>
            <Verdict
                glyph={failed ? 'bang' : (installed ? 'check' : 'chip')}
                outcome={outcome}
                text={causeText || firmwareText(props.firmware, installed)}
                title={failed ? FIRMWARE_FAILED_TITLE : firmwareTitle(props.firmware, installed)}
                tone={failed ? 'blocked' : (installed ? 'ok' : 'plain')}
            />
            <FlashStages
                current={stage}
                failed={failed}
                testId="upload-stages"
            />
            {failed ? null : (
                <UploadBar
                    ariaLabel="Installing the firmware"
                    label={installed ? null : FLASH_STAGE_LABELS[stage]}
                    ok={installed}
                    percent={percent}
                    right={`${percent}%`}
                />
            )}
            <FoldOut
                defaultOpen={cause === 'other' || cause === 'notWritten'}
                label={(
                    <FormattedMessage
                        defaultMessage="Show the log"
                        description="Fold-out of the upload dialog that shows the upload's log"
                        id="gui.uploadProgress.showLog"
                    />
                )}
                testId="upload-log-toggle"
            >
                <pre
                    className={styles.flashLog}
                    data-testid="upload-log"
                >
                    <Ansi>{props.log}</Ansi>
                </pre>
            </FoldOut>
        </BoardStep>
    );
};
FirmwareStep.propTypes = {
    cause: PropTypes.string,
    causeValues: PropTypes.shape({board: PropTypes.string, firmware: PropTypes.string}),
    firmware: PropTypes.shape({erases: PropTypes.bool, kind: PropTypes.string, version: PropTypes.string})
        .isRequired,
    flashPercent: PropTypes.number,
    flashStage: PropTypes.number,
    log: PropTypes.string.isRequired,
    phase: PropTypes.oneOf(['uploading', 'success', 'error', 'timeout', 'aborted']).isRequired,
    onCancel: PropTypes.func.isRequired,
    onRetry: PropTypes.func.isRequired
};

/**
 * The upload dialog's body.
 * @param {object} props - `phase` uploading | success | error | timeout | aborted; `stage` (STAGES); `sending`
 * `{path, written, total}`; `result` `{bytes, seconds}`; `cause` (uploadCause); `log`; `warnings` (sentences the person
 * should see, a pack driver sent as Python because it did not compile); `abortEnabled`; `autoCloseCount`;
 * `onAbort`, `onCancel`, `onRetry`
 * @returns {React.ReactElement} the step
 */
const UploadStep = props => {
    if (props.firmware) return <FirmwareStep {...props} />;
    const failed = props.phase === 'error' || props.phase === 'timeout';
    const success = props.phase === 'success';
    const verdict = VERDICTS[failed ? 'error' : props.phase] || VERDICTS.uploading;
    const cause = failed ? (props.phase === 'timeout' ? 'noAnswer' : (props.cause || 'other')) : null;
    const stageIndex = Math.max(0, STAGES.indexOf(props.stage));
    const sending = props.sending;

    let bar;
    if (success) {
        bar = (
            <UploadBar
                ok
                label={props.result ? `${props.result.bytes} bytes in ${props.result.seconds.toFixed(1)} s` : null}
                percent={100}
                right="100%"
            />
        );
    } else if (sending && stageIndex === 1) {
        const percent = sending.total ? Math.round((100 * sending.written) / sending.total) : 0;
        bar = (
            <UploadBar
                label={`Send: ${sending.path.replace(/^\//, '')}, ${amount(sending.written, sending.total)}`}
                percent={percent}
                right={`${percent}%`}
            />
        );
    } else {
        bar = (
            <UploadBar
                label={STAGE_LABELS[stageIndex]}
                percent={stageIndex > 1 ? 100 : 0}
                right={stageIndex > 1 ? '100%' : '0%'}
            />
        );
    }

    let footer = null;
    if (props.phase === 'uploading') {
        footer = props.abortEnabled && stageIndex === 1 ? (
            <ActionButton
                testId="upload-stop"
                variant="secondary"
                onClick={props.onAbort}
            >
                <FormattedMessage
                    defaultMessage="Stop upload"
                    description="Button of the upload dialog that stops the transfer"
                    id="gui.uploadProgress.stop"
                />
            </ActionButton>
        ) : null;
    } else if (failed) {
        footer = (
            <React.Fragment>
                <ActionButton
                    left
                    testId="upload-close"
                    variant="secondary"
                    onClick={props.onCancel}
                >
                    {closeLabel(false)}
                </ActionButton>
                <ActionButton
                    testId="upload-retry"
                    variant="primary"
                    onClick={props.onRetry}
                >
                    <FormattedMessage
                        defaultMessage="Upload again"
                        description="Button of the upload dialog that starts the upload again"
                        id="gui.uploadProgress.retry"
                    />
                </ActionButton>
            </React.Fragment>
        );
    } else {
        footer = (
            <ActionButton
                testId="upload-close"
                variant="primary"
                onClick={props.onCancel}
            >
                {closeLabel(true, props.autoCloseCount)}
            </ActionButton>
        );
    }

    return (
        <BoardStep footer={footer}>
            <Verdict
                glyph={verdict.glyph}
                outcome={failed ? 'uploadFailed' : props.phase}
                text={cause ? CAUSE_TEXT[cause] : verdict.text}
                title={verdict.title}
                tone={verdict.tone}
            />
            <FlashStages
                current={success ? STAGES.length : stageIndex}
                failed={failed}
                labels={STAGE_LABELS}
                testId="upload-stages"
            />
            {failed ? null : bar}
            {props.warnings && props.warnings.length ? (
                <div
                    className={`${styles.boardStepDetail} ${styles.boardStepWarning}`}
                    data-testid="upload-warnings"
                    role="status"
                >
                    {props.warnings.map(warning => <div key={warning}>{`⚠ ${warning}`}</div>)}
                </div>
            ) : null}
            <FoldOut
                defaultOpen={cause === 'other' || cause === 'driver'}
                label={(
                    <FormattedMessage
                        defaultMessage="Show the log"
                        description="Fold-out of the upload dialog that shows the upload's log"
                        id="gui.uploadProgress.showLog"
                    />
                )}
                testId="upload-log-toggle"
            >
                <pre
                    className={styles.flashLog}
                    data-testid="upload-log"
                >
                    <Ansi>{props.log}</Ansi>
                </pre>
            </FoldOut>
        </BoardStep>
    );
};

UploadStep.propTypes = {
    abortEnabled: PropTypes.bool,
    autoCloseCount: PropTypes.number,
    cause: PropTypes.oneOf([
        'check', 'firmware', 'driver', 'noAnswer', 'portLost', 'full', 'other', 'notWritten', 'partial', 'wrongChip',
        'flashTooSmall'
    ]),
    causeValues: PropTypes.shape({board: PropTypes.string, firmware: PropTypes.string}),
    log: PropTypes.string.isRequired,
    phase: PropTypes.oneOf(['uploading', 'success', 'error', 'timeout', 'aborted']).isRequired,
    result: PropTypes.shape({bytes: PropTypes.number, seconds: PropTypes.number}),
    sending: PropTypes.shape({path: PropTypes.string, written: PropTypes.number, total: PropTypes.number}),
    stage: PropTypes.oneOf(STAGES),
    warnings: PropTypes.arrayOf(PropTypes.string),
    onAbort: PropTypes.func.isRequired,
    onCancel: PropTypes.func.isRequired,
    onRetry: PropTypes.func.isRequired,
    // OpenBlock / SpotPear: a firmware install instead of a program upload (FirmwareStep)
    firmware: PropTypes.shape({erases: PropTypes.bool, kind: PropTypes.string, version: PropTypes.string}),
    flashPercent: PropTypes.number,
    flashStage: PropTypes.number
};

export {
    UploadStep as default,
    STAGES,
    firmwareCause,
    uploadCause
};
