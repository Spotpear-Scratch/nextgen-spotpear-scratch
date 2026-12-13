/**
 * Parameterized LED-matrix field for scratch-blocks 2.x / Blockly 12.
 *
 * The field value is a string of '0'/'1' characters of length width * height
 * (row-major). JSON usage:
 *   {type: 'field_matrix_nxn', name: 'MATRIX', width: 16, height: 16, matrix: '0101...'}
 *
 * scratch-blocks bundles its own copy of Blockly core, so the class must extend
 * the `Field` exported by the ScratchBlocks object the app actually uses. That is
 * why the class is produced by a factory instead of being defined at module level.
 */

const FIELD_TYPE = 'field_matrix_nxn';
const DEFAULT_SIZE = 5;

const THUMBNAIL_NODE_SIZE = 4;
const THUMBNAIL_NODE_PAD = 1;
const ARROW_SIZE = 12;
const MATRIX_NODE_SIZE = 18;
const MATRIX_NODE_RADIUS = 4;
const MATRIX_NODE_PAD = 5;
const ON_COLOUR = 'var(--colour-text)';

const STAGE_CLASS = 'scratchMatrixNxNStage';
const BUTTONS_CLASS = 'scratchMatrixNxNButtons';
const STYLE_ID = 'scratch-field-matrix-nxn-css';

const gridSize = (n, node, pad) => (node * n) + (pad * (n + 1));

// One class per ScratchBlocks instance so repeated registration reuses it.
const classCache = new WeakMap();

const createFieldMatrixNxN = ScratchBlocks => {
    if (classCache.has(ScratchBlocks)) return classCache.get(ScratchBlocks);

    const {Field, DropDownDiv, browserEvents, Events} = ScratchBlocks;
    const {createSvgElement} = ScratchBlocks.utils.dom;

    class FieldMatrixNxN extends Field {
        /**
         * @param {string} [matrix] Initial value; defaults to all LEDs off.
         * @param {number|string} [width] Number of columns.
         * @param {number|string} [height] Number of rows.
         */
        constructor (matrix, width, height) {
            // Skip the base setup so the grid size is known before the first setValue.
            super(Field.SKIP_SETUP);
            this.width_ = parseInt(width, 10) || DEFAULT_SIZE;
            this.height_ = parseInt(height, 10) || DEFAULT_SIZE;
            this.zeros_ = '0'.repeat(this.width_ * this.height_);
            this.ones_ = '1'.repeat(this.width_ * this.height_);
            this.thumbWidth_ = gridSize(this.width_, THUMBNAIL_NODE_SIZE, THUMBNAIL_NODE_PAD);
            this.thumbHeight_ = gridSize(this.height_, THUMBNAIL_NODE_SIZE, THUMBNAIL_NODE_PAD);

            this.SERIALIZABLE = true;
            this.originalStyle_ = '';
            this.ledThumbNodes_ = [];
            this.ledButtons_ = [];
            this.matrixStage_ = null;
            this.arrow_ = null;
            this.paintStyle_ = null;
            this.dragStartValue_ = null;
            this.matrixTouchWrapper_ = null;
            this.matrixMoveWrapper_ = null;
            this.matrixReleaseWrapper_ = null;
            this.clearButtonWrapper_ = null;
            this.fillButtonWrapper_ = null;

            this.setValue(typeof matrix === 'undefined' ? this.zeros_ : matrix);
        }

        static fromJson (options) {
            return new FieldMatrixNxN(options.matrix, options.width, options.height);
        }

        initView () {
            this.updateSize_();
            const dropdownArrowPadding = this.getGridUnit_() * 2;
            const thumbX = dropdownArrowPadding / 2;
            const thumbY = (this.size_.height - this.thumbHeight_) / 2;
            const thumbnail = createSvgElement('g', {
                'transform': `translate(${thumbX}, ${thumbY})`,
                'pointer-events': 'bounding-box',
                'cursor': 'pointer'
            }, this.fieldGroup_);
            this.ledThumbNodes_ = [];
            for (let i = 0; i < this.height_; i++) {
                for (let n = 0; n < this.width_; n++) {
                    this.ledThumbNodes_.push(createSvgElement('rect', {
                        x: ((THUMBNAIL_NODE_SIZE + THUMBNAIL_NODE_PAD) * n) + THUMBNAIL_NODE_PAD,
                        y: ((THUMBNAIL_NODE_SIZE + THUMBNAIL_NODE_PAD) * i) + THUMBNAIL_NODE_PAD,
                        width: THUMBNAIL_NODE_SIZE,
                        height: THUMBNAIL_NODE_SIZE,
                        rx: THUMBNAIL_NODE_PAD,
                        ry: THUMBNAIL_NODE_PAD
                    }, thumbnail));
                }
            }
            thumbnail.style.cursor = 'default';
            this.updateMatrix_();

            if (!this.arrow_) {
                const arrowX = this.thumbWidth_ + (dropdownArrowPadding * 1.5);
                const arrowY = (this.size_.height - ARROW_SIZE) / 2;
                this.arrow_ = createSvgElement('image', {
                    height: `${ARROW_SIZE}px`,
                    width: `${ARROW_SIZE}px`,
                    transform: `translate(${arrowX}, ${arrowY})`
                }, this.fieldGroup_);
                const constants = this.getConstants();
                this.arrow_.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href',
                    (constants && constants.FIELD_DROPDOWN_SVG_ARROW_DATAURI) || '');
                this.arrow_.style.cursor = 'default';
            }
        }

        getGridUnit_ () {
            const constants = this.getConstants();
            return (constants && constants.GRID_UNIT) || 4;
        }

        updateSize_ () {
            const constants = this.getConstants();
            const gridUnit = this.getGridUnit_();
            const textHeight = (constants && constants.FIELD_TEXT_HEIGHT) || 0;
            this.size_.height = Math.max(textHeight, this.thumbHeight_ + (gridUnit * 2));
            this.size_.width = this.thumbWidth_ + ARROW_SIZE + (gridUnit * 2 * 1.5);
            this.positionBorderRect_();
        }

        getClickTarget_ () {
            return this.getSourceBlock().getSvgRoot();
        }

        /**
         * Normalise to a '0'/'1' string of exactly width * height characters.
         * Values from project files may be short, long or contain other characters.
         * @param {string|number|null|undefined} matrix Candidate value.
         * @returns {?string} The normalised value, or null to reject it.
         */
        doClassValidation_ (matrix) {
            if (typeof matrix !== 'string' && typeof matrix !== 'number') return null;
            const cleaned = String(matrix).replace(/[^01]/g, '0');
            return (cleaned + this.zeros_).slice(0, this.width_ * this.height_);
        }

        doValueUpdate_ (newValue) {
            super.doValueUpdate_(newValue);
            this.updateMatrix_();
        }

        showEditor_ () {
            const sourceBlock = this.getSourceBlock();
            DropDownDiv.setColour(sourceBlock.getColour(), sourceBlock.getColourTertiary());

            if (sourceBlock.isShadow()) {
                this.originalStyle_ = sourceBlock.getStyleName();
                sourceBlock.setStyle(`${this.originalStyle_}_selected`);
            }

            const div = DropDownDiv.getContentDiv();
            // scratch-blocks caps the drop-down content at 300px (sized for the 5x5 matrix); a 16x16 grid
            // plus its buttons is taller, so lift the cap while this editor is open (see the CSS too).
            div.style.maxHeight = 'none';
            this.matrixStage_ = createSvgElement('svg', {
                'xmlns': 'http://www.w3.org/2000/svg',
                'xmlns:html': 'http://www.w3.org/1999/xhtml',
                'xmlns:xlink': 'http://www.w3.org/1999/xlink',
                'version': '1.1',
                'class': STAGE_CLASS,
                'height': `${gridSize(this.height_, MATRIX_NODE_SIZE, MATRIX_NODE_PAD)}px`,
                'width': `${gridSize(this.width_, MATRIX_NODE_SIZE, MATRIX_NODE_PAD)}px`
            }, div);
            this.ledButtons_ = [];
            for (let i = 0; i < this.height_; i++) {
                for (let n = 0; n < this.width_; n++) {
                    this.ledButtons_.push(createSvgElement('rect', {
                        x: `${(MATRIX_NODE_SIZE * n) + (MATRIX_NODE_PAD * (n + 1))}px`,
                        y: `${(MATRIX_NODE_SIZE * i) + (MATRIX_NODE_PAD * (i + 1))}px`,
                        width: MATRIX_NODE_SIZE,
                        height: MATRIX_NODE_SIZE,
                        rx: MATRIX_NODE_RADIUS,
                        ry: MATRIX_NODE_RADIUS
                    }, this.matrixStage_));
                }
            }

            const buttonDiv = document.createElement('div');
            buttonDiv.className = BUTTONS_CLASS;
            const clearButtonDiv = document.createElement('div');
            clearButtonDiv.className = 'scratchMatrixButtonDiv';
            const clearButton = this.createButton_(sourceBlock.getColourSecondary());
            clearButtonDiv.appendChild(clearButton);
            const fillButtonDiv = document.createElement('div');
            fillButtonDiv.className = 'scratchMatrixButtonDiv';
            const fillButton = this.createButton_(ON_COLOUR);
            fillButtonDiv.appendChild(fillButton);
            buttonDiv.appendChild(clearButtonDiv);
            buttonDiv.appendChild(fillButtonDiv);
            div.appendChild(buttonDiv);

            DropDownDiv.showPositionedByBlock(this, sourceBlock, this.dropdownDispose_.bind(this));

            this.matrixTouchWrapper_ = browserEvents.bind(
                this.matrixStage_, 'pointerdown', this, this.onPointerDown_.bind(this));
            this.clearButtonWrapper_ = browserEvents.bind(clearButton, 'click', this, this.clearMatrix_.bind(this));
            this.fillButtonWrapper_ = browserEvents.bind(fillButton, 'click', this, this.fillMatrix_.bind(this));

            this.updateMatrix_();
        }

        dropdownDispose_ () {
            this.onPointerUp_();
            DropDownDiv.getContentDiv().style.maxHeight = '';
            const sourceBlock = this.getSourceBlock();
            if (sourceBlock && sourceBlock.isShadow()) {
                sourceBlock.setStyle(this.originalStyle_);
            }
            this.matrixStage_ = null;
            this.ledButtons_ = [];
            this.updateMatrix_();
        }

        /**
         * Make an svg object that resembles a 3x3 matrix to be used as a button.
         * @param {string} fill The colour to fill the matrix nodes.
         * @returns {SVGElement} The button svg element.
         */
        createButton_ (fill) {
            const button = createSvgElement('svg', {
                'xmlns': 'http://www.w3.org/2000/svg',
                'xmlns:html': 'http://www.w3.org/1999/xhtml',
                'xmlns:xlink': 'http://www.w3.org/1999/xlink',
                'version': '1.1',
                'height': `${MATRIX_NODE_SIZE}px`,
                'width': `${MATRIX_NODE_SIZE}px`
            });
            const nodeSize = MATRIX_NODE_SIZE / 4;
            const nodePad = MATRIX_NODE_SIZE / 16;
            for (let i = 0; i < 3; i++) {
                for (let n = 0; n < 3; n++) {
                    createSvgElement('rect', {
                        x: ((nodeSize + nodePad) * n) + nodePad,
                        y: ((nodeSize + nodePad) * i) + nodePad,
                        width: nodeSize,
                        height: nodeSize,
                        rx: nodePad,
                        ry: nodePad,
                        fill: fill
                    }, button);
                }
            }
            return button;
        }

        updateMatrix_ () {
            const matrix = this.getValue();
            const sourceBlock = this.getSourceBlock();
            if (!matrix || !sourceBlock || !sourceBlock.getColourTertiary) return;
            for (let i = 0; i < matrix.length; i++) {
                if (matrix[i] === '0') {
                    this.fillMatrixNode_(this.ledButtons_, i, sourceBlock.getColourTertiary());
                    this.fillMatrixNode_(this.ledThumbNodes_, i, sourceBlock.getColourSecondary());
                } else {
                    this.fillMatrixNode_(this.ledButtons_, i, ON_COLOUR);
                    this.fillMatrixNode_(this.ledThumbNodes_, i, ON_COLOUR);
                }
            }
        }

        fillMatrixNode_ (nodes, index, fill) {
            if (!nodes[index] || !fill) return;
            nodes[index].setAttribute('fill', fill);
        }

        clearMatrix_ (e) {
            if (e.button !== 0) return;
            this.setValue(this.zeros_);
        }

        fillMatrix_ (e) {
            if (e.button !== 0) return;
            this.setValue(this.ones_);
        }

        /**
         * Set one LED without firing a change event; the drag as a whole fires
         * a single event on release.
         * @param {number} led Row-major LED index.
         * @param {string} state '0' or '1'.
         */
        setLEDNode_ (led, state) {
            if (led < 0 || led >= this.width_ * this.height_) return;
            const oldMatrix = this.getValue();
            if (oldMatrix.charAt(led) === state) return;
            this.setValue(oldMatrix.substring(0, led) + state + oldMatrix.substring(led + 1), false);
        }

        onPointerDown_ (e) {
            if (e.button !== 0) return;
            e.preventDefault();
            this.matrixMoveWrapper_ = browserEvents.bind(
                document.body, 'pointermove', this, this.onPointerMove_.bind(this));
            this.matrixReleaseWrapper_ = browserEvents.bind(
                document.body, 'pointerup', this, this.onPointerUp_.bind(this));
            this.dragStartValue_ = this.getValue();
            const ledHit = this.checkForLED_(e);
            if (ledHit > -1) {
                this.paintStyle_ = this.getValue().charAt(ledHit) === '0' ? '1' : '0';
                this.setLEDNode_(ledHit, this.paintStyle_);
            } else {
                this.paintStyle_ = null;
            }
        }

        onPointerMove_ (e) {
            e.preventDefault();
            if (!this.paintStyle_) return;
            const led = this.checkForLED_(e);
            if (led > -1) this.setLEDNode_(led, this.paintStyle_);
        }

        onPointerUp_ () {
            if (this.matrixMoveWrapper_) {
                browserEvents.unbind(this.matrixMoveWrapper_);
                this.matrixMoveWrapper_ = null;
            }
            if (this.matrixReleaseWrapper_) {
                browserEvents.unbind(this.matrixReleaseWrapper_);
                this.matrixReleaseWrapper_ = null;
            }
            this.paintStyle_ = null;
            const oldValue = this.dragStartValue_;
            this.dragStartValue_ = null;
            const newValue = this.getValue();
            const sourceBlock = this.getSourceBlock();
            if (oldValue !== null && oldValue !== newValue && sourceBlock && Events.isEnabled()) {
                Events.fire(new Events.BlockChange(sourceBlock, 'field', this.name, oldValue, newValue));
            }
        }

        /**
         * @param {PointerEvent} e Pointer event.
         * @returns {number} The LED index under the pointer, or -1 for none.
         */
        checkForLED_ (e) {
            if (!this.matrixStage_) return -1;
            const bBox = this.matrixStage_.getBoundingClientRect();
            const dx = e.clientX - bBox.left;
            const dy = e.clientY - bBox.top;
            const min = MATRIX_NODE_PAD / 2;
            if (dx < min || dx > bBox.width - min || dy < min || dy > bBox.height - min) {
                return -1;
            }
            const xDiv = Math.trunc((dx - min) / (MATRIX_NODE_SIZE + MATRIX_NODE_PAD));
            const yDiv = Math.trunc((dy - min) / (MATRIX_NODE_SIZE + MATRIX_NODE_PAD));
            if (xDiv >= this.width_ || yDiv >= this.height_) return -1;
            return xDiv + (yDiv * this.width_);
        }

        dispose () {
            super.dispose();
            this.onPointerUp_();
            this.matrixStage_ = null;
            for (const wrapper of [this.matrixTouchWrapper_, this.clearButtonWrapper_, this.fillButtonWrapper_]) {
                if (wrapper) browserEvents.unbind(wrapper);
            }
            this.matrixTouchWrapper_ = null;
            this.clearButtonWrapper_ = null;
            this.fillButtonWrapper_ = null;
        }
    }

    classCache.set(ScratchBlocks, FieldMatrixNxN);
    return FieldMatrixNxN;
};

/**
 * Append the CSS this field needs beyond what scratch-blocks already ships
 * (`.scratchMatrixButtonDiv`). Safe to call repeatedly.
 */
const injectFieldMatrixNxNCss = () => {
    if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
        `.${STAGE_CLASS} { touch-action: none; display: block; }`,
        `.blocklyDropDownContent:has(> .${STAGE_CLASS}) { max-height: none; }`,
        `.${BUTTONS_CLASS} { overflow: hidden; }`,
        `.${BUTTONS_CLASS} svg { cursor: pointer; }`
    ].join('\n');
    document.head.appendChild(style);
};

/**
 * Register the field under the JSON type `field_matrix_nxn`. Idempotent.
 * @param {object} ScratchBlocks The scratch-blocks module the app uses.
 * @returns {object} The field class (extends ScratchBlocks.Field).
 */
const registerFieldMatrixNxN = ScratchBlocks => {
    const FieldMatrixNxN = createFieldMatrixNxN(ScratchBlocks);
    const {registry, fieldRegistry} = ScratchBlocks;
    if (!registry.hasItem(registry.Type.FIELD, FIELD_TYPE)) {
        fieldRegistry.register(FIELD_TYPE, FieldMatrixNxN);
    }
    injectFieldMatrixNxNCss();
    return FieldMatrixNxN;
};

export {
    FIELD_TYPE,
    createFieldMatrixNxN,
    injectFieldMatrixNxNCss,
    registerFieldMatrixNxN
};
