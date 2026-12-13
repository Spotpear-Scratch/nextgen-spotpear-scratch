import React, {useCallback, useEffect, useRef} from 'react';
import PropTypes from 'prop-types';
import {EditorState, Compartment} from '@codemirror/state';
import {EditorView} from '@codemirror/view';
import {basicSetup} from 'codemirror';
import {python} from '@codemirror/lang-python';

import Box from '../box/box.jsx';

import styles from './code-editor.css';

const languages = {
    python: () => python()
};

const lockedTheme = EditorView.theme({
    '&': {backgroundColor: '#F9F9F9', height: '100%'},
    '.cm-scroller': {overflow: 'auto'}
});
const unlockedTheme = EditorView.theme({
    '&': {backgroundColor: '#FFFFFF', height: '100%'},
    '.cm-scroller': {overflow: 'auto'}
});

const isEditingKey = e => !e.ctrlKey && !e.metaKey && !e.altKey &&
    (e.key.length === 1 || e.key === 'Enter' || e.key === 'Backspace' || e.key === 'Delete');

/**
 * Code editor for generated device code (CodeMirror 6). The editor fills its wrapper; the
 * `value` prop is the source of truth and is written into the document whenever it changes
 * from outside, while user edits are reported through `onChange`.
 */
const CodeEditorComponent = props => {
    const {
        language,
        value,
        readOnly,
        onChange,
        onReadOnlyEditAttempt,
        editorDidMount
    } = props;
    const hostRef = useRef(null);
    const viewRef = useRef(null);
    const readOnlyRef = useRef(readOnly);
    const readOnlyCompartment = useRef(new Compartment());
    const themeCompartment = useRef(new Compartment());
    const languageCompartment = useRef(new Compartment());
    const callbacks = useRef({onChange, onReadOnlyEditAttempt});
    callbacks.current = {onChange, onReadOnlyEditAttempt};
    readOnlyRef.current = readOnly;
    const setHost = useCallback(el => {
        hostRef.current = el;
    }, []);

    useEffect(() => {
        const state = EditorState.create({
            doc: value || '',
            extensions: [
                basicSetup,
                languageCompartment.current.of((languages[language] || languages.python)()),
                readOnlyCompartment.current.of([
                    EditorState.readOnly.of(readOnly),
                    EditorView.editable.of(!readOnly)
                ]),
                themeCompartment.current.of(readOnly ? lockedTheme : unlockedTheme),
                EditorView.updateListener.of(update => {
                    if (update.docChanged && !readOnlyRef.current && callbacks.current.onChange) {
                        callbacks.current.onChange(update.state.doc.toString());
                    }
                }),
                EditorView.domEventHandlers({
                    keydown: e => {
                        if (readOnlyRef.current && isEditingKey(e) && callbacks.current.onReadOnlyEditAttempt) {
                            callbacks.current.onReadOnlyEditAttempt();
                        }
                        return false;
                    }
                })
            ]
        });
        const view = new EditorView({state, parent: hostRef.current});
        viewRef.current = view;
        if (editorDidMount) editorDidMount(view);
        return () => {
            view.destroy();
            viewRef.current = null;
        };
        // The editor is created once; later prop changes are applied through compartments below.
    }, []);

    useEffect(() => {
        const view = viewRef.current;
        if (!view) return;
        view.dispatch({
            effects: [
                readOnlyCompartment.current.reconfigure([
                    EditorState.readOnly.of(readOnly),
                    EditorView.editable.of(!readOnly)
                ]),
                themeCompartment.current.reconfigure(readOnly ? lockedTheme : unlockedTheme)
            ]
        });
    }, [readOnly]);

    useEffect(() => {
        const view = viewRef.current;
        if (!view) return;
        view.dispatch({
            effects: languageCompartment.current.reconfigure((languages[language] || languages.python)())
        });
    }, [language]);

    useEffect(() => {
        const view = viewRef.current;
        if (!view) return;
        const current = view.state.doc.toString();
        const next = value || '';
        if (current !== next) {
            view.dispatch({changes: {from: 0, to: current.length, insert: next}});
        }
    }, [value]);

    return (
        <Box
            className={styles.codeEditor}
            componentRef={setHost}
        />
    );
};

CodeEditorComponent.propTypes = {
    editorDidMount: PropTypes.func,
    language: PropTypes.string,
    onChange: PropTypes.func,
    onReadOnlyEditAttempt: PropTypes.func,
    readOnly: PropTypes.bool,
    value: PropTypes.string
};

CodeEditorComponent.defaultProps = {
    language: 'python',
    readOnly: true,
    value: ''
};

export default CodeEditorComponent;
