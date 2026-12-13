import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback} from 'react';
import {defineMessages, FormattedMessage, injectIntl} from 'react-intl';
import intlShape from '../../lib/intlShape.js';

import styles from './add-board-modal.css';

const messages = defineMessages({
    title: {
        id: 'gui.deviceLibrary.addBoard.title',
        defaultMessage: 'Add a board from a URL',
        description: 'Title of the dialog that adds a board from a manifest URL'
    },
    help: {
        id: 'gui.deviceLibrary.addBoard.help',
        defaultMessage: 'Paste the address of a manifest.json. The board is checked, saved in this browser and listed.',
        description: 'Explanation shown in the add-board dialog'
    },
    placeholder: {
        id: 'gui.deviceLibrary.addBoard.placeholder',
        defaultMessage: 'https://example.com/boards/my-board/manifest.json',
        description: 'Placeholder of the manifest URL field'
    },
    scan: {
        id: 'gui.deviceLibrary.addBoard.scan',
        defaultMessage: 'Scan a QR code',
        description: 'Button that opens the camera to read a QR code holding the manifest URL'
    },
    stopScan: {
        id: 'gui.deviceLibrary.addBoard.stopScan',
        defaultMessage: 'Stop scanning',
        description: 'Button that closes the camera again'
    },
    add: {
        id: 'gui.deviceLibrary.addBoard.add',
        defaultMessage: 'Add board',
        description: 'Button that fetches and adds the board'
    },
    adding: {
        id: 'gui.deviceLibrary.addBoard.adding',
        defaultMessage: 'Checking the board...',
        description: 'Button label while the board is being fetched'
    },
    cancel: {
        id: 'gui.deviceLibrary.addBoard.cancel',
        defaultMessage: 'Cancel',
        description: 'Button that closes the add-board dialog'
    }
});

/*
 * Small dialog over the device library: a manifest URL field, an Add button and the error text of the last
 * attempt. Presentational; the container fetches, validates, stores and registers the board.
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the dialog.
 */
const AddBoardModal = props => {
    const {busy, error, intl, note, onChangeUrl, onRequestClose, onScanQr, onSubmit, scanning, url, videoRef} = props;
    const handleSubmit = useCallback(e => {
        e.preventDefault();
        if (!busy) onSubmit();
    }, [busy, onSubmit]);
    const stopPropagation = useCallback(e => e.stopPropagation(), []);
    const handleChange = useCallback(e => onChangeUrl(e.target.value), [onChangeUrl]);
    return (
        <div
            className={styles.backdrop}
            onClick={onRequestClose}
        >
            <form
                aria-labelledby="addBoardTitle"
                className={styles.dialog}
                role="dialog"
                onClick={stopPropagation}
                onSubmit={handleSubmit}
            >
                <div
                    className={styles.title}
                    id="addBoardTitle"
                >
                    {intl.formatMessage(messages.title)}
                </div>
                <p className={styles.help}>{intl.formatMessage(messages.help)}</p>
                <input
                    autoFocus
                    className={styles.urlInput}
                    disabled={busy}
                    id="addBoardUrl"
                    placeholder={intl.formatMessage(messages.placeholder)}
                    type="url"
                    value={url}
                    onChange={handleChange}
                />
                <div className={styles.scanRow}>
                    <button
                        className={classNames(styles.button, styles.cancelButton)}
                        disabled={busy}
                        id="addBoardScan"
                        type="button"
                        onClick={onScanQr}
                    >
                        {scanning ? intl.formatMessage(messages.stopScan) : intl.formatMessage(messages.scan)}
                    </button>
                    {note ? <span className={styles.note}>{note}</span> : null}
                </div>
                <video
                    autoPlay
                    className={styles.video}
                    hidden={!scanning}
                    id="addBoardVideo"
                    muted
                    playsInline
                    ref={videoRef}
                />
                {error ? (
                    <pre
                        className={styles.error}
                        id="addBoardError"
                        role="alert"
                    >
                        {error}
                    </pre>
                ) : null}
                <div className={styles.buttons}>
                    <button
                        className={classNames(styles.button, styles.cancelButton)}
                        disabled={busy}
                        id="addBoardCancel"
                        type="button"
                        onClick={onRequestClose}
                    >
                        <FormattedMessage {...messages.cancel} />
                    </button>
                    <button
                        className={classNames(styles.button, styles.okButton)}
                        disabled={busy || !url.trim()}
                        id="addBoardSubmit"
                        type="submit"
                    >
                        {busy ? intl.formatMessage(messages.adding) : intl.formatMessage(messages.add)}
                    </button>
                </div>
            </form>
        </div>
    );
};

AddBoardModal.propTypes = {
    busy: PropTypes.bool,
    error: PropTypes.string,
    intl: intlShape.isRequired,
    onChangeUrl: PropTypes.func.isRequired,
    onRequestClose: PropTypes.func.isRequired,
    onSubmit: PropTypes.func.isRequired,
    note: PropTypes.string,
    onScanQr: PropTypes.func,
    scanning: PropTypes.bool,
    videoRef: PropTypes.func,
    url: PropTypes.string.isRequired
};

AddBoardModal.defaultProps = {
    busy: false,
    error: null
};

export default injectIntl(AddBoardModal);
export {messages as addBoardMessages};
