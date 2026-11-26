import { useId } from "react";
import laplaceLogo from "../../assets/brand/laplace-logo.png";

/** Compact framed Laplace crest for populated dispatch docks. */
export function HomeMiniCrest() {
  return (
    <span className="home-mini-crest" aria-hidden="true">
      <img
        className="home-mini-crest-logo"
        src={laplaceLogo}
        alt=""
        width={18}
        height={18}
        decoding="async"
      />
    </span>
  );
}

/** 1990s mecha vector radar, hex grid, and oscilloscope emblem for Home. */
export function HomeRadarEmblem({
  targetLabel,
  sweepPaused,
  onToggleSweep,
}: {
  targetLabel: string;
  sweepPaused: boolean;
  onToggleSweep: () => void;
}) {
  const uid = useId().replace(/:/g, "");
  const hexPatternId = `home-hex-${uid}`;
  const apertureClipId = `home-clip-${uid}`;

  return (
    <div
      className="home-radar-panel"
      data-motion={sweepPaused ? "paused" : "running"}
    >
      <div className="home-radar-stage" aria-hidden="true">
        <svg
          className="home-radar-svg"
          viewBox="0 0 360 360"
          fill="none"
          role="presentation"
        >
          <defs>
            <pattern
              id={hexPatternId}
              width="24"
              height="20.78"
              patternUnits="userSpaceOnUse"
            >
              <polygon
                points="6,0 18,0 24,10.39 18,20.78 6,20.78 0,10.39"
                className="home-radar-hex"
              />
            </pattern>
            <clipPath id={apertureClipId}>
              <circle cx="180" cy="180" r="126" />
            </clipPath>
          </defs>

          {/* Corner calibration L-brackets */}
          <path
            d="M22 48 V22 H48 M312 22 H338 V48 M22 312 V338 H48 M312 338 H338 V312"
            className="home-radar-bracket"
          />

          {/* Outer degree bezel */}
          <circle cx="180" cy="180" r="146" className="home-radar-ring-outer" />
          <circle
            cx="180"
            cy="180"
            r="134"
            className="home-radar-ring-dashed"
          />

          {/* Rotating azimuth sweep arcs */}
          <g className="home-radar-sweep">
            <path
              d="M180 34 A146 146 0 0 1 283 77"
              className="home-radar-arc-primary"
            />
            <path
              d="M180 326 A146 146 0 0 1 77 283"
              className="home-radar-arc-amber"
            />
            <circle cx="283" cy="77" r="3.5" className="home-radar-beacon" />
          </g>

          {/* Hexagonal A.T.-style telemetry mesh */}
          <circle
            cx="180"
            cy="180"
            r="126"
            fill={`url(#${hexPatternId})`}
            clipPath={`url(#${apertureClipId})`}
            className="home-radar-hex-fill"
          />

          {/* Orthogonal and 45-deg target crosshairs */}
          <line
            x1="24"
            y1="180"
            x2="336"
            y2="180"
            className="home-radar-axis"
          />
          <line
            x1="180"
            y1="24"
            x2="180"
            y2="336"
            className="home-radar-axis"
          />
          <line
            x1="84"
            y1="84"
            x2="276"
            y2="276"
            className="home-radar-axis-diag"
          />
          <line
            x1="276"
            y1="84"
            x2="84"
            y2="276"
            className="home-radar-axis-diag"
          />

          {/* Inner octagonal lock reticle */}
          <polygon
            points="154,116 206,116 244,154 244,206 206,244 154,244 116,206 116,154"
            className="home-radar-octagon"
          />
          <circle cx="180" cy="180" r="82" className="home-radar-ring-inner" />

          {/* Horizon oscilloscope waveform */}
          <path
            d="M72 256 L108 256 L120 242 L134 268 L148 248 L162 260 L180 236 L198 264 L212 248 L226 262 L240 256 L288 256"
            className="home-radar-wave"
          />
        </svg>

        <img
          className="home-radar-logo"
          src={laplaceLogo}
          alt=""
          width={84}
          height={84}
          decoding="async"
        />

        <span className="home-radar-tag home-radar-tag-top">
          MAGI-SYNC // AZIMUTH 000
        </span>
        <span className="home-radar-tag home-radar-tag-bottom">
          TARGET: {targetLabel}
        </span>
      </div>

      <div className="home-radar-footer">
        <span className="home-radar-caption">
          LOCAL · EXPLICIT · REVIEWABLE
        </span>
        <button
          type="button"
          className="home-radar-motion-toggle"
          onClick={onToggleSweep}
        >
          {sweepPaused ? "Sweep: Play" : "Sweep: Pause"}
        </button>
      </div>
    </div>
  );
}
