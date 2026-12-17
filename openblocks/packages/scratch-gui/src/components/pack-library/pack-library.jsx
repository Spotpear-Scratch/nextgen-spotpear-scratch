import PropTypes from 'prop-types';
import React from 'react';
import {defineMessages, FormattedMessage, injectIntl} from 'react-intl';
import intlShape from '../../lib/intlShape.js';

import Modal from '../../containers/modal.jsx';
import Spinner from '../spinner/spinner.jsx';
import PackLibraryItem from './pack-library-item.jsx';

import styles from './pack-library.css';

const messages = defineMessages({
    title: {
        id: 'gui.packLibrary.title',
        defaultMessage: 'Block packs',
        description: 'Heading of the pack library (the Extensions button in upload mode)'
    }
});

/**
 * Full-screen picker for block packs in upload mode: the same modal as the libraries, a grid of pack cards and
 * an "Add from URL" card. Presentational; the container (containers/pack-library.jsx) adds, removes and fetches.
 * @param {object} props - see propTypes.
 * @returns {React.ReactElement} the library.
 */
const PackLibraryComponent = props => (
    <Modal
        fullScreen
        contentLabel={props.intl.formatMessage(messages.title)}
        id="packLibrary"
        onRequestClose={props.onRequestClose}
    >
        <div
            className={styles.libraryScrollGrid}
            tabIndex={-1}
        >
            {props.notice ? (
                <div
                    className={styles.notice}
                    id="packLibraryNotice"
                >
                    {props.notice}
                </div>
            ) : null}
            {props.loaded ? (
                <button
                    className={styles.addCard}
                    id="addPackFromUrl"
                    type="button"
                    onClick={props.onAddFromUrl}
                >
                    <span className={styles.addPlus}>+</span>
                    <span className={styles.addLabel}>
                        <FormattedMessage
                            defaultMessage="Add from URL"
                            description="Card in the pack library that adds packs (a pack or an index) from a URL"
                            id="gui.packLibrary.addFromUrl"
                        />
                    </span>
                </button>
            ) : null}
            {props.loaded ? props.data.map(item => (
                <PackLibraryItem
                    added={item.added}
                    capability={item.capability}
                    description={item.description}
                    draft={item.draft}
                    native={item.native}
                    iconURL={item.iconURL}
                    id={item.id}
                    key={item.id}
                    name={item.name}
                    placeholder={item.placeholder}
                    removable={item.removable}
                    requires={item.requires}
                    url={item.url}
                    onRemove={props.onRemovePack}
                    onSelect={props.onItemSelected}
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
        {props.addPackModal}
    </Modal>
);

PackLibraryComponent.propTypes = {
    addPackModal: PropTypes.node,
    data: PropTypes.arrayOf(PropTypes.shape({id: PropTypes.string, name: PropTypes.string})).isRequired,
    intl: intlShape.isRequired,
    loaded: PropTypes.bool,
    notice: PropTypes.node,
    onAddFromUrl: PropTypes.func.isRequired,
    onItemSelected: PropTypes.func.isRequired,
    onRemovePack: PropTypes.func,
    onRequestClose: PropTypes.func.isRequired
};

export default injectIntl(PackLibraryComponent);
