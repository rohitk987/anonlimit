import type { ReactNode } from "react";

/** One small stroke icon set for state: done, refused, retried, needs attention and not yet run. */
interface IconProps {
  readonly className?: string;
}

function Icon({ className, children }: IconProps & { readonly children: ReactNode }) {
  return (
    <svg
      className={className ? `icon ${className}` : "icon"}
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
    </Icon>
  );
}

export function CrossIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" />
    </Icon>
  );
}

export function RetryIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12.5 8a4.5 4.5 0 1 1-1.4-3.3" />
      <path d="M12.5 3v2.5H10" />
    </Icon>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M8 3.5v5.5" />
      <path d="M8 12.2v.3" />
    </Icon>
  );
}

export function PendingIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="8" cy="8" r="4.5" />
    </Icon>
  );
}

/** The icon for a measured check status: PASS, FAIL, INCOMPLETE or NOT_RUN. */
export function StatusIcon({ value }: { readonly value: string }) {
  return value === "PASS" ? (
    <CheckIcon />
  ) : value === "FAIL" ? (
    <CrossIcon />
  ) : value === "INCOMPLETE" ? (
    <AlertIcon />
  ) : (
    <PendingIcon />
  );
}
