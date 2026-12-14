import fs from 'fs';
import path from 'path';
import {transformFileSync} from '@babel/core';
import {createIntl} from 'react-intl';
import {bundledRules, findingSentences} from '@spotpear/boards';
import {
    spotpearLocales,
    translateVerdict,
    translateVerdicts,
    withSpotpearMessages
} from '../../../src/lib/spotpear-l10n';

const LANGUAGES = ['de', 'es', 'ja', 'ko', 'zh-cn', 'zh-tw'];
const SRC = path.resolve(__dirname, '../../../src');
// The messages SpotPear's language files translate: those of the Wiring tab and its menu.
const OURS = /^gui\.wiring\.|^gui\.aria\.wiringPanel$|^gui\.gui\.wiringTab$|^gui\.menuBar\.wiring/;
const MENTIONS = /gui\.wiring\.|gui\.aria\.wiringPanel|gui\.gui\.wiringTab|gui\.menuBar\.wiring/;

const sourceFiles = dir => fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.jsx?$/.test(entry.name) && MENTIONS.test(fs.readFileSync(file, 'utf8')) ? [file] : [];
});

/**
 * The English messages as the build extracts them.
 * @returns {object} message id -> English text
 */
const englishMessages = () => {
    const english = {};
    for (const file of sourceFiles(SRC)) {
        const made = transformFileSync(file, {
            babelrc: false,
            configFile: false,
            presets: ['@babel/preset-react'],
            plugins: ['react-intl']
        });
        for (const message of made.metadata['react-intl'].messages) {
            if (OURS.test(message.id)) english[message.id] = message.defaultMessage;
        }
    }
    return english;
};

/**
 * The values a message is filled with, by kind.
 * @param {string} text - an English message
 * @returns {{plain: Array<string>, plural: Array<string>}} the names of its values
 */
const argumentsOf = text => ({
    plain: [...text.matchAll(/\{([a-zA-Z]+)\}/g)].map(match => match[1]),
    plural: [...text.matchAll(/\{([a-zA-Z]+), plural,/g)].map(match => match[1])
});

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
 * @param {string} sentence - a sentence of the wiring checker
 * @returns {string} its placeholders, each once, sorted
 */
const placeholders = sentence => [...new Set(sentence.match(/\{[a-zA-Z.]+\}/g) || [])].sort().join();

describe('SpotPear texts in the languages of the app', () => {
    const english = englishMessages();
    const sentences = findingSentences(bundledRules());

    test('the wiring messages are found in the source', () => {
        expect(Object.keys(english).length).toBeGreaterThan(100);
        expect(english['gui.gui.wiringTab']).toBe('Wiring');
    });

    test.each(LANGUAGES)('%s has every message of the Wiring tab, with its placeholders', language => {
        const {messages} = spotpearLocales[language];
        const problems = [];
        for (const [id, text] of Object.entries(english)) {
            if (typeof messages[id] !== 'string' || messages[id].trim() === '') {
                problems.push(`${id}: missing`);
                continue;
            }
            const problem = messageProblem(language, text, messages[id]);
            if (problem) problems.push(`${id}: ${problem}`);
        }
        for (const id of Object.keys(messages)) {
            if (!Object.hasOwn(english, id)) problems.push(`${id}: no such message`);
        }
        expect(problems).toEqual([]);
    });

    test.each(LANGUAGES)('%s has every sentence of the wiring checker, with its placeholders', language => {
        const {findings} = spotpearLocales[language];
        const problems = [];
        for (const sentence of sentences) {
            if (typeof findings[sentence] !== 'string') problems.push(`${sentence}: missing`);
            else if (placeholders(findings[sentence]) !== placeholders(sentence)) {
                problems.push(`${sentence}: placeholders differ`);
            }
        }
        for (const sentence of Object.keys(findings)) {
            if (!sentences.includes(sentence)) problems.push(`${sentence}: no such sentence`);
        }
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

    describe('findings', () => {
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
