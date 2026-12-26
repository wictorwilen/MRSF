/** Icons of the sidebar webview, drawn on a 16px grid in the current text color. */
const ICONS = {
  anchor: '<circle cx="8" cy="3.5" r="1.5"/><path d="M8 5v9M5.5 7.5h5M2.5 9.5c.3 2.7 2.5 4.5 5.5 4.5s5.2-1.8 5.5-4.5"/>',
  check: '<path d="M3 8.5l3.2 3.2L13 4.8"/>',
  chevron: '<path d="M4.5 6.5L8 10l3.5-3.5"/>',
  edit: '<path d="M3 13l.6-2.7 7.3-7.3 2.1 2.1-7.3 7.3zM9.4 4.5l2.1 2.1"/>',
  reply: '<path d="M2.5 3.5h11V11h-6l-2.7 2.5V11H2.5z"/>',
  search: '<circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5"/>',
  sort: '<path d="M4.5 3v10M2.5 11l2 2 2-2M9 4h5M9 8h3.5M9 12h2"/>',
  trash: '<path d="M3 4.5h10M6 4.5V3h4v1.5M4.2 4.5l.6 8.5h6.4l.6-8.5"/>',
  undo: '<path d="M3 6.5h6.5a3.3 3.3 0 0 1 0 6.6H6M5.8 3.7L3 6.5l2.8 2.8"/>',
  warning: '<path d="M8 2.5L14 13H2zM8 6.5v3M8 11.2v.1"/>',
} as const;

export function icon(name: keyof typeof ICONS): string {
  return `<svg class="icon" aria-hidden="true" viewBox="0 0 16 16">${ICONS[name]}</svg>`;
}
