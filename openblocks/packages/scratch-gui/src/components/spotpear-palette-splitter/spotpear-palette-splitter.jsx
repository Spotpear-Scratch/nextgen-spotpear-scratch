/**
 * OpenBlock / SpotPear: the drag handle on the block palette's right edge (lib/spotpear-palette-width.js).
 *
 * Rendered into Blockly's injection div through a portal, over the flyout's right border, using the
 * hardware panel's Splitter. Dragging sets the palette's minimum width and reflows the flyout at once;
 * releasing saves it; a double-click goes back to the automatic width.
 */
import React from 'react';
import ReactDOM from 'react-dom';
import PropTypes from 'prop-types';
import Splitter from '../hardware/splitter.jsx';
import {
    getPaletteMinWidth,
    installPaletteMinWidth,
    reflowPalette,
    resizePalette,
    savePaletteWidth,
    setPaletteMinWidth
} from '../../lib/spotpear-palette-width';

class SpotpearPaletteSplitter extends React.Component {
    constructor (props) {
        super(props);
        this.state = {box: null};
        this.handleDragStart = this.handleDragStart.bind(this);
        this.handleDrag = this.handleDrag.bind(this);
        this.handleDragEnd = this.handleDragEnd.bind(this);
        this.handleDoubleClick = this.handleDoubleClick.bind(this);
        this.measure = this.measure.bind(this);
        this.startWidth = 0;
    }
    componentDidMount () {
        this.mounted = true;
        window.addEventListener('resize', this.measure);
        this.poll = window.setInterval(this.measure, 500);
        this.measure();
    }
    componentWillUnmount () {
        this.mounted = false;
        window.removeEventListener('resize', this.measure);
        window.clearInterval(this.poll);
    }
    flyoutElement () {
        const workspace = this.props.getWorkspace();
        const div = workspace && workspace.getInjectionDiv && workspace.getInjectionDiv();
        const flyout = div && div.querySelector('.blocklyFlyout');
        return flyout && flyout.getBoundingClientRect().width > 0 ? {div, flyout} : null;
    }
    measure () {
        if (!this.mounted) return;
        const found = this.flyoutElement();
        if (!found) {
            if (this.state.box) this.setState({box: null});
            return;
        }
        // The flyout is created with the workspace: wrap its reflow the first time it is seen (a saved
        // width then takes effect at once).
        const workspace = this.props.getWorkspace();
        const flyout = workspace && workspace.getFlyout && workspace.getFlyout();
        if (flyout && installPaletteMinWidth(this.props.ScratchBlocks, flyout) && getPaletteMinWidth()) {
            reflowPalette(this.props.ScratchBlocks, workspace);
        }
        const divRect = found.div.getBoundingClientRect();
        const rect = found.flyout.getBoundingClientRect();
        const box = {
            left: Math.round(rect.right - divRect.left),
            top: Math.round(rect.top - divRect.top),
            height: Math.round(rect.height)
        };
        const old = this.state.box;
        if (!old || old.left !== box.left || old.top !== box.top || old.height !== box.height) this.setState({box});
    }
    handleDragStart () {
        const workspace = this.props.getWorkspace();
        const flyout = workspace && workspace.getFlyout();
        this.startWidth = flyout ? flyout.getWidth() : 0;
    }
    handleDrag (dx) {
        const found = this.flyoutElement();
        if (!found) return;
        const available = found.div.clientWidth;
        const toolboxWidth = found.flyout.getBoundingClientRect().left - found.div.getBoundingClientRect().left;
        setPaletteMinWidth(resizePalette(this.startWidth, dx, available - toolboxWidth));
        reflowPalette(this.props.ScratchBlocks, this.props.getWorkspace());
        this.measure();
    }
    handleDragEnd () {
        savePaletteWidth(this.props.storage, getPaletteMinWidth());
    }
    handleDoubleClick () {
        setPaletteMinWidth(null);
        savePaletteWidth(this.props.storage, null);
        reflowPalette(this.props.ScratchBlocks, this.props.getWorkspace());
        this.measure();
    }
    render () {
        const found = this.flyoutElement();
        const {box} = this.state;
        if (!found || !box) return null;
        return ReactDOM.createPortal(
            <div
                data-testid="palette-splitter-anchor"
                style={{position: 'absolute', left: box.left, top: box.top, height: box.height, width: 0, zIndex: 5}}
                onDoubleClick={this.handleDoubleClick}
            >
                <Splitter
                    label="Resize the block palette (double-click: automatic width)"
                    orientation="vertical"
                    testId="palette-splitter"
                    onDragStart={this.handleDragStart}
                    onDrag={this.handleDrag}
                    onDragEnd={this.handleDragEnd}
                />
            </div>,
            found.div
        );
    }
}

SpotpearPaletteSplitter.propTypes = {
    ScratchBlocks: PropTypes.object.isRequired,
    getWorkspace: PropTypes.func.isRequired,
    storage: PropTypes.object
};

SpotpearPaletteSplitter.defaultProps = {
    storage: typeof window === 'undefined' ? null : window.localStorage
};

export default SpotpearPaletteSplitter;
