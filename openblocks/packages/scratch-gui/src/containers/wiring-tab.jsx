/**
 * OpenBlock / SpotPear: the Wiring tab's link to the rest of the editor (docs/design-wiring.md). The diagram
 * lives in Redux (`scratchGui.wiring`); the board on it is the board chosen for the project; the user's edits
 * are handed to the VM, which saves them with the project (`spotpear.wiring`).
 */
import PropTypes from 'prop-types';
import React, {useEffect, useMemo} from 'react';
import {connect} from 'react-redux';
import VM from '@scratch/scratch-vm';
import {bundledRules, loadBundledParts} from '@spotpear/boards';

import WiringTabComponent from '../components/wiring-tab/wiring-tab.jsx';
import errorBoundaryHOC from '../lib/error-boundary-hoc.jsx';
import {diagramToSave, ensureBoard} from '../lib/wiring/diagram';
import {openDeviceLibrary} from '../reducers/modals';
import {changeWiring, redoWiring, settleWiring, undoWiring} from '../reducers/wiring';

const WiringTab = props => {
    const {
        deviceId,
        diagram,
        future,
        onChange,
        onChooseBoard,
        onRedo,
        onSettle,
        onUndo,
        past,
        source,
        vm
    } = props;
    const catalogue = useMemo(() => loadBundledParts(), []);
    const board = deviceId ? vm.runtime.boards.get(vm.runtime.analysisRealDeviceId(deviceId)) : null;
    const boardPartId = board && catalogue[board.id] ? board.id : null;

    // A part may ask for further rule sets (`profiles`) on top of the default one.
    const profiles = diagram.parts
        .flatMap(instance => (catalogue[instance.part] && catalogue[instance.part].profiles) || [])
        .filter((id, index, all) => all.indexOf(id) === index)
        .join(',');
    const rules = useMemo(() => bundledRules(profiles ? profiles.split(',') : []), [profiles]);

    useEffect(() => {
        const settled = ensureBoard(diagram, catalogue, boardPartId);
        if (settled !== diagram) onSettle(settled);
    }, [diagram, catalogue, boardPartId, onSettle]);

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
            canRedo={future.length > 0}
            canUndo={past.length > 0}
            catalogue={catalogue}
            diagram={diagram}
            rules={rules}
            onChange={onChange}
            onChooseBoard={onChooseBoard}
            onRedo={onRedo}
            onUndo={onUndo}
        />
    );
};

WiringTab.propTypes = {
    deviceId: PropTypes.string,
    diagram: PropTypes.shape({
        parts: PropTypes.arrayOf(PropTypes.object),
        wires: PropTypes.arrayOf(PropTypes.object)
    }).isRequired,
    future: PropTypes.arrayOf(PropTypes.object).isRequired,
    onChange: PropTypes.func.isRequired,
    onChooseBoard: PropTypes.func.isRequired,
    onRedo: PropTypes.func.isRequired,
    onSettle: PropTypes.func.isRequired,
    onUndo: PropTypes.func.isRequired,
    past: PropTypes.arrayOf(PropTypes.object).isRequired,
    source: PropTypes.string.isRequired,
    vm: PropTypes.instanceOf(VM).isRequired
};

const mapStateToProps = state => ({
    deviceId: state.scratchGui.device.deviceId,
    diagram: state.scratchGui.wiring.diagram,
    future: state.scratchGui.wiring.future,
    past: state.scratchGui.wiring.past,
    source: state.scratchGui.wiring.source
});

const mapDispatchToProps = dispatch => ({
    onChange: diagram => dispatch(changeWiring(diagram)),
    onChooseBoard: () => dispatch(openDeviceLibrary()),
    onRedo: () => dispatch(redoWiring()),
    onSettle: diagram => dispatch(settleWiring(diagram)),
    onUndo: () => dispatch(undoWiring())
});

export default errorBoundaryHOC('Wiring Tab')(
    connect(mapStateToProps, mapDispatchToProps)(WiringTab)
);
