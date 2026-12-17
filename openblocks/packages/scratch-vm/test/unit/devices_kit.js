const path = require('path');
const test = require('tap').test;
const makeTestStorage = require('../fixtures/make-test-storage');
const readFileToBuffer = require('../fixtures/readProjectFile').readFileToBuffer;
const VirtualMachine = require('../../src/virtual-machine');
const Runtime = require('../../src/engine/runtime');
const {recordedKit, serializeKit} = require('../../src/devices/kit');

const defaultProject = path.resolve(__dirname, '../fixtures/default.sb3');

test('recordedKit: the kit of a project, null when it has none or the record is malformed', t => {
    t.same(recordedKit({spotpear: {kit: {id: 'microbit-pybit'}}}), {id: 'microbit-pybit'});
    t.same(recordedKit({spotpear: {kit: {id: 'microbit-pybit', extra: 1}}}), {id: 'microbit-pybit'});
    t.equal(recordedKit({spotpear: {wiring: null}}), null);
    t.equal(recordedKit({}), null);
    t.equal(recordedKit({spotpear: {kit: {id: 'Not A Kit'}}}), null);
    t.equal(recordedKit({spotpear: {kit: 'microbit-pybit'}}), null);
    t.end();
});

test('serializeKit: the record of the runtime\'s kit', t => {
    t.equal(serializeKit({kit: null}), null);
    t.same(serializeKit({kit: {id: 'microbit-pybit'}}), {id: 'microbit-pybit'});
    t.end();
});

test('setKit keeps the kit, tells the editor and marks the project changed', t => {
    const vm = new VirtualMachine();
    let changed = 0;
    const told = [];
    vm.runtime.on(Runtime.PROJECT_CHANGED, () => changed++);
    vm.on('KIT_CHANGED', kit => told.push(kit));
    vm.setKit({id: 'microbit-pybit'});
    t.same(vm.runtime.kit, {id: 'microbit-pybit'});
    vm.setKit(null);
    t.equal(vm.runtime.kit, null);
    t.same(told, [{id: 'microbit-pybit'}, null]);
    t.equal(changed, 2);
    t.end();
});

test('a project is saved with its kit and brings it back; another project has none', async t => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    await vm.loadProject(readFileToBuffer(defaultProject));
    await vm.extensionManager.loadDeviceURL('spotpear');
    vm.setKit({id: 'microbit-pybit'});
    const json = JSON.parse(vm.toJSON());
    t.same(json.spotpear.kit, {id: 'microbit-pybit'});

    const told = [];
    const other = new VirtualMachine();
    other.attachStorage(makeTestStorage());
    other.on('KIT_CHANGED', kit => told.push(kit));
    await other.loadProject(JSON.stringify(json));
    t.same(other.runtime.kit, {id: 'microbit-pybit'});
    await other.loadProject(readFileToBuffer(defaultProject));
    t.equal(other.runtime.kit, null);
    t.same(told, [{id: 'microbit-pybit'}, null]);
    t.end();
});
