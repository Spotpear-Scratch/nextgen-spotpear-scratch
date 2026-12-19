import {
    knownTranslations, resetTranslations, translateTexts, translationAvailability, translatorLanguage
} from '../../../../src/lib/wiring/listing-translation';

/**
 * A stand-in for the browser's Translator API: "translates" by tagging the text with the language.
 * @param {string} availability - what `availability` answers
 * @returns {object} the API, with jest mocks
 */
const fakeTranslator = (availability = 'available') => {
    const translate = jest.fn(text => Promise.resolve(`[${translate.language}] ${text}`));
    const api = {
        availability: jest.fn(() => Promise.resolve(availability)),
        create: jest.fn(options => {
            translate.language = options.targetLanguage;
            const monitor = new EventTarget();
            options.monitor(monitor);
            const progress = new Event('downloadprogress');
            progress.loaded = 0.5;
            monitor.dispatchEvent(progress);
            return Promise.resolve({translate});
        }),
        translate
    };
    return api;
};

beforeEach(() => {
    resetTranslations();
    delete self.Translator;
});

describe('the listing translated on this device', () => {
    test('the app\'s languages as the Translator API names them; English is not translated', () => {
        expect(translatorLanguage('zh-cn')).toBe('zh');
        expect(translatorLanguage('zh-tw')).toBe('zh-Hant');
        expect(['ja', 'es', 'ko', 'de'].map(translatorLanguage)).toEqual(['ja', 'es', 'ko', 'de']);
        expect(translatorLanguage('en')).toBeNull();
        expect(translatorLanguage('')).toBeNull();
    });

    test('offered only where the browser has a translator from English into the app\'s language', async () => {
        // no Translator in this browser (Firefox, older Chrome)
        expect(await translationAvailability('de')).toBeNull();
        expect(await translationAvailability('de', fakeTranslator('unavailable'))).toBeNull();
        expect(await translationAvailability('en', fakeTranslator())).toBeNull();
        const api = fakeTranslator('downloadable');
        expect(await translationAvailability('zh-tw', api)).toBe('downloadable');
        expect(api.availability).toHaveBeenCalledWith({sourceLanguage: 'en', targetLanguage: 'zh-Hant'});
        // the browser's own, when there is one
        self.Translator = fakeTranslator('available');
        expect(await translationAvailability('ja')).toBe('available');
        const broken = fakeTranslator();
        broken.availability.mockImplementation(() => Promise.reject(new Error('no')));
        expect(await translationAvailability('ja', broken)).toBeNull();
    });

    test('translates, reports the model download, and keeps the translations for the session', async () => {
        const api = fakeTranslator('downloadable');
        const onDownload = jest.fn();
        expect(knownTranslations(['Small OLED display'], 'de')).toBeNull();
        expect(await translateTexts(['Small OLED display', '', 'A chip.'], 'de', {api, onDownload}))
            .toEqual(['[de] Small OLED display', '', '[de] A chip.']);
        expect(api.create).toHaveBeenCalledWith(expect.objectContaining({sourceLanguage: 'en', targetLanguage: 'de'}));
        expect(onDownload).toHaveBeenCalledWith(0.5);
        expect(knownTranslations(['Small OLED display', ''], 'de')).toEqual(['[de] Small OLED display', '']);
        // asked again: from the session, one translator per language
        await translateTexts(['Small OLED display', 'More.'], 'de', {api});
        expect(api.create).toHaveBeenCalledTimes(1);
        expect(api.translate.mock.calls.map(call => call[0])).toEqual(['Small OLED display', 'A chip.', 'More.']);
    });

    test('the translator is asked for in the call itself, while the click still counts as a gesture', () => {
        const api = fakeTranslator('downloadable');
        translateTexts(['Text'], 'ko', {api});
        expect(api.create).toHaveBeenCalledTimes(1);
    });

    test('a translator that cannot be made is not kept: the next call tries again', async () => {
        const api = fakeTranslator();
        api.create.mockImplementationOnce(() => Promise.reject(new Error('The model could not be downloaded.')));
        await expect(translateTexts(['Text'], 'es', {api})).rejects.toThrow('could not be downloaded');
        expect(await translateTexts(['Text'], 'es', {api})).toEqual(['[es] Text']);
        await expect(translateTexts(['Text'], 'es', {api: null})).rejects.toThrow(/No translator/);
    });
});
