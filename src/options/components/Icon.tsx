import React from 'react';

export enum IconName {
  Provider = 'provider',
  Schedules = 'schedules',
  Blocking = 'blocking',
  Stats = 'stats',
  Preview = 'preview',
  Log = 'log',
  Data = 'data',
  Lock = 'lock',
  ChevronUp = 'chevron-up',
  ChevronDown = 'chevron-down',
}

const PATHS: Record<IconName, React.ReactNode> = {
  [IconName.Provider]: (
    <>
      <path d="M12 3l2.1 4.7L19 10l-4.9 2.3L12 17l-2.1-4.7L5 10l4.9-2.3L12 3z" />
      <path d="M19 15l.8 1.9L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-1.1L19 15z" />
    </>
  ),
  [IconName.Schedules]: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </>
  ),
  [IconName.Blocking]: (
    <>
      <path d="M12 3l7 3v5c0 4.4-2.9 8.2-7 9.5C7.9 19.2 5 15.4 5 11V6l7-3z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  [IconName.Stats]: (
    <>
      <path d="M5 20V11M12 20V5M19 20v-7" />
      <path d="M3 20h18" />
    </>
  ),
  [IconName.Preview]: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 8.5l6 3.5-6 3.5z" />
    </>
  ),
  [IconName.Log]: (
    <>
      <path d="M8 6h12M8 12h12M8 18h12" />
      <circle cx="4" cy="6" r="1" />
      <circle cx="4" cy="12" r="1" />
      <circle cx="4" cy="18" r="1" />
    </>
  ),
  [IconName.Data]: (
    <>
      <path d="M8 4v16M8 4L5 7M8 4l3 3" />
      <path d="M16 20V4M16 20l-3-3M16 20l3-3" />
    </>
  ),
  [IconName.Lock]: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 018 0v3" />
    </>
  ),
  [IconName.ChevronUp]: <path d="M6 14l6-6 6 6" />,
  [IconName.ChevronDown]: <path d="M6 10l6 6 6-6" />,
};

interface Props {
  name: IconName;
  size?: number;
  className?: string;
}

export function Icon({ name, size = 16, className }: Props) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
