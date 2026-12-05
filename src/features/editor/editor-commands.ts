export const EDITOR_COMMAND_EVENT = "laplace:editor-command";
export const INLINE_EDIT_EVENT = "laplace:inline-edit";

export type EditorCommand =
  | "save"
  | "saveAll"
  | "close"
  | "saveClose"
  | "splitHorizontal"
  | "splitVertical";

export function dispatchEditorCommand(command: EditorCommand) {
  window.dispatchEvent(
    new CustomEvent<EditorCommand>(EDITOR_COMMAND_EVENT, { detail: command }),
  );
}

export function dispatchInlineEdit() {
  window.dispatchEvent(new Event(INLINE_EDIT_EVENT));
}
