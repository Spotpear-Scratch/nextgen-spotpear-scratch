/**
 * OpenBlock / SpotPear: the search field above the block palette (docs/design-palette-search.md). Typing filters
 * the palette to the matching blocks; the clear button or Escape brings the full palette back.
 */
import React from 'react';
import PropTypes from 'prop-types';
import {defineMessages, injectIntl} from 'react-intl';
import classNames from 'classnames';
import styles from './spotpear-palette-search.css';

const messages = defineMessages({
    placeholder: {
        defaultMessage: 'Search blocks',
        description: 'Placeholder of the search field above the block palette',
        id: 'gui.paletteSearch.placeholder'
    },
    clear: {
        defaultMessage: 'Clear the search',
        description: 'Title of the button that empties the block palette search',
        id: 'gui.paletteSearch.clear'
    },
    matches: {
        defaultMessage: '{count, plural, =0 {no blocks} one {1 block} other {{count} blocks}}',
        description: 'How many blocks the palette search found',
        id: 'gui.paletteSearch.matches'
    }
});

class SpotpearPaletteSearch extends React.Component {
    constructor (props) {
        super(props);
        this.handleChange = this.handleChange.bind(this);
        this.handleKeyDown = this.handleKeyDown.bind(this);
    }
    handleChange (event) {
        this.props.onChange(event.target.value);
    }
    handleKeyDown (event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            this.props.onClear();
        }
    }
    render () {
        const {intl, matches, value, onClear} = this.props;
        const active = value.length > 0;
        return (
            <div
                className={classNames(styles.bar, {[styles.active]: active})}
                data-testid="palette-search-bar"
            >
                <span
                    aria-hidden="true"
                    className={styles.icon}
                >
                    {'⌕'}
                </span>
                <input
                    aria-label={intl.formatMessage(messages.placeholder)}
                    className={styles.input}
                    data-testid="palette-search"
                    placeholder={intl.formatMessage(messages.placeholder)}
                    spellCheck={false}
                    type="search"
                    value={value}
                    onChange={this.handleChange}
                    onKeyDown={this.handleKeyDown}
                />
                {active && typeof matches === 'number' ? (
                    <span
                        className={styles.count}
                        data-testid="palette-search-count"
                    >
                        {intl.formatMessage(messages.matches, {count: matches})}
                    </span>
                ) : null}
                {active ? (
                    <button
                        className={styles.clear}
                        data-testid="palette-search-clear"
                        title={intl.formatMessage(messages.clear)}
                        type="button"
                        onClick={onClear}
                    >
                        {'×'}
                    </button>
                ) : null}
            </div>
        );
    }
}

SpotpearPaletteSearch.propTypes = {
    intl: PropTypes.shape({formatMessage: PropTypes.func}).isRequired,
    matches: PropTypes.number,
    onChange: PropTypes.func.isRequired,
    onClear: PropTypes.func.isRequired,
    value: PropTypes.string.isRequired
};

export default injectIntl(SpotpearPaletteSearch);
