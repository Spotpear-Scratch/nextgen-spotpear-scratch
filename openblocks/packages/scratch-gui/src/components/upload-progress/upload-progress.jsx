import React from 'react';
import PropTypes from 'prop-types';
import keyMirror from 'keymirror';

import Modal from '../../containers/modal.jsx';
import UploadStep from './upload-steps.jsx'; // OpenBlock / SpotPear

import styles from './upload-progress.css';

const PHASES = keyMirror({
    uploading: null,
    success: null,
    error: null,
    timeout: null,
    aborted: null
});

const UploadProgressComponent = props => (
    <Modal
        className={styles.modalContent}
        contentLabel={props.name}
        headerClassName={styles.header}
        headerImage={props.connectionSmallIconURL}
        id="uploadProgress"
        onHelp={props.onHelp}
        // While uploading the modal cannot be dismissed; afterwards the header
        // close button and the overlay close it like any other modal.
        onRequestClose={props.phase === PHASES.uploading ? props.onStopAutoClose : props.onCancel}
    >
        {/* OpenBlock / SpotPear: the board-step frame with stages and one bar (docs/design-connect-flow.md 27-34) */}
        <div
            data-mode={props.firmware ? 'firmware' : 'program'}
            data-testid="upload-progress"
            onClick={props.onStopAutoClose}
        >
            <UploadStep
                abortEnabled={props.abortEnabled}
                autoCloseCount={props.autoCloseCount}
                cause={props.cause}
                causeValues={props.causeValues}
                log={props.text}
                phase={props.phase}
                result={props.result}
                sending={props.sending}
                stage={props.stage}
                warnings={props.warnings}
                onAbort={props.onAbort}
                onCancel={props.onCancel}
                onRetry={props.onRetry}
                firmware={props.firmware}
                flashPercent={props.flashPercent}
                flashStage={props.flashStage}
            />
        </div>
    </Modal>
);

UploadProgressComponent.propTypes = {
    connectionSmallIconURL: PropTypes.string,
    name: PropTypes.node,
    abortEnabled: PropTypes.bool.isRequired,
    autoCloseCount: PropTypes.number.isRequired,
    onAbort: PropTypes.func.isRequired,
    onCancel: PropTypes.func.isRequired,
    onHelp: PropTypes.func,
    onStopAutoClose: PropTypes.func.isRequired,
    text: PropTypes.string.isRequired,
    phase: PropTypes.oneOf(Object.keys(PHASES)).isRequired,
    scrollableRef: PropTypes.shape({current: PropTypes.instanceOf(Object)}),
    // OpenBlock / SpotPear: the stages and the bar
    cause: PropTypes.string,
    causeValues: PropTypes.shape({board: PropTypes.string, firmware: PropTypes.string}),
    result: PropTypes.shape({bytes: PropTypes.number, seconds: PropTypes.number}),
    sending: PropTypes.shape({path: PropTypes.string, written: PropTypes.number, total: PropTypes.number}),
    stage: PropTypes.string,
    warnings: PropTypes.arrayOf(PropTypes.string),
    onRetry: PropTypes.func.isRequired,
    // OpenBlock / SpotPear: a firmware install, its stage and percentage from the flasher's log
    firmware: PropTypes.shape({erases: PropTypes.bool, kind: PropTypes.string, version: PropTypes.string}),
    flashPercent: PropTypes.number,
    flashStage: PropTypes.number
};

export {
    UploadProgressComponent as default,
    PHASES
};
