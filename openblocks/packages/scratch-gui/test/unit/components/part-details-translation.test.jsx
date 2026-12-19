import React from 'react';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {IntlProvider} from 'react-intl';
import {loadBundledIndex, loadBundledParts} from '@spotpear/boards';

import PartDetails from '../../../src/components/wiring-tab/part-details.jsx';
import {buildLibrary} from '../../../src/lib/wiring/library';
import {resetTranslations} from '../../../src/lib/wiring/listing-translation';
import {buildPartsIndex} from '../../../src/lib/wiring/parts-search';

const fixture = require('../../fixtures/parts-listing.json');

const library = buildLibrary(loadBundledParts(), loadBundledIndex(), [], null, 'en');
const index = buildPartsIndex({
    catalogue: library.catalogue, collections: library.collections, listing: fixture, target: 'esp32'
});
const resultOf = key => index.find(result => result.key === key);

/**
 * The browser's Translator API as a test drives it: `create` waits until the test lets it finish.
 * @param {string} availability - what `availability` answers
 * @returns {object} the API; `finishCreate(loaded)` reports a download share and makes the translator
 */
const fakeTranslator = (availability = 'downloadable') => {
    const api = {
        availability: jest.fn(() => Promise.resolve(availability)),
        translate: jest.fn(text => Promise.resolve(`(de) ${text}`))
    };
    api.create = jest.fn(options => new Promise(resolve => {
        const monitor = new EventTarget();
        options.monitor(monitor);
        api.finishCreate = loaded => {
            const progress = new Event('downloadprogress');
            progress.loaded = loaded;
            monitor.dispatchEvent(progress);
            resolve({translate: api.translate});
        };
        api.download = loaded => {
            const progress = new Event('downloadprogress');
            progress.loaded = loaded;
            monitor.dispatchEvent(progress);
        };
    }));
    return api;
};

const quiet = () => {};
const noCategory = id => id;

// The app in German without its messages: the texts are the English defaults, which the tests read.
const show = (key, locale = 'de') => render(
    <IntlProvider
        locale={locale}
        onError={quiet}
    >
        <PartDetails
            categoryName={noCategory}
            result={resultOf(key)}
            target="esp32"
            onClose={quiet}
        />
    </IntlProvider>
);

beforeEach(() => {
    resetTranslations();
    delete self.Translator;
});
afterAll(() => {
    delete self.Translator;
});

describe('translating the details of a part', () => {
    test('a browser without the Translator API shows no button', async () => {
        show('listing:ssd1306');
        await act(() => Promise.resolve());
        expect(document.querySelector('[data-action="translate"]')).toBeNull();
    });

    test('nothing to translate in English, or into a language the browser cannot translate into', async () => {
        self.Translator = fakeTranslator('available');
        const english = show('listing:ssd1306', 'en');
        await act(() => Promise.resolve());
        expect(document.querySelector('[data-action="translate"]')).toBeNull();
        english.unmount();
        self.Translator = fakeTranslator('unavailable');
        show('listing:ssd1306');
        await act(() => Promise.resolve());
        expect(document.querySelector('[data-action="translate"]')).toBeNull();
    });

    test('Translate downloads the model if need be, then shows the texts marked as machine-translated', async () => {
        const api = fakeTranslator('downloadable');
        self.Translator = api;
        const {unmount} = show('listing:ssd1306');
        const button = await waitFor(() => {
            const found = document.querySelector('[data-action="translate"]');
            expect(found).not.toBeNull();
            return found;
        });
        expect(button.textContent).toBe('Translate');
        expect(button.getAttribute('title')).toContain('not sent anywhere');
        fireEvent.click(button);
        expect(api.create).toHaveBeenCalledWith(expect.objectContaining({sourceLanguage: 'en', targetLanguage: 'de'}));
        expect(screen.getByRole('status').textContent).toBe('Translating…');
        act(() => api.download(0.4));
        expect(screen.getByRole('status').textContent).toBe('Downloading the translation model, once: 40%');
        await act(() => api.finishCreate(1));
        const details = screen.getByTestId('wiring-part-details');
        await waitFor(() => expect(details.textContent).toContain('(de) Small OLED display, 128 by 64 pixels'));
        expect(details.textContent).toContain('(de) Monochrome OLED driver chip used by most 0.96 inch displays.');
        expect(details.querySelector('[data-translation="machine"]').textContent)
            .toContain('Machine-translated on this computer from English.');
        // the English is a click away
        fireEvent.click(screen.getByText('Show the English'));
        expect(details.textContent).toContain('Small OLED display, 128 by 64 pixels');
        expect(details.textContent).not.toContain('(de)');
        fireEvent.click(screen.getByText('Show the translation'));
        expect(details.textContent).toContain('(de) Small OLED display');
        unmount();

        // Opened again in this session: translated at once, without asking the browser again.
        show('listing:ssd1306');
        expect(screen.getByTestId('wiring-part-details').textContent).toContain('(de) Small OLED display');
        expect(api.translate).toHaveBeenCalledTimes(2);
    });

    test('a bundled part\'s own description is in the app\'s language already: only the listing\'s title is', async () => {
        const api = fakeTranslator('available');
        self.Translator = api;
        show('part:servo');
        const button = await waitFor(() => {
            const found = document.querySelector('[data-action="translate"]');
            expect(found).not.toBeNull();
            return found;
        });
        fireEvent.click(button);
        await act(() => api.finishCreate(1));
        await waitFor(() => expect(api.translate).toHaveBeenCalledTimes(1));
        expect(api.translate).toHaveBeenCalledWith('Hobby servo');
    });

    test('a failed translation says why, and Translate can be pressed again', async () => {
        const api = fakeTranslator('downloadable');
        api.create.mockImplementationOnce(() => Promise.reject(new Error('The model could not be downloaded.')));
        self.Translator = api;
        show('listing:ssd1306');
        const button = await waitFor(() => {
            const found = document.querySelector('[data-action="translate"]');
            expect(found).not.toBeNull();
            return found;
        });
        fireEvent.click(button);
        await waitFor(() => expect(screen.getByRole('status').textContent)
            .toBe('Could not translate: The model could not be downloaded.'));
        expect(button.disabled).toBe(false);
    });
});
