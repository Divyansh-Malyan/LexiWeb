export interface SelectionSnapshot {
  readonly text: string;
  readonly range: Range;
}

export function captureSelectionSnapshot(selection: Selection | null, maxLength = 8_000): SelectionSnapshot | null {
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const text = selection.toString();
  if (!text.trim() || text.length > maxLength) return null;
  return Object.freeze({ text, range: selection.getRangeAt(0).cloneRange() });
}
