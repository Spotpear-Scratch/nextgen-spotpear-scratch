/**
 * OpenBlock / SpotPear: the default project is Scratch's with the pear (two costumes, pear-a and pear-b) in place
 * of the Scratch Cat (docs/design-repo-migration.md decision 12).
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import spotpearDefaultProject, {PEAR_COSTUMES} from '../../../src/lib/spotpear-default-project';
import scratchDefaultProject from '../../../src/lib/default-project';

const DIR = path.join(__dirname, '../../../src/lib/spotpear-default-project');
const md5 = file => crypto.createHash('md5').update(fs.readFileSync(path.join(DIR, file)))
    .digest('hex');

describe('the SpotPear default project', () => {
    test('the costume ids are the md5 of the SVG files (Scratch names assets by their md5)', () => {
        expect(PEAR_COSTUMES.map(c => [c.name, c.id])).toEqual([
            ['pear-a', md5('pear-a.svg')],
            ['pear-b', md5('pear-b.svg')]
        ]);
    });

    test('Sprite1 wears the pear; the stage and the sounds are Scratch\'s', () => {
        const assets = spotpearDefaultProject();
        const project = JSON.parse(assets[0].data);
        const sprite = project.targets.find(t => !t.isStage);
        expect(sprite.costumes.map(c => c.name)).toEqual(['pear-a', 'pear-b']);
        expect(sprite.costumes.map(c => c.md5ext)).toEqual(PEAR_COSTUMES.map(c => `${c.id}.svg`));
        expect(sprite.costumes[0]).toMatchObject({dataFormat: 'svg', bitmapResolution: 1, rotationCenterX: 48});
        const scratch = JSON.parse(scratchDefaultProject()[0].data);
        expect(project.targets.find(t => t.isStage)).toEqual(scratch.targets.find(t => t.isStage));
        expect(sprite.sounds).toEqual(scratch.targets.find(t => !t.isStage).sounds);
    });

    test('the assets hold the pear and no longer the cat', () => {
        const ids = spotpearDefaultProject().map(a => a.id);
        const cat = JSON.parse(scratchDefaultProject()[0].data).targets.find(t => !t.isStage)
            .costumes.map(c => c.assetId);
        expect(ids).toEqual(expect.arrayContaining(PEAR_COSTUMES.map(c => c.id)));
        cat.forEach(id => expect(ids).not.toContain(id));
        const pear = spotpearDefaultProject().find(a => a.id === PEAR_COSTUMES[0].id);
        expect(pear).toMatchObject({assetType: 'ImageVector', dataFormat: 'SVG'});
    });
});
