/**
 * OpenBlock / SpotPear: a button in the hardware header that shows what the connected board said
 * (docs/design-connect-flow.md decision 6): the board / editor version table of the connect dialog and the
 * board's features. Only rendered while a board is connected.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useCallback, useState} from 'react';
import {connect} from 'react-redux';
import {FormattedMessage, defineMessages, injectIntl} from 'react-intl';

import intlShape from '../../lib/intlShape.js';
import {useCapabilities} from '../../lib/spotpear-capabilities';
import {versionColumns} from '../../lib/connect-flow';
import {VersionTable} from '../connection-modal/board-steps.jsx';
import styles from './hardware-header.css';

const messages = defineMessages({
    boardInfo: {
        defaultMessage: 'Board information',
        description: 'Tooltip of the hardware header button that shows the connected board\'s versions',
        id: 'gui.hardwareHeader.boardInfo'
    }
});

/**
 * The selected board's profile in the VM registry.
 * @param {object} vm - the VM
 * @param {string} deviceId - the device id
 * @returns {?object} the registry entry
 */
const boardOf = (vm, deviceId) => {
    const boards = vm && vm.runtime && vm.runtime.boards;
    return boards && boards.get && deviceId ? boards.get(deviceId) : null;
};

const BoardInfoPopoverBase = ({intl, deviceId, peripheralName, vm}) => {
    const {compatibility} = useCapabilities(vm);
    const [open, setOpen] = useState(false);
    const handleToggle = useCallback(() => setOpen(wasOpen => !wasOpen), []);
    if (!peripheralName || !compatibility) return null;
    const board = boardOf(vm, deviceId);
    const columns = versionColumns(compatibility, board ? board.manifest.firmware || null : null,
        board ? board.manifest.name : null);
    const features = compatibility.features || [];
    return (
        <div className={styles.boardInfo}>
            <button
                className={classNames(styles.refreshButton, styles.boardInfoButton)}
                data-testid="board-info-button"
                title={intl.formatMessage(messages.boardInfo)}
                type="button"
                onClick={handleToggle}
            >
                {'i'}
            </button>
            {open ? (
                <div
                    className={styles.boardInfoPopover}
                    data-testid="board-info-popover"
                >
                    <div className={styles.boardInfoTitle}>{compatibility.boardName || compatibility.machine}</div>
                    <VersionTable columns={columns} />
                    <div className={styles.boardInfoLine}>{compatibility.reason}</div>
                    {features.length ? (
                        <div
                            className={styles.boardInfoLine}
                            data-testid="board-info-features"
                        >
                            <FormattedMessage
                                defaultMessage="Features: {features}"
                                description="The connected board's feature list in the board information popover"
                                id="gui.hardwareHeader.boardFeatures"
                                values={{features: features.join(', ')}}
                            />
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
};
BoardInfoPopoverBase.propTypes = {
    deviceId: PropTypes.string,
    intl: intlShape.isRequired,
    peripheralName: PropTypes.string,
    vm: PropTypes.shape({on: PropTypes.func, removeListener: PropTypes.func, runtime: PropTypes.object})
};

const mapStateToProps = state => ({
    deviceId: state.scratchGui.device.deviceId,
    peripheralName: state.scratchGui.connectionModal.peripheralName,
    vm: state.scratchGui.vm
});
const BoardInfoPopover = injectIntl(connect(mapStateToProps)(BoardInfoPopoverBase));

export {BoardInfoPopover, BoardInfoPopoverBase};
