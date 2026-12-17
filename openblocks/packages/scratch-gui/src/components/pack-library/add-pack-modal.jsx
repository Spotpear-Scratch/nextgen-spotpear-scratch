import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback} from 'react';
import {defineMessages, FormattedMessage, injectIntl} from 'react-intl';
import intlShape from '../../lib/intlShape.js';

import styles from '../device-library/add-board-modal.css';
import MakeCodeReport from './makecode-report.jsx';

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
    helpMakeCode: {
        id: 'gui.packLibrary.addPack.helpMakeCode',
        defaultMessage: 'Or paste the GitHub address of a Microsoft MakeCode extension for the micro:bit ' +
            '(https://github.com/owner/repository): it is translated here, in the browser, into a draft pack ' +
            'that you can look over before adding it.',
        description: 'Second paragraph of the add-pack dialog: MakeCode extensions can be imported from GitHub'
    },
    importing: {
        id: 'gui.packLibrary.addPack.importing',
        defaultMessage: 'Importing the extension...',
        description: 'Button label while a MakeCode extension is fetched from GitHub and translated'
    },
    import: {
        id: 'gui.packLibrary.addPack.import',
        defaultMessage: 'Import from MakeCode',
        description: 'Button that fetches a MakeCode extension from GitHub and translates it into a draft pack'
    },
    downloadingCompiler: {
        id: 'gui.packLibrary.addPack.downloadingCompiler',
        defaultMessage: 'Downloading the C++ compiler (once): {received} of {total} MB',
        description: 'Progress while the C++ compiler for MakeCode extensions downloads; sizes in megabytes'
    },
    buildingNative: {
        id: 'gui.packLibrary.addPack.buildingNative',
        defaultMessage: 'Building the C++ ({index} of {count}): {module}',
        description: 'Progress while the C++ of a MakeCode extension is built into native modules'
    },
    addDraft: {
        id: 'gui.packLibrary.addPack.addDraft',
        defaultMessage: 'Add as draft',
        description: 'Button under a MakeCode import report that adds the imported, unchecked pack'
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
 * (same layout as the add-board dialog, whose styles it shares). For a MakeCode extension on GitHub the button
 * imports it first, then shows the import report and adds the draft.
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the dialog.
 */
/**
 * The C++ build's progress as one line.
 * @param {object} progress - `{stage: 'download', received, total}` or `{stage: 'build', module, index, count}`
 * @param {object} intl - react-intl
 * @returns {string} the line
 */
const progressText = (progress, intl) => {
    const mb = bytes => (bytes / 1e6).toFixed(1);
    if (progress.stage === 'build') {
        return intl.formatMessage(messages.buildingNative,
            {index: progress.index + 1, count: progress.count, module: progress.module});
    }
    return intl.formatMessage(messages.downloadingCompiler,
        {received: mb(progress.received), total: progress.total ? mb(progress.total) : '?'});
};

const AddPackModal = props => {
    const {busy, error, importProgress, importResult, intl, makecode, onAddDraft, onChangeUrl, onRequestClose,
        onSubmit, url} = props;
    const handleSubmit = useCallback(e => {
        e.preventDefault();
        if (busy) return;
        if (importResult) onAddDraft();
        else onSubmit();
    }, [busy, importResult, onAddDraft, onSubmit]);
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
                <p className={styles.help}>{intl.formatMessage(messages.helpMakeCode)}</p>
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
                {busy && importProgress ? (
                    <p
                        className={styles.help}
                        id="addPackProgress"
                        role="status"
                    >
                        {progressText(importProgress, intl)}
                    </p>
                ) : null}
                {importResult ? (
                    <MakeCodeReport
                        dependencies={importResult.dependencies}
                        native={importResult.native}
                        rateLimit={importResult.rateLimit}
                        report={importResult.report}
                        requests={importResult.requests}
                    />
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
                        {importResult ? intl.formatMessage(messages.addDraft) : (busy ?
                            intl.formatMessage(makecode ? messages.importing : messages.adding) :
                            intl.formatMessage(makecode ? messages.import : messages.add))}
                    </button>
                </div>
            </form>
        </div>
    );
};

AddPackModal.propTypes = {
    busy: PropTypes.bool,
    error: PropTypes.string,
    /** The C++ build of a MakeCode import while it runs. */
    importProgress: PropTypes.shape({
        count: PropTypes.number,
        index: PropTypes.number,
        module: PropTypes.string,
        received: PropTypes.number,
        stage: PropTypes.string,
        total: PropTypes.number
    }),
    /** The report of a MakeCode import waiting to be added as a draft, with the GitHub requests it made. */
    importResult: PropTypes.shape({
        dependencies: MakeCodeReport.propTypes.dependencies,
        native: MakeCodeReport.propTypes.native,
        rateLimit: PropTypes.shape({limit: PropTypes.number, remaining: PropTypes.number}),
        report: MakeCodeReport.propTypes.report,
        requests: PropTypes.number
    }),
    intl: intlShape.isRequired,
    /** The URL is a GitHub repository: the button imports a MakeCode extension. */
    makecode: PropTypes.bool,
    onAddDraft: PropTypes.func,
    onChangeUrl: PropTypes.func.isRequired,
    onRequestClose: PropTypes.func.isRequired,
    onSubmit: PropTypes.func.isRequired,
    url: PropTypes.string.isRequired
};

AddPackModal.defaultProps = {
    busy: false,
    error: null,
    importProgress: null,
    importResult: null,
    makecode: false,
    onAddDraft: null
};

export default injectIntl(AddPackModal);
