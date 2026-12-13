import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';

import styles from './board-banner.css';

/**
 * OpenBlock / SpotPear: the connect-policy banner (docs section 3, TODO 38). Presentational: the container
 * (containers/board-banner.jsx) computes `banner` from the VM's `BOARD_COMPATIBILITY` result and launches the
 * firmware-update flow.
 * @param {object} props - see propTypes.
 * @returns {?React.ReactElement} the banner, or null when the board is compatible and up to date.
 */
const BoardBanner = ({banner, busy, onAction}) => {
    if (!banner) return null;
    const levelClass = styles[`banner${banner.level[0].toUpperCase()}${banner.level.slice(1)}`];
    return (
        <div
            className={classNames(styles.banner, levelClass)}
            data-board-state={banner.state}
            data-testid="board-banner"
            role="status"
        >
            <div className={styles.text}>
                <div className={styles.message}>{banner.message}</div>
                {banner.detail ? <div className={styles.detail}>{banner.detail}</div> : null}
            </div>
            {banner.action ? (
                <button
                    className={styles.actionButton}
                    data-testid="board-banner-action"
                    disabled={busy}
                    type="button"
                    onClick={onAction}
                >
                    {banner.actionLabel}
                </button>
            ) : null}
        </div>
    );
};

BoardBanner.propTypes = {
    banner: PropTypes.shape({
        state: PropTypes.string,
        level: PropTypes.oneOf(['info', 'warn', 'error']),
        message: PropTypes.string,
        detail: PropTypes.string,
        action: PropTypes.string,
        actionLabel: PropTypes.string,
        uploadBlocked: PropTypes.bool
    }),
    busy: PropTypes.bool,
    onAction: PropTypes.func
};

export default BoardBanner;
