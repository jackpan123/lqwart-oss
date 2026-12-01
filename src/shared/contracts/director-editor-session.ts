/** One editing conversation per story, separate from its production conversations. */
export function directorEditorSessionId(storyId: string): string {
  return `das_editor_${storyId}`;
}
