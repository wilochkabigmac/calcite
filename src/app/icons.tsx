// Dependency-free inline SVG icons (PLAN.md: lightweight — no icon lib).
// 24x24 viewBox, stroke/fill via currentColor.

function Svg({ children }: { children: React.ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function PencilIcon() {
  return (
    <Svg>
      <path d="M3 17.25v3.75h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a.9959.9959 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
    </Svg>
  );
}

export function FileIcon() {
  return (
    <Svg>
      <path d="M6 2c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6H6zm7 7V3.5L18.5 9H13z" />
    </Svg>
  );
}

export function BookIcon() {
  return (
    <Svg>
      <path d="M21 5c-1.11-.35-2.33-.5-3.5-.5-1.95 0-4.05.4-5.5 1.5-1.45-1.1-3.55-1.5-5.5-1.5S2.45 4.9 1 6v14.65c0 .25.25.5.5.5.1 0 .15-.05.25-.05C3.1 20.45 5.05 20 6.5 20c1.95 0 4.05.4 5.5 1.5 1.35-.85 3.8-1.5 5.5-1.5 1.65 0 3.35.3 4.75 1.05.1.05.15.05.25.05.25 0 .5-.25.5-.5V6c-.6-.45-1.25-.75-2-1zm0 13.5c-1.1-.35-2.3-.5-3.5-.5-1.7 0-4.15.65-5.5 1.5V8c1.35-.85 3.8-1.5 5.5-1.5 1.2 0 2.4.15 3.5.5v11.5z" />
    </Svg>
  );
}

export function GearIcon() {
  return (
    <Svg>
      <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" />
    </Svg>
  );
}

// ----- toolbar tool icons -----

function StrokeSvg({ children }: { children: React.ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function CursorIcon() {
  // Material "near_me" — selection cursor.
  return (
    <Svg>
      <path d="M21 3L3 10.53v.98l6.84 2.65L12.48 21h.98L21 3z" />
    </Svg>
  );
}

export function HandIcon() {
  // Material "pan_tool" — pan mode.
  return (
    <Svg>
      <path d="M23 5.5V20c0 2.2-1.8 4-4 4h-7.3c-1.08 0-2.1-.43-2.85-1.19L1 14.83s1.26-1.23 1.3-1.25c.22-.19.49-.29.79-.29.22 0 .42.06.6.16.04.01 4.31 2.46 4.31 2.46V4c0-.83.67-1.5 1.5-1.5S11 3.17 11 4v7h1V1.5c0-.83.67-1.5 1.5-1.5S15 .67 15 1.5V11h1V2.5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5V11h1V5.5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5z" />
    </Svg>
  );
}

export function NodeToolIcon() {
  // Node with handles: square + four connection dots.
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" />
      <circle cx="12" cy="3" r="2" fill="currentColor" opacity="0.55" />
      <circle cx="12" cy="21" r="2" fill="currentColor" opacity="0.55" />
      <circle cx="3" cy="12" r="2" fill="currentColor" opacity="0.55" />
      <circle cx="21" cy="12" r="2" fill="currentColor" opacity="0.55" />
    </svg>
  );
}

export function ArrowToolIcon() {
  // Curved arrow.
  return (
    <StrokeSvg>
      <path d="M4 19c0-8 8-14 15-14" />
      <path d="M15 3l4 2-2 4" />
    </StrokeSvg>
  );
}

export function FreehandIcon() {
  // Material "gesture" — scribble.
  return (
    <Svg>
      <path d="M4.59 6.89c.7-.71 1.4-1.35 1.71-1.22.5.2 0 1.03-.3 1.52-.25.42-2.86 3.89-2.86 6.31 0 1.28.48 2.34 1.34 2.98.75.56 1.74.73 2.64.46 1.07-.31 1.95-1.4 3.06-2.77 1.21-1.49 2.83-3.44 4.08-3.44 1.63 0 1.65 1.01 1.76 1.79-3.78.64-5.38 3.67-5.38 5.37 0 1.7 1.44 3.09 3.21 3.09 1.63 0 4.29-1.33 4.69-6.1H21v-2.5h-2.47c-.15-1.65-1.09-4.2-4.03-4.2-2.25 0-4.18 1.91-4.94 2.84-.58.73-2.06 2.48-2.29 2.72-.25.3-.68.84-1.11.84-.47 0-.77-.88-.77-1.5 0-1.5 2.55-4.28 3.42-5.2 1.2-1.24 1.95-2.14 1.95-3.54C10.76 3.14 9.53 2 7.97 2 6.06 2 5.17 3.65 4.59 6.89z" />
    </Svg>
  );
}

export function ShapesIcon() {
  // Square + circle composite.
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="3" width="10" height="10" rx="1.5" fill="currentColor" opacity="0.55" />
      <circle cx="16.5" cy="16.5" r="5.5" fill="currentColor" />
    </svg>
  );
}

export function ChevronDownIcon() {
  return (
    <StrokeSvg>
      <path d="M6 9l6 6 6-6" />
    </StrokeSvg>
  );
}

// ----- shape / path dropdown icons (icon-only dropdowns, PLAN.md §R) -----

export function PromptIcon() {
  // Document-with-sparkle style: compiled prompt / task list.
  return (
    <ShapeSvg>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M15 3v4h4" />
      <path d="M9 12h7M9 16h5" />
    </ShapeSvg>
  );
}

function ShapeSvg({ children }: { children: React.ReactNode }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function ShapeRectIcon() {
  return (
    <ShapeSvg>
      <rect x="3" y="5" width="18" height="14" />
    </ShapeSvg>
  );
}

export function ShapeRoundedIcon() {
  return (
    <ShapeSvg>
      <rect x="3" y="5" width="18" height="14" rx="5" />
    </ShapeSvg>
  );
}

export function ShapeDiamondIcon() {
  return (
    <ShapeSvg>
      <path d="M12 2l10 10-10 10L2 12z" />
    </ShapeSvg>
  );
}

export function ShapeCircleIcon() {
  return (
    <ShapeSvg>
      <circle cx="12" cy="12" r="9" />
    </ShapeSvg>
  );
}

export function PathCurvedIcon() {
  return (
    <ShapeSvg>
      <path d="M3 19C6 6 16 5 21 10" />
    </ShapeSvg>
  );
}

export function PathStraightIcon() {
  return (
    <ShapeSvg>
      <path d="M3 19L21 5" />
    </ShapeSvg>
  );
}

export function PathStepIcon() {
  return (
    <ShapeSvg>
      <path d="M3 19h9V5h9" />
    </ShapeSvg>
  );
}

export function StyleSolidIcon() {
  return (
    <ShapeSvg>
      <path d="M3 12h18" />
    </ShapeSvg>
  );
}

export function StyleDashedIcon() {
  return (
    <ShapeSvg>
      <path d="M3 12h5M12 12h5M20 12h1" />
    </ShapeSvg>
  );
}
