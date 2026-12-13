import {PROJECT_FILE_ACCEPT, titleFromLegacyFilename} from '../../../src/lib/spotpear-project-files';
import {getProjectTitleFromFilename} from '../../../src/lib/sb-file-uploader-utils';

describe('project files of the 2025 editor (.ob)', () => {
    test('the file picker offers .ob next to Scratch\'s extensions', () => {
        expect(PROJECT_FILE_ACCEPT.split(',')).toEqual(['.sb', '.sb2', '.sb3', '.ob']);
    });

    test('an .ob name gives the project title', () => {
        expect(titleFromLegacyFilename('09_button_hat_forever.ob')).toBe('09_button_hat_forever');
        expect(getProjectTitleFromFilename('my robot.ob')).toBe('my robot');
    });

    test('the title is cut at 100 characters, as for .sb3', () => {
        expect(getProjectTitleFromFilename(`${'x'.repeat(120)}.ob`)).toHaveLength(100);
    });

    test('other names still give no title', () => {
        expect(titleFromLegacyFilename('notes.txt')).toBe('');
        expect(titleFromLegacyFilename('archive.obx')).toBe('');
        expect(titleFromLegacyFilename('')).toBe('');
        expect(getProjectTitleFromFilename('my project is great')).toBe('');
    });

    test('Scratch\'s own extensions are unchanged', () => {
        expect(getProjectTitleFromFilename('my project is great.sb3')).toBe('my project is great');
    });
});
