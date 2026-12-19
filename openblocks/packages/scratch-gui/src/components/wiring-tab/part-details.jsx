/**
 * OpenBlock / SpotPear: what the ⓘ of a part shows, in the parts library and on the parts list
 * (docs/design-parts-catalogue.md, "In the editor"): its title and description, chips, bus, I2C addresses, how
 * well it works on each target, its status and what is missing, and every source with its link and licence. Also
 * the badges a result of the library carries: its status and its support per target. The listing's own texts are
 * English data, shown as they are; where the browser can translate on this computer, a Translate button shows
 * them in the app's language, marked as machine-translated.
 */
/* eslint-disable react/jsx-no-bind -- function components: the handlers close over hook state */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';

import {loadListing} from '../../lib/wiring/listing';
import {knownTranslations, translateTexts, translationAvailability} from '../../lib/wiring/listing-translation';
import {TARGETS, buildPartsIndex, sourceName} from '../../lib/wiring/parts-search';
import WiringIcon from './wiring-icons.jsx';
import styles from './wiring-tab.css';

const STATUS_MESSAGES = defineMessages({
    ready: {
        id: 'gui.wiring.partStatus.ready',
        defaultMessage: 'Ready',
        description: 'Badge of a part that can be put on the parts list and wired now'
    },
    pins: {
        id: 'gui.wiring.partStatus.pins',
        defaultMessage: 'Pins',
        description: 'Badge of a part that works now with the pin blocks but has no part to place in the Wiring tab'
    },
    driver: {
        id: 'gui.wiring.partStatus.driver',
        defaultMessage: 'Driver',
        description: 'Badge of a part for which a MicroPython driver exists that the editor cannot add yet'
    },
    makecode: {
        id: 'gui.wiring.partStatus.makecode',
        defaultMessage: 'MakeCode',
        description: 'Badge of a part whose MakeCode extension can be imported as blocks'
    },
    unsupported: {
        id: 'gui.wiring.partStatus.unsupported',
        defaultMessage: 'Not yet',
        description: 'Badge of a part that is known but cannot be used yet'
    }
});

const STATUS_NOTES = defineMessages({
    ready: {
        id: 'gui.wiring.partStatusNote.ready',
        defaultMessage: 'Comes with the editor: put it on the parts list and wire it.',
        description: 'What the "Ready" status of a part means'
    },
    pins: {
        id: 'gui.wiring.partStatusNote.pins',
        defaultMessage: 'Works now with the pin blocks (set pin / read pin); it has no part to place in the Wiring ' +
            'tab yet.',
        description: 'What the "Pins" status of a part means'
    },
    driver: {
        id: 'gui.wiring.partStatusNote.driver',
        defaultMessage: 'A MicroPython driver for it exists, but it cannot be added from the editor yet.',
        description: 'What the "Driver" status of a part means'
    },
    makecode: {
        id: 'gui.wiring.partStatusNote.makecode',
        defaultMessage: 'A MakeCode extension for it can be imported as blocks.',
        description: 'What the "MakeCode" status of a part means'
    },
    unsupported: {
        id: 'gui.wiring.partStatusNote.unsupported',
        defaultMessage: 'None of the ways to use it works yet.',
        description: 'What the "Not yet" status of a part means'
    }
});

const TARGET_MESSAGES = defineMessages({
    'bbc-microbit': {
        id: 'gui.wiring.partTarget.microbit',
        defaultMessage: 'micro:bit',
        description: 'Name of the BBC micro:bit on the badge that says whether a part works on it'
    },
    'esp32': {
        id: 'gui.wiring.partTarget.esp32',
        defaultMessage: 'ESP32',
        description: 'Name of the SpotPear ESP32 boards on the badge that says whether a part works on them'
    }
});

const SUPPORT_MESSAGES = defineMessages({
    yes: {id: 'gui.wiring.partSupport.yes', defaultMessage: 'works', description: 'A part works on a board'},
    maybe: {
        id: 'gui.wiring.partSupport.maybe',
        defaultMessage: 'should work, not checked',
        description: 'A part should work on a board, but nobody has checked it or memory may be tight'
    },
    no: {
        id: 'gui.wiring.partSupport.no',
        defaultMessage: 'does not work',
        description: 'A part does not work on a board'
    },
    unknown: {
        id: 'gui.wiring.partSupport.unknown',
        defaultMessage: 'not known',
        description: 'Nobody knows whether a part works on a board'
    }
});

const KIND_MESSAGES = defineMessages({
    chip: {id: 'gui.wiring.partKind.chip', defaultMessage: 'Chip', description: 'Kind of part'},
    module: {id: 'gui.wiring.partKind.module', defaultMessage: 'Module', description: 'Kind of part'},
    kit: {id: 'gui.wiring.partKind.kit', defaultMessage: 'Kit', description: 'Kind of part: a robot or a set'},
    expansion: {
        id: 'gui.wiring.partKind.expansion',
        defaultMessage: 'Expansion board',
        description: 'Kind of part: a board the micro:bit or another board plugs into'
    },
    part: {id: 'gui.wiring.partKind.part', defaultMessage: 'Part', description: 'Kind of part'}
});

const messages = defineMessages({
    info: {
        id: 'gui.wiring.partInfo',
        defaultMessage: 'About {name}',
        description: 'Label of the ⓘ button that shows the details of a part'
    },
    targetBadge: {
        id: 'gui.wiring.partTargetBadge',
        defaultMessage: '{target}: {support}',
        description: 'Accessibility label of a badge: whether a part works on a board, e.g. "micro:bit: works"'
    },
    thisBoard: {
        id: 'gui.wiring.partThisBoard',
        defaultMessage: '{target} (this board)',
        description: 'A target in the details of a part when it is the board the project uses'
    },
    category: {
        id: 'gui.wiring.partCategory',
        defaultMessage: 'Category',
        description: 'Label in the details of a part'
    },
    kind: {id: 'gui.wiring.partKindLabel', defaultMessage: 'Kind', description: 'Label in the details of a part'},
    chips: {id: 'gui.wiring.partChips', defaultMessage: 'Chips', description: 'Label in the details of a part'},
    bus: {
        id: 'gui.wiring.partBus',
        defaultMessage: 'Connects by',
        description: 'Label in the details of a part, before the buses it uses (I2C, SPI, GPIO…)'
    },
    addresses: {
        id: 'gui.wiring.partAddresses',
        defaultMessage: 'I2C addresses',
        description: 'Label in the details of a part'
    },
    support: {
        id: 'gui.wiring.partSupportLabel',
        defaultMessage: 'Works on',
        description: 'Label in the details of a part, before whether it works on the micro:bit and the ESP32 boards'
    },
    status: {id: 'gui.wiring.partStatusLabel', defaultMessage: 'Status', description: 'Label in the details of a part'},
    missing: {
        id: 'gui.wiring.partMissing',
        defaultMessage: 'What is missing',
        description: 'Label in the details of a part that cannot be used yet, before what it still needs'
    },
    whyNot: {
        id: 'gui.wiring.partWhyNot',
        defaultMessage: 'Why not',
        description: 'Label in the details of a part that is not supported, before the reason'
    },
    note: {id: 'gui.wiring.partNote', defaultMessage: 'Note', description: 'Label in the details of a part'},
    from: {
        id: 'gui.wiring.partFrom',
        defaultMessage: 'Comes from',
        description: 'Label in the details of a part, before where the editor got it'
    },
    fromBundled: {
        id: 'gui.wiring.partFromBundled',
        defaultMessage: 'Comes with the editor',
        description: 'Where a part came from: it is built in'
    },
    fromProject: {
        id: 'gui.wiring.partFromProject',
        defaultMessage: 'Saved in this project',
        description: 'Where a part came from: the open project carries it'
    },
    sources: {
        id: 'gui.wiring.partSources',
        defaultMessage: 'Sources',
        description: 'Heading of the list of where the code and the description of a part come from'
    },
    licence: {
        id: 'gui.wiring.partLicence',
        defaultMessage: 'Licence: {licence}',
        description: 'The licence of a source of a part, e.g. "Licence: MIT"'
    },
    needs: {
        id: 'gui.wiring.partNeeds',
        defaultMessage: 'Needs: {modules}',
        description: 'The libraries a driver of a part needs'
    },
    approved: {
        id: 'gui.wiring.partApproved',
        defaultMessage: 'Approved by Microsoft',
        description: 'A MakeCode extension that Microsoft lists among its approved extensions'
    },
    imported: {
        id: 'gui.wiring.partImported',
        defaultMessage: 'Import: {blocks, plural, one {# block} other {# blocks}}',
        description: 'How many blocks the MakeCode importer made of an extension'
    },
    importFailed: {
        id: 'gui.wiring.partImportFailed',
        defaultMessage: 'Import failed',
        description: 'The MakeCode importer could not import an extension'
    },
    translate: {
        id: 'gui.wiring.partTranslate',
        defaultMessage: 'Translate',
        description: 'Button in the details of a part: translate its English title and description into the app\'s ' +
            'language, on this computer'
    },
    translateHint: {
        id: 'gui.wiring.partTranslateHint',
        defaultMessage: 'Translated by your browser on this computer: the text is not sent anywhere.',
        description: 'Tooltip of the Translate button in the details of a part'
    },
    translateDownloading: {
        id: 'gui.wiring.partTranslateDownloading',
        defaultMessage: 'Downloading the translation model, once: {percent}%',
        description: 'While the browser downloads its translation model for the app\'s language'
    },
    translating: {
        id: 'gui.wiring.partTranslating',
        defaultMessage: 'Translating…',
        description: 'While the title and description of a part are translated'
    },
    translateFailed: {
        id: 'gui.wiring.partTranslateFailed',
        defaultMessage: 'Could not translate: {reason}',
        description: 'The browser could not translate the details of a part'
    },
    machineTranslated: {
        id: 'gui.wiring.partMachineTranslated',
        defaultMessage: 'Machine-translated on this computer from English.',
        description: 'Under the translated title and description of a part'
    },
    showOriginal: {
        id: 'gui.wiring.partShowOriginal',
        defaultMessage: 'Show the English',
        description: 'Button: show the English title and description of a part instead of the translation'
    },
    showTranslation: {
        id: 'gui.wiring.partShowTranslation',
        defaultMessage: 'Show the translation',
        description: 'Button: show the translated title and description of a part again'
    },
    pinLevel: {
        id: 'gui.wiring.partPinLevel',
        defaultMessage: 'Needs no driver: uses the pin blocks.',
        description: 'In the details of a ready part that the pin blocks drive (a button, an LED)'
    },
    chooseImport: {
        id: 'gui.wiring.partChooseImport',
        defaultMessage: 'Choose which extension to import',
        description: 'Heading of the list of MakeCode extensions that can be imported for a part'
    },
    notListed: {
        id: 'gui.wiring.partNotListed',
        defaultMessage: 'The parts listing says nothing more about this part.',
        description: 'Shown in the details of a part that only its own description tells about'
    },
    close: {
        id: 'gui.wiring.partDetailsClose',
        defaultMessage: 'Close',
        description: 'Button: close the details of a part'
    }
});

/** The buses as they are written on modules and in datasheets. */
const BUS_NAMES = {
    gpio: 'GPIO',
    pwm: 'PWM',
    adc: 'ADC',
    i2c: 'I2C',
    spi: 'SPI',
    uart: 'UART',
    onewire: '1-Wire',
    i2s: 'I2S'
};
const SUPPORT_MARKS = {yes: '✓', maybe: '?', no: '✗', unknown: '–'};
const STATUS_CLASSES = {
    ready: styles.statusReady,
    pins: styles.statusPins,
    driver: styles.statusDriver,
    makecode: styles.statusMakecode,
    unsupported: styles.statusUnsupported
};
const SUPPORT_CLASSES = {
    yes: styles.supportYes,
    maybe: styles.supportMaybe,
    no: styles.supportNo,
    unknown: styles.supportUnknown
};

/**
 * The name of a target, marked when it is the board in use.
 * @param {object} intl - react-intl
 * @param {string} target - `bbc-microbit` or `esp32`
 * @param {?string} current - the board in use as a target
 * @returns {string} the name
 */
const targetName = (intl, target, current) => {
    const name = intl.formatMessage(TARGET_MESSAGES[target]);
    return target === current ? intl.formatMessage(messages.thisBoard, {target: name}) : name;
};

const StatusBadge = ({status}) => {
    const intl = useIntl();
    return (
        <span
            className={classNames(styles.statusBadge, STATUS_CLASSES[status])}
            data-status={status}
        >
            {intl.formatMessage(STATUS_MESSAGES[status])}
        </span>
    );
};

StatusBadge.propTypes = {
    status: PropTypes.oneOf(Object.keys(STATUS_MESSAGES)).isRequired
};

/**
 * The support of a part per target, as badges; the board in use first and marked.
 * @param {object} props - `boards` (`{target: level}`) and `target` (the board in use, or null)
 * @param props.boards
 * @param props.target
 * @returns {React.ReactElement} the badges, nothing for a part the listing does not cover
 */
const TargetBadges = ({boards, target}) => {
    const intl = useIntl();
    const shown = TARGETS.filter(each => boards[each])
        .sort((a, b) => Number(b === target) - Number(a === target));
    if (!shown.length) return null;
    return (
        <span className={styles.targetBadges}>
            {shown.map(each => {
                const level = SUPPORT_MESSAGES[boards[each]] ? boards[each] : 'unknown';
                const label = intl.formatMessage(messages.targetBadge, {
                    target: intl.formatMessage(TARGET_MESSAGES[each]),
                    support: intl.formatMessage(SUPPORT_MESSAGES[level])
                });
                return (
                    <span
                        key={each}
                        className={classNames(styles.targetBadge, SUPPORT_CLASSES[level], {
                            [styles.targetBadgeCurrent]: each === target
                        })}
                        data-target={each}
                        data-support={level}
                        aria-label={label}
                        title={label}
                    >
                        {intl.formatMessage(TARGET_MESSAGES[each])} {SUPPORT_MARKS[level]}
                    </span>
                );
            })}
        </span>
    );
};

TargetBadges.propTypes = {
    boards: PropTypes.objectOf(PropTypes.string).isRequired,
    target: PropTypes.string
};

const InfoButton = ({name, onClick}) => {
    const intl = useIntl();
    const label = intl.formatMessage(messages.info, {name});
    return (
        <button
            type="button"
            className={styles.infoButton}
            aria-label={label}
            title={label}
            data-part-info=""
            onClick={event => {
                event.stopPropagation();
                onClick();
            }}
        >
            <WiringIcon
                name="info"
                size={16}
            />
        </button>
    );
};

InfoButton.propTypes = {
    name: PropTypes.string.isRequired,
    onClick: PropTypes.func.isRequired
};

const Row = ({label, children}) => (
    <React.Fragment>
        <dt>{label}</dt>
        <dd>{children}</dd>
    </React.Fragment>
);

Row.propTypes = {
    children: PropTypes.node,
    label: PropTypes.string.isRequired
};

/**
 * A line of a source: who it is, its module or repository (a link when it has one), its licence and what else
 * the listing says of it.
 * @param {object} props - `source` and `sources` (the listing's source kinds, for their names)
 * @param props.source
 * @param props.sources
 * @returns {React.ReactElement} the line
 */
const SourceLine = ({source, sources}) => {
    const intl = useIntl();
    const kind = sources[source.kind] || {};
    const name = sourceName(source);
    const extras = [];
    if (source.licence) extras.push(intl.formatMessage(messages.licence, {licence: source.licence}));
    if (source.kind === 'makecode' && source.approved) extras.push(intl.formatMessage(messages.approved));
    if (source.import) {
        extras.push(source.import.outcome === 'failed' ?
            intl.formatMessage(messages.importFailed) :
            intl.formatMessage(messages.imported, {blocks: source.import.blocks || 0}));
    }
    if (source.needs && source.needs.length) {
        extras.push(intl.formatMessage(messages.needs, {modules: source.needs.join(', ')}));
    }
    return (
        <li
            className={styles.detailsSource}
            data-source={source.kind}
        >
            <strong>{kind.name || source.kind}</strong>
            {name ? ' ' : null}
            {name && source.url ? (
                <a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    {name}
                </a>
            ) : name}
            {extras.length ? <span className={styles.muted}>{extras.join(' · ')}</span> : null}
        </li>
    );
};

/**
 * The MakeCode extensions a part can be imported from, to choose one: repository, licence, whether Microsoft
 * approved it and how many blocks the importer made of it.
 * @param {object} props - `imports` (`makecodeImports` of parts-search.js), `selected` (an index), `onSelect`
 * @returns {React.ReactElement} the choices
 */
const ImportChoices = ({imports, onSelect, selected}) => {
    const intl = useIntl();
    return (
        <fieldset
            className={styles.importChoiceList}
            data-import-choices=""
        >
            <legend>{intl.formatMessage(messages.chooseImport)}</legend>
            {imports.map((request, index) => {
                const extras = [];
                if (request.licence) extras.push(intl.formatMessage(messages.licence, {licence: request.licence}));
                if (request.approved) extras.push(intl.formatMessage(messages.approved));
                extras.push(intl.formatMessage(messages.imported, {blocks: request.blocks}));
                return (
                    <label
                        key={request.repo}
                        className={styles.importChoice}
                        data-import-choice={request.repo}
                    >
                        <input
                            type="radio"
                            name="wiring-import-choice"
                            checked={index === selected}
                            onChange={() => onSelect(index)}
                        />
                        <strong>{request.repo}</strong>
                        <span className={styles.muted}>{extras.join(' · ')}</span>
                    </label>
                );
            })}
        </fieldset>
    );
};

ImportChoices.propTypes = {
    imports: PropTypes.arrayOf(PropTypes.shape({
        approved: PropTypes.bool,
        blocks: PropTypes.number,
        licence: PropTypes.string,
        repo: PropTypes.string.isRequired
    })).isRequired,
    onSelect: PropTypes.func.isRequired,
    selected: PropTypes.number.isRequired
};

/** A source of a listing entry (docs/design-parts-catalogue.md) */
const SOURCE_SHAPE = PropTypes.shape({
    approved: PropTypes.bool,
    import: PropTypes.shape({blocks: PropTypes.number, outcome: PropTypes.string}),
    kind: PropTypes.string,
    licence: PropTypes.string,
    needs: PropTypes.arrayOf(PropTypes.string),
    url: PropTypes.string
});

SourceLine.propTypes = {
    source: SOURCE_SHAPE.isRequired,
    sources: PropTypes.objectOf(PropTypes.object).isRequired
};

/**
 * The listing's English title and description of a part, translated on request into the app's language by the
 * browser's on-device translator (lib/wiring/listing-translation.js). Nothing is offered in English, where the
 * browser has no translator for the language, or for a part whose texts are not the listing's.
 * @param {object} result - a result of `buildPartsIndex`
 * @returns {{title: string, description: string, control: ?React.ReactElement}} the texts to show, and the
 *   Translate button or the note that marks a translation
 */
const useListingTranslation = result => {
    const intl = useIntl();
    const fields = result.listingTexts || [];
    const english = fields.map(field => result[field]);
    const [available, setAvailable] = useState(false);
    const [translated, setTranslated] = useState(() => knownTranslations(english, intl.locale));
    const [work, setWork] = useState(null);
    const [original, setOriginal] = useState(false);
    useEffect(() => {
        let open = true;
        setTranslated(knownTranslations(english, intl.locale));
        setWork(null);
        if (fields.length) {
            translationAvailability(intl.locale).then(availability => {
                if (open) setAvailable(Boolean(availability));
            });
        }
        return () => {
            open = false;
        };
    }, [result.key, intl.locale]);

    const texts = {title: result.title, description: result.description};
    if (translated && !original) fields.forEach((field, index) => (texts[field] = translated[index]));
    if (!fields.length || (!translated && !available)) return Object.assign(texts, {control: null});

    const translate = () => {
        setWork({state: 'translating'});
        translateTexts(english, intl.locale, {
            onDownload: loaded => setWork({state: 'downloading', percent: Math.round(100 * loaded)})
        })
            .then(found => {
                setTranslated(found);
                setOriginal(false);
                setWork(null);
            })
            .catch(error => setWork({state: 'failed', reason: error.message || String(error)}));
    };
    let control;
    if (translated) {
        control = (
            <p
                className={classNames(styles.muted, styles.detailsTranslation)}
                data-translation={original ? 'original' : 'machine'}
            >
                {original ? null : intl.formatMessage(messages.machineTranslated)}
                <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => setOriginal(!original)}
                >
                    {intl.formatMessage(original ? messages.showTranslation : messages.showOriginal)}
                </button>
            </p>
        );
    } else {
        let status = null;
        if (work && work.state === 'downloading') {
            status = intl.formatMessage(messages.translateDownloading, {percent: work.percent});
        } else if (work && work.state === 'translating') {
            status = intl.formatMessage(messages.translating);
        } else if (work && work.state === 'failed') {
            status = intl.formatMessage(messages.translateFailed, {reason: work.reason});
        }
        control = (
            <p
                className={classNames(styles.muted, styles.detailsTranslation)}
                data-translation="none"
            >
                <button
                    type="button"
                    className={styles.paneButton}
                    disabled={Boolean(work) && work.state !== 'failed'}
                    title={intl.formatMessage(messages.translateHint)}
                    data-action="translate"
                    onClick={translate}
                >
                    {intl.formatMessage(messages.translate)}
                </button>
                {status ? <span role="status">{status}</span> : null}
            </p>
        );
    }
    return Object.assign(texts, {control});
};

/**
 * The details of a part, over whatever is open: closed by its button, a click beside it or Escape.
 * @param {object} props - see propTypes
 * @param props.categoryName
 * @param props.children
 * @param props.onClose
 * @param props.result
 * @param props.sources
 * @param props.target
 * @returns {React.ReactElement} the dialog
 */
const PartDetails = ({categoryName, children, onClose, result, sources, target}) => {
    const intl = useIntl();
    const closeRef = useRef(null);
    const shown = useListingTranslation(result);
    useEffect(() => {
        if (closeRef.current) closeRef.current.focus();
        const onKey = event => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                onClose();
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [onClose]);

    let reasonLabel = messages.note;
    if (result.status === 'unsupported') reasonLabel = messages.whyNot;
    else if (result.status !== 'ready' && result.status !== 'pins') reasonLabel = messages.missing;
    let from = null;
    if (result.origin === 'bundled') from = intl.formatMessage(messages.fromBundled);
    else if (result.origin === 'project') from = intl.formatMessage(messages.fromProject);
    else if (result.origin === 'added') from = `${result.from} (${result.url})`;

    return (
        <div
            className={styles.detailsBackdrop}
            onClick={onClose}
        >
            <section
                className={styles.details}
                role="dialog"
                aria-modal="true"
                aria-labelledby="wiring-part-details-name"
                data-testid="wiring-part-details"
                data-result={result.key}
                onClick={event => event.stopPropagation()}
            >
                <header className={styles.detailsHeader}>
                    <div className={styles.libraryHeading}>
                        <h3
                            className={styles.libraryName}
                            id="wiring-part-details-name"
                        >
                            {result.name}
                        </h3>
                        {shown.title ? <span className={styles.muted}>{shown.title}</span> : null}
                    </div>
                    <button
                        ref={closeRef}
                        type="button"
                        className={styles.paneButton}
                        aria-label={intl.formatMessage(messages.close)}
                        onClick={onClose}
                    >
                        <WiringIcon
                            name="close"
                            size={14}
                        />
                    </button>
                </header>
                <div className={styles.detailsStatus}>
                    <StatusBadge status={result.status} />
                    <span>{intl.formatMessage(STATUS_NOTES[result.status])}</span>
                </div>
                {result.status === 'ready' && result.pinLevel ? (
                    <p
                        className={styles.muted}
                        data-pin-level=""
                    >
                        {intl.formatMessage(messages.pinLevel)}
                    </p>
                ) : null}
                {shown.description ? <p className={styles.detailsDescription}>{shown.description}</p> : null}
                {shown.control}
                <dl className={styles.detailsFacts}>
                    <Row label={intl.formatMessage(messages.category)}>{categoryName(result.category)}</Row>
                    {KIND_MESSAGES[result.kind] ? (
                        <Row label={intl.formatMessage(messages.kind)}>
                            {intl.formatMessage(KIND_MESSAGES[result.kind])}
                        </Row>
                    ) : null}
                    {result.chips.length ? (
                        <Row label={intl.formatMessage(messages.chips)}>{result.chips.join(', ')}</Row>
                    ) : null}
                    {result.bus.length ? (
                        <Row label={intl.formatMessage(messages.bus)}>
                            {result.bus.map(bus => BUS_NAMES[bus] || bus).join(', ')}
                        </Row>
                    ) : null}
                    {result.i2cAddresses.length ? (
                        <Row label={intl.formatMessage(messages.addresses)}>{result.i2cAddresses.join(', ')}</Row>
                    ) : null}
                    {TARGETS.some(each => result.boards[each]) ? (
                        <Row label={intl.formatMessage(messages.support)}>
                            <ul className={styles.detailsList}>
                                {TARGETS.filter(each => result.boards[each]).map(each => (
                                    <li
                                        key={each}
                                        data-target={each}
                                    >
                                        {`${targetName(intl, each, target)}: ${intl.formatMessage(
                                            SUPPORT_MESSAGES[result.boards[each]] || SUPPORT_MESSAGES.unknown)}`}
                                    </li>
                                ))}
                            </ul>
                        </Row>
                    ) : null}
                    {result.reason ? (
                        <Row label={intl.formatMessage(reasonLabel)}>{result.reason}</Row>
                    ) : null}
                    {from ? <Row label={intl.formatMessage(messages.from)}>{from}</Row> : null}
                </dl>
                {result.sources.length ? (
                    <React.Fragment>
                        <h4 className={styles.detailsHeading}>{intl.formatMessage(messages.sources)}</h4>
                        <ul className={styles.detailsList}>
                            {result.sources.map((source, index) => (
                                <SourceLine
                                    key={`${source.kind}:${sourceName(source)}:${index}`}
                                    source={source}
                                    sources={sources}
                                />
                            ))}
                        </ul>
                    </React.Fragment>
                ) : null}
                {result.inListing ? null : <p className={styles.muted}>{intl.formatMessage(messages.notListed)}</p>}
                {children ? <div className={styles.detailsActions}>{children}</div> : null}
            </section>
        </div>
    );
};

PartDetails.propTypes = {
    categoryName: PropTypes.func.isRequired,
    /** What can be done with the part, under its details */
    children: PropTypes.node,
    onClose: PropTypes.func.isRequired,
    /** A result of `buildPartsIndex` */
    result: PropTypes.shape({
        boards: PropTypes.objectOf(PropTypes.string),
        bus: PropTypes.arrayOf(PropTypes.string),
        category: PropTypes.string,
        chips: PropTypes.arrayOf(PropTypes.string),
        description: PropTypes.string,
        from: PropTypes.string,
        i2cAddresses: PropTypes.arrayOf(PropTypes.string),
        inListing: PropTypes.bool,
        key: PropTypes.string,
        listingTexts: PropTypes.arrayOf(PropTypes.string),
        kind: PropTypes.string,
        name: PropTypes.string,
        origin: PropTypes.string,
        pinLevel: PropTypes.bool,
        reason: PropTypes.string,
        sources: PropTypes.arrayOf(SOURCE_SHAPE),
        status: PropTypes.string,
        title: PropTypes.string,
        url: PropTypes.string
    }).isRequired,
    /** The listing's source kinds (`listing.sources`), for their names */
    sources: PropTypes.objectOf(PropTypes.object),
    target: PropTypes.string
};

PartDetails.defaultProps = {
    sources: {}
};

/**
 * The details of a part of the parts list: what the part says of itself, and what the parts listing says of it
 * once the listing is loaded.
 * @param {object} props - see propTypes
 * @returns {?React.ReactElement} the dialog
 */
const PartListDetails = ({categoryName, library, onClose, partId, target}) => {
    const [listing, setListing] = useState(null);
    useEffect(() => {
        let open = true;
        loadListing().then(loaded => {
            if (open) setListing(loaded);
        });
        return () => {
            open = false;
        };
    }, []);
    const result = useMemo(() => buildPartsIndex({
        catalogue: library.catalogue, collections: library.collections, listing, target, categoryName
    }).find(each => each.key === `part:${partId}`), [library, listing, partId, target]);
    if (!result) return null;
    return (
        <PartDetails
            categoryName={categoryName}
            result={result}
            sources={listing ? listing.sources : {}}
            target={target}
            onClose={onClose}
        />
    );
};

PartListDetails.propTypes = {
    categoryName: PropTypes.func.isRequired,
    /** What `buildLibrary` made of the parts the tab knows */
    library: PropTypes.shape({
        catalogue: PropTypes.objectOf(PropTypes.object),
        collections: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    onClose: PropTypes.func.isRequired,
    partId: PropTypes.string.isRequired,
    target: PropTypes.string
};

export {
    PartDetails as default,
    PartListDetails,
    ImportChoices,
    InfoButton,
    STATUS_MESSAGES,
    StatusBadge,
    TargetBadges,
    targetName
};
