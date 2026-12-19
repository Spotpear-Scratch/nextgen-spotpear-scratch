/**
 * OpenBlock / SpotPear: the window of a MakeCode import started from the parts library ("Import this extension").
 * The import starts as the window opens; the window says where the extension comes from (the repository as a link,
 * the commit the parts listing checked, the licence) and how far the import has got, in the upload window's frame
 * (docs/design-connect-flow.md, "The program upload dialog"): the verdict, four named stages (Fetch, Translate,
 * C++, Add), one bar and, once done, the import report folded away. An error is shown in place, under the stage
 * that failed; Cancel stops the import.
 *
 * The progress comes from `importMakeCodeExtension` (lib/packs/makecode-import.js): the importer's
 * (`@spotpear/makecode-import`: the files fetched from GitHub, each repository's translation), then the C++ build's
 * (native-modules.js: the compiler's download, each module built); the pack library adds `{stage: 'add'}`.
 */
import PropTypes from 'prop-types';
import React from 'react';
import {defineMessages, FormattedMessage, useIntl} from 'react-intl';

import {ActionButton, BoardStep, FlashStages, FoldOut, Verdict} from '../connection-modal/board-steps.jsx';
import boardStyles from '../connection-modal/connection-modal.css';
import MakeCodeReport from './makecode-report.jsx';
import styles from './makecode-import-window.css';

const messages = defineMessages({
    title: {
        id: 'gui.packLibrary.import.title',
        defaultMessage: 'Import a MakeCode extension',
        description: 'Title of the window that imports a MakeCode extension chosen in the parts library'
    },
    importing: {
        id: 'gui.packLibrary.import.importing',
        defaultMessage: 'Importing {name}',
        description: 'Heading of the import window while a MakeCode extension is imported; name of the part'
    },
    importingText: {
        id: 'gui.packLibrary.import.importingText',
        defaultMessage: 'The extension is fetched from GitHub and translated here, in your browser. Its blocks ' +
            'are added to the palette when it is done.',
        description: 'Import window: what happens while a MakeCode extension is imported'
    },
    added: {
        id: 'gui.packLibrary.import.added',
        defaultMessage: '{name} added as a draft',
        description: 'Heading of the import window once the blocks of a MakeCode extension are in the palette'
    },
    addedText: {
        id: 'gui.packLibrary.import.addedText',
        defaultMessage: 'Its blocks are in the palette now. Nobody has checked them yet: try them before you ' +
            'rely on them.',
        description: 'Import window once done: the imported blocks are a draft nobody has checked'
    },
    failed: {
        id: 'gui.packLibrary.import.failed',
        defaultMessage: 'The import stopped',
        description: 'Heading of the import window after a failed MakeCode import'
    },
    failedText: {
        id: 'gui.packLibrary.import.failedText',
        defaultMessage: 'Nothing was added. This is what went wrong:',
        description: 'Import window after a failed import, before the reason'
    },
    from: {
        id: 'gui.packLibrary.import.from',
        defaultMessage: 'From',
        description: 'Label in the import window, before the GitHub repository the extension comes from'
    },
    version: {
        id: 'gui.packLibrary.import.version',
        defaultMessage: 'Version',
        description: 'Label in the import window, before the commit and version imported'
    },
    licence: {
        id: 'gui.packLibrary.import.licence',
        defaultMessage: 'Licence',
        description: 'Label in the import window, before the licence of the extension'
    },
    commit: {
        id: 'gui.packLibrary.import.commit',
        defaultMessage: 'commit {commit}, the one the parts list checked',
        description: 'Import window: the extension is imported at the commit the parts listing was made from'
    },
    latest: {
        id: 'gui.packLibrary.import.latest',
        defaultMessage: 'the latest on its default branch',
        description: 'Import window: the extension is imported as it is now on GitHub'
    },
    licenceUnstated: {
        id: 'gui.packLibrary.import.licenceUnstated',
        defaultMessage: 'not stated by its authors',
        description: 'Import window: the repository does not say under which licence it is published'
    },
    licenceUnknown: {
        id: 'gui.packLibrary.import.licenceUnknown',
        defaultMessage: 'not known',
        description: 'Import window: the licence of the extension is not known'
    },
    stageFetch: {
        id: 'gui.packLibrary.import.stage.fetch',
        defaultMessage: 'Fetch',
        description: 'Import stage: the files of the extension are fetched from GitHub'
    },
    stageTranslate: {
        id: 'gui.packLibrary.import.stage.translate',
        defaultMessage: 'Translate',
        description: 'Import stage: the extension\'s TypeScript is translated into MicroPython blocks'
    },
    stageBuild: {
        id: 'gui.packLibrary.import.stage.build',
        defaultMessage: 'C++',
        description: 'Import stage: the extension\'s C++ is built, when it has any'
    },
    stageAdd: {
        id: 'gui.packLibrary.import.stage.add',
        defaultMessage: 'Add',
        description: 'Import stage: the blocks are checked and added to the palette'
    },
    connecting: {
        id: 'gui.packLibrary.import.connecting',
        defaultMessage: 'Asking GitHub for {repo}…',
        description: 'Import progress before the first file of a repository arrives'
    },
    fetching: {
        id: 'gui.packLibrary.import.fetching',
        defaultMessage: 'Fetching {repo}: {done} of {total} files',
        description: 'Import progress: files of the extension fetched from GitHub'
    },
    fetchingDependency: {
        id: 'gui.packLibrary.import.fetchingDependency',
        defaultMessage: 'Fetching {repo}, which it needs: {done} of {total} files',
        description: 'Import progress: files of an extension the imported one depends on'
    },
    translating: {
        id: 'gui.packLibrary.import.translating',
        defaultMessage: 'Translating {repo} into MicroPython',
        description: 'Import progress: the extension\'s TypeScript is translated'
    },
    translatingDependency: {
        id: 'gui.packLibrary.import.translatingDependency',
        defaultMessage: 'Translating {repo}, which it needs',
        description: 'Import progress: an extension the imported one depends on is translated'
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
    adding: {
        id: 'gui.packLibrary.import.adding',
        defaultMessage: 'Adding the blocks to the palette',
        description: 'Import progress: the checked blocks are added'
    },
    blocksAdded: {
        id: 'gui.packLibrary.import.blocksAdded',
        defaultMessage: '{count, plural, one {# block} other {# blocks}} added',
        description: 'Under the full bar of the import window once done'
    },
    showReport: {
        id: 'gui.packLibrary.import.showReport',
        defaultMessage: 'Show the report',
        description: 'Fold-out of the import window with what was translated and what was left out'
    },
    cancel: {
        id: 'gui.packLibrary.import.cancel',
        defaultMessage: 'Cancel',
        description: 'Button of the import window that stops the import'
    },
    close: {
        id: 'gui.packLibrary.import.close',
        defaultMessage: 'Close',
        description: 'Button of the import window that closes it'
    },
    retry: {
        id: 'gui.packLibrary.import.retry',
        defaultMessage: 'Try again',
        description: 'Button of the import window that starts a failed import again'
    },
    barLabel: {
        id: 'gui.packLibrary.import.barLabel',
        defaultMessage: 'How far the import has got',
        description: 'Accessibility label of the progress bar of the import window'
    }
});

/** The stages in order; `importStageOf` places a progress report in one. */
const IMPORT_STAGES = ['fetch', 'translate', 'build', 'add'];
const STAGE_MESSAGES = [messages.stageFetch, messages.stageTranslate, messages.stageBuild, messages.stageAdd];

/**
 * The stage a progress report belongs to. Fetching and translating the extensions it depends on is part of Fetch:
 * Translate is the extension's own translation.
 * @param {object} progress - a report of `importMakeCodeExtension`'s `onProgress`, or `{stage: 'add'}`
 * @returns {number} the index in IMPORT_STAGES
 */
const importStageOf = progress => {
    switch (progress.stage) {
    case 'translate': return progress.dependency ? 0 : 1;
    case 'download':
    case 'build': return 2;
    case 'add': return 3;
    default: return 0;
    }
};

/**
 * A progress report as one line.
 * @param {object} progress - a report of `importMakeCodeExtension`'s `onProgress`, or `{stage: 'add'}`
 * @param {object} intl - react-intl
 * @returns {string} the line
 */
const importProgressText = (progress, intl) => {
    const mb = bytes => (bytes / 1e6).toFixed(1);
    switch (progress.stage) {
    case 'fetch':
        if (!progress.total) return intl.formatMessage(messages.connecting, {repo: progress.repo});
        return intl.formatMessage(progress.dependency ? messages.fetchingDependency : messages.fetching,
            {repo: progress.repo, done: progress.done, total: progress.total});
    case 'translate':
        return intl.formatMessage(progress.dependency ? messages.translatingDependency : messages.translating,
            {repo: progress.repo});
    case 'build':
        return intl.formatMessage(messages.buildingNative,
            {index: progress.index + 1, count: progress.count, module: progress.module});
    case 'add':
        return intl.formatMessage(messages.adding);
    default:
        return intl.formatMessage(messages.downloadingCompiler,
            {received: mb(progress.received || 0), total: progress.total ? mb(progress.total) : '?'});
    }
};

/**
 * How full the bar is for a progress report.
 * @param {object} progress - a report
 * @returns {?number} 0..100, null for a stage without a measure
 */
const percentOf = progress => {
    const share = (part, whole) => (whole ? Math.min(100, Math.round((100 * part) / whole)) : 0);
    switch (progress.stage) {
    case 'fetch': return share(progress.done, progress.total);
    case 'download': return share(progress.received, progress.total);
    case 'build': return share(progress.index, progress.count);
    default: return null;
    }
};

/**
 * The bar and the line under it, as the upload window draws them; without a percentage a short fill sweeps.
 * @param {object} props - `label`, `percent` (null: no measure), `ok` (green: done)
 * @returns {React.ReactElement} the bar
 */
const ImportBar = ({label, ok, percent}) => {
    const intl = useIntl();
    const measured = typeof percent === 'number';
    return (
        <div data-testid="makecode-import-bar">
            <div
                aria-label={intl.formatMessage(messages.barLabel)}
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={measured ? percent : null}
                className={boardStyles.progress}
                role="progressbar"
            >
                <div
                    className={measured ? boardStyles.progressFill :
                        `${boardStyles.progressFill} ${styles.indeterminate}`}
                    data-percent={measured ? percent : null}
                    style={{width: `${measured ? percent : 30}%`, background: ok ? '#0B7A57' : null}}
                />
            </div>
            <div className={boardStyles.progressRow}>
                <span data-testid="makecode-import-progress">{label}</span>
                <strong>{measured ? `${percent}%` : null}</strong>
            </div>
        </div>
    );
};
ImportBar.propTypes = {
    label: PropTypes.node,
    ok: PropTypes.bool,
    percent: PropTypes.number
};

/**
 * Where the extension comes from: the repository (a link), the commit (a link to its files) and, once pxt.json
 * is read, its name and version; the licence the parts listing gives.
 * @param {object} props - `request` (`makecodeImport` of parts-search.js), `extension` (`{name, version}` or null)
 * @returns {React.ReactElement} the panel
 */
const SourcePanel = ({extension, request}) => {
    const intl = useIntl();
    const home = `https://github.com/${request.repo}`;
    const link = (href, text) => (
        <a
            href={href}
            rel="noopener noreferrer"
            target="_blank"
        >
            {text}
        </a>
    );
    let licence = request.licence;
    if (!licence) licence = intl.formatMessage(messages.licenceUnknown);
    else if (licence === 'unstated') licence = intl.formatMessage(messages.licenceUnstated);
    const named = extension && extension.name ?
        `${extension.name}${extension.version ? ` ${extension.version}` : ''}` : null;
    return (
        <dl
            className={styles.source}
            data-testid="makecode-import-source"
        >
            <dt>{intl.formatMessage(messages.from)}</dt>
            <dd data-source-field="repo">
                {'GitHub · '}
                {link(home, request.repo)}
            </dd>
            <dt>{intl.formatMessage(messages.version)}</dt>
            <dd data-source-field="version">
                {request.commit ?
                    link(request.url, intl.formatMessage(messages.commit, {commit: request.commit.slice(0, 7)})) :
                    intl.formatMessage(messages.latest)}
                {named ? <span className={styles.muted}>{` · ${named}`}</span> : null}
            </dd>
            <dt>{intl.formatMessage(messages.licence)}</dt>
            <dd data-source-field="licence">{licence}</dd>
        </dl>
    );
};
SourcePanel.propTypes = {
    extension: PropTypes.shape({name: PropTypes.string, version: PropTypes.string}),
    request: PropTypes.shape({
        commit: PropTypes.string,
        licence: PropTypes.string,
        repo: PropTypes.string.isRequired,
        url: PropTypes.string.isRequired
    }).isRequired
};

/**
 * The import window.
 * @param {object} props - see propTypes
 * @returns {React.ReactElement} the window
 */
const MakeCodeImportWindow = props => {
    const {error, extension, onCancel, onClose, onRetry, phase, progress, request, result, stage} = props;
    const intl = useIntl();
    const name = request.name || request.repo;
    const failed = phase === 'failed';
    const done = phase === 'done';

    let footer;
    if (failed) {
        footer = (
            <React.Fragment>
                <ActionButton
                    left
                    testId="makecode-import-close"
                    variant="secondary"
                    onClick={onClose}
                >
                    {intl.formatMessage(messages.close)}
                </ActionButton>
                <ActionButton
                    testId="makecode-import-retry"
                    variant="primary"
                    onClick={onRetry}
                >
                    {intl.formatMessage(messages.retry)}
                </ActionButton>
            </React.Fragment>
        );
    } else if (done) {
        footer = (
            <ActionButton
                testId="makecode-import-close"
                variant="primary"
                onClick={onClose}
            >
                {intl.formatMessage(messages.close)}
            </ActionButton>
        );
    } else {
        footer = (
            <ActionButton
                testId="makecode-import-cancel"
                variant="secondary"
                onClick={onCancel}
            >
                {intl.formatMessage(messages.cancel)}
            </ActionButton>
        );
    }

    let verdict = {
        glyph: 'chip',
        tone: 'plain',
        title: intl.formatMessage(messages.importing, {name}),
        text: intl.formatMessage(messages.importingText)
    };
    if (failed) {
        verdict = {
            glyph: 'bang',
            tone: 'blocked',
            title: intl.formatMessage(messages.failed),
            text: intl.formatMessage(messages.failedText)
        };
    } else if (done) {
        verdict = {
            glyph: 'check',
            tone: 'ok',
            title: intl.formatMessage(messages.added, {name}),
            text: intl.formatMessage(messages.addedText)
        };
    }

    let bar = null;
    if (done) {
        bar = (
            <ImportBar
                ok
                label={result ? intl.formatMessage(messages.blocksAdded, {count: result.report.blockCount}) : null}
                percent={100}
            />
        );
    } else if (!failed) {
        bar = (
            <ImportBar
                label={importProgressText(progress, intl)}
                percent={percentOf(progress)}
            />
        );
    }

    return (
        <div className={styles.backdrop}>
            <section
                aria-labelledby="makecodeImportTitle"
                aria-modal="true"
                className={styles.dialog}
                data-phase={phase}
                data-testid="makecode-import"
                role="dialog"
            >
                <h2
                    className={styles.header}
                    id="makecodeImportTitle"
                >
                    {intl.formatMessage(messages.title)}
                </h2>
                <BoardStep footer={footer}>
                    <Verdict
                        glyph={verdict.glyph}
                        outcome={done ? 'imported' : (failed ? 'importFailed' : 'importing')}
                        text={verdict.text}
                        title={verdict.title}
                        tone={verdict.tone}
                    />
                    {failed ? (
                        <pre
                            className={styles.error}
                            data-testid="makecode-import-error"
                            role="alert"
                        >
                            {error}
                        </pre>
                    ) : null}
                    <SourcePanel
                        extension={extension}
                        request={request}
                    />
                    <FlashStages
                        current={done ? IMPORT_STAGES.length : stage}
                        failed={failed}
                        labels={STAGE_MESSAGES.map(message => (
                            <FormattedMessage
                                key={message.id}
                                {...message}
                            />
                        ))}
                        testId="makecode-import-stages"
                    />
                    {bar}
                    {done && result ? (
                        <FoldOut
                            label={intl.formatMessage(messages.showReport)}
                            testId="makecode-import-report-toggle"
                        >
                            <MakeCodeReport
                                dependencies={result.dependencies}
                                native={result.native}
                                rateLimit={result.rateLimit}
                                report={result.report}
                                requests={result.requests}
                            />
                        </FoldOut>
                    ) : null}
                </BoardStep>
            </section>
        </div>
    );
};

MakeCodeImportWindow.propTypes = {
    /** Why the import stopped (phase `failed`). */
    error: PropTypes.string,
    /** The extension's name and version from its pxt.json, once read. */
    extension: PropTypes.shape({name: PropTypes.string, version: PropTypes.string}),
    onCancel: PropTypes.func.isRequired,
    onClose: PropTypes.func.isRequired,
    onRetry: PropTypes.func.isRequired,
    phase: PropTypes.oneOf(['running', 'done', 'failed']).isRequired,
    /** The last progress report (`importStageOf`). */
    progress: PropTypes.shape({stage: PropTypes.string}),
    /** What is imported: `makecodeImport` of lib/wiring/parts-search.js. */
    request: SourcePanel.propTypes.request,
    /** Once done: the import's report, as the add-pack dialog shows it. */
    result: PropTypes.shape({
        dependencies: MakeCodeReport.propTypes.dependencies,
        native: MakeCodeReport.propTypes.native,
        rateLimit: PropTypes.shape({limit: PropTypes.number, remaining: PropTypes.number}),
        report: MakeCodeReport.propTypes.report,
        requests: PropTypes.number
    }),
    /** The stage under way (IMPORT_STAGES), or the one that failed. */
    stage: PropTypes.number
};

MakeCodeImportWindow.defaultProps = {
    error: null,
    extension: null,
    progress: {stage: 'fetch', done: 0, total: 0, repo: ''},
    result: null,
    stage: 0
};

export {MakeCodeImportWindow as default, IMPORT_STAGES, importProgressText, importStageOf};
