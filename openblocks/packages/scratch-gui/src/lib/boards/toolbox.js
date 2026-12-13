/**
 * OpenBlock / SpotPear: the hat blocks a device contributes to the Events category of the upload-mode toolbox.
 * Catalogue entries carry the XML (`hatsXML`, built from the board's blocks.json by lib/boards/catalogue.js).
 * @param {?object} device - the selected device's catalogue entry
 * @returns {string} `<block type="..."/>` per hat, or '' without a device
 */
const deviceHatsXML = device => (device && device.hatsXML) || '';

export {deviceHatsXML};
