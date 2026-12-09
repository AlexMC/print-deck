/**
 * What a key or dial means, for Pocket Deck's skins: sent alongside the picture when the plugin runs under
 * Pocket Deck (its contract §1).
 */
export type Tone = "working" | "done" | "blocked" | "error" | "idle" | "empty" | "actions" | "off" | "info";

export type GlanceIcon =
  /** The part on the plate: the plate's picture (a data: URL) when known, else drawn in the filament's colour. */
  | { kind: "part"; color?: string; image?: string }
  /** A 0..1 ring around the part. */
  | { kind: "progress"; value: number; color?: string; image?: string }
  /** A printer, its finished part on the bed. */
  | { kind: "printer"; color?: string }
  /** Filament #rrggbb; the fraction left, null when unknown. */
  | { kind: "spool"; color: string; level: number | null };

export type Glance = {
  /** Short source, shown uppercase: "p2 x1c", "plate 2", "a1". */
  tag: string;
  title: string;
  /** Short state, uppercase: "67%", "CLEAR PLATE". */
  state: string;
  detail?: string;
  tone: Tone;
  /** 1–3 characters for the smallest views. */
  glyph: string;
  icon?: GlanceIcon;
  /** Wants you right now. */
  blink?: boolean;
  /** Summarises other keys, such as Alerts: not itself counted as needing you. */
  summary?: boolean;
};

/** A dial's part of the status line, at most 40 characters. */
export type DialGlance = { line: string };
