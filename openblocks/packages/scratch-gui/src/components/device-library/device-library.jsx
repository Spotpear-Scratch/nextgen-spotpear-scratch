import classNames from 'classnames';
import bindAll from 'lodash.bindall';
import PropTypes from 'prop-types';
import React from 'react';
import {defineMessages, FormattedMessage, injectIntl} from 'react-intl';
import intlShape from '../../lib/intlShape.js';

import DeviceLibraryItem from './device-library-item.jsx';
import Modal from '../../containers/modal.jsx';
import Divider from '../divider/divider.jsx';
import Filter from '../filter/filter.jsx';
import TagButton from '../../containers/tag-button.jsx';
import Spinner from '../spinner/spinner.jsx';
import {ModalFocusContext} from '../../contexts/modal-focus-context.jsx';

import styles from './device-library.css';

const messages = defineMessages({
    filterPlaceholder: {
        id: 'gui.deviceLibrary.filterPlaceholder',
        defaultMessage: 'Search',
        description: 'Placeholder text for library search field'
    },
    allTag: {
        id: 'gui.deviceLibrary.allTag',
        defaultMessage: 'All',
        description: 'Label for library tag to revert to all items after filtering by tag.'
    }
});

const ALL_TAG = {tag: 'all', intlLabel: messages.allTag};
const tagListPrefix = [ALL_TAG];

/**
 * Full-screen picker for hardware devices. A trimmed-down fork of
 * `components/library/library.jsx`: items are rendered from the local device
 * catalogue (`iconURL`), selection is keyed by the item's index in the
 * filtered list, entries flagged `hide: true` are never shown, and the modal
 * stays open after a selection unless `autoClose` is set (the container closes
 * it once the device has been loaded).
 */
class DeviceLibraryComponent extends React.Component {
    constructor (props) {
        super(props);
        bindAll(this, [
            'handleClose',
            'handleFilterChange',
            'handleFilterClear',
            'handleSelect',
            'handleTagClick',
            'setFilteredDataRef'
        ]);
        this.state = {
            filterQuery: '',
            selectedTag: ALL_TAG.tag,
            loaded: false
        };
    }
    componentDidMount () {
        // Allow the spinner to display before loading the content
        setTimeout(() => {
            this.setState({loaded: true});
        });
    }
    componentDidUpdate (prevProps, prevState) {
        if (prevState.filterQuery !== this.state.filterQuery ||
            prevState.selectedTag !== this.state.selectedTag) {
            this.scrollToTop();
        }
    }

    static contextType = ModalFocusContext;

    handleSelect (index) {
        const selectedItem = this.getFilteredData()[index];
        if (this.props.autoClose) {
            this.handleClose();
        }
        this.props.onItemSelected(selectedItem);
    }
    handleClose () {
        this.props.onRequestClose();
        if (this.context) this.context.restoreFocus();
    }
    handleTagClick (tag) {
        this.setState({
            filterQuery: '',
            selectedTag: tag.toLowerCase()
        });
    }
    handleFilterChange (event) {
        this.setState({
            filterQuery: event.target.value,
            selectedTag: ALL_TAG.tag
        });
    }
    handleFilterClear () {
        this.setState({filterQuery: ''});
    }
    getFilteredData () {
        const data = this.props.data.filter(device => device.hide !== true);
        if (this.state.selectedTag === ALL_TAG.tag) {
            if (!this.state.filterQuery) return data;
            return data.filter(dataItem => (
                (dataItem.tags || [])
                    // Second argument to map sets `this`
                    .map(String.prototype.toLowerCase.call, String.prototype.toLowerCase)
                    .concat(dataItem.name ?
                        (typeof dataItem.name === 'string' ?
                            // Use the name if it is a string, else use formatMessage to get the translated name
                            dataItem.name : this.props.intl.formatMessage(dataItem.name.props)
                        ).toLowerCase() :
                        null)
                    .join('\n') // unlikely to partially match newlines
                    .indexOf(this.state.filterQuery.toLowerCase()) !== -1
            ));
        }
        return data.filter(dataItem => (
            dataItem.tags &&
            dataItem.tags
                .map(String.prototype.toLowerCase.call, String.prototype.toLowerCase)
                .indexOf(this.state.selectedTag) !== -1
        ));
    }
    scrollToTop () {
        if (this.filteredDataRef) this.filteredDataRef.scrollTop = 0;
    }
    setFilteredDataRef (ref) {
        this.filteredDataRef = ref;
    }
    render () {
        return (
            <Modal
                fullScreen
                contentLabel={this.props.title}
                id={this.props.id}
                onRequestClose={this.handleClose}
            >
                {(this.props.filterable || this.props.tags) && (
                    <div className={styles.filterBar}>
                        {this.props.filterable && (
                            <Filter
                                className={classNames(
                                    styles.filterBarItem,
                                    styles.filter
                                )}
                                filterQuery={this.state.filterQuery}
                                inputClassName={styles.filterInput}
                                placeholderText={this.props.intl.formatMessage(messages.filterPlaceholder)}
                                onChange={this.handleFilterChange}
                                onClear={this.handleFilterClear}
                            />
                        )}
                        {this.props.filterable && this.props.tags && (
                            <Divider className={classNames(styles.filterBarItem, styles.divider)} />
                        )}
                        {this.props.tags &&
                            <div className={styles.tagWrapper}>
                                {tagListPrefix.concat(this.props.tags).map((tagProps, id) => (
                                    <TagButton
                                        active={this.state.selectedTag === tagProps.tag.toLowerCase()}
                                        className={classNames(
                                            styles.filterBarItem,
                                            styles.tagButton,
                                            tagProps.className
                                        )}
                                        key={`tag-button-${id}`}
                                        onClick={this.handleTagClick}
                                        {...tagProps}
                                    />
                                ))}
                            </div>
                        }
                    </div>
                )}
                <div
                    className={classNames(styles.libraryScrollGrid, {
                        [styles.withFilterBar]: this.props.filterable || this.props.tags
                    })}
                    ref={this.setFilteredDataRef}
                    tabIndex={-1}
                >
                    {/* OpenBlock / SpotPear: the add card comes first */}
                    {this.state.loaded && this.props.onAddBoard ? (
                        <button
                            className={styles.addBoardCard}
                            id="addBoardFromUrl"
                            type="button"
                            onClick={this.props.onAddBoard}
                        >
                            <span className={styles.addBoardPlus}>+</span>
                            <span className={styles.addBoardLabel}>
                                <FormattedMessage
                                    defaultMessage="Add board from URL"
                                    description="Card in the device library that adds a board from a manifest URL"
                                    id="gui.deviceLibrary.addBoardFromUrl"
                                />
                            </span>
                        </button>
                    ) : null}
                    {this.state.loaded ? this.getFilteredData().map((dataItem, index) => (
                        <DeviceLibraryItem
                            bluetoothRequired={dataItem.bluetoothRequired}
                            capability={dataItem.capability}
                            description={dataItem.description}
                            features={dataItem.features}
                            deviceId={dataItem.deviceId}
                            disabled={dataItem.disabled}
                            helpLink={dataItem.helpLink}
                            hidden={dataItem.hidden}
                            iconURL={dataItem.iconURL}
                            id={index}
                            internetConnectionRequired={dataItem.internetConnectionRequired}
                            key={dataItem.kitId ? `${dataItem.deviceId}:kit:${dataItem.kitId}` : dataItem.deviceId}
                            kitId={dataItem.kitId}
                            learnMore={dataItem.learnMore}
                            manufactor={dataItem.manufactor}
                            name={dataItem.name}
                            programLanguage={dataItem.programLanguage}
                            programMode={dataItem.programMode}
                            removable={dataItem.removable}
                            serialportRequired={dataItem.serialportRequired}
                            wip={dataItem.wip}
                            onRemove={this.props.onRemoveBoard}
                            onSelect={this.handleSelect}
                        />
                    )) : (
                        <div className={styles.spinnerWrapper}>
                            <Spinner
                                large
                                level="primary"
                            />
                        </div>
                    )}
                </div>
                {this.props.addBoardModal}
            </Modal>
        );
    }
}

DeviceLibraryComponent.propTypes = {
    addBoardModal: PropTypes.node,
    autoClose: PropTypes.bool,
    data: PropTypes.arrayOf(
        PropTypes.shape({
            deviceId: PropTypes.string,
            hide: PropTypes.bool,
            iconURL: PropTypes.string,
            name: PropTypes.oneOfType([
                PropTypes.string,
                PropTypes.node
            ]),
            tags: PropTypes.arrayOf(PropTypes.string)
        })
    ).isRequired,
    filterable: PropTypes.bool,
    id: PropTypes.string.isRequired,
    intl: intlShape.isRequired,
    onAddBoard: PropTypes.func,
    onItemSelected: PropTypes.func.isRequired,
    onRemoveBoard: PropTypes.func,
    onRequestClose: PropTypes.func.isRequired,
    tags: PropTypes.arrayOf(PropTypes.shape(TagButton.propTypes)),
    title: PropTypes.string.isRequired
};

DeviceLibraryComponent.defaultProps = {
    autoClose: false,
    filterable: true
};

export default injectIntl(DeviceLibraryComponent);
