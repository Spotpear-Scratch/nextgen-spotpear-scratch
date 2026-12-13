/**
 * OpenBlock / SpotPear: the default project of SpotPear Blocks. Scratch's own (`./default-project`), with the
 * pear in place of the Scratch Cat: two costumes, `pear-a` and `pear-b` (squashed, blinking, laughing), so "next
 * costume" in a loop bounces (docs/design-repo-migration.md decision 12; the Scratch Cat is a Scratch trademark).
 */
import scratchDefaultProject from './default-project';
import pearA from '!raw-loader!./spotpear-default-project/pear-a.svg?';
import pearB from '!raw-loader!./spotpear-default-project/pear-b.svg?';

/** The pear's costumes: the id is the md5 of the SVG file (a unit test keeps them in step). */
export const PEAR_COSTUMES = [
    {id: 'cab0f73a0145bc7c82a3a3d7175ba14c', name: 'pear-a', svg: pearA, rotationCenterX: 48, rotationCenterY: 58},
    {id: 'e22ed10f32e0345ba34818474653e020', name: 'pear-b', svg: pearB, rotationCenterX: 48, rotationCenterY: 58}
];

const textEncoder = () => {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder();
    // the same fallback as Scratch's default project
    const {TextEncoder: Fallback} = require('fastestsmallesttextencoderdecoder');
    return new Fallback();
};

/**
 * The default project's assets, the project JSON first, as Scratch's `default-project` returns them.
 * @param {Function} [translator] - Scratch's translator for the default names
 * @returns {Array<object>} the project and its assets
 */
const spotpearDefaultProject = translator => {
    const assets = scratchDefaultProject(translator);
    const project = JSON.parse(assets[0].data);
    const sprite = project.targets.find(target => !target.isStage);
    const catIds = new Set(sprite.costumes.map(costume => costume.assetId));
    sprite.costumes = PEAR_COSTUMES.map(costume => ({
        assetId: costume.id,
        name: costume.name,
        bitmapResolution: 1,
        md5ext: `${costume.id}.svg`,
        dataFormat: 'svg',
        rotationCenterX: costume.rotationCenterX,
        rotationCenterY: costume.rotationCenterY
    }));
    const encoder = textEncoder();
    return [
        Object.assign({}, assets[0], {data: JSON.stringify(project)}),
        ...assets.slice(1).filter(asset => !catIds.has(asset.id)),
        ...PEAR_COSTUMES.map(costume => ({
            id: costume.id,
            assetType: 'ImageVector',
            dataFormat: 'SVG',
            data: encoder.encode(costume.svg)
        }))
    ];
};

export default spotpearDefaultProject;
