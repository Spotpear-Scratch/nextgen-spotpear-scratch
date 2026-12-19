import fs from 'fs';
import {createIntl} from 'react-intl';
import {
    blockTooltip,
    bundledRules,
    checkCapabilities,
    computePinPlan,
    engineItems,
    findingSentences,
    getBundledBoard,
    hasWords,
    loadBundledPacks,
    makeTranslator,
    planMeta,
    projectPlaceholder,
    sameArguments
} from '@spotpear/boards';
import {classifyBoard} from '../../../../scratch-vm/src/devices/board-compatibility';
import {REFERENCE, englishPack} from '../../../scripts/spotpear-l10n';
import {
    spotpearLocales,
    textPackFor,
    translateText,
    translateVerdict,
    translateVerdicts,
    withSpotpearMessages
} from '../../../src/lib/spotpear-l10n';

const LANGUAGES = ['de', 'es', 'ja', 'ko', 'zh-cn', 'zh-tw'];

/**
 * The values a message is filled with, by kind.
 * @param {string} text - an English message
 * @returns {{plain: Array<string>, plural: Array<string>}} the names of its values
 */
const argumentsOf = text => {
    const plural = [...text.matchAll(/\{([a-zA-Z]+), plural,/g)].map(match => match[1]);
    // A count written out inside its own plural ("{count} blocks") is a number, not a name to look for.
    const plain = [...text.matchAll(/\{([a-zA-Z]+)\}/g)].map(match => match[1]).filter(name => !plural.includes(name));
    return {plain, plural};
};

/**
 * Says what is wrong with a translated message: it has to be a message react-intl can read, ask for no value
 * the English one does not get, and show every value the English one shows.
 * @param {string} language - the language
 * @param {string} english - the English message
 * @param {string} translated - the translation
 * @returns {?string} the problem, or null
 */
const messageProblem = (language, english, translated) => {
    const {plain, plural} = argumentsOf(english);
    const values = {};
    plain.forEach(name => {
        values[name] = `<${name}>`;
    });
    plural.forEach(name => {
        values[name] = 2;
    });
    let problem = null;
    const intl = createIntl({
        locale: language,
        messages: {m: translated},
        onError: error => {
            problem = error.message.replace(/\s+/g, ' ');
        }
    });
    const said = intl.formatMessage({id: 'm'}, values);
    if (problem) return problem;
    const lost = plain.filter(name => !said.includes(`<${name}>`));
    if (lost.length) return `does not show ${lost.join(', ')}`;
    const unplural = plural.filter(name => !translated.includes(`{${name}, plural,`));
    return unplural.length ? `${unplural.join(', ')} is not a plural` : null;
};

/**
 * @param {string} sentence - a sentence with values
 * @returns {string} its placeholders, each once, sorted
 */
const placeholders = sentence => [...new Set(sentence.match(/\{[a-zA-Z.]+\}/g) || [])].sort().join();

/**
 * What a section of a language pack lacks or has too much of, with a check of each translation.
 * @param {object} english - the section of the reference
 * @param {object} translated - the section of the pack
 * @param {function(string, string): ?string} check - (English text, translation) -> the problem, or null
 * @returns {Array<string>} the problems
 */
const sectionProblems = (english, translated, check) => {
    const problems = [];
    for (const [key, text] of Object.entries(english)) {
        const said = (translated || {})[key];
        if (typeof said !== 'string' || said.trim() === '') {
            problems.push(`${key}: missing`);
            continue;
        }
        const problem = check(text, said);
        if (problem) problems.push(`${key}: ${problem}`);
    }
    for (const key of Object.keys(translated || {})) {
        if (!Object.hasOwn(english, key)) problems.push(`${key}: not in the English reference`);
    }
    return problems;
};

describe('the language packs', () => {
    const reference = JSON.parse(fs.readFileSync(REFERENCE, 'utf8'));

    test('the English reference is what the source says today (npm run spotpear:l10n)', () => {
        expect(englishPack()).toEqual(reference);
    });

    test('the reference holds SpotPear\'s texts, and none of upstream\'s', () => {
        expect(Object.keys(reference.messages).length).toBeGreaterThan(300);
        expect(reference.messages['gui.gui.wiringTab']).toBe('Wiring');
        expect(reference.messages['gui.connection.scanning.lookingforperipherals']).toBeUndefined();
        expect(Object.keys(reference.findings)).toEqual(findingSentences(bundledRules()));
        expect(reference.texts['set digital pin [PIN] out [LEVEL]']).toBe('set digital pin [PIN] out [LEVEL]');
        expect(reference.texts.IO6).toBeUndefined();
    });

    test.each(LANGUAGES)('%s has every interface message, with its values', language => {
        const problems = sectionProblems(reference.messages, spotpearLocales[language].messages,
            (english, said) => messageProblem(language, english, said));
        expect(problems).toEqual([]);
    });

    test.each(LANGUAGES)('%s has every sentence of the wiring checker, with its placeholders', language => {
        const problems = sectionProblems(reference.findings, spotpearLocales[language].findings,
            (english, said) => (placeholders(said) === placeholders(english) ? null : 'placeholders differ'));
        expect(problems).toEqual([]);
    });

    test.each(LANGUAGES)('%s has every sentence of the VM and the pin plan, with its placeholders', language => {
        const problems = sectionProblems(reference.sentences, spotpearLocales[language].sentences,
            (english, said) => (placeholders(said) === placeholders(english) ? null : 'placeholders differ'));
        expect(problems).toEqual([]);
    });

    test.each(LANGUAGES)('%s has every text of the blocks and menus, with its arguments', language => {
        const problems = sectionProblems(reference.texts, spotpearLocales[language].texts, (english, said) => {
            if (!sameArguments(english, said)) return 'its [ARGUMENTS] differ';
            return /[{}]/.test(said) ? 'a text takes no values' : null;
        });
        expect(problems).toEqual([]);
    });

    test('a translation that drops a value, asks for another or is not a message is caught', () => {
        const source = 'Remove {name} from {count, plural, one {# list} other {# lists}}?';
        expect(messageProblem('de', source, '{name} aus {count, plural, one {# Liste} other {# Listen}}?')).toBeNull();
        expect(messageProblem('de', source, 'Aus {count, plural, one {# Liste} other {# Listen}}?'))
            .toBe('does not show name');
        expect(messageProblem('de', source, '{name} aus {count} Listen?')).toBe('count is not a plural');
        expect(messageProblem('de', source, '{name} {wer} {count, plural, other {#}}')).toMatch(/wer/);
        expect(messageProblem('de', source, '{name} {count, plural, one {# Liste}')).not.toBeNull();
    });

    test.each(LANGUAGES)('%s says that nobody has reviewed it yet', language => {
        expect(spotpearLocales[language]._meta.status).toBe('machine-drafted, not reviewed');
    });

    test('SpotPear\'s messages are laid over upstream\'s, language by language', () => {
        const merged = withSpotpearMessages({
            de: {'gui.menuBar.file': 'Datei', 'gui.gui.wiringTab': 'old'},
            fr: {'gui.menuBar.file': 'Fichier'}
        });
        expect(merged.de['gui.menuBar.file']).toBe('Datei');
        expect(merged.de['gui.gui.wiringTab']).toBe(spotpearLocales.de.messages['gui.gui.wiringTab']);
        expect(merged.fr).toEqual({'gui.menuBar.file': 'Fichier'});
        expect(merged.ja['gui.gui.wiringTab']).toBe(spotpearLocales.ja.messages['gui.gui.wiringTab']);
    });

    test('a variant without a file of its own reads its language\'s: Latin American Spanish reads Spanish', () => {
        const merged = withSpotpearMessages({'es-419': {'gui.menuBar.file': 'Archivo'}, 'pt-br': {}});
        expect(merged['es-419']['gui.menuBar.file']).toBe('Archivo');
        expect(merged['es-419']['gui.gui.wiringTab']).toBe(spotpearLocales.es.messages['gui.gui.wiringTab']);
        expect(merged['pt-br']).toEqual({});
        expect(textPackFor('es-419').texts).toBe(spotpearLocales.es.texts);
        expect(textPackFor('ja-Hira').texts).toBe(spotpearLocales.ja.texts);
        expect(textPackFor('pt-br')).toBeNull();
        expect(translateText('none', 'es-419')).toBe(spotpearLocales.es.texts.none);
        expect(translateText('none', 'fr')).toBe('none');
    });

    describe('what the VM and the pin plan say is found in the reference', () => {
        // Every English sentence stands for itself with a mark, so a text that was recognised shows it.
        const marked = makeTranslator({
            sentences: Object.fromEntries(Object.keys(reference.sentences).map(key => [key, `«${key}»`])),
            texts: Object.fromEntries(Object.keys(reference.texts).map(key => [key, `«${key}»`]))
        });
        // A text without words (a chip's name such as "BME280", a pack named after it) is said as it is, as the
        // reference leaves it out.
        const unknown = texts => texts.filter(text => hasWords(text) && !marked(text).startsWith('«'));

        test('the pin plan', () => {
            const c3 = getBundledBoard('spotpear-c3-minitv-144');
            const device = c3.manifest.deviceId;
            const meta = planMeta(c3.blocks, device);
            const block = (id, category, opcode, fields = {}) => ({id, type: `${device}_${category}_${opcode}`, fields});
            const issues = blocks => Object.values(computePinPlan(blocks, meta, c3.manifest).issues).flat();
            const said = [
                ...issues([
                    block('a', 'pin', 'setDigitalOutput', {PIN: '0', LEVEL: '1'}),
                    block('b', 'engines', 'enableI2c', {N: '1', SDA: '2', SCL: '5', FREQ: '100'}),
                    block('c', 'pin', 'setDigitalOutput', {PIN: '2', LEVEL: '1'}),
                    block('d', 'engines', 'enableUart', {N: '1', TX: '2', RX: '1', BAUD: '9600'}),
                    block('e', 'engines', 'enableI2c', {N: '1', SDA: '1', SCL: '5', FREQ: '100'}),
                    block('f', 'engines', 'enableI2c', {N: '9', SDA: '3', SCL: '4', FREQ: '100'}),
                    block('g', 'engines', 'enableI2c', {N: '', SDA: '3', SCL: '4', FREQ: '100'})
                ]),
                ...issues([
                    block('a', 'engines', 'i2cScan', {N: '2'}),
                    block('b', 'engines', 'i2cScan', {N: ''}),
                    block('c', 'sound', 'playTone', {}),
                    block('d', 'sound', 'soundOutput', {OUTPUT: ''}),
                    block('e', 'sound', 'soundOutput', {OUTPUT: 'buzzer:1'})
                ])
            ];
            expect(said.length).toBeGreaterThan(8);
            expect(unknown(said)).toEqual([]);
        });

        test('the hover text of the ✓ ? ✗ badges, for every block of the bundled boards and packs', () => {
            const said = new Set();
            const say = text => {
                said.add(text);
                return text;
            };
            ['spotpear-c3-minitv-144', 'spotpear-s3-lcd-128-box', 'spotpear-s3-amoled-143'].forEach(id => {
                const found = getBundledBoard(id);
                const board = {
                    id,
                    deviceId: found.manifest.deviceId,
                    name: found.manifest.name,
                    manifest: found.manifest,
                    blocks: found.blocks,
                    api: found.api
                };
                const packs = loadBundledPacks().filter(pack => (pack.pack.boards || []).includes(id));
                // without a board connected, and with one that answered but was not probed
                [null, {api: found.api, apiState: 'compatible', features: found.manifest.features, probe: null}]
                    .forEach(live => {
                        const report = checkCapabilities({board, packs, live, now: 0});
                        Object.keys(report.blocks).forEach(opcode => blockTooltip(report, opcode, say));
                        Object.values(report.packs).forEach(pack => pack.reasons.forEach(reason => say(reason.text)));
                    });
            });
            expect(said.size).toBeGreaterThan(8);
            expect(unknown([...said])).toEqual([]);
            expect(unknown([
                'Cannot be determined: 0 ok, 3 unknown, 0 cannot run',
                'Requires i2c, onewire',
                'not verified: connect a board to check it',
                'Not checked yet: select a board.',
                'needs API >=1.5, the board manifest says 1.4',
                'BMP280 not found: nothing answers at 0x76 / 0x77 on I2C bus 0'
            ])).toEqual([]);
        });

        test('the menus that are filled when they open', () => {
            const said = [
                ...engineItems('audio', []), ...engineItems('i2c', []),
                projectPlaceholder('sprites'), projectPlaceholder('sounds')
            ].map(item => item.text).concat(['Servo 1 (not on the diagram)', 'none', '(no assets)']);
            expect(unknown(said)).toEqual([]);
        });

        test('the connect policy and the upload gate', () => {
            const info = {board: 'c3', machine: 'SpotPear C3-1.44 (version 1)', firmwareVersion: 'abc', built: '2026-01-01'};
            const api = {apiVersion: '1.5'};
            const states = [
                classifyBoard({info: null, error: 'x', diagnosis: 'unreadable-port'}, null),
                classifyBoard({info: null, error: 'x', diagnosis: 'port-gone'}, null),
                classifyBoard({info: null, diagnosis: 'rom-download'}, null),
                classifyBoard({info: null}, null),
                classifyBoard({info: null, error: 'timeout'}, null),
                classifyBoard({info, api: null}, null),
                classifyBoard({info, api}, null),
                classifyBoard({info, api}, {version: 'def'}),
                classifyBoard({info, api}, {apiVersion: '2.0'}),
                classifyBoard({info, api}, {apiVersion: '1.6'}),
                classifyBoard({info, api}, {apiVersion: '1.5', version: 'abc'}),
                classifyBoard({info, api}, {apiVersion: '1.5', version: 'def'}),
                classifyBoard({info, api}, {apiVersion: '1.5', version: 'def', built: '2026-06-01'}),
                classifyBoard({info, api}, {apiVersion: '1.5', version: 'def', built: '2025-06-01'})
            ];
            expect(new Set(states.map(state => state.state)).size).toBeGreaterThan(6);
            expect(unknown(states.map(state => state.reason))).toEqual([]);
            expect(unknown(states.map(state => state.actionLabel).filter(Boolean))).toEqual([]);
            expect(unknown([
                'The program uses 1 block that cannot run on this board: sound: playTone',
                'The program uses 2 blocks that cannot run on this board: sound: playTone, pin: setPwmOutput',
                'Wiring: Servo 1 has no power.',
                'Board API 1.5, editor API 1.5; your image abc, new image def',
                '✗ Cannot upload:'
            ])).toEqual([]);
        });
    });

    describe('texts in a language', () => {
        test('a sentence of the pin plan is said with its values; another language or text is left', () => {
            const english = 'IO6 is not wired to a pin of the board: connect it on the Wiring tab';
            const german = translateText(english, 'de');
            expect(german).not.toBe(english);
            expect(german).toContain('IO6');
            expect(translateText(english, 'en')).toBe(english);
            expect(translateText(english, 'fr')).toBe(english);
            expect(translateText('a text nobody wrote', 'de')).toBe('a text nobody wrote');
            expect(textPackFor('en')).toBeNull();
            expect(textPackFor('ja').texts).toBe(spotpearLocales.ja.texts);
        });
    });

    describe('findings', () => {
        const sentences = findingSentences(bundledRules());
        const hint = sentences.find(sentence => sentence.startsWith('TX goes to'));
        const clash = {
            code: 'SIGNAL-CLASH',
            level: 'refuse',
            template: '{a} and {b} are both {a.role}: only one may be on a wire. {hint}',
            message: 'A TX and B TX are both uart.tx: only one may be on a wire.',
            pins: ['a:TX', 'b:TX'],
            parts: ['a', 'b'],
            values: {'a': 'A TX', 'b': 'B TX', 'a.role': 'uart.tx', hint}
        };

        test('a finding is said in the language, with the same names and values', () => {
            expect(typeof hint).toBe('string');
            const german = translateVerdict(clash, 'de');
            expect(german.message).toContain('A TX');
            expect(german.message).toContain('B TX');
            expect(german.message).toContain('uart.tx');
            expect(german.message).toContain(spotpearLocales.de.findings[hint]);
            expect(german.message).not.toMatch(/[{}]/);
            expect(german.message).not.toBe(clash.message);
            expect(german).toMatchObject({code: 'SIGNAL-CLASH', level: 'refuse', pins: ['a:TX', 'b:TX']});
            expect(clash.values.hint).toBe(hint);
        });
        test('English, a language without a file and a sentence of an added rule set stay as they are', () => {
            expect(translateVerdict(clash, 'en')).toBe(clash);
            expect(translateVerdict(clash, 'fr')).toBe(clash);
            const own = Object.assign({}, clash, {template: 'A sentence of a school\'s own rule.'});
            expect(translateVerdicts([own, clash], 'ja')[0]).toBe(own);
            expect(translateVerdicts([own, clash], 'ja')[1].message).not.toBe(clash.message);
        });
    });
});
