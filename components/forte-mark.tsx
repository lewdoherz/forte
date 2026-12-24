/** Shared training mark for the in-app header and web install icons. */
export function ForteMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <rect width="36" height="36" rx="11" fill="#13795c" />
      <g transform="rotate(-38 18 18)" fill="white">
        <rect x="6" y="16.5" width="24" height="3" rx="1.5" />
        <rect x="6.5" y="13" width="3" height="10" rx="1.5" />
        <rect x="10.5" y="10" width="3.5" height="16" rx="1.75" />
        <rect x="22" y="10" width="3.5" height="16" rx="1.75" />
        <rect x="26.5" y="13" width="3" height="10" rx="1.5" />
      </g>
    </svg>
  );
}

export function ForteWordmark({ name }: { name: string }) {
  return (
    <span className="forte-wordmark">
      <span className="forte-mark"><ForteMark size={32} /></span>
      {name}
    </span>
  );
}
