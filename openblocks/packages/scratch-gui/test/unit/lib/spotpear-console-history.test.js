/* eslint-env jest */
// OpenBlock / SpotPear: the console's command history helpers (TODO 76).
import {historyMatches, stepHistory, SEARCH_LIMIT} from '../../../src/lib/spotpear-console-history';

const history = ['print(1)', 'help()', 'import os', 'print(2)', 'os.listdir()', 'print(3)'];

describe('historyMatches', () => {
    test('newest first, containing the text, case-insensitive, unique, at most the limit', () => {
        expect(historyMatches(history, 'print')).toEqual(['print(3)', 'print(2)', 'print(1)']);
        expect(historyMatches(history, 'OS')).toEqual(['os.listdir()', 'import os']);
        expect(historyMatches(history, '')).toEqual(['print(3)', 'os.listdir()', 'print(2)', 'import os', 'help()']);
        expect(SEARCH_LIMIT).toBe(5);
        expect(historyMatches(['a', 'b', 'a'], '')).toEqual(['a', 'b']);
        expect(historyMatches(history, 'zzz')).toEqual([]);
        expect(historyMatches([], 'p')).toEqual([]);
    });
});

describe('stepHistory', () => {
    test('Up walks back through the entries starting with the draft, Down forward, then the draft returns', () => {
        let at = stepHistory(history, {index: -1, draft: 'print'}, -1);
        expect(at).toEqual({index: 5, draft: 'print', text: 'print(3)'});
        at = stepHistory(history, at, -1);
        expect(at).toEqual({index: 3, draft: 'print', text: 'print(2)'});
        at = stepHistory(history, at, -1);
        expect(at).toEqual({index: 0, draft: 'print', text: 'print(1)'});
        at = stepHistory(history, at, -1);
        expect(at.index).toBe(0, 'Up at the oldest stays');
        at = stepHistory(history, at, 1);
        expect(at.text).toBe('print(2)');
        at = stepHistory(history, at, 1);
        at = stepHistory(history, at, 1);
        expect(at).toEqual({index: -1, draft: 'print', text: 'print'}, 'Down past the newest gives the draft back');
    });

    test('an empty draft walks everything; no match leaves the draft', () => {
        expect(stepHistory(history, {index: -1, draft: ''}, -1).text).toBe('print(3)');
        expect(stepHistory(history, {index: -1, draft: 'zzz'}, -1)).toEqual({index: -1, draft: 'zzz', text: 'zzz'});
        expect(stepHistory([], {index: -1, draft: ''}, -1)).toEqual({index: -1, draft: '', text: ''});
        expect(stepHistory(history, {index: -1, draft: ''}, 1)).toEqual({index: -1, draft: '', text: ''});
    });
});
