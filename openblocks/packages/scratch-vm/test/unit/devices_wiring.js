const path = require('path');
const test = require('tap').test;
const makeTestStorage = require('../fixtures/make-test-storage');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;
const VirtualMachine = require('../../src/virtual-machine');
const Runtime = require('../../src/engine/runtime');
const {serializeWiring, recordedWiring} = require('../../src/devices/wiring');

const defaultProject = path.resolve(__dirname, '../fixtures/default.sb3');

const DIAGRAM = {
    version: 1,
    parts: [
        {id: 'board', part: 'spotpear-c3-minitv-144', name: 'Board', x: 0, y: 0},
        {id: 'servo1', part: 'servo', name: 'Servo 1', x: 12, y: 2, rotation: 90}
    ],
    wires: [{id: 'w1', from: 'board:IO6', to: 'servo1:SIG', color: '#f5b700'}]
};

test('recordedWiring: the diagram of a project, null when it has none or it is malformed', t => {
    t.same(recordedWiring({spotpear: {wiring: DIAGRAM}}), DIAGRAM);
    t.equal(recordedWiring({spotpear: {packs: []}}), null);
    t.equal(recordedWiring({}), null);
    t.equal(recordedWiring({spotpear: {wiring: {version: 99, parts: [], wires: []}}}), null);
    t.equal(recordedWiring({spotpear: {wiring: {version: 1, parts: 'none', wires: []}}}), null);
    t.end();
});

test('serializeWiring: a copy of the runtime\'s diagram', t => {
    t.equal(serializeWiring({wiring: null}), null);
    const copy = serializeWiring({wiring: DIAGRAM});
    t.same(copy, DIAGRAM);
    t.not(copy, DIAGRAM);
    t.end();
});

test('setWiring keeps the diagram and marks the project changed', t => {
    const vm = new VirtualMachine();
    let changed = 0;
    vm.runtime.on(Runtime.PROJECT_CHANGED, () => changed++);
    vm.setWiring(DIAGRAM);
    t.equal(vm.runtime.wiring, DIAGRAM);
    t.equal(changed, 1);
    t.end();
});

test('a project is saved with its diagram and brings it back', async t => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(readFileToBuffer(defaultProject));
    await vm.extensionManager.loadDeviceURL('spotpear');
    vm.setWiring(DIAGRAM);
    const json = JSON.parse(vm.toJSON());
    t.same(json.spotpear.wiring, DIAGRAM);

    const loaded = [];
    const other = new VirtualMachine();
    other.attachStorage(makeTestStorage());
    // The editor listens on the VM, which forwards the runtime's event.
    other.on(Runtime.WIRING_LOADED, diagram => loaded.push(diagram));
    await other.loadProject(JSON.stringify(json));
    t.same(other.runtime.wiring, DIAGRAM);
    t.same(loaded, [DIAGRAM]);

    delete json.spotpear.wiring;
    await other.loadProject(JSON.stringify(json));
    t.equal(other.runtime.wiring, null, 'a project without a diagram clears the previous one');
    t.equal(loaded[1], null);
    t.end();
});
