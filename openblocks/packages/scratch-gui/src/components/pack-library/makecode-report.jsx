import PropTypes from 'prop-types';
import React from 'react';
import {FormattedMessage} from 'react-intl';

import styles from './makecode-report.css';

/*
 * What an import from MakeCode made: the counts, then everything that did not translate and why (the importer's
 * reasons are technical notes about the extension's code and stay in English, like a validator's messages).
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the report.
 */
/** How to put the SpotPear micro:bit firmware on a board, said wherever the C++ was not built for one. */
const INSTALL_HOW = (
    <FormattedMessage
        defaultMessage={'To install it, connect your micro:bit V2, open Board information (the i button next to ' +
            'the board) and choose Install SpotPear micro:bit firmware. Then import the extension again.'}
        description="How to install the SpotPear micro:bit firmware, in the MakeCode import report"
        id="gui.packLibrary.makecode.native.how"
    />
);

/**
 * Why the C++ was not built, for each state of `nativeTarget` (firmware-abi.js) and a failed build.
 * @param {object} native - the import's C++ part (`state`, `abi`, `error`, `code`)
 * @returns {React.ReactElement} the sentence
 */
const nativeStatus = native => {
    const esp = native.kind === 'esp';
    switch (native.state) {
    case 'built':
        return esp ? (
            <FormattedMessage
                defaultMessage={'Built in your browser for this board ({chip}, SpotPear ESP ABI {abi}). The ' +
                    'modules go onto the board with its driver when you upload.'}
                description={'MakeCode import report: the extension\'s C++ was built into native modules for an ' +
                    'ESP32 board. {chip} is the chip, e.g. ESP32C3'}
                id="gui.packLibrary.makecode.native.builtEsp"
                values={{abi: native.abi, chip: String(native.chip || '').toUpperCase()}}
            />
        ) : (
            <FormattedMessage
                defaultMessage={'Built in your browser for the SpotPear micro:bit firmware (V2, SpotPear ABI ' +
                    '{abi}). The modules go onto the board with the driver when you upload.'}
                description="MakeCode import report: the extension's C++ was built into native modules"
                id="gui.packLibrary.makecode.native.built"
                values={{abi: native.abi}}
            />
        );
    case 'partial':
        return esp ? (
            <FormattedMessage
                defaultMessage={'Built in part for this board ({chip}, SpotPear ESP ABI {abi}): ' +
                    '{failed, plural, one {# module} other {# modules}} did not compile. The blocks that need ' +
                    'them stay in the pack, marked as not on this board; the others work.'}
                description={'MakeCode import report: some of the C++ native modules were built for an ESP32 ' +
                    'board, others did not compile. {chip} is the chip, e.g. ESP32C3'}
                id="gui.packLibrary.makecode.native.partialEsp"
                values={{
                    abi: native.abi,
                    chip: String(native.chip || '').toUpperCase(),
                    failed: native.modules.filter(module => module.error).length
                }}
            />
        ) : (
            <FormattedMessage
                defaultMessage={'Built in part for the SpotPear micro:bit firmware (V2, SpotPear ABI {abi}): ' +
                    '{failed, plural, one {# module} other {# modules}} did not compile. The blocks that need ' +
                    'them stay in the pack, marked as not working; the others work.'}
                description={'MakeCode import report: some of the C++ native modules were built, others did ' +
                    'not compile'}
                id="gui.packLibrary.makecode.native.partial"
                values={{abi: native.abi, failed: native.modules.filter(module => module.error).length}}
            />
        );
    case 'failed':
        return native.code === 'missing' ? (
            <FormattedMessage
                defaultMessage={'Not built: this site does not have the C++ compiler. The blocks that need C++ ' +
                    'stay in the pack, marked as needing it.'}
                description="MakeCode import report: the C++ compiler could not be found on the site"
                id="gui.packLibrary.makecode.native.noCompiler"
            />
        ) : (
            <FormattedMessage
                defaultMessage={'Not built: {error} The blocks that need C++ stay in the pack, marked as ' +
                    'needing it.'}
                description="MakeCode import report: building the C++ failed. {error} is the reason, in English"
                id="gui.packLibrary.makecode.native.failed"
                values={{error: native.error || ''}}
            />
        );
    case 'official':
        return (
            <FormattedMessage
                defaultMessage={'Not built: these blocks need the SpotPear micro:bit firmware (V2), and your ' +
                    'micro:bit runs another firmware. They stay in the pack, marked as needing it.'}
                description="MakeCode import report: the micro:bit runs the official firmware, so no C++ was built"
                id="gui.packLibrary.makecode.native.official"
            />
        );
    case 'v1':
        return (
            <FormattedMessage
                defaultMessage={'Not built: C++ from extensions runs on a micro:bit V2 with the SpotPear ' +
                    'micro:bit firmware, not on a V1. The blocks stay in the pack, marked as needing it.'}
                description="MakeCode import report: the micro:bit is a V1, which cannot run extension C++"
                id="gui.packLibrary.makecode.native.v1"
            />
        );
    case 'esp-runtime':
        return (
            <FormattedMessage
                defaultMessage={'Not built: on this board, C++ from extensions runs with a SpotPear firmware that ' +
                    'has the ESP32 runtime for MakeCode C++ (SpotPear ESP ABI), and your board runs an older ' +
                    'firmware. Update it, then import the extension again. The blocks stay in the pack, marked as ' +
                    'not on this board.'}
                description={'MakeCode import report: the ESP32 board\'s firmware has no runtime for extension ' +
                    'C++, so no C++ was built'}
                id="gui.packLibrary.makecode.native.espRuntime"
            />
        );
    case 'esp-unknown':
        return (
            <FormattedMessage
                defaultMessage={'Not built: this board has not been connected yet, so it is not known whether its ' +
                    'firmware has the ESP32 runtime for MakeCode C++. Connect it, then import the extension ' +
                    'again. The blocks stay in the pack, marked as not on this board.'}
                description="MakeCode import report: the ESP32 board was not seen yet, so no C++ was built"
                id="gui.packLibrary.makecode.native.espUnknown"
            />
        );
    case 'not-microbit':
        return (
            <FormattedMessage
                defaultMessage={'Not built: C++ from extensions runs on a micro:bit V2 with the SpotPear ' +
                    'micro:bit firmware. Choose the micro:bit as your board to build it.'}
                description="MakeCode import report: the selected board is not a micro:bit"
                id="gui.packLibrary.makecode.native.notMicrobit"
            />
        );
    default:
        return (
            <FormattedMessage
                defaultMessage={'Not built: these blocks need the SpotPear micro:bit firmware (V2), and no ' +
                    'micro:bit has been connected yet. They stay in the pack, marked as needing it.'}
                description="MakeCode import report: no micro:bit was seen yet, so no C++ was built"
                id="gui.packLibrary.makecode.native.unknown"
            />
        );
    }
};

/**
 * The C++ of the extension: what calls it, and whether it was built for the board.
 * @param {object} props - `report`, `native` (the import's C++ part, null when not looked at)
 * @returns {React.ReactElement} the section
 */
const NativeSection = ({report, native}) => {
    const built = native && (native.state === 'built' || native.state === 'partial');
    const logs = native ? native.modules.filter(module => module.error && module.log) : [];
    const advice = native && ['official', 'unknown'].includes(native.state);
    return (
        <section
            data-native-state={native ? native.state : 'none'}
            data-section="native"
        >
            <div className={styles.subheading}>
                <FormattedMessage
                    defaultMessage="C++: {count, plural, one {# function runs} other {# functions run}} C++ from the extension" // eslint-disable-line @stylistic/max-len
                    description="Heading of the C++ part of the MakeCode import report"
                    id="gui.packLibrary.makecode.native.heading"
                    values={{count: report.native.length}}
                />
            </div>
            {native ? <p className={built ? styles.nativeBuilt : styles.nativeNeeded}>{nativeStatus(native)}</p> : null}
            {advice ? <p className={styles.nativeHow}>{INSTALL_HOW}</p> : null}
            <ul className={styles.list}>
                {built ? native.modules.map(module => (module.error ? (
                    <li
                        data-native-module={module.module}
                        key={module.module}
                    >
                        <code>{`${module.module}.mpy`}</code>
                        {' '}
                        <FormattedMessage
                            defaultMessage="did not compile: {error}"
                            description="MakeCode import report: a native module whose C++ did not compile. {error} is in English" // eslint-disable-line @stylistic/max-len
                            id="gui.packLibrary.makecode.native.moduleFailed"
                            values={{error: module.error}}
                        />
                    </li>
                ) : (
                    <li
                        data-native-module={module.module}
                        key={module.module}
                    >
                        <code>{`${module.module}.mpy`}</code>
                        {' '}
                        <FormattedMessage
                            defaultMessage="({size} bytes): {functions}"
                            description="A native module built from a MakeCode extension's C++: its size and functions"
                            id="gui.packLibrary.makecode.native.module"
                            values={{size: module.size, functions: module.functions.join(', ')}}
                        />
                        {module.missing && module.missing.length ? (
                            <div className={styles.nativeMissing}>
                                <FormattedMessage
                                    defaultMessage="Not built (types not supported yet): {functions}"
                                    description="MakeCode import report: C++ functions the native module lacks"
                                    id="gui.packLibrary.makecode.native.missing"
                                    values={{functions: module.missing.join(', ')}}
                                />
                            </div>
                        ) : null}
                    </li>
                ))) : report.native.map(item => (
                    <li key={item.shim}>
                        <code>{item.name}</code>{' → '}<code>{item.module}</code>
                    </li>
                ))}
                {report.native.length ? null : (
                    <li><code>{report.cppFiles.join(', ')}</code></li>
                )}
            </ul>
            {report.nativeBlocks && report.nativeBlocks.length ? (
                <p className={styles.nativeBlocks}>
                    <FormattedMessage
                        defaultMessage="Blocks that run C++: {blocks}"
                        description="MakeCode import report: the blocks that need the native modules"
                        id="gui.packLibrary.makecode.native.blocks"
                        values={{blocks: report.nativeBlocks.join(', ')}}
                    />
                </p>
            ) : null}
            {logs.map(module => (
                <details
                    className={styles.log}
                    data-native-log={module.module}
                    key={module.module}
                >
                    <summary>
                        <FormattedMessage
                            defaultMessage="The compiler's messages for {module}"
                            description="MakeCode import report: opens the C++ compiler's full output for a module"
                            id="gui.packLibrary.makecode.native.log"
                            values={{module: module.module}}
                        />
                    </summary>
                    <pre>{module.log}</pre>
                </details>
            ))}
        </section>
    );
};

NativeSection.propTypes = {
    native: PropTypes.shape({
        abi: PropTypes.number,
        chip: PropTypes.string,
        code: PropTypes.string,
        error: PropTypes.string,
        kind: PropTypes.string,
        modules: PropTypes.arrayOf(PropTypes.object),
        state: PropTypes.string
    }),
    report: PropTypes.object.isRequired
};

/**
 * What became of an extension the imported one depends on.
 * @param {object} dep - the report's dependency (`status`, `note`, `pack`)
 * @param {Array<object>} dependencies - the dependencies imported as drafts (`id`, `name`, `report`, `native`)
 * @returns {React.ReactElement} the sentence
 */
const dependencyStatus = (dep, dependencies) => {
    if (dep.status === 'mapped') {
        return (
            <FormattedMessage
                defaultMessage="translated to MicroPython's own module ({note})"
                description="MakeCode import report: a dependency mapped to a MicroPython module. {note} is in English"
                id="gui.packLibrary.makecode.dependency.mapped"
                values={{note: dep.note || ''}}
            />
        );
    }
    if (dep.status === 'imported') {
        const draft = dependencies.find(each => each.id === dep.pack);
        const report = draft && draft.report;
        return (
            <FormattedMessage
                defaultMessage={'imported as the draft pack {name} ({blocks} blocks, {flagged} left out), added ' +
                    'with this one'}
                description="MakeCode import report: a dependency imported as a draft pack of its own"
                id="gui.packLibrary.makecode.dependency.imported"
                values={{
                    name: draft ? draft.name : dep.pack,
                    blocks: report ? report.blockCount : 0,
                    flagged: report ? report.flagged.length : 0
                }}
            />
        );
    }
    return (
        <FormattedMessage
            defaultMessage="not imported: {reason}. Calls into it are left out."
            description="MakeCode import report: a dependency that was not imported. {reason} is in English"
            id="gui.packLibrary.makecode.dependency.notImported"
            values={{reason: dep.note || dep.kind}}
        />
    );
};

const MakeCodeReport = ({report, native, requests, rateLimit, dependencies}) => {
    const ext = report.extension;
    const others = report.dependencies.filter(dep => dep.kind !== 'core');
    return (
        <div
            className={styles.report}
            id="makecodeReport"
        >
            <div className={styles.heading}>
                <FormattedMessage
                    defaultMessage="Imported from MakeCode: {name} {version}"
                    description="Heading of the report shown after a MakeCode extension was imported"
                    id="gui.packLibrary.makecode.title"
                    values={{name: ext.name, version: ext.version}}
                />
            </div>
            <p className={styles.draft}>
                <FormattedMessage
                    defaultMessage={'This is a draft that nobody has checked: its Python was translated by ' +
                        'machine. Only add extensions from people you trust, and try the blocks carefully: the ' +
                        'driver runs on your board.'}
                    description="Warning in the MakeCode import report: the pack is an unchecked draft"
                    id="gui.packLibrary.makecode.draft"
                />
            </p>
            <ul className={styles.counts}>
                <li data-count="blocks">
                    <FormattedMessage
                        defaultMessage="Blocks: {count}"
                        description="Number of blocks in an imported MakeCode extension"
                        id="gui.packLibrary.makecode.blocks"
                        values={{count: report.blockCount}}
                    />
                </li>
                <li data-count="translated">
                    <FormattedMessage
                        defaultMessage="Functions translated: {count}"
                        description="Number of functions of a MakeCode extension translated to Python"
                        id="gui.packLibrary.makecode.translated"
                        values={{count: report.translated.length}}
                    />
                </li>
                <li data-count="flagged">
                    <FormattedMessage
                        defaultMessage="Left out: {count}"
                        description="Number of pieces of a MakeCode extension's code that were not translated"
                        id="gui.packLibrary.makecode.flaggedCount"
                        values={{count: report.flagged.length}}
                    />
                </li>
                <li data-count="languages">
                    <FormattedMessage
                        defaultMessage="Block translations: {languages}"
                        description="Languages of the block texts found in a MakeCode extension"
                        id="gui.packLibrary.makecode.languages"
                        values={{languages: report.languages.join(', ') || '-'}}
                    />
                </li>
            </ul>
            {report.flagged.length ? (
                <section data-section="flagged">
                    <div className={styles.subheading}>
                        <FormattedMessage
                            defaultMessage={'Left out: using these raises an error on the board until someone ' +
                                'translates them'}
                            description="Heading of the list of code a MakeCode import could not translate"
                            id="gui.packLibrary.makecode.flagged"
                        />
                    </div>
                    <ul className={styles.list}>
                        {report.flagged.map((item, i) => (
                            <li key={i}>
                                <code>{item.name}</code>{` (${item.where}): ${item.reason}`}
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}
            {report.native.length || report.cppFiles.length ? (
                <NativeSection
                    native={native}
                    report={report}
                />
            ) : null}
            {(report.targets || []).map(target => (
                <section
                    data-section={`target-${target.name}`}
                    key={target.name}
                >
                    <div className={styles.subheading}>
                        <FormattedMessage
                            defaultMessage={'On the SpotPear ESP32 boards: {working} of {count} blocks work, ' +
                                'with a driver of their own'}
                            description={'Heading of the part of a MakeCode import report about the ESP32 boards: ' +
                                'how many of the imported blocks work there'}
                            id="gui.packLibrary.makecode.target.esp32"
                            values={{working: report.blockCount - target.unavailable.length, count: report.blockCount}}
                        />
                    </div>
                    {target.unavailable.length ? (
                        <React.Fragment>
                            <FormattedMessage
                                defaultMessage="Left out on these boards (shown with ✗ there):"
                                description={'Before the list of imported blocks that do not work on the ESP32 ' +
                                    'boards, each with why'}
                                id="gui.packLibrary.makecode.target.leftOut"
                            />
                            <ul className={styles.list}>
                                {target.unavailable.map(item => (
                                    <li
                                        data-unavailable={item.opcode}
                                        key={item.opcode}
                                    >
                                        <code>{item.opcode}</code>{`: ${item.reason}`}
                                    </li>
                                ))}
                            </ul>
                        </React.Fragment>
                    ) : null}
                </section>
            ))}
            {report.events.length ? (
                <section data-section="events">
                    <div className={styles.subheading}>
                        <FormattedMessage
                            defaultMessage={'Event blocks: {hats} of {count} became hat blocks (in Events); the ' +
                                'others are left out'}
                            description="Heading of the list of a MakeCode extension's event blocks"
                            id="gui.packLibrary.makecode.eventHats"
                            values={{hats: report.events.filter(item => item.hat).length, count: report.events.length}}
                        />
                    </div>
                    <ul className={styles.list}>
                        {report.events.map(item => (
                            <li
                                data-event-hat={item.hat || ''}
                                key={item.name}
                            >
                                <code>{item.name}</code>{item.block ? `: ${item.block}` : ''}
                                {item.hat ? null : ` (${item.reason})`}
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}
            {report.droppedBlocks.length ? (
                <section data-section="dropped">
                    <div className={styles.subheading}>
                        <FormattedMessage
                            defaultMessage="Blocks left out because they are not valid"
                            description="Heading of the list of blocks a MakeCode import dropped"
                            id="gui.packLibrary.makecode.dropped"
                        />
                    </div>
                    <ul className={styles.list}>
                        {report.droppedBlocks.map(item => (
                            <li key={item.opcode}><code>{item.opcode}</code>{`: ${item.reason}`}</li>
                        ))}
                    </ul>
                </section>
            ) : null}
            {others.length ? (
                <section data-section="dependencies">
                    <div className={styles.subheading}>
                        <FormattedMessage
                            defaultMessage="Other extensions it uses"
                            description="Heading of the list of extensions a MakeCode extension depends on"
                            id="gui.packLibrary.makecode.dependencyList"
                        />
                    </div>
                    <ul className={styles.list}>
                        {others.map(dep => (
                            <li
                                data-dependency={dep.name}
                                data-status={dep.status}
                                key={dep.name}
                            >
                                <code>{dep.name}</code>{` (${dep.spec}): `}
                                {dependencyStatus(dep, dependencies)}
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}
            {report.warnings.length ? (
                <section data-section="notes">
                    <div className={styles.subheading}>
                        <FormattedMessage
                            defaultMessage="Notes"
                            description="Heading of the importer's notes in the MakeCode import report"
                            id="gui.packLibrary.makecode.notes"
                        />
                    </div>
                    <ul className={styles.list}>
                        {report.warnings.map((note, i) => <li key={i}>{note}</li>)}
                    </ul>
                </section>
            ) : null}
            <p className={styles.requests}>
                <FormattedMessage
                    defaultMessage="GitHub requests: {count}"
                    description="How many requests to GitHub a MakeCode import made"
                    id="gui.packLibrary.makecode.requests"
                    values={{count: requests}}
                />
                {rateLimit ? (
                    <React.Fragment>
                        {' · '}
                        <FormattedMessage
                            defaultMessage="{remaining} of {limit} GitHub API requests left this hour"
                            description="GitHub's limit of requests without signing in, after a MakeCode import"
                            id="gui.packLibrary.makecode.rateLimit"
                            values={{remaining: rateLimit.remaining, limit: rateLimit.limit}}
                        />
                    </React.Fragment>
                ) : null}
            </p>
        </div>
    );
};

MakeCodeReport.propTypes = {
    dependencies: PropTypes.arrayOf(PropTypes.shape({
        id: PropTypes.string,
        name: PropTypes.string,
        report: PropTypes.object
    })),
    native: NativeSection.propTypes.native,
    rateLimit: PropTypes.shape({limit: PropTypes.number, remaining: PropTypes.number}),
    report: PropTypes.shape({
        blockCount: PropTypes.number,
        cppFiles: PropTypes.arrayOf(PropTypes.string),
        dependencies: PropTypes.arrayOf(PropTypes.shape({
            kind: PropTypes.string,
            name: PropTypes.string,
            note: PropTypes.string,
            pack: PropTypes.string,
            status: PropTypes.string
        })),
        droppedBlocks: PropTypes.arrayOf(PropTypes.shape({opcode: PropTypes.string, reason: PropTypes.string})),
        events: PropTypes.arrayOf(PropTypes.shape({
            block: PropTypes.string,
            hat: PropTypes.string,
            name: PropTypes.string,
            reason: PropTypes.string
        })),
        extension: PropTypes.shape({name: PropTypes.string, version: PropTypes.string}),
        flagged: PropTypes.arrayOf(PropTypes.shape({
            name: PropTypes.string,
            reason: PropTypes.string,
            where: PropTypes.string
        })),
        languages: PropTypes.arrayOf(PropTypes.string),
        native: PropTypes.arrayOf(PropTypes.shape({module: PropTypes.string, name: PropTypes.string})),
        nativeBlocks: PropTypes.arrayOf(PropTypes.string),
        targets: PropTypes.arrayOf(PropTypes.shape({
            name: PropTypes.string,
            unavailable: PropTypes.arrayOf(PropTypes.shape({opcode: PropTypes.string, reason: PropTypes.string}))
        })),
        translated: PropTypes.arrayOf(PropTypes.string),
        warnings: PropTypes.arrayOf(PropTypes.string)
    }).isRequired,
    requests: PropTypes.number
};

MakeCodeReport.defaultProps = {
    dependencies: [],
    native: null,
    rateLimit: null,
    requests: 0
};

export default MakeCodeReport;
