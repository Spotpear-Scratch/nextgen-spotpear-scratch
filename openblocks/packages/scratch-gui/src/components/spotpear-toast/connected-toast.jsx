/**
 * OpenBlock / SpotPear: the "Connected" toast under the menu bar (docs/design-connect-flow.md decisions 14, 20).
 * The connection dialog closes once it connected a board and announces it (lib/spotpear-toast.js); this shows it
 * for a few seconds. Board details opens the connection dialog, which shows the connected board's information.
 */
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useState} from 'react';
import {FormattedMessage} from 'react-intl';
import {connect} from 'react-redux';

import {openConnectionModal} from '../../reducers/modals';
import {CONNECTED_TOAST_EVENT, CONNECTED_TOAST_MS} from '../../lib/spotpear-toast';
import styles from './connected-toast.css';

const ConnectedToastBase = ({onOpenDetails}) => {
    const [detail, setDetail] = useState(null);
    useEffect(() => {
        let timer = null;
        const show = event => {
            setDetail(event.detail || {});
            clearTimeout(timer);
            timer = setTimeout(() => setDetail(null), CONNECTED_TOAST_MS);
        };
        window.addEventListener(CONNECTED_TOAST_EVENT, show);
        return () => {
            window.removeEventListener(CONNECTED_TOAST_EVENT, show);
            clearTimeout(timer);
        };
    }, []);
    const handleDismiss = useCallback(() => setDetail(null), []);
    const handleDetails = useCallback(() => {
        setDetail(null);
        onOpenDetails();
    }, [onOpenDetails]);
    if (!detail) return null;
    const values = {board: detail.boardName, image: detail.image || '?', api: detail.api || '?'};
    return (
        <div
            className={styles.toast}
            data-testid="connected-toast"
            data-tone={detail.tone}
            role="status"
        >
            <div className={styles.icon}>
                <svg
                    aria-hidden="true"
                    fill="none"
                    height="20"
                    stroke="#0B7A57"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2.6"
                    viewBox="0 0 20 20"
                    width="20"
                >
                    <path d="M4 10.5l4 4 8-9" />
                </svg>
            </div>
            <div className={styles.body}>
                <strong className={styles.title}>
                    <FormattedMessage
                        defaultMessage="Connected"
                        description="Heading of the toast shown when a board was connected"
                        id="gui.spotpearToast.connected"
                    />
                </strong>
                <span className={styles.text}>
                    {detail.upToDate ? (
                        <FormattedMessage
                            defaultMessage="{board}: firmware up to date ({image}, API {api})."
                            description="Toast line for a board on the editor's own firmware"
                            id="gui.spotpearToast.upToDate"
                            values={values}
                        />
                    ) : (
                        <FormattedMessage
                            defaultMessage="{board}: firmware {image} (API {api})."
                            description="Toast line for a board connected as it is"
                            id="gui.spotpearToast.asItIs"
                            values={values}
                        />
                    )}
                </span>
                <button
                    className={styles.link}
                    data-testid="connected-toast-details"
                    onClick={handleDetails}
                >
                    <FormattedMessage
                        defaultMessage="Board details"
                        description="Toast button that opens the connected board's information"
                        id="gui.spotpearToast.details"
                    />
                </button>
            </div>
            <button
                aria-label="Dismiss"
                className={styles.dismiss}
                onClick={handleDismiss}
            >
                {'×'}
            </button>
        </div>
    );
};
ConnectedToastBase.propTypes = {onOpenDetails: PropTypes.func.isRequired};

const ConnectedToast = connect(null, dispatch => ({
    onOpenDetails: () => dispatch(openConnectionModal())
}))(ConnectedToastBase);

export {ConnectedToast as default, ConnectedToastBase};
