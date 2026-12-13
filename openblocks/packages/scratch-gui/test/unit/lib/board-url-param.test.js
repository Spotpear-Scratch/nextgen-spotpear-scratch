import {
    PARAM, addBoardFromStartupUrl, addBoardFromUrl, boardUrlFromSearch, boardUrlFromText, stripBoardUrlParam
} from '../../../src/lib/boards/board-url-param';

const fakeVm = (present = []) => ({runtime: {boards: {has: id => present.includes(id)}}});

describe('the address parameter', () => {
    test('boardUrlFromSearch reads ?boardurl= and ignores the rest', () => {
        expect(boardUrlFromSearch('?boardurl=https%3A%2F%2Fb.test%2Fx%2Fmanifest.json&lang=de'))
            .toBe('https://b.test/x/manifest.json');
        expect(boardUrlFromSearch('lang=de')).toBeNull();
        expect(boardUrlFromSearch('?boardurl=')).toBeNull();
        expect(boardUrlFromSearch('')).toBeNull();
        expect(PARAM).toBe('boardurl');
    });
    test('boardUrlFromText takes a manifest URL or an editor link carrying ?boardurl=', () => {
        expect(boardUrlFromText(' https://b.test/x/manifest.json ')).toBe('https://b.test/x/manifest.json');
        expect(boardUrlFromText('https://editor.test/?boardurl=https%3A%2F%2Fb.test%2Fy%2Fmanifest.json#42'))
            .toBe('https://b.test/y/manifest.json');
        expect(boardUrlFromText('WIFI:S:home;;')).toBeNull();
        expect(boardUrlFromText('')).toBeNull();
    });
    test('stripBoardUrlParam rewrites the address without a navigation', () => {
        const history = {state: {a: 1}, replaceState: jest.fn()};
        stripBoardUrlParam({href: 'https://e.test/index.html?boardurl=x&lang=de#7'}, history);
        expect(history.replaceState).toHaveBeenCalledWith({a: 1}, '', 'https://e.test/index.html?lang=de#7');
        history.replaceState.mockClear();
        stripBoardUrlParam({href: 'https://e.test/index.html?lang=de'}, history);
        expect(history.replaceState).not.toHaveBeenCalled();
    });
});

describe('addBoardFromUrl and the startup step', () => {
    test('fetches, registers and caches a new board; an existing device id is only selected', async () => {
        const record = {deviceId: 'newboard', manifest: {}};
        const fetch = jest.fn(() => Promise.resolve(record));
        const register = jest.fn();
        const cache = jest.fn(() => Promise.resolve());
        expect(await addBoardFromUrl(fakeVm(), 'https://b.test/m.json', {fetch, register, cache})).toBe('newboard');
        expect(register).toHaveBeenCalledWith(expect.anything(), record);
        expect(cache).toHaveBeenCalledWith(record);
        register.mockClear();
        cache.mockClear();
        expect(await addBoardFromUrl(fakeVm(['newboard']), 'https://b.test/m.json', {fetch, register, cache})).toBe('newboard');
        expect(register).not.toHaveBeenCalled();
        expect(cache).not.toHaveBeenCalled();
    });
    test('the startup step adds the board the address names, strips the parameter, and is a no-op otherwise', async () => {
        const history = {state: null, replaceState: jest.fn()};
        const location = {href: 'https://e.test/?boardurl=https%3A%2F%2Fb.test%2Fm.json', search: '?boardurl=https%3A%2F%2Fb.test%2Fm.json'};
        const fetch = jest.fn(() => Promise.resolve({deviceId: 'fromurl'}));
        const deps = {location, history, fetch, register: jest.fn(), cache: () => Promise.resolve()};
        expect(await addBoardFromStartupUrl(fakeVm(), deps)).toBe('fromurl');
        expect(fetch).toHaveBeenCalledWith('https://b.test/m.json');
        expect(history.replaceState).toHaveBeenCalledWith(null, '', 'https://e.test/');
        expect(await addBoardFromStartupUrl(fakeVm(), {...deps, location: {href: 'https://e.test/', search: ''}})).toBeNull();
        const failing = {...deps, fetch: () => Promise.reject(new Error('404'))};
        await expect(addBoardFromStartupUrl(fakeVm(), failing)).rejects.toThrow('404');
    });
});
