import React from 'react';
import {FormattedMessage} from 'react-intl';

import unselectDeviceIconURL from './unselectDevice/unselectDevice.png';


/**
 * The one catalogue entry that is not a board: leaving hardware mode.
 */
const unselectDevice = {
    name: (
        <FormattedMessage
            defaultMessage="Unselect device"
            description="Name for the unselect device"
            id="gui.device.unselectDevice.name"
        />
    ),
    deviceId: 'null',
    iconURL: unselectDeviceIconURL,
    description: (
        <FormattedMessage
            defaultMessage="Unselect the device, return to pure realtime programming mode."
            description="Description for the unselect device"
            id="gui.device.unselectDevice.description"
        />
    ),
    featured: true,
    programMode: ['realtime'],
    programLanguage: ['block'],
    tags: ['realtime']
};

const connectingMessage = (
    <FormattedMessage
        defaultMessage="Connecting"
        description="Message to help people connect to their device."
        id="gui.device.connectingMessage"
    />
);

/**
 * GUI-only extras per device id, merged over the entry built from a board's manifest
 * (lib/boards/catalogue.js): connection-modal illustrations that are not part of a board folder.
 */
const deviceExtras = {
    spotpear: {
        connectingMessage
    }
};

/**
 * The catalogue before the VM's boards are known: only "Unselect device". Boards come from
 * `buildDeviceCatalogue(vm)`.
 */
const deviceData = [unselectDevice];

export {
    deviceData as default,
    connectingMessage,
    deviceExtras,
    unselectDevice
};
