/**
 * OpenBlock / SpotPear: the About box (the mock-up approved on 2026-12-13), mounted once in the menu bar and opened
 * from the Settings menu (`SpotpearAboutMenuItem`).
 */
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useState} from 'react';
import {FormattedMessage, defineMessage, useIntl} from 'react-intl';

import Modal from '../../containers/modal.jsx';
import {MenuItem} from '../menu/menu.jsx';
import {SPOTPEAR_BLOCKS_VERSION, aboutLinks, boardSoftware, onOpenAbout, openAbout} from '../../lib/spotpear-about';
import pearIcon from '../../../static/favicon.svg';

import styles from './spotpear-about.css';

const titleMessage = defineMessage({
    id: 'gui.spotpearAbout.title',
    defaultMessage: 'About',
    description: 'Title of the About box'
});

const SpotpearAbout = ({vm}) => {
    const intl = useIntl();
    const [open, setOpen] = useState(false);
    useEffect(() => onOpenAbout(() => setOpen(true)), []);
    const handleClose = useCallback(() => setOpen(false), []);
    if (!open) return null;
    const links = aboutLinks(SPOTPEAR_BLOCKS_VERSION);
    const boards = boardSoftware(vm);
    return (
        <Modal
            className={styles.modalContent}
            contentLabel={intl.formatMessage(titleMessage)}
            id="spotpearAbout"
            onRequestClose={handleClose}
        >
            <div
                className={styles.body}
                data-testid="spotpear-about"
            >
                <div className={styles.heading}>
                    <img
                        alt=""
                        className={styles.pear}
                        src={pearIcon}
                    />
                    <div>
                        <div className={styles.name}>{'SpotPear Blocks'}</div>
                        <div className={styles.subtitle}>
                            <FormattedMessage
                                defaultMessage="Version {version} · a block editor for SpotPear boards, based on Scratch" // eslint-disable-line @stylistic/max-len
                                description="The About box: the editor's version and what it is"
                                id="gui.spotpearAbout.version"
                                values={{version: SPOTPEAR_BLOCKS_VERSION}}
                            />
                        </div>
                    </div>
                </div>
                {boards.length > 0 && (
                    <div className={styles.boards}>
                        <div className={styles.boardsTitle}>
                            <FormattedMessage
                                defaultMessage="Board software in this version"
                                description="The About box: heading of the list of firmware images"
                                id="gui.spotpearAbout.boards"
                            />
                        </div>
                        {boards.map(board => (
                            <div key={board.name}>
                                {`${board.name} · image ${board.version}${
                                    board.apiVersion ? ` · board API ${board.apiVersion}` : ''}`}
                            </div>
                        ))}
                    </div>
                )}
                <div className={styles.links}>
                    <a
                        href={links.source}
                        rel="noopener noreferrer"
                        target="_blank"
                    >
                        <FormattedMessage
                            defaultMessage="Source code (AGPL-3.0)"
                            description="The About box: link to the source code"
                            id="gui.spotpearAbout.source"
                        />
                    </a>
                    <a
                        href={links.releaseNotes}
                        rel="noopener noreferrer"
                        target="_blank"
                    >
                        <FormattedMessage
                            defaultMessage="What's new in {version}"
                            description="The About box: link to the release notes"
                            id="gui.spotpearAbout.releaseNotes"
                            values={{version: SPOTPEAR_BLOCKS_VERSION}}
                        />
                    </a>
                    <a
                        href={links.guide}
                        rel="noopener noreferrer"
                        target="_blank"
                    >
                        <FormattedMessage
                            defaultMessage="User guide"
                            description="The About box: link to the user guide"
                            id="gui.spotpearAbout.guide"
                        />
                    </a>
                    <a
                        href={links.issues}
                        rel="noopener noreferrer"
                        target="_blank"
                    >
                        <FormattedMessage
                            defaultMessage="Report a problem"
                            description="The About box: link to report an issue"
                            id="gui.spotpearAbout.issues"
                        />
                    </a>
                </div>
                <div className={styles.note}>
                    <FormattedMessage
                        defaultMessage="Not affiliated with the Scratch Foundation or with Spotpear. Scratch is a project of the Scratch Foundation; Spotpear makes the boards." // eslint-disable-line @stylistic/max-len
                        description="The About box: the trademark note"
                        id="gui.spotpearAbout.note"
                    />
                </div>
            </div>
        </Modal>
    );
};

SpotpearAbout.propTypes = {
    vm: PropTypes.shape({runtime: PropTypes.object})
};

/** The Settings menu's "About SpotPear Blocks" item. */
export const SpotpearAboutMenuItem = () => (
    <MenuItem
        data-testid="spotpear-about-item"
        onClick={openAbout}
    >
        <FormattedMessage
            defaultMessage="About SpotPear Blocks"
            description="Settings menu item opening the About box"
            id="gui.spotpearAbout.menuItem"
        />
    </MenuItem>
);

export default SpotpearAbout;
