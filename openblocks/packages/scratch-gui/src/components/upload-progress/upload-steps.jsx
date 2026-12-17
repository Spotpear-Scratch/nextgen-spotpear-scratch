/**
 * OpenBlock / SpotPear: the program upload dialog in the board-step frame (docs/design-connect-flow.md decisions
 * 27-34; mock-up docs/private/mockups/mock-upload.png, approved at the bench on 2026-12-14): the verdict, four
 * named stages, one bar, the log folded away.
 */
import React from 'react';
import PropTypes from 'prop-types';
import {FormattedMessage} from 'react-intl';
import Ansi from 'ansi-to-react';

import {
    ActionButton,
    BoardStep,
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
 * @returns {string} check | noAnswer | portLost | full | other
 */
const uploadCause = error => {
    const message = (error && error.message) || '';
    if (error && error.kind === 'check') return 'check';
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
    other: (
        <FormattedMessage
            defaultMessage="Something went wrong. The log below says what the board answered."
            description="Upload dialog: an upload failure with no known cause"
            id="gui.uploadProgress.cause.other"
        />
    )
};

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
 * @param {object} props - `percent`, `label`, `right`, `ok` (green when uploaded)
 * @returns {React.ReactElement} the bar
 */
const UploadBar = ({label, ok, percent, right}) => (
    <div>
        <div
            aria-label="Uploading the program"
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
 * The upload dialog's body.
 * @param {object} props - `phase` uploading | success | error | timeout | aborted; `stage` (STAGES); `sending`
 * `{path, written, total}`; `result` `{bytes, seconds}`; `cause` (uploadCause); `log`; `warnings` (sentences the person
 * should see, a pack driver sent as Python because it did not compile); `abortEnabled`; `autoCloseCount`;
 * `onAbort`, `onCancel`, `onRetry`
 * @returns {React.ReactElement} the step
 */
const UploadStep = props => {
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
                defaultOpen={cause === 'other'}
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
    cause: PropTypes.oneOf(['check', 'noAnswer', 'portLost', 'full', 'other']),
    log: PropTypes.string.isRequired,
    phase: PropTypes.oneOf(['uploading', 'success', 'error', 'timeout', 'aborted']).isRequired,
    result: PropTypes.shape({bytes: PropTypes.number, seconds: PropTypes.number}),
    sending: PropTypes.shape({path: PropTypes.string, written: PropTypes.number, total: PropTypes.number}),
    stage: PropTypes.oneOf(STAGES),
    warnings: PropTypes.arrayOf(PropTypes.string),
    onAbort: PropTypes.func.isRequired,
    onCancel: PropTypes.func.isRequired,
    onRetry: PropTypes.func.isRequired
};

export {
    UploadStep as default,
    STAGES,
    uploadCause
};
