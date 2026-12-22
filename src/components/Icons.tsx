import type { ReactNode } from "react";

interface IconProps {
  size?: number;
  className?: string;
}

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function Svg({ size = 20, className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      {...stroke}
    >
      {children}
    </svg>
  );
}

export function PlayIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function PauseIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="7" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none" />
      <rect x="13.4" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function NextIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 5.5v13l9-6.5z" fill="currentColor" stroke="none" />
      <rect x="16.4" y="5" width="2.4" height="14" rx="1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function PrevIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M18 5.5v13l-9-6.5z" fill="currentColor" stroke="none" />
      <rect x="5.2" y="5" width="2.4" height="14" rx="1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function ShuffleIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 7h3.2c4 0 5.6 10 9.6 10H21" />
      <path d="m18 14 3 3-3 3" />
      <path d="M3 17h3.2c1.3 0 2.3-.9 3.2-2.3" />
      <path d="M14.4 9.3C15.3 8 16.4 7 17.8 7H21" />
      <path d="m18 4 3 3-3 3" />
    </Svg>
  );
}

export function RepeatIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M17 2.5 20.5 6 17 9.5" />
      <path d="M20.5 6H7a4 4 0 0 0-4 4v1" />
      <path d="M7 21.5 3.5 18 7 14.5" />
      <path d="M3.5 18H17a4 4 0 0 0 4-4v-1" />
    </Svg>
  );
}

export function RepeatOneIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M17 2.5 20.5 6 17 9.5" />
      <path d="M20.5 6H7a4 4 0 0 0-4 4v1" />
      <path d="M7 21.5 3.5 18 7 14.5" />
      <path d="M3.5 18H17a4 4 0 0 0 4-4v-1" />
      <path d="M11.4 11.2 12.8 10v4.6" />
    </Svg>
  );
}

export function VolumeIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 9.4v5.2h3l4.6 3.6V5.8L7 9.4z" fill="currentColor" stroke="none" />
      <path d="M15.4 8.8a4.6 4.6 0 0 1 0 6.4" />
      <path d="M18.1 6.2a8.3 8.3 0 0 1 0 11.6" />
    </Svg>
  );
}

export function MuteIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 9.4v5.2h3l4.6 3.6V5.8L7 9.4z" fill="currentColor" stroke="none" />
      <path d="m16 9.5 5 5.5" />
      <path d="m21 9.5-5 5.5" />
    </Svg>
  );
}

export function HeartIcon({ filled, ...props }: IconProps & { filled?: boolean }) {
  return (
    <Svg {...props}>
      <path
        d="M12 20s-7.2-4.4-7.2-9.2A4.1 4.1 0 0 1 12 8.2a4.1 4.1 0 0 1 7.2 2.6C19.2 15.6 12 20 12 20z"
        fill={filled ? "currentColor" : "none"}
      />
    </Svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.4-3.4" />
    </Svg>
  );
}

export function CompassIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m15.4 8.6-2 4.8-4.8 2 2-4.8z" />
    </Svg>
  );
}

export function RadioIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
      <path d="M7.8 7.8a6 6 0 0 0 0 8.4" />
      <path d="M16.2 16.2a6 6 0 0 0 0-8.4" />
      <path d="M4.9 4.9a10 10 0 0 0 0 14.2" />
      <path d="M19.1 19.1a10 10 0 0 0 0-14.2" />
    </Svg>
  );
}

export function SpotifyIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M7.2 9.6c3.2-1 6.8-.6 9.6 1" />
      <path d="M7.8 12.6c2.6-.8 5.5-.4 7.8.9" />
      <path d="M8.4 15.4c2-.6 4.2-.3 6 .7" />
    </Svg>
  );
}

export function MusicIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9 18V5.5l10-2V16" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </Svg>
  );
}
