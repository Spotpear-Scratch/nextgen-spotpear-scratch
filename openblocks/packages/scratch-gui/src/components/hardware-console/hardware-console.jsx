import React from 'react';
import {defineMessages, FormattedMessage} from 'react-intl';
import PropTypes from 'prop-types';
import classNames from 'classnames';
import ScrollableFeed from 'react-scrollable-feed';

import intlShape from '../../lib/intlShape.js';
import Box from '../box/box.jsx';
import Menu from '../../containers/menu.jsx';
import {MenuItem, MenuSection} from '../menu/menu.jsx';
import styles from './hardware-console.css';
import cleanIcon from './clean.svg';
import settingIcon from './setting.svg';
import searchIcon from './search.svg';
import pauseIcon from './pause.svg';
import startIcon from './start.svg';

const toHexForm = buffer => Array.prototype.map.call(buffer,
    x => x.toString(16).toUpperCase()).join(' ');

const messages = defineMessages({
    searchHistory: {
        defaultMessage: 'Search the commands sent',
        description: 'Tooltip of the console history button and placeholder of its search box.',
        id: 'gui.hardwareConsole.searchHistory'
    }
});

const HardwareConsoleComponent = props => {
    const {
        baudrate,
        baudrateList,
        consoleArray,
        dataToSend,
        historyMatches,
        searchIndex,
        searchOpen,
        searchText,
        onClickHistory,
        onSearchChange,
        onSearchKeyDown,
        onPickHistory,
        eol,
        eolList,
        intl,
        isAutoScroll,
        isHexForm,
        isPause,
        isShowProtocol,
        onClickClean,
        onClickPause,
        onClickSerialportMenu,
        onClickShowProtocol,
        onClickHexForm,
        onClickAutoScroll,
        onClickSend,
        onInputChange,
        onKeyPress,
        onKeyDown,
        onRequestSerialportMenu,
        onSelectBaudrate,
        onSelectEol,
        peripheralName,
        serialportMenuOpen
    } = props;
    return (
        <Box className={styles.hardwareConsoleWrapper}>
            {/* OpenBlock / SpotPear: the console says which board it talks to, or that the editor is offline */}
            <span
                className={classNames(styles.consoleStatus, {[styles.consoleStatusOffline]: !peripheralName})}
                data-testid="console-status"
            >
                {peripheralName ? peripheralName : (
                    <FormattedMessage
                        defaultMessage="Offline — connect a board to use the console"
                        description="Status shown in the hardware console while no board is connected"
                        id="gui.hardwareConsole.offline"
                    />
                )}
            </span>
            <Box className={styles.consoleArray}>
                <ScrollableFeed
                    forceScroll={isAutoScroll}
                >
                    <span>
                        {isHexForm ? toHexForm(consoleArray) : new TextDecoder('utf-8').decode(consoleArray)}
                    </span>
                </ScrollableFeed>
            </Box>
            <button
                className={classNames(styles.button, styles.pauseButton)}
                onClick={onClickPause}
            >
                <img
                    alt="Pause"
                    className={classNames(styles.pauseIcon)}
                    src={isPause ? startIcon : pauseIcon}
                />
            </button>
            <button
                className={classNames(styles.button, styles.cleanButton)}
                onClick={onClickClean}
            >
                <img
                    alt="Clean"
                    className={classNames(styles.cleanIcon)}
                    src={cleanIcon}
                />
            </button>
            <Box className={styles.consoleMenuWrapper}>
                {/* OpenBlock / SpotPear: the command history search (TODO 76) */}
                {searchOpen ? (
                    <div
                        className={styles.historySearch}
                        data-testid="console-history-search"
                    >
                        <input
                            autoFocus
                            className={styles.historySearchInput}
                            placeholder={intl.formatMessage(messages.searchHistory)}
                            value={searchText}
                            onChange={onSearchChange}
                            onKeyDown={onSearchKeyDown}
                        />
                        <ul className={styles.historyList}>
                            {historyMatches.length === 0 ? (
                                <li className={styles.historyEmpty}>
                                    <FormattedMessage
                                        defaultMessage="No command sent yet"
                                        description="The console's history search has nothing to show."
                                        id="gui.hardwareConsole.noHistory"
                                    />
                                </li>
                            ) : historyMatches.map((entry, index) => (
                                <li
                                    className={classNames(styles.historyItem, {
                                        [styles.historyItemActive]: index === searchIndex
                                    })}
                                    key={`${index}-${entry}`}
                                    onMouseDown={() => onPickHistory(entry)} // eslint-disable-line react/jsx-no-bind
                                >
                                    {entry}
                                </li>
                            ))}
                        </ul>
                    </div>
                ) : null}
                <button
                    className={classNames(styles.button, styles.historyButton, {
                        [styles.active]: searchOpen
                    })}
                    data-testid="console-history-button"
                    title={intl.formatMessage(messages.searchHistory)}
                    onClick={onClickHistory}
                >
                    <img
                        alt="Search history"
                        className={classNames(styles.historyIcon)}
                        src={searchIcon}
                    />
                </button>
                <input
                    className={styles.consoleInput}
                    data-testid="console-input"
                    value={dataToSend}
                    onChange={onInputChange}
                    onKeyPress={onKeyPress}
                    onKeyDown={onKeyDown}
                />
                <button
                    className={classNames(styles.button, styles.sendButton)}
                    onClick={onClickSend}
                >
                    <FormattedMessage
                        defaultMessage="Send"
                        description="Button in bottom to send data to serialport"
                        id="gui.hardwareConsole.send"
                    />
                </button>
                {/* A div rather than a button: the settings menu contains <select> and
                    checkbox inputs, which are not allowed inside interactive content. */}
                <div className={classNames(styles.settingButton)}>
                    <img
                        alt="Setting"
                        className={classNames(styles.settingIcon, {
                            [styles.active]: serialportMenuOpen
                        })}
                        src={settingIcon}
                        onMouseUp={onClickSerialportMenu}
                    />
                    <Menu
                        className={styles.menu}
                        open={serialportMenuOpen}
                        place="left"
                        onRequestClose={onRequestSerialportMenu}
                    >
                        <MenuSection>
                            <MenuItem>
                                <FormattedMessage
                                    defaultMessage="Buadrate"
                                    description="Serial buadrate."
                                    id="gui.hardwareConsole.buadrate"
                                />
                                <select
                                    value={baudrate}
                                    onChange={onSelectBaudrate}
                                >
                                    {baudrateList.map(item => (
                                        <option
                                            key={item.key}
                                            value={item.key}
                                        >
                                            {item.value}
                                        </option>
                                    ))}
                                </select>
                            </MenuItem>
                            <MenuItem>
                                <FormattedMessage
                                    defaultMessage="End of line"
                                    description="End of line."
                                    id="gui.hardwareConsole.endOfLine"
                                />
                                <select
                                    value={eol}
                                    onChange={onSelectEol}
                                >
                                    {eolList.map(item => (
                                        <option
                                            key={item.key}
                                            value={item.key}
                                        >
                                            {intl.formatMessage(item.value)}
                                        </option>
                                    ))}
                                </select>
                            </MenuItem>
                        </MenuSection>
                        <MenuSection>
                            <MenuItem onClick={onClickHexForm}>
                                <FormattedMessage
                                    defaultMessage="Hex form"
                                    description="Display serial port data in hexadecimal."
                                    id="gui.hardwareConsole.hexform"
                                />
                                <input
                                    type="checkbox"
                                    name="hexform"
                                    checked={isHexForm}
                                    readOnly
                                />
                            </MenuItem>
                            <MenuItem onClick={onClickAutoScroll}>
                                <FormattedMessage
                                    defaultMessage="Auto scroll"
                                    description="Auto scroll serialport console data."
                                    id="gui.hardwareConsole.autoScroll"
                                />
                                <input
                                    type="checkbox"
                                    name="autoScroll"
                                    checked={isAutoScroll}
                                    readOnly
                                />
                            </MenuItem>
                            {/* OpenBlock / SpotPear: the raw REPL traffic of uploads and probes (TODO 45) */}
                            <MenuItem onClick={onClickShowProtocol}>
                                <FormattedMessage
                                    defaultMessage="Show protocol"
                                    description="Show the raw REPL traffic of uploads and probes in the console."
                                    id="gui.hardwareConsole.showProtocol"
                                />
                                <input
                                    type="checkbox"
                                    name="showProtocol"
                                    checked={isShowProtocol}
                                    readOnly
                                />
                            </MenuItem>
                        </MenuSection>
                    </Menu>
                </div>
            </Box>
        </Box>
    );
};

HardwareConsoleComponent.propTypes = {
    baudrate: PropTypes.string.isRequired,
    baudrateList: PropTypes.arrayOf(
        PropTypes.shape({
            key: PropTypes.string.isRequired,
            value: PropTypes.number.isRequired
        })),
    consoleArray: PropTypes.instanceOf(Uint8Array),
    dataToSend: PropTypes.string.isRequired,
    historyMatches: PropTypes.arrayOf(PropTypes.string).isRequired,
    searchIndex: PropTypes.number.isRequired,
    searchOpen: PropTypes.bool.isRequired,
    searchText: PropTypes.string.isRequired,
    onClickHistory: PropTypes.func.isRequired,
    onSearchChange: PropTypes.func.isRequired,
    onSearchKeyDown: PropTypes.func.isRequired,
    onPickHistory: PropTypes.func.isRequired,
    eol: PropTypes.string.isRequired,
    eolList: PropTypes.arrayOf(
        PropTypes.shape({
            key: PropTypes.string.isRequired,
            value: PropTypes.shape({
                defaultMessage: PropTypes.string.isRequired,
                description: PropTypes.string,
                id: PropTypes.string.isRequired
            })
        })),
    intl: intlShape,
    isHexForm: PropTypes.bool.isRequired,
    isPause: PropTypes.bool.isRequired,
    isShowProtocol: PropTypes.bool.isRequired,
    isAutoScroll: PropTypes.bool.isRequired,
    onClickClean: PropTypes.func.isRequired,
    onClickPause: PropTypes.func.isRequired,
    onClickAutoScroll: PropTypes.func.isRequired,
    onClickHexForm: PropTypes.func.isRequired,
    onClickSend: PropTypes.func.isRequired,
    onClickSerialportMenu: PropTypes.func.isRequired,
    onClickShowProtocol: PropTypes.func.isRequired,
    onInputChange: PropTypes.func.isRequired,
    onKeyPress: PropTypes.func.isRequired,
    onKeyDown: PropTypes.func.isRequired,
    onRequestSerialportMenu: PropTypes.func.isRequired,
    onSelectBaudrate: PropTypes.func.isRequired,
    onSelectEol: PropTypes.func.isRequired,
    peripheralName: PropTypes.string,
    serialportMenuOpen: PropTypes.bool.isRequired
};

export default HardwareConsoleComponent;
