/**
 * Program modes supported by the VM when a hardware device is selected.
 * @enum {string}
 */
const ProgramModeType = {
    /**
     * Blocks are executed by the VM and mirrored to the device over the realtime protocol.
     */
    REALTIME: 'realtime',

    /**
     * Blocks are converted to code and uploaded to the device.
     */
    UPLOAD: 'upload'
};

module.exports = ProgramModeType;
