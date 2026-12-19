/**
 * OpenBlock / SpotPear: the Wiring tab's link to the rest of the editor (docs/design-wiring.md). The diagram
 * lives in Redux (`scratchGui.wiring`); the board on it is the board chosen for the project; the user's edits
 * are handed to the VM, which saves them with the project (`spotpear.wiring`).
 */
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useMemo} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {connect} from 'react-redux';
import VM from '@scratch/scratch-vm';
import {bundledPartsFor, bundledRules, loadBundledIndex, loadBundledParts, placePlugged} from '@spotpear/boards';

import WiringTabComponent from '../components/wiring-tab/wiring-tab.jsx';
import {useBoardVariant} from '../lib/boards/variants';
import errorBoundaryHOC from '../lib/error-boundary-hoc.jsx';
import {diagramToSave, ensureBoard} from '../lib/wiring/diagram';
import {CATALOGUES_KEY, buildLibrary, syncDefinitions} from '../lib/wiring/library';
import {targetOfBoard} from '../lib/wiring/parts-search';
import {usePreference} from '../lib/wiring/preferences';
import {openDeviceLibrary, openExtensionLibrary} from '../reducers/modals';
import {changeWiring, redoWiring, settleWiring, undoWiring} from '../reducers/wiring';

const messages = defineMessages({
    stillUsed: {
        id: 'gui.wiring.partStillUsed',
        defaultMessage: 'Code blocks still use {name}. Remove it anyway?',
        description: 'Question before a part is removed from the wiring diagram while blocks of the program name it'
    }
});

const WiringTab = props => {
    const {
        deviceId,
        diagram,
        future,
        isRealtimeMode,
        onChange,
        onChooseBoard,
        onImportExtension,
        onRedo,
        onSettle,
        onUndo,
        past,
        projectTitle,
        source,
        vm
    } = props;
    // The parts that come with the editor, those of the catalogues the person added and those the project carries.
    const [catalogues, setCatalogues] = usePreference(CATALOGUES_KEY, []);
    const intl = useIntl();
    // The board's own part says what its pads are used for and is drawn as the board looks; both depend on the
    // version of the board in force.
    const {variant} = useBoardVariant(vm, deviceId);
    const board = deviceId ? vm.runtime.boards.get(vm.runtime.analysisRealDeviceId(deviceId)) : null;
    const manifestInForce = board ? board.manifest : null;
    const library = useMemo(
        () => buildLibrary(
            manifestInForce ? bundledPartsFor(manifestInForce, variant) : loadBundledParts(),
            loadBundledIndex(), catalogues, diagram.definitions, intl.locale
        ),
        [catalogues, diagram.definitions, intl.locale, manifestInForce, variant]
    );
    const {catalogue, sources} = library;
    // A placed part that is not bundled is saved with the project, so the project opens without its site.
    const handleChange = useCallback(next => onChange(syncDefinitions(next, sources)), [onChange, sources]);
    // Blocks that name the part ("Servo 1") name the pin it was wired to once it is gone.
    const handleBeforeRemovePart = useCallback(instance => {
        if (!vm.wiringPartUses(instance.id)) return true;
        const question = intl.formatMessage(messages.stillUsed, {name: instance.name});
        if (!window.confirm(question)) return false; // eslint-disable-line no-alert
        vm.releaseWiringPart(instance.id);
        return true;
    }, [intl, vm]);
    const boardPartId = board && catalogue[board.id] ? board.id : null;

    // A part may ask for further rule sets (`profiles`) on top of the default one.
    const profiles = diagram.parts
        .flatMap(instance => (catalogue[instance.part] && catalogue[instance.part].profiles) || [])
        .filter((id, index, all) => all.indexOf(id) === index)
        .join(',');
    const rules = useMemo(() => bundledRules(profiles ? profiles.split(',') : []), [profiles]);

    // A part plugged into a socket (a board in a robot car) is kept where its socket is.
    useEffect(() => {
        const settled = placePlugged(ensureBoard(diagram, catalogue, boardPartId, rules), catalogue);
        if (settled !== diagram) onSettle(settled);
    }, [diagram, catalogue, boardPartId, onSettle, rules]);

    useEffect(() => {
        if (source !== 'user') return;
        const toSave = diagramToSave(diagram);
        if (vm.runtime.wiring !== toSave) vm.setWiring(toSave);
    }, [diagram, source, vm]);

    let boardState = 'none';
    if (boardPartId) boardState = 'ready';
    else if (board) boardState = 'unsupported';

    return (
        <WiringTabComponent
            boardName={board ? board.manifest.name : null}
            boardState={boardState}
            // The MakeCode importer is the pack library's, which upload mode opens from Extensions.
            canImport={!isRealtimeMode}
            canRedo={future.length > 0}
            canUndo={past.length > 0}
            catalogue={catalogue}
            catalogues={catalogues}
            diagram={diagram}
            library={library}
            projectTitle={projectTitle}
            rules={rules}
            target={targetOfBoard(manifestInForce)}
            onBeforeRemovePart={handleBeforeRemovePart}
            onChange={handleChange}
            onChangeCatalogues={setCatalogues}
            onChooseBoard={onChooseBoard}
            onImportExtension={onImportExtension}
            onRedo={onRedo}
            onUndo={onUndo}
        />
    );
};

WiringTab.propTypes = {
    deviceId: PropTypes.string,
    diagram: PropTypes.shape({
        definitions: PropTypes.objectOf(PropTypes.object),
        parts: PropTypes.arrayOf(PropTypes.object),
        wires: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    future: PropTypes.arrayOf(PropTypes.object).isRequired,
    isRealtimeMode: PropTypes.bool,
    onChange: PropTypes.func.isRequired,
    onChooseBoard: PropTypes.func.isRequired,
    onImportExtension: PropTypes.func.isRequired,
    onRedo: PropTypes.func.isRequired,
    onSettle: PropTypes.func.isRequired,
    onUndo: PropTypes.func.isRequired,
    past: PropTypes.arrayOf(PropTypes.object).isRequired,
    projectTitle: PropTypes.string,
    source: PropTypes.string.isRequired,
    vm: PropTypes.instanceOf(VM).isRequired
};

const mapStateToProps = state => ({
    deviceId: state.scratchGui.device.deviceId,
    diagram: state.scratchGui.wiring.diagram,
    future: state.scratchGui.wiring.future,
    isRealtimeMode: state.scratchGui.programMode ? state.scratchGui.programMode.isRealtimeMode : false,
    past: state.scratchGui.wiring.past,
    projectTitle: state.scratchGui.projectTitle,
    source: state.scratchGui.wiring.source
});

const mapDispatchToProps = dispatch => ({
    onChange: diagram => dispatch(changeWiring(diagram)),
    onChooseBoard: () => dispatch(openDeviceLibrary()),
    onImportExtension: request => dispatch(openExtensionLibrary(request)),
    onRedo: () => dispatch(redoWiring()),
    onSettle: diagram => dispatch(settleWiring(diagram)),
    onUndo: () => dispatch(undoWiring())
});

export default errorBoundaryHOC('Wiring Tab')(
    connect(mapStateToProps, mapDispatchToProps)(WiringTab)
);
