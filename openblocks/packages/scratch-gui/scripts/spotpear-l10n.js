/**
 * OpenBlock / SpotPear: the English reference of the language packs (`src/lib/spotpear-l10n/locales/en.json`).
 * It lists every text of SpotPear's own that a language pack translates, gathered from where the text is made:
 *   messages   the interface messages that upstream Scratch does not have, read out of the source as the build
 *              reads them (with `notes`, what each is for)
 *   findings   the sentences of the wiring checker under the bundled rules
 *   sentences  sentences with values that the VM and the pin plan make (`english.json`)
 *   texts      texts said as they are: the words of the bundled boards' and packs' blocks, their categories and
 *              menus, the packs' names and descriptions, the boards' descriptions, versions, pin notes (what a
 *              board uses a pin for included) and settings, and the single words of `english.json`
 * Run `npm run spotpear:l10n` after adding or changing a text; a unit test fails while the file is out of date
 * or a language lacks one of its texts. To start a new language, copy `en.json`, translate the values and add
 * the file to `src/lib/spotpear-l10n/index.js`.
 */
const fs = require('fs');
const path = require('path');
const {transformFileSync} = require('@babel/core');
const boards = require('@spotpear/boards');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const ENGLISH = path.join(SRC, 'lib/spotpear-l10n/english.json');
const REFERENCE = path.join(SRC, 'lib/spotpear-l10n/locales/en.json');

// Upstream's interface messages, from the file its bundle is made of (the unit tests stand a short list in for
// the bundle).
const upstreamIds = () => new Set(Object.keys(require('scratch-l10n/editor/interface/en.json')));

const sourceFiles = dir => fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.jsx?$/.test(entry.name) && /defineMessages|FormattedMessage/.test(fs.readFileSync(file, 'utf8')) ?
        [file] : [];
});

/**
 * SpotPear's interface messages as the build extracts them.
 * @returns {{messages: object, notes: object}} message id -> English text, and message id -> what it is for
 */
const ownMessages = () => {
    const upstream = upstreamIds();
    const found = {};
    for (const file of sourceFiles(SRC)) {
        const made = transformFileSync(file, {
            babelrc: false,
            configFile: false,
            presets: ['@babel/preset-react'],
            plugins: ['react-intl']
        });
        for (const message of made.metadata['react-intl'].messages) {
            if (!upstream.has(message.id)) found[message.id] = message;
        }
    }
    const messages = {};
    const notes = {};
    Object.keys(found).sort()
        .forEach(id => {
            messages[id] = found[id].defaultMessage;
            if (found[id].description) notes[id] = found[id].description;
        });
    return {messages, notes};
};

/**
 * The texts of the bundled boards, packs and parts that are said as they are.
 * @returns {Array<string>} the texts, each once, in the order they are met
 */
const bundledTexts = () => {
    const out = new Set();
    const add = text => {
        if (typeof text === 'string' && boards.hasWords(text)) out.add(text);
    };
    const all = boards.loadBundledBoards();
    // What a pin menu says of a pin the board uses itself, "P3 (LED Col 1)": said with a sentence, not as a text.
    const composed = new Set();
    for (const board of all) {
        add(board.manifest.description);
        boards.settingTexts(board.manifest).forEach(add); // the Board settings dialog
        // A board with versions (the micro:bit V1 and V2) is read once per version: what a pin is used for
        // differs. A pin menu says it with the sentence "{pin} ({function})" of english.json, so the pack has
        // the function alone.
        const versions = boards.boardVariants(board.manifest);
        const manifests = versions.length ?
            versions.map(version => boards.withVariant(board.manifest, version.id)) : [board.manifest];
        versions.forEach(version => {
            add(version.description);
            add(version.looks); // under the version's picture in the comparison of versions (docs/design-kits.md)
            (version.lacks || []).forEach(lack => add(lack.label));
        });
        manifests.forEach(manifest => (manifest.pins || []).forEach(pin => {
            add(pin.function);
            add(pin.remedy);
            if (pin.function) composed.add(boards.pinMenuText(pin));
        }));
        manifests.forEach(manifest => boards.deviceInfoTexts(boards.toDeviceInfo(manifest, board.blocks))
            .filter(text => !composed.has(text))
            .forEach(add));
        boards.hatTexts(board.blocks).forEach(add);
    }
    for (const pack of boards.loadBundledPacks()) {
        add(pack.pack.name);
        add(pack.pack.description);
        // A pack's menus take their pins from a board it is made for.
        const board = all.find(entry => (pack.pack.boards || []).includes(entry.id)) || all[0];
        boards.deviceInfoTexts(boards.toDeviceInfo(board.manifest, pack.blocks))
            .filter(text => !composed.has(text))
            .forEach(add);
        boards.hatTexts(pack.blocks).forEach(add);
    }
    const parts = boards.loadBundledParts();
    for (const part of Object.values(parts)) {
        if (part.kind !== 'board') continue;
        Object.values(part.pins).forEach(pin => add(pin.note));
        Object.values(part.controls || {}).forEach(control => add(control.note));
    }
    // A kit's parts say in the comparison of versions what they do with the board's pins: their pins' notes.
    // The kit's own name, description and notes carry their translations in kit.yaml.
    for (const {kit} of boards.loadBundledKits()) {
        (kit.parts || []).forEach(entry => {
            const part = parts[entry.part];
            if (part) Object.values(part.pins).forEach(pin => add(pin.note));
        });
    }
    // The comparison's texts that carry no values; those with values are sentences.
    boards.COMPARE_SENTENCES.filter(text => !text.includes('{')).forEach(add);
    return [...out];
};

const same = list => Object.fromEntries(list.map(text => [text, text]));

/**
 * The English reference as it follows from the source today.
 * @returns {object} `{_meta, messages, notes, findings, sentences, texts}`
 */
const englishPack = () => {
    const english = JSON.parse(fs.readFileSync(ENGLISH, 'utf8'));
    const {messages, notes} = ownMessages();
    return {
        _meta: {
            language: 'English',
            status: 'reference',
            note: 'Made by `npm run spotpear:l10n` from the source: do not edit. A language pack is a copy of ' +
                'this file with the values translated; `notes` (what a message is for) is left out of it.'
        },
        messages,
        notes,
        findings: same(boards.findingSentences(boards.bundledRules())),
        sentences: same([...new Set([...english.sentences,
            ...boards.COMPARE_SENTENCES.filter(text => text.includes('{'))])]),
        texts: same([...new Set([...bundledTexts(), ...english.texts])])
    };
};

module.exports = {REFERENCE, englishPack};

if (require.main === module) {
    const pack = englishPack();
    fs.writeFileSync(REFERENCE, `${JSON.stringify(pack, null, 4)}\n`);
    const count = section => Object.keys(pack[section]).length;
    // eslint-disable-next-line no-console
    console.log(`${path.relative(ROOT, REFERENCE)}: ${count('messages')} messages, ${count('findings')} findings, ` +
        `${count('sentences')} sentences, ${count('texts')} texts`);
}
