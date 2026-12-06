import laplaceLogo from "../../assets/brand/laplace-logo.png";
import type { PageId } from "../../state/app-store";

export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = error.message;
    if (typeof message === "string") return message;
  }
  return fallback;
}

export function headerNavIcon(id: PageId, fallbackSymbol: string) {
  switch (id) {
    case "editor":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.25"
            y="2.75"
            width="11.5"
            height="10.5"
            rx="1.75"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path d="M6 2.75v10.5" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case "changes":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="4.75"
            cy="4.25"
            r="1.5"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <circle
            cx="4.75"
            cy="11.75"
            r="1.5"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <circle
            cx="11.25"
            cy="6.25"
            r="1.5"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="M4.75 5.75v4.5M11.25 7.75v1.75a2.25 2.25 0 0 1-2.25 2.25H6.25"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case "context":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8 2.25 13.5 8 8 13.75 2.5 8Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <circle cx="8" cy="8" r="1.45" fill="currentColor" />
        </svg>
      );
    case "security":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8 1.75 13 3.6v3.75c0 3.12-2.14 5.57-5 6.9-2.86-1.33-5-3.78-5-6.9V3.6L8 1.75Z"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          <path
            d="m5.8 7.9 1.45 1.45 3-3.1"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "tools":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.5"
            y="2.5"
            width="4.5"
            height="4.5"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <rect
            x="9"
            y="2.5"
            width="4.5"
            height="4.5"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <rect
            x="2.5"
            y="9"
            width="4.5"
            height="4.5"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="M11.25 9v4.5M9 11.25h4.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case "quality":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.5"
            y="2.5"
            width="11"
            height="11"
            rx="1.75"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="m5.25 8.25 1.9 1.9 3.6-3.8"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "settings":
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="8"
            cy="8"
            r="2.2"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="M8 2.25v1.3M8 12.45v1.3M2.25 8h1.3M12.45 8h1.3M3.9 3.9l.95.95M11.15 11.15l.95.95M12.1 3.9l-.95.95M4.85 11.15l-.95.95"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    default:
      return (
        <span className="system-nav-fallback-symbol" aria-hidden="true">
          {fallbackSymbol}
        </span>
      );
  }
}

export function renderAnimeEmptyEmblem() {
  return (
    <div className="editor-empty-emblem" aria-hidden="true">
      <svg
        className="editor-empty-reticles"
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
      >
        <path d="M2 12V2H12" />
        <path d="M52 2H62V12" />
        <path d="M2 52V62H12" />
        <path d="M52 62H62V52" />
      </svg>
      <img className="editor-placeholder-logo" src={laplaceLogo} alt="" />
    </div>
  );
}
