import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import VM from '@scratch/scratch-vm';
import {FormattedMessage} from 'react-intl';

import log from '../lib/log.js';
import {buildPackCatalogue, selectedBoard} from '../lib/packs/catalogue';
import {firmwareOf, nativeTarget} from '../lib/boards/firmware-abi';
import {bundledPackRecord, fetchPacksFromUrl, registerPackInVM} from '../lib/packs/pack-loader';
import {deleteCachedPack, putCachedPack} from '../lib/packs/pack-store';
import {ensureOriginConfirmed, originOf} from '../lib/packs/origins';
import {MAKECODE_SOURCE, importMakeCodeExtension, isMakeCodeUrl} from '../lib/packs/makecode-import';
import {setDeviceData} from '../reducers/device-data';
import {buildDeviceCatalogue} from '../lib/boards/catalogue';
import {connect} from 'react-redux';

import PackLibraryComponent from '../components/pack-library/pack-library.jsx';
import AddPackModal from '../components/pack-library/add-pack-modal.jsx';
import MakeCodeImportWindow, {importStageOf} from '../components/pack-library/makecode-import-window.jsx';
import {pearAddIcon as packIcon} from '../components/spotpear-branding'; // OpenBlock / SpotPear

/**
 * OpenBlock / SpotPear: the pack library, what the Extensions button opens in upload mode (TODO 39). Cards for
 * the bundled packs that apply to the selected board and for the packs added this session; selecting a card adds
 * the pack to the palette (and remembers it in this browser), "Add from URL" fetches a pack or an index of packs,
 * "Remove" forgets a pack. A GitHub URL is a MakeCode extension: it is imported into a draft pack, its report is
 * shown, and "Add as draft" adds it with source `makecode` (marked "imported, not checked"). Opened with an
 * `importRequest` (the parts library's "Import this extension"), the library imports that extension at once in
 * the import window (makecode-import-window.jsx: where from, the stages, one bar) and adds its drafts when done.
 */

/**
 * The import window's state as an import starts.
 * @param {object} request - what is imported (`makecodeImport` of lib/wiring/parts-search.js)
 * @returns {object} the state: `phase`, `stage`, `progress`, `extension`, `error`, `result`
 */
const startedRun = request => ({
    phase: 'running',
    stage: 0,
    progress: {stage: 'fetch', repo: request.repo, ref: request.commit, done: 0, total: 0},
    extension: null,
    error: null,
    result: null
});

/**
 * What the report of an import shows.
 * @param {object} imported - what `importMakeCodeExtension` resolves to
 * @returns {object} the report's props: `report`, `native`, `requests`, `rateLimit`, `dependencies`
 */
const importResultOf = ({report, fetched, native, requests, dependencies}) => ({
    report,
    native,
    requests,
    rateLimit: fetched.rateLimit,
    dependencies: dependencies.map(dependency => ({
        name: dependency.record.pack.name,
        id: dependency.record.id,
        report: dependency.report,
        native: dependency.native
    }))
});

class PackLibrary extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleAddDraft',
            'handleAddFromUrl',
            'handleCancelImport',
            'handleChangeUrl',
            'handleCloseAddPack',
            'handleCloseImport',
            'handleRetryImport',
            'handleItemSelect',
            'handleRemovePack',
            'handleSubmitUrl',
            'refresh'
        ]);
        this.state = {
            data: [],
            loaded: false,
            addPackVisible: false,
            url: '',
            // the import window of an `importRequest` (startedRun)
            importRun: props.importRequest ? startedRun(props.importRequest) : null,
            busy: false,
            error: null,
            notice: null,
            // a MakeCode import waiting for "Add as draft": the record and what the dialog shows of it
            importRecord: null,
            importResult: null,
            // the C++ build of an import: `{stage: 'download', received, total}` or `{stage: 'build', ...}`
            importProgress: null
        };
    }
    componentDidMount () {
        // Let the modal paint before the cards are computed (the bundled index is synchronous but not free).
        setTimeout(this.refresh);
        if (this.props.importRequest) this.runImport();
    }
    componentWillUnmount () {
        this.unmounted = true;
        if (this.importController) this.importController.abort();
    }
    refresh (notice = null) {
        if (this.unmounted) return;
        this.setState({data: buildPackCatalogue(this.props.vm, packIcon), loaded: true, notice});
        // Pack hats and categories changed: the device catalogue's hat list is live, but the device data in the
        // store is what the menu bar and the connection modal read.
        this.props.onSetDeviceData(buildDeviceCatalogue(this.props.vm));
    }
    /**
     * Add a record to the VM and remember it; select its first category in the toolbox.
     * @param {object} record - a pack record
     * @param {boolean} remember - store it in the browser
     * @returns {Promise<void>} resolves once added
     */
    addRecord (record, remember = true) {
        const vm = this.props.vm;
        if (vm.runtime.packs.has(record.id)) {
            const existing = vm.runtime.packs.get(record.id);
            if (existing.placeholder) vm.removeBlockPack(record.id); // a real pack replaces its placeholder
            else return Promise.resolve();
        }
        registerPackInVM(vm, record);
        const stored = record.source === 'bundled' ?
            {id: record.id, source: 'bundled'} :
            {
                id: record.id,
                source: record.source,
                pack: record.pack,
                blocks: record.blocks,
                baseUrl: record.baseUrl,
                url: record.url,
                hash: record.hash,
                icon: record.icon,
                driver: record.driver,
                ...(record.natives && record.natives.length ? {natives: record.natives} : {}),
                ...(record.nativeBlocks && record.nativeBlocks.length ? {nativeBlocks: record.nativeBlocks} : {}),
                ...(record.unbuiltBlocks && record.unbuiltBlocks.length ?
                    {unbuiltBlocks: record.unbuiltBlocks} : {}),
                ...(record.translations && Object.keys(record.translations).length ?
                    {translations: record.translations} : {}),
                ...(record.targetDrivers && Object.keys(record.targetDrivers).length ?
                    {targetDrivers: record.targetDrivers} : {})
            };
        return (remember ? putCachedPack(stored) : Promise.resolve()).then(() => {
            const device = vm.runtime.getDevice();
            const entry = vm.runtime.packs.get(record.id);
            if (device.type && entry && entry.categoryIds.length && this.props.onCategorySelected) {
                this.props.onCategorySelected(`${device.type}_${entry.categoryIds[0]}`);
            }
        });
    }
    handleItemSelect (id) {
        const card = this.state.data.find(item => item.id === id);
        if (!card) return;
        if (card.added && !card.placeholder) {
            // Already in the palette: jump to it.
            const device = this.props.vm.runtime.getDevice();
            const entry = this.props.vm.runtime.packs.get(id);
            if (device.type && entry && entry.categoryIds.length && this.props.onCategorySelected) {
                this.props.onCategorySelected(`${device.type}_${entry.categoryIds[0]}`);
            }
            this.props.onRequestClose();
            return;
        }
        if (card.source !== 'bundled') return; // a placeholder from a URL: use "Add from URL" again
        bundledPackRecord(id)
            .then(record => this.addRecord(record))
            .then(() => this.props.onRequestClose())
            .catch(err => {
                log.warn('Adding a bundled pack failed', err);
                this.refresh(String(err.message || err));
            });
    }
    handleRemovePack (id) {
        deleteCachedPack(id)
            .catch(err => log.warn('Could not forget the pack', err))
            .then(() => {
                try {
                    this.props.vm.removeBlockPack(id);
                } catch (err) {
                    log.warn('Could not remove the pack from the VM', err);
                }
                this.refresh();
            });
    }
    handleAddFromUrl () {
        this.setState({addPackVisible: true, error: null});
    }
    handleCloseAddPack () {
        this.setState({addPackVisible: false, importRecord: null, importResult: null});
    }
    handleChangeUrl (url) {
        this.setState({url, error: null, importRecord: null, importResult: null});
    }
    importFromMakeCode (url) {
        this.setState({busy: true, error: null, importRecord: null, importResult: null, importProgress: null});
        const vm = this.props.vm;
        const board = selectedBoard(vm);
        importMakeCodeExtension(url, {
            board,
            target: nativeTarget(board, board ? firmwareOf(vm, board.id) : null),
            onProgress: progress => {
                if (!this.unmounted) this.setState({importProgress: progress});
            }
        })
            .then(imported => {
                if (this.unmounted) return;
                this.setState({
                    busy: false,
                    importProgress: null,
                    importRecord: imported.record,
                    importDependencies: imported.dependencies.map(dependency => dependency.record),
                    importResult: importResultOf(imported)
                });
            })
            .catch(err => {
                log.warn('Importing a MakeCode extension failed', err);
                if (this.unmounted) return;
                this.setState({busy: false, importProgress: null, error: err.message || String(err)});
            });
    }
    /**
     * Add an import's drafts: the extensions it depends on first, each a draft of its own. Importing the same
     * extension again replaces the earlier drafts.
     * @param {Array<object>} records - the drafts, each after the drafts it needs
     * @returns {Promise<void>} resolves once all are added
     */
    addDrafts (records) {
        const vm = this.props.vm;
        records.forEach(each => {
            const existing = vm.runtime.packs.get(each.id);
            if (existing && existing.source === MAKECODE_SOURCE) vm.removeBlockPack(each.id);
        });
        return records.reduce((chain, each) => chain.then(() => this.addRecord(each)), Promise.resolve());
    }
    /**
     * Import the `importRequest` in the import window and add its drafts; a new run replaces one under way.
     */
    runImport () {
        const request = this.props.importRequest;
        if (this.importController) this.importController.abort();
        const controller = new AbortController();
        this.importController = controller;
        const update = change => {
            if (this.unmounted || this.importController !== controller) return;
            this.setState(state => ({importRun: Object.assign({}, state.importRun,
                typeof change === 'function' ? change(state.importRun) : change)}));
        };
        this.setState({importRun: startedRun(request)});
        const vm = this.props.vm;
        const board = selectedBoard(vm);
        importMakeCodeExtension(request.url, {
            board,
            target: nativeTarget(board, board ? firmwareOf(vm, board.id) : null),
            signal: controller.signal,
            onProgress: progress => update(run => ({
                progress,
                // Stages only move on: a dependency fetched after a translation stays under the later stage.
                stage: Math.max(run.stage, importStageOf(progress)),
                extension: progress.stage === 'fetch' && !progress.dependency && progress.name ?
                    {name: progress.name, version: progress.version || null} : run.extension
            }))
        })
            .then(imported => {
                if (controller.signal.aborted) return;
                update({stage: 3, progress: {stage: 'add'}});
                return this.addDrafts(imported.dependencies.map(dependency => dependency.record)
                    .concat(imported.record))
                    .then(() => {
                        update({phase: 'done', result: importResultOf(imported)});
                        this.refresh();
                    });
            })
            .catch(err => {
                if (err && err.name === 'AbortError') return;
                log.warn('Importing a MakeCode extension failed', err);
                update({phase: 'failed', error: err.message || String(err)});
            });
    }
    handleCancelImport () {
        if (this.importController) this.importController.abort();
        this.props.onRequestClose();
    }
    handleCloseImport () {
        this.props.onRequestClose();
    }
    handleRetryImport () {
        this.runImport();
    }
    handleAddDraft () {
        const record = this.state.importRecord;
        if (!record) return;
        this.setState({busy: true, error: null});
        this.addDrafts((this.state.importDependencies || []).concat(record))
            .then(() => {
                if (this.unmounted) return;
                this.setState({busy: false, addPackVisible: false, url: '', importRecord: null, importResult: null});
                this.refresh(
                    <FormattedMessage
                        defaultMessage="Added {name} as a draft: nobody has checked it yet."
                        description="Notice after a MakeCode extension was added as a draft pack"
                        id="gui.packLibrary.makecode.added"
                        values={{name: record.pack.name}}
                    />
                );
            })
            .catch(err => {
                log.warn('Adding the MakeCode draft failed', err);
                if (this.unmounted) return;
                this.setState({busy: false, error: err.message || String(err)});
                this.refresh();
            });
    }
    handleSubmitUrl () {
        const url = this.state.url.trim();
        if (!url) return;
        if (isMakeCodeUrl(url)) {
            this.importFromMakeCode(url);
            return;
        }
        this.setState({busy: true, error: null});
        fetchPacksFromUrl(url)
            .then(({name, packs}) => ensureOriginConfirmed(originOf(url), name, this.props.confirm)
                .then(confirmed => {
                    if (!confirmed) throw new Error(`Not added: packs from ${originOf(url)} were not confirmed.`);
                    return packs.reduce((chain, record) => chain.then(() => this.addRecord(record)), Promise.resolve())
                        .then(() => packs);
                }))
            .then(packs => {
                if (this.unmounted) return;
                this.setState({busy: false, addPackVisible: false, url: ''});
                this.refresh(packs.length === 1 ? null : (
                    <FormattedMessage
                        defaultMessage="Added {count} packs from {url}"
                        description="Notice after an index of packs was added"
                        id="gui.packLibrary.addedFromIndex"
                        values={{count: packs.length, url}}
                    />
                ));
            })
            .catch(err => {
                log.warn('Adding packs failed', err);
                if (this.unmounted) return;
                this.setState({busy: false, error: err.message || String(err)});
                this.refresh();
            });
    }
    render () {
        const board = selectedBoard(this.props.vm);
        return (
            <PackLibraryComponent
                addPackModal={this.state.importRun ? (
                    <MakeCodeImportWindow
                        error={this.state.importRun.error}
                        extension={this.state.importRun.extension}
                        phase={this.state.importRun.phase}
                        progress={this.state.importRun.progress}
                        request={this.props.importRequest}
                        result={this.state.importRun.result}
                        stage={this.state.importRun.stage}
                        onCancel={this.handleCancelImport}
                        onClose={this.handleCloseImport}
                        onRetry={this.handleRetryImport}
                    />
                ) : (this.state.addPackVisible ? (
                    <AddPackModal
                        busy={this.state.busy}
                        error={this.state.error}
                        importProgress={this.state.importProgress}
                        importResult={this.state.importResult}
                        makecode={isMakeCodeUrl(this.state.url)}
                        url={this.state.url}
                        onAddDraft={this.handleAddDraft}
                        onChangeUrl={this.handleChangeUrl}
                        onRequestClose={this.handleCloseAddPack}
                        onSubmit={this.handleSubmitUrl}
                    />
                ) : null)}
                data={this.state.data}
                loaded={this.state.loaded}
                notice={this.state.notice || (board ? null : (
                    <FormattedMessage
                        defaultMessage="Select a board first: packs add blocks to the selected board."
                        description="Notice in the pack library when no board is selected"
                        id="gui.packLibrary.noBoard"
                    />
                ))}
                onAddFromUrl={this.handleAddFromUrl}
                onItemSelected={this.handleItemSelect}
                onRemovePack={this.handleRemovePack}
                onRequestClose={this.props.onRequestClose}
            />
        );
    }
}

PackLibrary.propTypes = {
    /** Asks the user to confirm a new origin (defaults to window.confirm); injectable for tests. */
    confirm: PropTypes.func,
    /** A MakeCode extension to import as the library opens (`makecodeImport` of lib/wiring/parts-search.js). */
    importRequest: PropTypes.shape({
        commit: PropTypes.string,
        licence: PropTypes.string,
        name: PropTypes.string,
        repo: PropTypes.string.isRequired,
        url: PropTypes.string.isRequired
    }),
    onCategorySelected: PropTypes.func,
    onRequestClose: PropTypes.func.isRequired,
    onSetDeviceData: PropTypes.func.isRequired,
    vm: PropTypes.instanceOf(VM).isRequired
};

const mapDispatchToProps = dispatch => ({
    onSetDeviceData: data => dispatch(setDeviceData(data))
});

export {PackLibrary};
export default connect(null, mapDispatchToProps)(PackLibrary);
