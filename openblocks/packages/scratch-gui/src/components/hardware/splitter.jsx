/**
 * OpenBlock / SpotPear: a drag handle between two panes. Reports pointer movement relative to the
 * drag start through `onDrag(dx, dy)`; `onDragEnd` fires when the pointer is released.
 */
import React from 'react';
import PropTypes from 'prop-types';
import classNames from 'classnames';

import styles from './splitter.css';

class Splitter extends React.Component {
    constructor (props) {
        super(props);
        this.handlePointerDown = this.handlePointerDown.bind(this);
        this.handlePointerMove = this.handlePointerMove.bind(this);
        this.handlePointerUp = this.handlePointerUp.bind(this);
        this.state = {dragging: false};
        this.origin = null;
    }

    componentWillUnmount () {
        this.detach();
    }

    handlePointerDown (event) {
        if (event.button !== 0) return;
        event.preventDefault();
        this.origin = {x: event.clientX, y: event.clientY};
        this.setState({dragging: true});
        if (this.props.onDragStart) this.props.onDragStart();
        window.addEventListener('pointermove', this.handlePointerMove);
        window.addEventListener('pointerup', this.handlePointerUp);
        window.addEventListener('pointercancel', this.handlePointerUp);
    }

    handlePointerMove (event) {
        if (!this.origin) return;
        this.props.onDrag(event.clientX - this.origin.x, event.clientY - this.origin.y);
    }

    handlePointerUp () {
        this.detach();
        this.origin = null;
        this.setState({dragging: false});
        if (this.props.onDragEnd) this.props.onDragEnd();
    }

    detach () {
        window.removeEventListener('pointermove', this.handlePointerMove);
        window.removeEventListener('pointerup', this.handlePointerUp);
        window.removeEventListener('pointercancel', this.handlePointerUp);
    }

    render () {
        const vertical = this.props.orientation === 'vertical';
        return (
            <div
                aria-label={this.props.label}
                aria-orientation={vertical ? 'vertical' : 'horizontal'}
                className={classNames(
                    styles.splitter,
                    vertical ? styles.vertical : styles.horizontal,
                    this.props.className,
                    {[styles.dragging]: this.state.dragging}
                )}
                data-testid={this.props.testId}
                role="separator"
                onPointerDown={this.handlePointerDown}
            >
                <div className={styles.grip} />
            </div>
        );
    }
}

Splitter.propTypes = {
    className: PropTypes.string,
    label: PropTypes.string,
    onDrag: PropTypes.func.isRequired,
    onDragEnd: PropTypes.func,
    onDragStart: PropTypes.func,
    /** 'vertical' = a handle you drag left/right; 'horizontal' = a handle you drag up/down */
    orientation: PropTypes.oneOf(['vertical', 'horizontal']).isRequired,
    testId: PropTypes.string
};

export default Splitter;
