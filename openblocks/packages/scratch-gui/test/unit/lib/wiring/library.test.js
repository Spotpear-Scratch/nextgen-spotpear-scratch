import fs from 'fs';
import path from 'path';
import {loadBundledIndex, loadBundledParts, validateDiagram} from '@spotpear/boards';
import {addPart, emptyDiagram, ensureBoard, removePart} from '../../../../src/lib/wiring/diagram';
import {
    applyUpdate, buildLibrary, fetchCatalogue, indexAddress, partMatches, syncDefinitions
} from '../../../../src/lib/wiring/library';

const boards = path.dirname(require.resolve('@spotpear/boards/package.json'));
const servoYaml = fs.readFileSync(path.join(boards, 'parts/servo/part.yaml'), 'utf8');
const servoArt = fs.readFileSync(path.join(boards, 'parts/servo/art.svg'), 'utf8');
const motorYaml = servoYaml.replace('id: servo', 'id: acme-motor').replace(/^category: .*$/m, 'category: robots');

const SITE = {
    'https://parts.test/kit/index.yaml': [
        'catalogue: 1',
        'id: acme-parts',
        'name: Acme parts',
        'categories: { robots: Robots }',
        'groups:',
        '  - { id: kit, name: Robot kit, parts: [acme-motor, acme-broken] }',
        'parts:',
        '  - { id: acme-motor, path: parts/acme-motor/part.yaml }',
        '  - { id: acme-broken, path: parts/acme-broken/part.yaml }',
        '  - { id: servo, path: parts/servo/part.yaml }',
        '  - { id: acme-gone, path: parts/acme-gone/part.yaml }'
    ].join('\n'),
    'https://parts.test/kit/parts/acme-motor/part.yaml': motorYaml,
    'https://parts.test/kit/parts/acme-motor/art.svg': servoArt,
    'https://parts.test/kit/parts/acme-broken/part.yaml': 'part: 1\nid: acme-broken\nname: Broken\n',
    'https://parts.test/kit/parts/servo/part.yaml': servoYaml,
    'https://parts.test/kit/parts/servo/art.svg': servoArt
};

const requests = [];
const fakeFetch = (url, options) => {
    requests.push({url, options});
    const text = SITE[url];
    const found = typeof text === 'string';
    return Promise.resolve({ok: found, status: found ? 200 : 404, text: () => text});
};

const bundled = loadBundledParts();
const bundledIndex = loadBundledIndex();
const bundledIds = bundledIndex.parts.map(part => part.id);

describe('indexAddress', () => {
    test('a site or folder gets index.yaml; a file is taken as it is', () => {
        expect(indexAddress('parts.test/kit')).toBe('https://parts.test/kit/index.yaml');
        expect(indexAddress(' https://parts.test/kit/ ')).toBe('https://parts.test/kit/index.yaml');
        expect(indexAddress('http://localhost:8000/my.yaml#x')).toBe('http://localhost:8000/my.yaml');
    });
    test('anything but a web address is refused', () => {
        for (const bad of ['', 'file:///etc/passwd', 'ftp://x.test/index.yaml', 'ht tp://x']) {
            expect(() => indexAddress(bad)).toThrow(/is not a web address/);
        }
    });
});

describe('fetchCatalogue', () => {
    test('the parts that can be used are kept with their text; the others are named', async () => {
        requests.length = 0;
        const catalogue = await fetchCatalogue('parts.test/kit', bundledIds, fakeFetch);
        expect(catalogue).toMatchObject({
            url: 'https://parts.test/kit/index.yaml',
            id: 'acme-parts',
            name: 'Acme parts',
            categories: {robots: 'Robots'},
            parts: [{id: 'acme-motor', yaml: motorYaml, art: servoArt, source: 'https://parts.test/kit/index.yaml'}]
        });
        expect(catalogue.problems).toEqual([
            'https://parts.test/kit/parts/acme-gone/part.yaml: the site answered 404',
            'invalid parts/acme-broken/part.yaml: part.kind: required; part.pins: required; part.headers: required',
            'servo: the part of that name that comes with the editor is used'
        ]);
        // Nothing about the person goes to the site, and a bundled part's files are not even asked for.
        expect(requests.every(r => r.options.credentials === 'omit' && r.options.referrerPolicy === 'no-referrer'))
            .toBe(true);
        expect(requests.some(r => r.url.includes('/parts/servo/'))).toBe(false);
    });
    test('without an index there is no catalogue', async () => {
        await expect(fetchCatalogue('https://parts.test/nothing', [], fakeFetch))
            .rejects.toThrow('https://parts.test/nothing/index.yaml: the site answered 404');
    });
});

describe('buildLibrary', () => {
    test('bundled parts, an added catalogue and its category', async () => {
        const added = await fetchCatalogue('parts.test/kit', bundledIds, fakeFetch);
        const library = buildLibrary(bundled, bundledIndex, [added], null);
        expect(library.catalogue.servo).toBe(bundled.servo);
        expect(library.catalogue['acme-motor']).toMatchObject({id: 'acme-motor', category: 'robots'});
        expect(library.catalogue['acme-motor'].artSvg).toBe(servoArt);
        expect(library.categories).toEqual({robots: 'Robots'});
        expect(library.collections.map(c => [c.kind, c.id, c.parts.length])).toEqual([
            ['bundled', 'spotpear', bundledIds.length],
            ['added', 'acme-parts', 1]
        ]);
        expect(library.collections[1].groups).toEqual([{id: 'kit', name: 'Robot kit', parts: ['acme-motor']}]);
        expect(library.sources).toEqual({
            'acme-motor': {yaml: motorYaml, art: servoArt, source: 'https://parts.test/kit/index.yaml'}
        });
    });
    test('a part from elsewhere never takes the place of a bundled one', () => {
        const evil = {
            url: 'https://x.test/index.yaml',
            id: 'x',
            name: 'X',
            categories: {},
            groups: [],
            problems: [],
            parts: [{id: 'servo', yaml: servoYaml.replace('name: Servo', 'name: Not the servo'), art: servoArt}]
        };
        const library = buildLibrary(bundled, bundledIndex, [evil], {servo: {yaml: motorYaml, art: servoArt}});
        expect(library.catalogue.servo).toBe(bundled.servo);
        expect(library.sources).toEqual({});
        expect(library.collections[1].problems)
            .toEqual(['servo: the part of that name that comes with the editor is used']);
    });
    test('what a project carries is used without any catalogue, and listed as the project\'s', () => {
        const library = buildLibrary(bundled, bundledIndex, [], {'acme-motor': {yaml: motorYaml, art: servoArt}});
        expect(library.catalogue['acme-motor'].id).toBe('acme-motor');
        expect(library.collections[1]).toMatchObject({kind: 'project', parts: ['acme-motor'], problems: []});
    });
    test('a definition that cannot be read is reported, not used', () => {
        const library = buildLibrary(bundled, bundledIndex, [], {'acme-motor': {yaml: 'part: 1\n'}});
        expect(library.catalogue['acme-motor']).toBeUndefined();
        expect(library.collections[1].problems[0]).toMatch(/^invalid acme-motor \(saved in the project\)/);
    });
});

describe('a part the project carries and a catalogue has in another text', () => {
    const saved = {yaml: motorYaml, art: servoArt, source: 'https://parts.test/kit/index.yaml'};
    const newYaml = motorYaml.replace('name: Servo', 'name: Motor mk2').replace('part: 1\n', 'part: 1\nversion: 2\n');
    const site = parts => ({
        url: 'https://parts.test/kit/index.yaml',
        id: 'acme-parts',
        name: 'Acme parts',
        categories: {},
        groups: [],
        problems: [],
        parts
    });

    test('the project keeps its copy; the catalogue\'s is offered with both versions', () => {
        const offered = {id: 'acme-motor', yaml: newYaml, art: servoArt, source: 'https://parts.test/kit/index.yaml'};
        const library = buildLibrary(bundled, bundledIndex, [site([offered])], {'acme-motor': saved});
        expect(library.catalogue['acme-motor'].name).toBe('Servo');
        expect(library.updates).toEqual([{
            id: 'acme-motor',
            name: 'Motor mk2',
            from: 'Acme parts',
            saved: '1',
            offered: '2',
            source: {yaml: newYaml, art: servoArt, source: 'https://parts.test/kit/index.yaml'}
        }]);
        // The part stays listed as the project's own until the offer is taken.
        expect(library.collections.map(c => [c.kind, c.parts])).toEqual([
            ['bundled', bundledIds], ['added', []], ['project', ['acme-motor']]
        ]);
    });
    test('the same text, a text that cannot be read and a part nobody placed are no offer', () => {
        const same = {id: 'acme-motor', yaml: motorYaml, art: servoArt};
        expect(buildLibrary(bundled, bundledIndex, [site([same])], {'acme-motor': saved}).updates).toEqual([]);
        const broken = {id: 'acme-motor', yaml: 'part: 1\nid: acme-motor\n'};
        expect(buildLibrary(bundled, bundledIndex, [site([broken])], {'acme-motor': saved}).updates).toEqual([]);
        expect(buildLibrary(bundled, bundledIndex, [site([same])], null).updates).toEqual([]);
    });
    test('taking the offer exchanges the definition for every placed part of that kind', () => {
        const offered = {id: 'acme-motor', yaml: newYaml, art: servoArt, source: 'https://parts.test/kit/index.yaml'};
        const before = buildLibrary(bundled, bundledIndex, [site([offered])], {'acme-motor': saved});
        const board = ensureBoard(emptyDiagram(), before.catalogue, 'spotpear-c3-minitv-144');
        const placed = syncDefinitions(addPart(board, before.catalogue, 'acme-motor').diagram, before.sources);
        const updated = applyUpdate(placed, before.updates[0]);
        expect(updated.definitions['acme-motor']).toBe(before.updates[0].source);
        expect(updated.parts.map(instance => instance.version)).toEqual([placed.parts[0].version, '2']);
        expect(placed.parts[1].version).toBe('1');
        expect(validateDiagram(JSON.parse(JSON.stringify(updated))).ok).toBe(true);
        const after = buildLibrary(bundled, bundledIndex, [site([offered])], updated.definitions);
        expect(after.catalogue['acme-motor'].name).toBe('Motor mk2');
        expect(after.updates).toEqual([]);
        expect(after.collections.map(c => [c.kind, c.parts.length])).toEqual([
            ['bundled', bundledIds.length], ['added', 1]
        ]);
        expect(syncDefinitions(updated, after.sources)).toBe(updated);
    });
});

describe('searching the library', () => {
    test('every word typed has to be in the name, the description, the id or the category', () => {
        expect(partMatches(bundled.servo, 'Motors', '')).toBe(true);
        expect(partMatches(bundled.servo, 'Motors', 'SERVO')).toBe(true);
        expect(partMatches(bundled.servo, 'Motors', 'motors serv')).toBe(true);
        expect(partMatches(bundled.servo, 'Motors', 'servo lamp')).toBe(false);
        expect(partMatches(bundled.ds18b20, 'Sensors', 'onewire')).toBe(true);
    });
});

describe('syncDefinitions', () => {
    test('a placed part that is not bundled travels with the diagram, and only while it is placed', async () => {
        const added = await fetchCatalogue('parts.test/kit', bundledIds, fakeFetch);
        const {catalogue, sources} = buildLibrary(bundled, bundledIndex, [added], null);
        const board = ensureBoard(emptyDiagram(), catalogue, 'spotpear-c3-minitv-144');
        expect(syncDefinitions(board, sources)).toBe(board);
        const withServo = addPart(board, catalogue, 'servo').diagram;
        expect(syncDefinitions(withServo, sources)).toBe(withServo);

        const placed = syncDefinitions(addPart(withServo, catalogue, 'acme-motor').diagram, sources);
        expect(placed.definitions).toEqual({'acme-motor': sources['acme-motor']});
        expect(syncDefinitions(placed, sources)).toBe(placed);
        // What is saved is what a project may carry, and a project that carries it needs no catalogue.
        expect(validateDiagram(JSON.parse(JSON.stringify(placed))).ok).toBe(true);
        const reopened = buildLibrary(bundled, bundledIndex, [], placed.definitions);
        expect(reopened.catalogue['acme-motor'].id).toBe('acme-motor');
        expect(syncDefinitions(placed, reopened.sources)).toBe(placed);

        const removed = syncDefinitions(removePart(placed, 'acme-motor-1', catalogue), sources);
        expect(removed).not.toHaveProperty('definitions');
    });
});
