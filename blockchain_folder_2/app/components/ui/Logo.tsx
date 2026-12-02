export default function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" className="shrink-0">
      <rect width="32" height="32" rx="8" fill="#2453d4" />
      <path d="M16 6.5 9 9.3v5.6c0 4.4 2.9 8.1 7 9.6 4.1-1.5 7-5.2 7-9.6V9.3l-7-2.8Z" fill="#ffffff" fillOpacity="0.16" stroke="#ffffff" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="m12.6 15.6 2.4 2.4 4.6-4.8" fill="none" stroke="#ffffff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
