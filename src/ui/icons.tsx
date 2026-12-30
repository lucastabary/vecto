/** Icons on a 24-unit grid, drawn with the current text colour. */
const PATHS = {
  select: 'M6 3l12 9-5.5 1L10 19z',
  node: 'M5 17C7 9 12 6 19 6M3 15h4v4H3zM17 4h4v4h-4zM9 7.5h4v4H9z',
  pen: 'M12 3l5 9-3 6h-4l-3-6zM12 3v8M10 21h4M12 11.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  pencil: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  brush: 'M20 4L10.5 12.5M20 4l-7 10.5M8 13a4 4 0 0 1 3.5 3.5C11 20 7 20.500 4 20c1.500-1 1-6 4-7z',
  rect: 'M4 6h16v12H4z',
  ellipse: 'M12 5c5 0 8.500 3 8.500 7s-3.500 7-8.500 7-8.500-3-8.500-7S7 5 12 5z',
  text: 'M5 7V4h14v3M12 4v16M9 20h6',
  eraser: 'M9 19l-5-5L14 4l6 6-9 9zM9 9l6 6M9 19h11',
  knife: 'M20 5L8.500 15.500M20 19L8.500 8.500M6.500 4.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM6.500 14.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z',
  gradient: 'M4 4h16v16H4zM10 14l4-4M8.500 13.500a1.700 1.700 0 1 0 0 3.400 1.700 1.700 0 0 0 0-3.400zM15.500 7a1.700 1.700 0 1 0 0 3.400 1.700 1.700 0 0 0 0-3.400z',
  eyedropper: 'M4 20l1-4 8-8 3 3-8 8zM12 6l6 6M14.500 8.500l3-3a2 2 0 0 1 3 3l-3 3',
  undo: 'M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3',
  redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h3',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  magnet: 'M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0zM5 8h4M15 8h4',
  grid: 'M4 4h16v16H4zM4 9.500h16M4 14.500h16M9.500 4v16M14.500 4v16',
  finger: 'M9 12V5.500a1.500 1.500 0 0 1 3 0V11l5 1c1.500.3 2 1 1.800 2.500L18 20H10l-4-5c-.8-1.200.8-2.500 2-1.500z',
  panel: 'M4 5h16v14H4zM14.500 5v14',
  share: 'M12 15V3M8 7l4-4 4 4M6 11H5v9h14v-9h-1',
  files: 'M4 6h6l2 2h8v11H4z',
  eye: 'M3 12c3-5 6-6.500 9-6.500s6 1.500 9 6.500c-3 5-6 6.500-9 6.500S6 17 3 12zM12 9.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z',
  eyeOff: 'M3 12c3-5 6-6.500 9-6.500s6 1.500 9 6.500c-3 5-6 6.500-9 6.500S6 17 3 12zM4 20L20 4',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  unlock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 6.800-1.200',
  plus: 'M12 5v14M5 12h14',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  close: 'M6 6l12 12M18 6L6 18',
  moveHere: 'M4 5h16M4 19h16M12 8v8M9 13l3 3 3-3',
  left: 'M4 3v18M8 6h11v4H8zM8 14h7v4H8z',
  centerX: 'M12 3v3M12 10v4M12 18v3M5 6h14v4H5zM8 14h8v4H8z',
  right: 'M20 3v18M5 6h11v4H5zM9 14h7v4H9z',
  top: 'M3 4h18M6 8h4v11H6zM14 8h4v7h-4z',
  centerY: 'M3 12h3M10 12h4M18 12h3M6 5h4v14H6zM14 8h4v8h-4z',
  bottom: 'M3 20h18M6 5h4v11H6zM14 9h4v7h-4z',
  distributeX: 'M4 4v16M20 4v16M9.500 7h5v10h-5z',
  distributeY: 'M4 4h16M4 20h16M7 9.500h10v5H7z',
  unite: 'M4 4h11v5h5v11H9v-5H4z',
  subtract: 'M4 4h11v5H9v6H4zM12 12h8v8h-8z',
  intersect: 'M9 9h6v6H9zM4 4h11M4 4v11M20 20H9M20 20V9',
  exclude: 'M4 4h11v11H4zM9 9h11v11H9z',
} as const;

export type IconName = keyof typeof PATHS;

export const Icon = ({ name }: { name: IconName }) => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);
