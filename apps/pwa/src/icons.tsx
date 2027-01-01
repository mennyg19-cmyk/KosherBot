import type { ReactNode } from 'react';

const icon = (children: ReactNode) => () => (
  <svg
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

export const MenuIcon = icon(<path d="M4 9h16M4 15h11" />);
export const PlusIcon = icon(<path d="M12 5v14M5 12h14" />);
export const SendIcon = icon(<path d="M12 19V5M6 11l6-6 6 6" />);
export const CloseIcon = icon(<path d="M6 6l12 12M18 6L6 18" />);
export const MicIcon = icon(
  <>
    <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
    <path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v3" />
  </>,
);
export const ScreenLockedIcon = icon(
  <>
    <rect x="6" y="2.5" width="12" height="19" rx="3" />
    <rect x="9.5" y="11" width="5" height="4" rx="1" fill="currentColor" />
    <path d="M10.5 11V9.8a1.5 1.5 0 013 0V11" />
  </>,
);
export const ScreenOpenIcon = icon(
  <>
    <rect x="6" y="2.5" width="12" height="19" rx="3" />
    <path d="M10.5 9.5l4 2.5-4 2.5z" fill="currentColor" />
  </>,
);
