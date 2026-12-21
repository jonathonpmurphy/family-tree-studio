/**
 * chart-orientation.js — Accessible Orientation & Auto-Rotate State Machine.
 *
 * Kate's accessibility principle: vertical scrolling is the most natural reading
 * and navigation axis on desktop trackpads, mice, and touchscreens.
 *
 * - For compact trees (<= 4 generations deep): Vertical (Top-to-Bottom) layout
 *   flows generations naturally downward so users scroll vertically through time.
 * - Past 4 generations (> 4): A vertical tree's leaf row explodes horizontally
 *   (16 / 32 / 64 cards wide = 3,500–13,000px wide), forcing awkward horizontal
 *   scrolling. Auto-rotating to Horizontal (Left-to-Right columns) moves those
 *   16–64 leaves onto the Y-axis so scrolling stays vertical!
 * - Stepping back down to 4 generations or lower automatically rotates back to
 *   Vertical when in Auto mode.
 */

export const AUTO_ROTATE_MAX_VERTICAL_GENS = 4;

/**
 * Returns true if the given chart view supports vertical/horizontal orientation.
 */
export function viewSupportsOrientation(view) {
  return view === 'pedigree' || view === 'descendants' || view === 'hourglass';
}

/**
 * Converts internal `generations` slider value into user-visible generation depth:
 * - pedigree / descendants: `generations + 1` (e.g. val 3 => 4 gen, val 4 => 5 gen)
 * - hourglass: `generations * 2` (e.g. ±2 gen => 4-gen span -> vertical; ±3 gen => 6-gen span -> horizontal)
 */
export function effectiveGenerationDepth(view, generations) {
  const val = Number(generations);
  if (!Number.isFinite(val)) return 4;
  if (view === 'hourglass') return Math.max(2, val * 2);
  return Math.max(1, val + 1);
}

/**
 * Returns the ideal auto orientation ('vertical' | 'horizontal') for a view & depth.
 */
export function computeAutoOrientation(view, generations, threshold = AUTO_ROTATE_MAX_VERTICAL_GENS) {
  if (!viewSupportsOrientation(view)) return 'horizontal';
  const depth = effectiveGenerationDepth(view, generations);
  return depth > threshold ? 'horizontal' : 'vertical';
}

/**
 * Resolves the active chart orientation and metadata for UI labels & transitions.
 *
 * @param {object} opts
 * @param {string} opts.view - 'pedigree' | 'descendants' | 'hourglass' | 'fan' | 'map'
 * @param {number} opts.generations - internal generation slider value
 * @param {'auto'|'vertical'|'horizontal'} [opts.orientationMode='auto']
 * @param {boolean} [opts.autoRotateDeep=true]
 */
export function resolveChartOrientation({
  view = 'pedigree',
  generations = 3,
  orientationMode = 'auto',
  autoRotateDeep = true,
} = {}) {
  const supported = viewSupportsOrientation(view);
  const depth = effectiveGenerationDepth(view, generations);
  const autoTarget = computeAutoOrientation(view, generations);

  if (!supported) {
    return {
      supported: false,
      orientation: 'horizontal',
      mode: orientationMode,
      isAuto: false,
      autoTriggered: false,
      depth,
      badgeLabel: '',
      ariaLabel: 'Rotation is available on Pedigree, Hourglass, and Descendants views',
    };
  }

  let orientation;
  let isAuto = false;
  let autoTriggered = false;

  if (orientationMode === 'vertical' || orientationMode === 'horizontal') {
    orientation = orientationMode;
  } else if (!autoRotateDeep) {
    orientation = 'vertical';
    isAuto = true;
  } else {
    orientation = autoTarget;
    isAuto = true;
    autoTriggered = depth > AUTO_ROTATE_MAX_VERTICAL_GENS;
  }

  const nextOrientation = orientation === 'vertical' ? 'horizontal' : 'vertical';
  const dirLabel = orientation === 'vertical' ? 'Vertical' : 'Horizontal';
  const nextLabel = nextOrientation === 'vertical' ? 'Vertical' : 'Horizontal';
  const suffix = isAuto
    ? (autoTriggered ? ` · Auto >${AUTO_ROTATE_MAX_VERTICAL_GENS} gen` : ' · Auto')
    : ' · Manual';

  return {
    supported: true,
    orientation,
    nextOrientation,
    mode: orientationMode,
    isAuto,
    autoTriggered,
    depth,
    badgeLabel: orientation === 'vertical' ? '↕' : '↔',
    ariaLabel: `Rotate tree to ${nextLabel} (currently ${dirLabel}${suffix})`,
  };
}

/**
 * Computes the next `orientationMode` when the user clicks the Rotate widget.
 * Always flips the currently visible orientation 90° immediately.
 * If the flipped orientation matches what Auto would pick at this depth (and
 * autoRotateDeep is enabled), smoothly returns to `'auto'` so subsequent
 * generation changes continue auto-rotating as expected!
 */
export function toggleOrientationMode({
  view = 'pedigree',
  generations = 3,
  orientationMode = 'auto',
  autoRotateDeep = true,
} = {}) {
  const current = resolveChartOrientation({ view, generations, orientationMode, autoRotateDeep });
  if (!current.supported) {
    return { orientationMode, orientation: current.orientation, changed: false };
  }
  const target = current.nextOrientation;
  const autoTarget = computeAutoOrientation(view, generations);
  const nextMode = (autoRotateDeep && target === autoTarget) ? 'auto' : target;
  return {
    orientationMode: nextMode,
    orientation: target,
    returnedToAuto: nextMode === 'auto',
    changed: true,
  };
}
