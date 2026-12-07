import { useEffect, useRef, useState } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { detectLanguageLabel, loadLanguageExtension } from "./codemirror-languages";

interface CodeMirrorEditorProps {
  docKey: string;
  filePath: string;
  value: string;
  disabled?: boolean;
  scrollToLine?: number;
  onChange: (nextValue: string) => void;
  onSave?: () => void;
}

const portaHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword], color: "var(--cm-kw)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--cm-str)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "var(--cm-cmt)", fontStyle: "italic" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--cm-num)" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "var(--cm-fn)" },
  { tag: [tags.typeName, tags.className, tags.namespace], color: "var(--cm-type)" },
  { tag: [tags.propertyName, tags.attributeName], color: "var(--cm-prop)" },
  { tag: [tags.heading], color: "var(--cm-fn)", fontWeight: "600" },
  { tag: [tags.invalid], color: "var(--term-danger)" },
]);

const portaEditorTheme = EditorView.theme({
  "&": {
    flex: "1 1 auto",
    minHeight: "260px",
    fontSize: "var(--fs-xs)",
    fontFamily: "var(--font-mono)",
    backgroundColor: "var(--term-bg)",
    color: "var(--term-text)",
  },
  ".cm-scroller": {
    overflow: "auto",
    lineHeight: "1.6",
    fontFamily: "var(--font-mono)",
  },
  ".cm-content": {
    caretColor: "var(--term-bright)",
    padding: "8px 0",
  },
  ".cm-gutters": {
    backgroundColor: "var(--term-panel)",
    color: "var(--term-faint)",
    borderRight: "1px solid var(--term-line-soft)",
    userSelect: "none",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--term-wash)",
    color: "var(--term-fg)",
  },
  ".cm-activeLine": {
    backgroundColor: "var(--cm-active-line)",
  },
  ".cm-selectionBackground, ::selection": {
    backgroundColor: "var(--cm-selection)",
  },
  ".cm-matchingBracket": {
    backgroundColor: "var(--term-wash-strong)",
    outline: "1px solid var(--term-fg)",
  },
  ".cm-panels": {
    backgroundColor: "var(--term-panel)",
    color: "var(--term-text)",
    borderBottom: "1px solid var(--term-line-soft)",
  },
  ".cm-searchMatch": {
    backgroundColor: "var(--cm-match)",
  },
});

export function CodeMirrorEditor({
  docKey,
  filePath,
  value,
  disabled = false,
  scrollToLine,
  onChange,
  onSave,
}: CodeMirrorEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartmentRef = useRef(new Compartment());
  const editableCompartmentRef = useRef(new Compartment());
  const ariaCompartmentRef = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const languageLabel = detectLanguageLabel(filePath);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const langComp = langCompartmentRef.current;
    const editComp = editableCompartmentRef.current;
    const ariaComp = ariaCompartmentRef.current;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        foldGutter(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        syntaxHighlighting(portaHighlightStyle),
        bracketMatching(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        portaEditorTheme,
        langComp.of([]),
        editComp.of(EditorView.editable.of(!disabled)),
        ariaComp.of(EditorView.contentAttributes.of({ "aria-label": `编辑 ${filePath}` })),
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...foldKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head;
            const lineObj = update.state.doc.lineAt(head);
            setCursorPos({ line: lineObj.number, col: head - lineObj.from + 1 });
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: container });
    viewRef.current = view;
    setCursorPos({ line: 1, col: 1 });

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // 仅在切换 docKey 时重建实例以保证平滑输入与独立撤销栈
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  useEffect(() => {
    let active = true;
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: ariaCompartmentRef.current.reconfigure(
        EditorView.contentAttributes.of({ "aria-label": `编辑 ${filePath}` }),
      ),
    });
    void loadLanguageExtension(filePath).then((ext) => {
      if (!active || !viewRef.current) return;
      viewRef.current.dispatch({
        effects: langCompartmentRef.current.reconfigure(ext ?? []),
      });
    });
    return () => {
      active = false;
    };
  }, [filePath, docKey]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: editableCompartmentRef.current.reconfigure(EditorView.editable.of(!disabled)),
    });
  }, [disabled]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (value !== currentDoc) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !scrollToLine || scrollToLine < 1) return;
    const clamped = Math.min(scrollToLine, view.state.doc.lines);
    const lineInfo = view.state.doc.line(clamped);
    view.dispatch({
      selection: { anchor: lineInfo.from },
      effects: EditorView.scrollIntoView(lineInfo.from, { y: "center" }),
    });
  }, [scrollToLine, docKey]);

  return (
    <div className="wd-cm-shell" data-cm-editor={filePath} data-editor-mode="codemirror6">
      <div className="wd-cm-host" ref={hostRef} />
      <div className="wd-cm-status mono" aria-label="编辑器状态栏">
        <span>
          Ln {cursorPos.line}, Col {cursorPos.col}
        </span>
        <span>{languageLabel}</span>
        <span>Ctrl+F 查找 · Ctrl+S 保存</span>
      </div>
    </div>
  );
}
export default CodeMirrorEditor;
