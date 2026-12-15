/**
 * OpenBlock / SpotPear: the language packs (docs/design-wiring.md decision 37). Upstream's language files
 * (scratch-l10n) know none of SpotPear's texts, so each language of the app has one file here,
 * `locales/<locale>.json`, with everything SpotPear says in that language:
 *   messages   interface messages by id, laid over upstream's for react-intl
 *   findings   the sentences of the wiring checker, by their English sentence
 *   sentences  sentences with values that the VM and the pin plan make (an upload refused, a pin claimed
 *              twice), by their English sentence
 *   texts      texts said as they are (the words of a board's blocks, its categories and menus, a pin's
 *              note), by the English text
 * `locales/en.json` is the reference, made from the source by `npm run spotpear:l10n`; it is not loaded. The
 * app's language is the one of Settings > Language. A variant without a file of its own takes its language's
 * (`es-419` reads `es`); a language without a file, and a text a file does not have, stay English.
 */
import {fillTemplate, makeTranslator} from '@spotpear/boards';

import de from './locales/de.json';
import es from './locales/es.json';
import ja from './locales/ja.json';
import ko from './locales/ko.json';
import zhCn from './locales/zh-cn.json';
import zhTw from './locales/zh-tw.json';

const LOCALES = {
    'de': de,
    'es': es,
    'ja': ja,
    'ko': ko,
    'zh-cn': zhCn,
    'zh-tw': zhTw
};

/**
 * The language pack a locale reads: its own, else the one of its language.
 * @param {string} locale - the app's language (`ja`, `es-419`)
 * @returns {?object} the pack, or null when SpotPear has none for the language
 */
const packOf = locale => (typeof locale === 'string' && (LOCALES[locale] || LOCALES[locale.split('-')[0]])) || null;

/**
 * Upstream's messages with SpotPear's laid over them.
 * @param {object} messagesByLocale - locale -> message id -> text (scratch-l10n's editor messages)
 * @returns {object} the same, each language SpotPear has a file for completed with it
 */
const withSpotpearMessages = messagesByLocale => {
    const out = Object.assign({}, messagesByLocale);
    [...Object.keys(messagesByLocale), ...Object.keys(LOCALES)].forEach(locale => {
        const pack = packOf(locale);
        if (pack) out[locale] = Object.assign({}, messagesByLocale[locale], pack.messages);
    });
    return out;
};

/**
 * What a language pack holds for the texts that are not interface messages.
 * @param {string} locale - the app's language
 * @returns {?{texts: object, sentences: object}} the pack's texts and sentences, or null without a pack
 */
const textPackFor = locale => {
    const pack = packOf(locale);
    return pack ? {texts: pack.texts || {}, sentences: pack.sentences || {}} : null;
};

const translators = {};

/**
 * A text the VM, the pin plan or a board's files wrote in English, in a language.
 * @param {string} text - the English text
 * @param {string} locale - the app's language
 * @returns {string} the text in that language, or as it is when the pack does not have it
 */
const translateText = (text, locale) => {
    if (typeof text !== 'string' || !packOf(locale)) return text;
    if (!translators[locale]) translators[locale] = makeTranslator(textPackFor(locale));
    return translators[locale](text);
};

/**
 * A finding of the wiring checker in a language: its sentence (and the hint it carries) looked up by the
 * English one and filled with the same values.
 * @param {object} verdict - a finding (`Verdict` of @spotpear/boards)
 * @param {string} locale - the app's language
 * @returns {object} the finding with its message in that language, or as it is when there is no translation
 */
const translateVerdict = (verdict, locale) => {
    const pack = packOf(locale);
    const findings = pack && pack.findings;
    const sentence = findings && findings[verdict.template];
    if (!sentence) return verdict;
    const values = Object.assign({}, verdict.values);
    if (values.hint && findings[values.hint]) values.hint = findings[values.hint];
    // A pin's note is a text of the pack.
    Object.keys(values).forEach(name => {
        if (name.endsWith('.note')) values[name] = translateText(values[name], locale);
    });
    return Object.assign({}, verdict, {message: fillTemplate(sentence, values)});
};

/**
 * @param {Array<object>} verdicts - findings
 * @param {string} locale - the app's language
 * @returns {Array<object>} the findings in that language
 */
const translateVerdicts = (verdicts, locale) => verdicts.map(verdict => translateVerdict(verdict, locale));

export {
    LOCALES as spotpearLocales, textPackFor, translateText, translateVerdict, translateVerdicts, withSpotpearMessages
};
