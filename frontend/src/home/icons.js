import { createLucideIcon } from 'lucide-react';

// Keep the homepage's original Lucide artwork when the workspace uses newer icons.
export const Captions = createLucideIcon('captions', [
  ['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2, ry: 2, key: 'frame' }],
  ['path', { d: 'M7 15h4M15 15h2M7 11h2M13 11h4', key: 'lines' }],
]);

export const CircleCheck = createLucideIcon('circle-check', [
  ['circle', { cx: 12, cy: 12, r: 10, key: 'circle' }],
  ['path', { d: 'm9 12 2 2 4-4', key: 'check' }],
]);

export const BookOpen = createLucideIcon('book-open', [
  ['path', { d: 'M12 7v14', key: 'spine' }],
  ['path', { d: 'M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z', key: 'pages' }],
]);

export const CircleHelp = createLucideIcon('circle-question-mark', [
  ['circle', { cx: 12, cy: 12, r: 10, key: 'circle' }],
  ['path', { d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3', key: 'question' }],
  ['path', { d: 'M12 17h.01', key: 'dot' }],
]);

export const ChartNoAxesCombined = createLucideIcon('chart-no-axes-combined', [
  ['path', { d: 'M12 16v5', key: 'bar-3' }],
  ['path', { d: 'M16 14v7', key: 'bar-4' }],
  ['path', { d: 'M20 10v11', key: 'bar-5' }],
  ['path', { d: 'm22 3-8.646 8.646a.5.5 0 0 1-.708 0L9.354 8.354a.5.5 0 0 0-.707 0L2 15', key: 'trend' }],
  ['path', { d: 'M4 18v3', key: 'bar-1' }],
  ['path', { d: 'M8 14v7', key: 'bar-2' }],
]);

export const Smartphone = createLucideIcon('smartphone', [
  ['rect', { x: 5, y: 2, width: 14, height: 20, rx: 2, ry: 2, key: 'phone' }],
  ['path', { d: 'M12 18h.01', key: 'dot' }],
]);

export const Trophy = createLucideIcon('trophy', [
  ['path', { d: 'M10 14.66v1.626a2 2 0 0 1-.976 1.696A5 5 0 0 0 7 21.978', key: 'stem-left' }],
  ['path', { d: 'M14 14.66v1.626a2 2 0 0 0 .976 1.696A5 5 0 0 1 17 21.978', key: 'stem-right' }],
  ['path', { d: 'M18 9h1.5a1 1 0 0 0 0-5H18', key: 'handle-right' }],
  ['path', { d: 'M4 22h16', key: 'base' }],
  ['path', { d: 'M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z', key: 'cup' }],
  ['path', { d: 'M6 9H4.5a1 1 0 0 1 0-5H6', key: 'handle-left' }],
]);

export const CalendarDays = createLucideIcon('calendar-days', [
  ['path', { d: 'M8 2v4', key: 'binding-left' }],
  ['path', { d: 'M16 2v4', key: 'binding-right' }],
  ['rect', { x: 3, y: 4, width: 18, height: 18, rx: 2, key: 'calendar' }],
  ['path', { d: 'M3 10h18', key: 'divider' }],
  ...[14, 18].flatMap(y => [8, 12, 16].map(x => ['path', { d: `M${x} ${y}h.01`, key: `${x}-${y}` }])),
]);
