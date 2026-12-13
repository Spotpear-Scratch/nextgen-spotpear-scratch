/**
 * OpenBlock / SpotPear: the "on the board" rate of a sound (docs/design-engines-and-packs.md decisions 10
 * and 18). Shown in the sound editor in upload mode; the choice lives on the VM's sound object
 * (`sound.spotpearRate`) and the upload encodes the sound at that rate (lib/sound-bundles.js). It is kept
 * for the session, not saved in the project file yet (TODO 63).
 */
import React from 'react';
import PropTypes from 'prop-types';
import {DEFAULT_SOUND_RATE, SOUND_RATES} from '@spotpear/device-link';

const labels = {8000: '8 kHz (smallest)', 16000: '16 kHz (default)', 22050: '22.05 kHz', 32000: '32 kHz (best)'};

const style = {display: 'inline-flex', alignItems: 'center', gap: '0.4rem', marginLeft: '0.75rem', fontSize: '0.75rem'};

class SpotpearSoundRate extends React.Component {
    constructor (props) {
        super(props);
        this.handleChange = this.handleChange.bind(this);
    }
    handleChange (e) {
        this.props.onChange(Number(e.target.value));
    }
    render () {
        const {rate} = this.props;
        return (
            <label
                className="spotpear-sound-rate"
                style={style}
                title="The sample rate the sound is stored at on the board: lower is smaller, higher is clearer"
            >
                <span>{'on the board'}</span>
                <select
                    data-testid="spotpear-sound-rate"
                    value={SOUND_RATES.includes(rate) ? rate : DEFAULT_SOUND_RATE}
                    onChange={this.handleChange}
                >
                    {SOUND_RATES.map(value => (
                        <option
                            key={value}
                            value={value}
                        >
                            {labels[value]}
                        </option>
                    ))}
                </select>
            </label>
        );
    }
}

SpotpearSoundRate.propTypes = {
    rate: PropTypes.number,
    onChange: PropTypes.func.isRequired
};

export default SpotpearSoundRate;
