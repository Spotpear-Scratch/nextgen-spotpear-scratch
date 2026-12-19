/**
 * OpenBlock / SpotPear: the Wiring tab's toolbar glyphs, drawn inline so they take the button's text colour.
 */
import PropTypes from 'prop-types';
import React from 'react';

const PATHS = {
    undo: 'M8 5 3.5 9.5 8 14M4 9.5h8a4.5 4.5 0 0 1 0 9h-2',
    redo: 'M12 5l4.5 4.5L12 14M16 9.5H8a4.5 4.5 0 0 0 0 9h2',
    rotate: 'M16 10a6 6 0 1 0-1.8 4.3M16 5v5h-5',
    flip: 'M10 3v14M7 6 3 10l4 4zM13 6l4 4-4 4z',
    plus: 'M10 4v12M4 10h12',
    remove: 'M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6M8.5 9v5M11.5 9v5',
    zoomIn: 'M9 4a5 5 0 1 0 0 10A5 5 0 0 0 9 4zM13 13l4 4M9 7v4M7 9h4',
    zoomOut: 'M9 4a5 5 0 1 0 0 10A5 5 0 0 0 9 4zM13 13l4 4M7 9h4',
    fit: 'M4 8V4h4M12 4h4v4M16 12v4h-4M8 16H4v-4',
    close: 'M5 5l10 10M15 5 5 15',
    check: 'M4.5 10.5l3.5 3.5 7.5-8',
    select: 'M4 7V4h3M9 4h2M13 4h3v3M16 9v2M16 13v3h-3M11 16H9M7 16H4v-3M4 11V9',
    picture: 'M3.5 4.5h13v11h-13zM3.5 13l3.5-3.5 3 3 2.5-2.5 4 4M12.5 7.5h.01',
    chevron: 'M5 8l5 5 5-5',
    info: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM10 9v5M10 6.2v.01'
};

const WiringIcon = ({name, size}) => (
    <svg
        width={size}
        height={size}
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d={PATHS[name]} />
    </svg>
);

WiringIcon.propTypes = {
    name: PropTypes.oneOf(Object.keys(PATHS)).isRequired,
    size: PropTypes.number
};

WiringIcon.defaultProps = {
    size: 18
};

export default WiringIcon;
