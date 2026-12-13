import React from 'react';
import CodeEditorComponent from '../components/code-editor/code-editor.jsx';

/**
 * The CodeMirror editor sizes itself to its wrapper, so this container only forwards props.
 */
const CodeEditor = props => <CodeEditorComponent {...props} />;

export default CodeEditor;
