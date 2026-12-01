// Outline glyphs adapted from Tabler Icons v3.34.1 (MIT).
// Attribution: docs/licenses/tabler-mobile-icons.MIT.txt.
const paths = {
  home: [
    "M5 4h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1",
    "M5 16h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1",
    "M15 12h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1",
    "M15 4h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1",
  ],
  pipeline: [
    "M3 21h18",
    "M19 21v-4",
    "M19 17a2 2 0 0 0 2 -2v-2a2 2 0 1 0 -4 0v2a2 2 0 0 0 2 2z",
    "M14 21v-14a3 3 0 0 0 -3 -3h-4a3 3 0 0 0 -3 3v14",
    "M9 17v4",
    "M8 13h2",
    "M8 9h2",
  ],
  site: [
    "M9 11a3 3 0 1 0 6 0a3 3 0 0 0 -6 0",
    "M17.657 16.657l-4.243 4.243a2 2 0 0 1 -2.827 0l-4.244 -4.243a8 8 0 1 1 11.314 0z",
  ],
  more: [
    "M4 4m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z",
    "M4 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z",
    "M14 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z",
    "M14 7l6 0",
    "M17 4l0 6",
  ],
} as const;

export type MobileWorkspaceIconName = keyof typeof paths;

export function MobileWorkspaceIcon({ name }: { name: MobileWorkspaceIconName }) {
  return (
    <svg aria-hidden="true" className="size-[21px]" fill="none" stroke="currentColor" strokeWidth={1.85}
      strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" focusable="false">
      {paths[name].map((path) => <path d={path} key={path} />)}
    </svg>
  );
}
