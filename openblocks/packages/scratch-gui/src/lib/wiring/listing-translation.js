/**
 * OpenBlock / SpotPear: the parts listing's English titles and descriptions translated on the fly into the app's
 * language, by the browser's own on-device Translator API (Chrome 138 and later: `self.Translator`). The model
 * runs on this computer; no text is sent to a translation service. Where the browser has no Translator, or none
 * from English into the app's language, nothing is offered. Translations are kept for the session, not stored:
 * the listing keeps its English, which the search reads.
 */

/** The Translator API's language for an app language, where the two differ (BCP 47). */
const LANGUAGES = {
    'zh-cn': 'zh',
    'zh-tw': 'zh-Hant'
};

/** What `Translator.availability` answers when a translation can be had, now or after a download. */
const USABLE = ['available', 'downloadable', 'downloading'];

/**
 * The language to translate the listing into.
 * @param {string} locale - the app's language (`en`, `zh-cn`, `ja`...)
 * @returns {?string} the Translator API's target language; null for English
 */
const translatorLanguage = locale => {
    const code = String(locale || '').toLowerCase();
    if (LANGUAGES[code]) return LANGUAGES[code];
    const base = code.split('-')[0];
    return base && base !== 'en' ? base : null;
};

/**
 * The browser's Translator API.
 * @returns {?object} `self.Translator`, null where the browser has none
 */
const browserTranslator = () => (typeof self !== 'undefined' && 'Translator' in self ? self.Translator : null);

/**
 * Whether the listing can be translated into the app's language here.
 * @param {string} locale - the app's language
 * @param {?object} [api] - the Translator API (the browser's by default; tests give their own)
 * @returns {Promise<?string>} `available`, `downloadable` (the model is downloaded on first use) or
 *   `downloading`; null when it cannot
 */
const translationAvailability = async (locale, api = browserTranslator()) => {
    const targetLanguage = translatorLanguage(locale);
    if (!api || !targetLanguage) return null;
    try {
        const availability = await api.availability({sourceLanguage: 'en', targetLanguage});
        return USABLE.includes(availability) ? availability : null;
    } catch (error) {
        return null;
    }
};

/** Translations of this session: `<language>\n<English>` -> the translation. */
const translations = new Map();
/** The translators made this session, by language (promises, so that two calls share one). */
const translators = new Map();

/**
 * Translate English texts of the listing into the app's language. The translator is made in the call itself,
 * before anything is awaited, so that the click that asked for it still counts as the person's gesture (a model
 * download needs one).
 * @param {Array<string>} texts - English texts; empty ones stay empty
 * @param {string} locale - the app's language
 * @param {object} [options] - `api` (the Translator API, the browser's by default), `onDownload` (called with the
 *   share of the model downloaded, 0..1, while it downloads)
 * @returns {Promise<Array<string>>} the translations, in the same order
 */
const translateTexts = async (texts, locale, {api = browserTranslator(), onDownload = null} = {}) => {
    const targetLanguage = translatorLanguage(locale);
    if (!api || !targetLanguage) throw new Error(`No translator from English into ${locale} in this browser.`);
    const keyOf = text => `${targetLanguage}\n${text}`;
    const missing = [...new Set(texts.filter(text => text && !translations.has(keyOf(text))))];
    if (missing.length) {
        if (!translators.has(targetLanguage)) {
            translators.set(targetLanguage, Promise.resolve(api.create({
                sourceLanguage: 'en',
                targetLanguage,
                monitor: monitor => monitor.addEventListener('downloadprogress', event => {
                    if (onDownload) onDownload(event.loaded);
                })
            })).catch(error => {
                translators.delete(targetLanguage);
                throw error;
            }));
        }
        const translator = await translators.get(targetLanguage);
        for (const text of missing) {
            translations.set(keyOf(text), await translator.translate(text));
        }
    }
    return texts.map(text => (text ? translations.get(keyOf(text)) : text));
};

/**
 * The translations of this session, if every text has one.
 * @param {Array<string>} texts - English texts
 * @param {string} locale - the app's language
 * @returns {?Array<string>} the translations, null when one is missing
 */
const knownTranslations = (texts, locale) => {
    const targetLanguage = translatorLanguage(locale);
    if (!targetLanguage) return null;
    const found = texts.map(text => (text ? translations.get(`${targetLanguage}\n${text}`) : text));
    return found.every(text => typeof text === 'string') ? found : null;
};

/** Forgets the translations and translators of the session (for tests). */
const resetTranslations = () => {
    translations.clear();
    translators.clear();
};

export {knownTranslations, resetTranslations, translateTexts, translationAvailability, translatorLanguage};
