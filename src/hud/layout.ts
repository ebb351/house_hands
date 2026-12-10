export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Largest rect with the content's aspect ratio that fits (centred) in the
 * container, snapped to whole device pixels so a canvas backing store of
 * width*dpr x height*dpr maps 1:1 onto screen pixels. All values in CSS px.
 */
export function fitContain(
  contentWidth: number,
  contentHeight: number,
  containerWidth: number,
  containerHeight: number,
  dpr: number,
): Rect {
  if (contentWidth <= 0 || contentHeight <= 0 || containerWidth <= 0 || containerHeight <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const scale = Math.min(containerWidth / contentWidth, containerHeight / contentHeight);
  const w = Math.round(contentWidth * scale * dpr);
  const h = Math.round(contentHeight * scale * dpr);
  const x = Math.round((containerWidth * dpr - w) / 2);
  const y = Math.round((containerHeight * dpr - h) / 2);
  return { x: x / dpr, y: y / dpr, width: w / dpr, height: h / dpr };
}

export interface PanelLayout {
  /** Font size and line height in CSS px. */
  fontPx: number;
  lineH: number;
  pad: number;
  /** Panel width for `panelChars` characters. */
  panelWidth: number;
  stats: { x: number; y: number };
  left: { x: number; y: number };
  right: { x: number; y: number };
  /** Mapping readout boxes (bottom corners); only meaningful when spec.readoutLines > 0. */
  leftReadout: { x: number; y: number };
  rightReadout: { x: number; y: number };
}

export interface PanelLayoutSpec {
  statsLines: number;
  /** Lines in each slot panel, including its title. */
  slotLines: number;
  /** Characters per slot panel row (text plus bar). */
  panelChars: number;
  /** Lines of the mapping readout box under each column, including its title (default 0 = none). */
  readoutLines?: number;
  /** Monospace character width / font size (about 0.6). */
  charRatio: number;
  maxFontPx?: number;
  minFontPx?: number;
}

const MARGIN = 8;
const LINE_RATIO = 1.3;

/**
 * Debug HUD panels: stats top-left, the left slot panel below it, the right
 * slot panel top-right, and (when readoutLines > 0) a mapping readout box in
 * each bottom corner. The font shrinks so the two columns never overlap
 * horizontally and, down to `minFontPx`, everything fits vertically too.
 */
export function panelLayout(width: number, height: number, spec: PanelLayoutSpec): PanelLayout {
  const maxFont = spec.maxFontPx ?? 13;
  const minFont = spec.minFontPx ?? 9;
  const padFor = (font: number) => Math.round(font * 0.5);
  // Width: two panels plus three margins; padding scales with the font.
  const fontW = (width - 3 * MARGIN) / (2 * (spec.panelChars * spec.charRatio + 1));
  // Height: left column holds stats, the left slot panel and its readout.
  const readout = spec.readoutLines ?? 0;
  const lines = spec.statsLines + spec.slotLines + readout;
  const boxes = readout > 0 ? 3 : 2;
  const fontH = (height - (boxes + 1) * MARGIN) / (lines * LINE_RATIO + 2 * boxes - 2);
  const fontPx = Math.max(1, Math.floor(Math.min(maxFont, fontW, Math.max(minFont, fontH))));
  const lineH = Math.round(fontPx * LINE_RATIO);
  const pad = padFor(fontPx);
  const panelWidth = Math.ceil(spec.panelChars * spec.charRatio * fontPx + 2 * pad);
  const statsBottom = MARGIN + spec.statsLines * lineH + 2 * pad;
  const readoutY = height - MARGIN - (readout * lineH + 2 * pad);
  const rightX = Math.max(MARGIN, width - MARGIN - panelWidth);
  return {
    fontPx,
    lineH,
    pad,
    panelWidth,
    stats: { x: MARGIN, y: MARGIN },
    left: { x: MARGIN, y: statsBottom + MARGIN },
    right: { x: rightX, y: MARGIN },
    leftReadout: { x: MARGIN, y: readoutY },
    rightReadout: { x: rightX, y: readoutY },
  };
}
