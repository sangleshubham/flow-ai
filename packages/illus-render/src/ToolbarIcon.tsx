const paths = {
  expand: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4',
  close: 'm5 5 14 14M19 5 5 19',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  fit: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M8 9h8v6H8z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
}

/** Inline glyphs avoid platform-dependent symbol fonts in the renderer and expanded overlay. */
export function ToolbarIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={name === 'more' ? 3.5 : 1.8}
    >
      <path d={paths[name]} />
    </svg>
  )
}
