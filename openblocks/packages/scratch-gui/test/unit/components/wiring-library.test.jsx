import React from 'react';
import {act, fireEvent, screen, waitFor, within} from '@testing-library/react';
import {loadBundledIndex, loadBundledParts} from '@spotpear/boards';

import {renderWithIntl} from '../../helpers/intl-helpers.jsx';
import PartCatalogue from '../../../src/components/wiring-tab/part-catalogue.jsx';
import {PartListDetails} from '../../../src/components/wiring-tab/part-details.jsx';
import WiringLibrary from '../../../src/components/wiring-tab/wiring-library.jsx';
import {buildLibrary, HIDDEN_KEY} from '../../../src/lib/wiring/library';
import {resetListing} from '../../../src/lib/wiring/listing';
import {readPreference, writePreference} from '../../../src/lib/wiring/preferences';

// The library's frame is react-modal behind Redux; the dialog's content is what is tested.
jest.mock('../../../src/containers/modal.jsx', () => {
    const PropTypes = require('prop-types');
    const Modal = ({children}) => <div>{children}</div>;
    Modal.propTypes = {children: PropTypes.node};
    return Modal;
});

const fixture = require('../../fixtures/parts-listing.json');

const library = buildLibrary(loadBundledParts(), loadBundledIndex(), [], null, 'en');
const categoryName = id => id;

const renderLibrary = (props = {}) => renderWithIntl(
    <WiringLibrary
        catalogues={[]}
        library={library}
        target="esp32"
        onChangeCatalogues={jest.fn()}
        onClose={jest.fn()}
        onImportExtension={jest.fn()}
        onUpdatePart={jest.fn()}
        {...props}
    />
);

/** The library once the listing (the fixture, Jest's `spotpear-parts-listing`) is loaded. */
const openLibrary = async (props = {}) => {
    const rendered = renderLibrary(props);
    await waitFor(() => expect(screen.getByTestId('wiring-library-count').textContent).toMatch(/We know of/));
    return rendered;
};
const search = text => fireEvent.change(screen.getByRole('searchbox'), {target: {value: text}});
const row = key => document.querySelector(`[data-result="${key}"]`);
const rows = () => [...document.querySelectorAll('[data-result]')].map(each => each.getAttribute('data-result'));

beforeEach(() => {
    resetListing();
    delete window.__spotpearPartsListing;
    writePreference(HIDDEN_KEY, []);
});

describe('the parts library search', () => {
    test('loads the listing when it opens and counts every part it knows of', async () => {
        await openLibrary();
        const known = library.collections[0].parts.length + fixture.entries.filter(entry => !entry.part).length;
        expect(screen.getByTestId('wiring-library-count').textContent).toBe(
            `We know of ${known} parts. Search, or choose a filter, to find one.`);
        // Nothing searched: the parts by where they came from, as before, with their groups.
        expect(document.querySelector('[data-library-part="servo"]')).not.toBeNull();
        expect(screen.getByText('Starter kit')).toBeTruthy();
    });

    test('every word must match; a result shows its status and where it works, the board in use first', async () => {
        await openLibrary();
        search('humidity TEMP');
        await waitFor(() => expect(rows()).toContain('listing:bme680'));
        expect(rows()).toEqual(['part:bme280', 'part:bmp280-aht20', 'part:dht', 'part:sht3x', 'listing:bme680',
            'listing:sht31d', 'listing:dht11']);
        expect(screen.getByTestId('wiring-library-count').textContent).toBe('7 parts found');
        const bme = row('listing:bme680');
        expect(bme.querySelector('[data-status]').textContent).toBe('Driver');
        const badges = [...bme.querySelectorAll('[data-target]')];
        expect(badges.map(badge => badge.getAttribute('aria-label'))).toEqual([
            'ESP32: works', 'micro:bit: should work, not checked'
        ]);
        // What is missing, instead of a button.
        expect(within(bme).getByText('Not in the editor yet')).toBeTruthy();
        search('no such part anywhere');
        await waitFor(() => expect(screen.getByTestId('wiring-library-count').textContent)
            .toBe('No part matches "no such part anywhere".'));
    });

    test('filters by status, target and category, each with how many it would show', async () => {
        await openLibrary();
        const makecode = document.querySelector('[data-filter="status:makecode"]');
        expect(makecode.textContent).toBe('MakeCode (5)');
        fireEvent.click(makecode);
        expect(makecode.getAttribute('aria-pressed')).toBe('true');
        expect(rows()).toEqual([
            'listing:kitronik-move-motor', 'listing:dht11', 'listing:pxt-pybit', 'listing:tm1637', 'listing:wukong'
        ]);
        const esp = document.querySelector('[data-filter="target:esp32"]');
        expect(esp.textContent).toBe('ESP32 (this board) (4)');
        fireEvent.click(esp);
        expect(rows()).not.toContain('listing:kitronik-move-motor');
        fireEvent.change(document.querySelector('[data-filter="category"]'), {target: {value: 'kits'}});
        expect(rows()).toEqual(['listing:pxt-pybit']);
        fireEvent.click(screen.getByText('Clear filters'));
        expect(rows()).toEqual([]);
        expect(document.querySelector('[data-library-part="servo"]')).not.toBeNull();
    });

    test('a ready result is put on the parts list and taken off it', async () => {
        writePreference(HIDDEN_KEY, ['servo']);
        await openLibrary();
        search('servo');
        await waitFor(() => expect(rows()).toContain('part:servo'));
        const toggle = row('part:servo').querySelector('[data-action="toggle"]');
        expect(toggle.textContent).toBe('Add to list');
        fireEvent.click(toggle);
        expect(readPreference(HIDDEN_KEY, null)).toEqual([]);
    });

    test('"Import this extension" hands the repository, its commit and licence to the MakeCode importer', async () => {
        const onImportExtension = jest.fn();
        await openLibrary({onImportExtension});
        search('pybit car');
        await waitFor(() => expect(rows()).toContain('listing:pxt-pybit'));
        fireEvent.click(within(row('listing:pxt-pybit')).getByText('Import this extension'));
        expect(onImportExtension).toHaveBeenCalledWith(expect.objectContaining({
            url: 'https://github.com/siyeenove/pxt_pybit/tree/4f6c1d2b9a8e7f6051423e3d2c1b0a9f8e7d6c5b',
            repo: 'siyeenove/pxt_pybit',
            licence: 'MIT'
        }));
    });

    test('without the importer (realtime mode) the button is there but cannot be used', async () => {
        await openLibrary({canImport: false});
        fireEvent.click(document.querySelector('[data-filter="status:makecode"]'));
        expect(row('listing:wukong').querySelector('[data-action="import"]').disabled).toBe(true);
    });

    test('a long list comes in pages of 50', async () => {
        window.__spotpearPartsListing = Object.assign({}, fixture, {
            entries: Array.from({length: 120}, (_, n) => Object.assign({}, fixture.entries[3], {
                id: `sensor-${String(n).padStart(3, '0')}`, name: `Sensor ${String(n).padStart(3, '0')}`
            }))
        });
        await openLibrary();
        fireEvent.click(document.querySelector('[data-filter="status:driver"]'));
        expect(rows()).toHaveLength(50);
        const more = document.querySelector('[data-action="more"]');
        expect(more.textContent).toBe('Show more (50 of 120)');
        fireEvent.click(more);
        expect(rows()).toHaveLength(100);
        fireEvent.click(document.querySelector('[data-action="more"]'));
        expect(rows()).toHaveLength(120);
        expect(document.querySelector('[data-action="more"]')).toBeNull();
    });

    test('without a listing the library offers the parts it has', async () => {
        window.__spotpearPartsListing = {listing: 99, entries: []};
        const warn = jest.spyOn(require('../../../src/lib/log.js').default, 'warn').mockImplementation(() => {});
        await openLibrary();
        warn.mockRestore();
        search('servo');
        // the servo, and parts that mention servos (the 4 x AA battery holder powers them)
        await waitFor(() => expect(rows()).toContain('part:servo'));
        expect(rows().every(key => key.startsWith('part:'))).toBe(true);
    });
});

describe('the details of a part', () => {
    test('a listing entry: chips, bus, addresses, support per target, what is missing, sources', async () => {
        await openLibrary();
        search('bme680');
        await waitFor(() => expect(rows()).toEqual(['listing:bme680']));
        fireEvent.click(screen.getByLabelText('About BME680'));
        const details = screen.getByTestId('wiring-part-details');
        const text = details.textContent;
        expect(text).toContain('Temperature, humidity and air pressure sensor');
        expect(text).toContain('A MicroPython driver for it exists');
        expect(text).toContain('ChipsBME680');
        expect(text).toContain('Connects byI2C, SPI');
        expect(text).toContain('I2C addresses0x76, 0x77');
        expect(text).toContain('ESP32 (this board): works');
        expect(text).toContain('micro:bit: should work, not checked');
        expect(text).toContain('What is missingNeeds the importer of drivers');
        const links = [...details.querySelectorAll('a')];
        expect(links.map(link => link.getAttribute('href'))).toEqual([
            'https://github.com/adafruit/Adafruit_CircuitPython_BME680',
            'https://github.com/makecode-extensions/BME680'
        ]);
        links.forEach(link => {
            expect(link.getAttribute('target')).toBe('_blank');
            expect(link.getAttribute('rel')).toBe('noopener noreferrer');
        });
        const sources = [...details.querySelectorAll('[data-source]')].map(each => each.textContent);
        expect(sources[0]).toBe('Adafruit CircuitPython bundle adafruit_bme680Licence: MIT · Needs: adafruit_bus_device');
        expect(sources[1]).toBe('MakeCode extensions makecode-extensions/BME680' +
            'Licence: MIT · Approved by Microsoft · Import: 12 blocks');
        act(() => {
            fireEvent.keyDown(window, {key: 'Escape'});
        });
        expect(screen.queryByTestId('wiring-part-details')).toBeNull();
    });

    test('a MakeCode kit offers its import under its details too; unsupported says why not', async () => {
        const onImportExtension = jest.fn();
        await openLibrary({onImportExtension});
        search('kitronik');
        await waitFor(() => expect(rows()).toEqual(['listing:kitronik-move-motor']));
        fireEvent.click(screen.getByLabelText('About :MOVE motor'));
        const details = screen.getByTestId('wiring-part-details');
        expect(details.textContent).toContain('KindKit');
        expect(details.textContent).toContain('ESP32 (this board): does not work');
        fireEvent.click(within(details).getByText('Import this extension'));
        expect(onImportExtension).toHaveBeenCalledWith(expect.objectContaining({
            url: 'https://github.com/KitronikLtd/pxt-kitronik-move-motor'
        }));
        fireEvent.click(within(details).getByLabelText('Close'));
        search('ili9341');
        await waitFor(() => expect(rows()).toEqual(['listing:ili9341']));
        fireEvent.click(screen.getByLabelText('About ILI9341'));
        expect(screen.getByTestId('wiring-part-details').textContent)
            .toContain('Why notThe Adafruit driver needs CircuitPython\'s displayio.');
    });

    test('a bundled part in the library: its own description, where it comes from, the listing\'s sources', async () => {
        await openLibrary();
        const servo = document.querySelector('[data-library-part="servo"]');
        fireEvent.click(within(servo).getByLabelText('About Servo'));
        const text = screen.getByTestId('wiring-part-details').textContent;
        expect(text).toContain('Hobby servo');
        expect(text).toContain('Turns to an angle from 0 to 180 degrees');
        expect(text).toContain('Comes fromComes with the editor');
        expect(text).toContain('SpotPear Blocks servoLicence: Apache-2.0');
    });
});

describe('MakeCode routes, whatever the status', () => {
    test('a driver entry with MakeCode routes offers the import; its badge stays', async () => {
        const onImportExtension = jest.fn();
        await openLibrary({onImportExtension});
        search('ssd1306');
        await waitFor(() => expect(rows()).toContain('listing:ssd1306'));
        const ssd = row('listing:ssd1306');
        expect(ssd.querySelector('[data-status]').textContent).toBe('Driver');
        fireEvent.click(within(ssd).getByText('Import this extension'));
        // the best for this board (ESP32): approved by Microsoft, then the most blocks
        expect(onImportExtension).toHaveBeenCalledWith(expect.objectContaining({
            repo: 'Tinkertanker/pxt-oled-ssd1306',
            url: 'https://github.com/Tinkertanker/pxt-oled-ssd1306/tree/3333333333333333333333333333333333333333'
        }));
    });

    test('with several, the details list them for this board and the person chooses', async () => {
        const onImportExtension = jest.fn();
        await openLibrary({onImportExtension});
        search('ssd1306');
        await waitFor(() => expect(rows()).toContain('listing:ssd1306'));
        fireEvent.click(screen.getByLabelText('About SSD1306'));
        const details = screen.getByTestId('wiring-part-details');
        const choices = [...details.querySelectorAll('[data-import-choice]')];
        expect(choices.map(choice => choice.getAttribute('data-import-choice'))).toEqual([
            'Tinkertanker/pxt-oled-ssd1306', 'makecode-extensions/OLED12864_I2C'
        ]);
        expect(choices[0].textContent).toContain('Licence: MIT · Approved by Microsoft · Import: 12 blocks');
        expect(choices[0].querySelector('input').checked).toBe(true);
        fireEvent.click(choices[1].querySelector('input'));
        fireEvent.click(within(details).getByText('Import this extension'));
        expect(onImportExtension).toHaveBeenCalledWith(expect.objectContaining({
            repo: 'makecode-extensions/OLED12864_I2C'
        }));
    });

    test('on the micro:bit the one that works only there is offered too', async () => {
        await openLibrary({target: 'bbc-microbit'});
        search('ssd1306');
        await waitFor(() => expect(rows()).toContain('listing:ssd1306'));
        fireEvent.click(screen.getByLabelText('About SSD1306'));
        expect([...document.querySelectorAll('[data-import-choice]')].map(choice =>
            choice.getAttribute('data-import-choice'))).toEqual([
            'Tinkertanker/pxt-oled-ssd1306', 'makecode-extensions/OLED12864_I2C', 'someone/pxt-oled-fun'
        ]);
    });

    test('an entry without routes keeps its status\'s answer; one with no sources says why not', async () => {
        await openLibrary();
        search('lsm6dsox');
        await waitFor(() => expect(rows()).toEqual(['listing:lsm6dsox']));
        expect(row('listing:lsm6dsox').querySelector('[data-action]').textContent).toBe('Not in the editor yet');
        search('zx gas');
        await waitFor(() => expect(rows()).toEqual(['listing:zx-gas']));
        expect(row('listing:zx-gas').querySelector('[data-action]').textContent).toBe('Not supported yet');
        fireEvent.click(screen.getByLabelText('About ZX gas sensor'));
        const details = screen.getByTestId('wiring-part-details');
        expect(details.textContent).toContain('Why notNo driver or extension for it was found.');
        expect(details.textContent).not.toContain('Sources');
        expect(details.querySelector('[data-action="import"]')).toBeNull();
    });
});

describe('parts that work with the pin blocks', () => {
    test('the "pins" status: its badge, its filter, what it offers and what the details say', async () => {
        await openLibrary();
        const pins = document.querySelector('[data-filter="status:pins"]');
        expect(pins.textContent).toBe('Pins (1)');
        // the filters in the order of the statuses
        expect([...document.querySelectorAll('[data-filter^="status:"]')].map(each => each.getAttribute('data-filter')))
            .toEqual(['status:ready', 'status:pins', 'status:driver', 'status:makecode', 'status:unsupported']);
        fireEvent.click(pins);
        expect(rows()).toEqual(['listing:hc-sr501']);
        const pir = row('listing:hc-sr501');
        expect(pir.querySelector('[data-status]').textContent).toBe('Pins');
        expect(pir.querySelector('[data-action]').textContent).toBe('Use the pin blocks');
        fireEvent.click(screen.getByLabelText('About HC-SR501'));
        const details = screen.getByTestId('wiring-part-details');
        expect(details.textContent).toContain('Works now with the pin blocks (set pin / read pin); it has no part to ' +
            'place in the Wiring tab yet.');
        expect(details.textContent).toContain('NoteRead its output with the read digital pin block.');
    });

    test('a ready part the pin blocks drive says it needs no driver', async () => {
        await openLibrary();
        search('push button');
        await waitFor(() => expect(rows()).toContain('part:push-button'));
        fireEvent.click(screen.getByLabelText('About Push button'));
        expect(screen.getByTestId('wiring-part-details').querySelector('[data-pin-level]').textContent)
            .toBe('Needs no driver: uses the pin blocks.');
        fireEvent.click(within(screen.getByTestId('wiring-part-details')).getByLabelText('Close'));
        search('servo');
        await waitFor(() => expect(rows()).toContain('part:servo'));
        fireEvent.click(screen.getByLabelText('About Servo'));
        expect(screen.getByTestId('wiring-part-details').querySelector('[data-pin-level]')).toBeNull();
    });
});

describe('the parts list', () => {
    test('every card has an ⓘ', () => {
        const onShowDetails = jest.fn();
        renderWithIntl(
            <PartCatalogue
                catalogue={library.catalogue}
                onAdd={jest.fn()}
                onOpenLibrary={jest.fn()}
                onShowDetails={onShowDetails}
            />
        );
        const cards = document.querySelectorAll('[data-catalogue-part]');
        expect(document.querySelectorAll('[data-part-info]')).toHaveLength(cards.length);
        fireEvent.click(screen.getByLabelText('About Servo'));
        expect(onShowDetails).toHaveBeenCalledWith('servo');
    });

    test('the details of a part with a listing entry and of one without', async () => {
        const first = renderWithIntl(
            <PartListDetails
                categoryName={categoryName}
                library={library}
                partId="neopixel"
                target="bbc-microbit"
                onClose={jest.fn()}
            />
        );
        await waitFor(() => expect(screen.getByTestId('wiring-part-details').textContent)
            .toContain('Addressable RGB LED strip'));
        expect(screen.getByTestId('wiring-part-details').textContent).toContain('micro:bit (this board): works');
        first.unmount();
        renderWithIntl(
            <PartListDetails
                categoryName={categoryName}
                library={library}
                partId="resistor"
                target="bbc-microbit"
                onClose={jest.fn()}
            />
        );
        const text = screen.getByTestId('wiring-part-details').textContent;
        expect(text).toContain('Comes with the editor');
        expect(text).toContain('micro:bit (this board): works');
        expect(text).toContain('The parts listing says nothing more about this part.');
    });
});
