import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback} from 'react';
import {defineMessages, FormattedMessage, injectIntl} from 'react-intl';
import intlShape from '../../lib/intlShape.js';

import styles from '../device-library/add-board-modal.css';

const messages = defineMessages({
    title: {
        id: 'gui.packLibrary.addPack.title',
        defaultMessage: 'Add block packs from a URL',
        description: 'Title of the dialog that adds a pack or an index of packs from a URL'
    },
    help: {
        id: 'gui.packLibrary.addPack.help',
        defaultMessage: 'Paste the address of a pack.json, or of an index that lists packs: every pack is checked, ' +
            'remembered in this browser and added to the palette.',
        description: 'Explanation shown in the add-pack dialog'
    },
    placeholder: {
        id: 'gui.packLibrary.addPack.placeholder',
        defaultMessage: 'https://example.com/packs/index.json',
        description: 'Placeholder of the pack URL field'
    },
    add: {
        id: 'gui.packLibrary.addPack.add',
        defaultMessage: 'Add packs',
        description: 'Button that fetches and adds the packs'
    },
    adding: {
        id: 'gui.packLibrary.addPack.adding',
        defaultMessage: 'Checking the packs...',
        description: 'Button label while the packs are being fetched'
    },
    cancel: {
        id: 'gui.packLibrary.addPack.cancel',
        defaultMessage: 'Cancel',
        description: 'Button that closes the add-pack dialog'
    }
});

/*
 * Small dialog over the pack library: a URL field, an Add button and the error text of the last attempt
 * (same layout as the add-board dialog, whose styles it shares).
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the dialog.
 */
const AddPackModal = props => {
    const {busy, error, intl, onChangeUrl, onRequestClose, onSubmit, url} = props;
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
                aria-labelledby="addPackTitle"
                className={styles.dialog}
                role="dialog"
                onClick={stopPropagation}
                onSubmit={handleSubmit}
            >
                <div
                    className={styles.title}
                    id="addPackTitle"
                >
                    {intl.formatMessage(messages.title)}
                </div>
                <p className={styles.help}>{intl.formatMessage(messages.help)}</p>
                <input
                    autoFocus
                    className={styles.urlInput}
                    disabled={busy}
                    id="addPackUrl"
                    placeholder={intl.formatMessage(messages.placeholder)}
                    type="url"
                    value={url}
                    onChange={handleChange}
                />
                {error ? (
                    <pre
                        className={styles.error}
                        id="addPackError"
                        role="alert"
                    >
                        {error}
                    </pre>
                ) : null}
                <div className={styles.buttons}>
                    <button
                        className={classNames(styles.button, styles.cancelButton)}
                        disabled={busy}
                        id="addPackCancel"
                        type="button"
                        onClick={onRequestClose}
                    >
                        <FormattedMessage {...messages.cancel} />
                    </button>
                    <button
                        className={classNames(styles.button, styles.okButton)}
                        disabled={busy || !url.trim()}
                        id="addPackSubmit"
                        type="submit"
                    >
                        {busy ? intl.formatMessage(messages.adding) : intl.formatMessage(messages.add)}
                    </button>
                </div>
            </form>
        </div>
    );
};

AddPackModal.propTypes = {
    busy: PropTypes.bool,
    error: PropTypes.string,
    intl: intlShape.isRequired,
    onChangeUrl: PropTypes.func.isRequired,
    onRequestClose: PropTypes.func.isRequired,
    onSubmit: PropTypes.func.isRequired,
    url: PropTypes.string.isRequired
};

AddPackModal.defaultProps = {
    busy: false,
    error: null
};

export default injectIntl(AddPackModal);
