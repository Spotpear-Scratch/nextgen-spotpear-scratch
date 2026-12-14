/**
 * OpenBlock / SpotPear: SpotPear's own text in the languages of the app (docs/design-wiring.md decision 37).
 * Upstream's language files (scratch-l10n) know none of SpotPear's messages, so each language has a file here
 * (`locales/<locale>.json`) that is laid over upstream's: `messages` by message id for react-intl, and
 * `findings`, the sentences of the wiring checker by their English sentence. A language without a file, and a
 * message a file does not have, stay English.
 */
import {fillTemplate} from '@spotpear/boards';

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
 * Upstream's messages with SpotPear's laid over them.
 * @param {object} messagesByLocale - locale -> message id -> text (scratch-l10n's editor messages)
 * @returns {object} the same, each language SpotPear has a file for completed with it
 */
const withSpotpearMessages = messagesByLocale => {
    const out = Object.assign({}, messagesByLocale);
    Object.keys(LOCALES).forEach(locale => {
        out[locale] = Object.assign({}, messagesByLocale[locale], LOCALES[locale].messages);
    });
    return out;
};

/**
 * A finding of the wiring checker in a language: its sentence (and the hint it carries) looked up by the
 * English one and filled with the same values.
 * @param {object} verdict - a finding (`Verdict` of @spotpear/boards)
 * @param {string} locale - the app's language
 * @returns {object} the finding with its message in that language, or as it is when there is no translation
 */
const translateVerdict = (verdict, locale) => {
    const findings = LOCALES[locale] && LOCALES[locale].findings;
    const sentence = findings && findings[verdict.template];
    if (!sentence) return verdict;
    const values = Object.assign({}, verdict.values);
    if (values.hint && findings[values.hint]) values.hint = findings[values.hint];
    return Object.assign({}, verdict, {message: fillTemplate(sentence, values)});
};

/**
 * @param {Array<object>} verdicts - findings
 * @param {string} locale - the app's language
 * @returns {Array<object>} the findings in that language
 */
const translateVerdicts = (verdicts, locale) => verdicts.map(verdict => translateVerdict(verdict, locale));

export {LOCALES as spotpearLocales, translateVerdict, translateVerdicts, withSpotpearMessages};
