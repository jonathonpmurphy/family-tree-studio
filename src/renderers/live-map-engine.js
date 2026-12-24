/**
 * live-map-engine.js — Interactive MapLibre GL v5 3D Globe & Cinematic Flyover Engine.
 *
 * Powers BOTH:
 *   1) The full-bleed Migration Atlas (5th canvas view) with clickable portrait pins,
 *      spherical great-circle migration arcs, 3D Globe / 2D Flat toggle, and zero-API-key
 *      Atlas (CartoDB Voyager/Dark) · Satellite (Esri World Imagery + Labels) · Terrain (Esri Topo) switcher.
 *   2) The Animated Trip & Journey Replay modal with Google Earth-style smooth 3D camera flyovers
 *      (`map.flyTo` with tilted pitch, bearing orientation, and altitude swoop) between real-world stops!
 *
 * Zero API keys required. Automatically falls back to the Natural Earth SVG renderer when offline or
 * when WebGL is unavailable, and preserves the Middle-earth parchment map for Shire Demo trips.
 */

import { computeGeodesicArc, computeBearing } from '../core/geo-atlas.js';
import { displayName, formatLifespan } from '../core/gedcom-parser.js';
import { enhancePersonSelect } from '../features/person-picker.js';

export const BASEMAP_STYLES = {
  atlas: { id: 'atlas', label: 'Atlas', icon: '🗺️' },
  satellite: { id: 'satellite', label: 'Satellite', icon: '🛰️' },
  terrain: { id: 'terrain', label: 'Terrain', icon: '⛰️' },
};

const MAPLIBRE_V6_VERSION = '6.23.0';
const MAPLIBRE_V5_FALLBACK = '5.24.1';

let mapLibreLoadPromise = null;

export function isMapLibreAvailable() {
  return typeof window !== 'undefined' && Boolean(window.maplibregl && typeof window.maplibregl.Map === 'function');
}

function hasWebGL2Support() {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

function ensureMapLibreCss(href) {
  if (typeof document === 'undefined') return;
  let link = document.querySelector('link[data-maplibre-css]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'stylesheet';
    link.setAttribute('data-maplibre-css', '1');
    document.head.appendChild(link);
  }
  if (link.href !== href) link.href = href;
}

function loadClassicScript(src, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.setAttribute('data-maplibre-gl', '1');
    let settled = false;
    const done = (val) => { if (!settled) { settled = true; resolve(val); } };
    script.onload = () => done(window.maplibregl || null);
    script.onerror = () => { script.remove(); done(null); };
    document.head.appendChild(script);
    setTimeout(() => done(window.maplibregl || null), timeoutMs);
  });
}

export function ensureMapLibreLoaded() {
  if (isMapLibreAvailable()) return Promise.resolve(window.maplibregl);
  if (typeof document === 'undefined') return Promise.resolve(null);
  if (mapLibreLoadPromise) return mapLibreLoadPromise;

  mapLibreLoadPromise = (async () => {
    // Prefer MapLibre GL JS v6.23.0 ESM on WebGL2 browsers — fixes globe stencil wrap-around (#9272),
    // pole holes (#8638), behind-globe markers (#9223), iOS worker recovery (#8491), and CVE-2026-85061!
    if (hasWebGL2Support()) {
      const esmCandidates = [
        {
          css: `https://unpkg.com/maplibre-gl@${MAPLIBRE_V6_VERSION}/dist/maplibre-gl.css`,
          mjs: `https://unpkg.com/maplibre-gl@${MAPLIBRE_V6_VERSION}/dist/maplibre-gl.mjs`,
        },
        {
          css: `https://cdn.jsdelivr.net/npm/maplibre-gl@${MAPLIBRE_V6_VERSION}/dist/maplibre-gl.css`,
          mjs: `https://cdn.jsdelivr.net/npm/maplibre-gl@${MAPLIBRE_V6_VERSION}/dist/maplibre-gl.mjs`,
        },
      ];
      for (const cand of esmCandidates) {
        try {
          ensureMapLibreCss(cand.css);
          const mod = await import(/* @vite-ignore */ cand.mjs);
          const gl = mod?.Map ? mod : (mod?.default?.Map ? mod.default : null);
          if (gl && typeof gl.Map === 'function') {
            window.maplibregl = gl;
            return gl;
          }
        } catch {
          // Try next CDN or v5 UMD fallback
        }
      }
    }

    // Fallback: MapLibre GL JS v5.24.1 UMD (WebGL1+2 compatible, includes CVE-2026-85061 patch)
    const umdCandidates = [
      {
        css: `https://unpkg.com/maplibre-gl@${MAPLIBRE_V5_FALLBACK}/dist/maplibre-gl.css`,
        js: `https://unpkg.com/maplibre-gl@${MAPLIBRE_V5_FALLBACK}/dist/maplibre-gl.js`,
      },
      {
        css: `https://cdn.jsdelivr.net/npm/maplibre-gl@${MAPLIBRE_V5_FALLBACK}/dist/maplibre-gl.css`,
        js: `https://cdn.jsdelivr.net/npm/maplibre-gl@${MAPLIBRE_V5_FALLBACK}/dist/maplibre-gl.js`,
      },
    ];
    for (const cand of umdCandidates) {
      ensureMapLibreCss(cand.css);
      const gl = await loadClassicScript(cand.js, 8000);
      if (gl && typeof gl.Map === 'function') return gl;
    }

    // Allow future retries if offline temporarily
    mapLibreLoadPromise = null;
    return null;
  })();

  return mapLibreLoadPromise;
}

function buildSkySpec(isDark, basemap) {
  const darkSky = isDark || basemap === 'satellite';
  return {
    'sky-color': darkSky ? '#091522' : '#C8DFEE',
    'horizon-color': darkSky ? '#18344B' : '#EFE7D6',
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.72, 5, 0.3, 7, 0],
  };
}

/**
 * Pure deterministic MapLibre Style JSON builder (zero API keys, zero external style JSON outages!).
 * Embeds projection + sky directly inside the style spec so setStyle(..., { diff: false }) restores cleanly.
 */
export function buildMapLibreStyle(styleId = 'atlas', isDark = false, useGlobe = true) {
  const mode = BASEMAP_STYLES[styleId] ? styleId : 'atlas';
  const projection = { type: useGlobe ? 'globe' : 'mercator' };
  const sky = useGlobe ? buildSkySpec(isDark, mode) : undefined;

  if (mode === 'satellite') {
    return {
      version: 8,
      projection,
      ...(sky ? { sky } : {}),
      sources: {
        'esri-sat': {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 18,
          attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
        },
        'esri-labels': {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 18,
        },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#091420' } },
        { id: 'sat-layer', type: 'raster', source: 'esri-sat' },
        { id: 'sat-labels', type: 'raster', source: 'esri-labels', paint: { 'raster-opacity': 0.92 } },
      ],
    };
  }

  if (mode === 'terrain') {
    return {
      version: 8,
      projection,
      ...(sky ? { sky } : {}),
      sources: {
        'esri-topo': {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 18,
          attribution: 'Map © Esri, USGS, NOAA, OpenStreetMap contributors',
        },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#D7E5EE' } },
        {
          id: 'topo-layer',
          type: 'raster',
          source: 'esri-topo',
          paint: isDark
            ? { 'raster-brightness-max': 0.78, 'raster-contrast': 0.1 }
            : { 'raster-saturation': -0.06 },
        },
      ],
    };
  }

  // Default: Heirloom National Geographic Atlas (light) / Esri Dark Gray Canvas + Labels (dark) — zero API keys, zero watermarks!
  if (isDark) {
    return {
      version: 8,
      projection,
      ...(sky ? { sky } : {}),
      sources: {
        'esri-dark-base': {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 16,
          attribution: 'Tiles © Esri, HERE, Garmin, OpenStreetMap contributors',
        },
        'esri-dark-ref': {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 16,
        },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#0B1622' } },
        { id: 'dark-base', type: 'raster', source: 'esri-dark-base' },
        { id: 'dark-ref', type: 'raster', source: 'esri-dark-ref', paint: { 'raster-opacity': 0.92 } },
      ],
    };
  }

  return {
    version: 8,
    projection,
    ...(sky ? { sky } : {}),
    sources: {
      'esri-natgeo': {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 16,
        attribution: 'National Geographic, Esri, Garmin, HERE, UNEP-WCMC, USGS, NASA, ESA, METI, NRCAN, GEBCO, NOAA, increment P Corp.',
      },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#C9DFEE' } },
      {
        id: 'atlas-layer',
        type: 'raster',
        source: 'esri-natgeo',
        paint: { 'raster-saturation': -0.05, 'raster-contrast': 0.03 },
      },
    ],
  };
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function safeImageUrl(url) {
  const s = typeof url === 'string' ? url.trim() : '';
  return /^(?:data:image\/|blob:|https?:\/\/|\.?\/|media\/)/i.test(s) ? s : '';
}

function isPrivateVaultFileUrl(url) {
  return typeof url === 'string' && /\/api\/vaults\/[^/]+\/file\//.test(url);
}

function mapImgSrcAttrs(url) {
  return isPrivateVaultFileUrl(url)
    ? `src="${TRANSPARENT_PIXEL}" data-auth-src="${esc(url)}"`
    : `src="${esc(url)}"`;
}

function getInitials(person, usePreferred = true) {
  const nm = displayName(person, false, { usePreferredNames: usePreferred }).replace(/["'()]/g, '').trim();
  const parts = nm.split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function applyGlobeProjection(map, useGlobe, isDark, basemap) {
  try {
    if (typeof map.setProjection === 'function') {
      map.setProjection({ type: useGlobe ? 'globe' : 'mercator' });
    }
    if (useGlobe && typeof map.setSky === 'function') {
      map.setSky(buildSkySpec(isDark, basemap));
    }
    if (typeof map.triggerRepaint === 'function') {
      map.triggerRepaint();
    }
  } catch {
    // Safe ignore on older WebGL contexts
  }
}

/**
 * Splits any geodesic coordinate array that crosses the ±180° antimeridian into clean segments
 * so MapLibre never draws a horizontal streak across the globe or mercator viewport.
 */
export function splitAntimeridianCoords(coords = []) {
  if (!Array.isArray(coords) || coords.length < 2) return [];
  const segments = [];
  let current = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const next = coords[i];
    const lng1 = prev[0];
    const lat1 = prev[1];
    const lng2 = next[0];
    const lat2 = next[1];
    if (Math.abs(lng2 - lng1) > 180) {
      const edge1 = lng1 >= 0 ? 180 : -180;
      const edge2 = -edge1;
      const dLng = lng2 > lng1 ? (lng2 - 360) - lng1 : (lng2 + 360) - lng1;
      const t = Math.abs(dLng) > 1e-9 ? Math.max(0, Math.min(1, (edge1 - lng1) / dLng)) : 0.5;
      const crossLat = lat1 + (lat2 - lat1) * t;
      current.push([edge1, crossLat]);
      if (current.length >= 2) segments.push(current);
      current = [[edge2, crossLat], next];
    } else {
      current.push(next);
    }
  }
  if (current.length >= 2) segments.push(current);
  return segments;
}

function coordsToGeoJsonGeometry(coords) {
  const segs = splitAntimeridianCoords(coords);
  if (segs.length === 0) return null;
  if (segs.length === 1) return { type: 'LineString', coordinates: segs[0] };
  return { type: 'MultiLineString', coordinates: segs };
}

function attachMapResilience(map, mapDiv, { onRestore } = {}) {
  const canvas = typeof map.getCanvas === 'function' ? map.getCanvas() : null;
  let rafResizeId = 0;
  let destroyed = false;

  const onContextLost = (e) => {
    try { e.preventDefault(); } catch {}
  };
  const onContextRestored = () => {
    if (destroyed) return;
    try {
      onRestore?.();
      map.resize();
      map.triggerRepaint?.();
    } catch {}
  };

  canvas?.addEventListener('webglcontextlost', onContextLost, false);
  canvas?.addEventListener('webglcontextrestored', onContextRestored, false);

  // Swallow transient Esri tile fetch hiccups during fast globe panning without stalling render loop
  map.on('error', () => {});

  let resizeObserver = null;
  if (typeof ResizeObserver === 'function' && mapDiv) {
    resizeObserver = new ResizeObserver(() => {
      if (destroyed || rafResizeId) return;
      rafResizeId = requestAnimationFrame(() => {
        rafResizeId = 0;
        if (!destroyed) {
          try {
            map.resize();
            map.triggerRepaint?.();
          } catch {}
        }
      });
    });
    resizeObserver.observe(mapDiv);
  }

  return () => {
    destroyed = true;
    if (rafResizeId) cancelAnimationFrame(rafResizeId);
    try { resizeObserver?.disconnect(); } catch {}
    canvas?.removeEventListener('webglcontextlost', onContextLost, false);
    canvas?.removeEventListener('webglcontextrestored', onContextRestored, false);
  };
}

function buildAtlasArcsGeoJson(arcs = []) {
  const features = [];
  for (const arc of arcs) {
    if (typeof arc.fromLat !== 'number' || typeof arc.toLat !== 'number') continue;
    const coords = computeGeodesicArc(arc.fromLat, arc.fromLng, arc.toLat, arc.toLng, arc.isOcean ? 44 : 26);
    const geometry = coordsToGeoJsonGeometry(coords);
    if (!geometry) continue;
    features.push({
      type: 'Feature',
      properties: {
        kind: arc.kind || (arc.isOcean ? 'ocean' : 'land'),
        count: arc.count || 1,
        fromLabel: arc.fromLabel || '',
        toLabel: arc.toLabel || '',
        miles: arc.miles || 0,
      },
      geometry,
    });
  }
  return { type: 'FeatureCollection', features };
}

function buildHeatmapGeoJson(buckets = []) {
  const features = [];
  for (const b of buckets) {
    if (b.fictional || typeof b.lat !== 'number' || typeof b.lng !== 'number') continue;
    features.push({
      type: 'Feature',
      properties: { weight: Math.min(25, Math.log2(1 + b.count) * 2.4), count: b.count, label: b.label },
      geometry: { type: 'Point', coordinates: [b.lng, b.lat] },
    });
  }
  return { type: 'FeatureCollection', features };
}

function addAtlasArcLayers(map, geojson, isDark, basemap, showFlows = true) {
  const empty = { type: 'FeatureCollection', features: [] };
  const data = showFlows ? geojson : empty;
  if (!map.getSource('fts-migration-arcs')) {
    map.addSource('fts-migration-arcs', { type: 'geojson', data });
  } else {
    map.getSource('fts-migration-arcs').setData(data);
  }
  const hiContrast = isDark || basemap === 'satellite';
  const widthExpr = ['interpolate', ['linear'], ['coalesce', ['get', 'count'], 1], 1, 1.9, 5, 3.0, 20, 4.4, 60, 5.8];

  if (!map.getLayer('fts-arcs-ocean')) {
    map.addLayer({
      id: 'fts-arcs-ocean',
      type: 'line',
      source: 'fts-migration-arcs',
      filter: ['==', ['get', 'kind'], 'ocean'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': hiContrast ? '#F4CA64' : '#B58428',
        'line-width': widthExpr,
        'line-opacity': 0.88,
        'line-dasharray': [2.4, 1.6],
      },
    });
  }
  if (!map.getLayer('fts-arcs-land')) {
    map.addLayer({
      id: 'fts-arcs-land',
      type: 'line',
      source: 'fts-migration-arcs',
      filter: ['==', ['get', 'kind'], 'land'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': hiContrast ? '#6EE7B7' : '#1E4237',
        'line-width': widthExpr,
        'line-opacity': 0.72,
      },
    });
  }
  if (!map.getLayer('fts-arcs-resi')) {
    map.addLayer({
      id: 'fts-arcs-resi',
      type: 'line',
      source: 'fts-migration-arcs',
      filter: ['==', ['get', 'kind'], 'resi'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': hiContrast ? '#7DD3FC' : '#2D5A70',
        'line-width': ['interpolate', ['linear'], ['coalesce', ['get', 'count'], 1], 1, 1.6, 10, 3.2],
        'line-opacity': 0.65,
        'line-dasharray': [1.5, 1.5],
      },
    });
  }
}

function addHeatmapLayer(map, heatGeoJson, enabled) {
  const empty = { type: 'FeatureCollection', features: [] };
  const data = enabled ? heatGeoJson : empty;
  if (!map.getSource('fts-heatmap-src')) {
    map.addSource('fts-heatmap-src', { type: 'geojson', data });
  } else {
    map.getSource('fts-heatmap-src').setData(data);
  }
  if (!map.getLayer('fts-heatmap-layer')) {
    map.addLayer({
      id: 'fts-heatmap-layer',
      type: 'heatmap',
      source: 'fts-heatmap-src',
      paint: {
        'heatmap-weight': ['interpolate', ['linear'], ['get', 'weight'], 0, 0, 12, 1],
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 0.9, 6, 1.8],
        'heatmap-color': [
          'interpolate', ['linear'], ['heatmap-density'],
          0, 'rgba(30,66,55,0)',
          0.18, 'rgba(42,123,102,0.55)',
          0.42, 'rgba(212,178,99,0.78)',
          0.72, 'rgba(232,140,56,0.9)',
          1, 'rgba(182,53,42,0.95)',
        ],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 22, 4, 34, 8, 46],
        'heatmap-opacity': 0.88,
      },
    });
  }
}

function countActiveFilters(f) {
  if (!f) return 0;
  let n = 0;
  if (f.locationMode && f.locationMode !== 'birth') n++;
  if (f.scope && f.scope !== 'all') n++;
  if (f.groupBy && f.groupBy !== 'cities') n++;
  if (f.era && f.era !== 'all') n++;
  if (f.showFlows === false) n++;
  return n;
}

/**
 * 1) Full-bleed Interactive Migration Atlas (MapLibre GL v5 3D Globe + Filters + Clustering + Heatmap)
 */
export function mountMigrationMapLibre(containerEl, atlasData, opts = {}) {
  const gl = typeof window !== 'undefined' ? window.maplibregl : null;
  if (!gl || !containerEl || !atlasData || atlasData.isShire) return null;

  let basemap = opts.basemap || 'atlas';
  let isDark = Boolean(opts.isDark);
  const filters = atlasData.filters || {
    locationMode: 'birth',
    scope: 'all',
    scopePersonId: atlasData.rootId,
    groupBy: 'cities',
    era: 'all',
    showFlows: true,
  };
  const realPts = (atlasData.plotted || []).filter(item => !item.geo.fictional);
  const realBuckets = (atlasData.buckets || []).filter(b => !b.fictional);

  // Only bail if the tree itself has zero real-world data AND no filters are active
  const activeFilterCount = countActiveFilters(filters);
  if (realPts.length === 0 && activeFilterCount === 0) return null;

  const spanLng = realPts.length > 0
    ? (Math.max(...realPts.map(p => p.geo.lng)) - Math.min(...realPts.map(p => p.geo.lng)))
    : 80;
  let useGlobe = opts.useGlobe ?? (spanLng > 36);
  let selectedId = opts.selectedId || null;

  const modeLabels = { birth: 'Birthplaces', current: 'Where Are They Now', burial: 'Cemeteries & Burials', latest: 'Latest Known', all: 'All Life Places' };
  const unitLabels = { cities: 'cities', regions: 'states/regions', countries: 'countries', heatmap: 'hotspots', people: 'cities' };
  const scopeLabels = {
    all: '',
    living: 'Living only · ',
    ancestors: `Ancestors of ${atlasData.anchorName || 'focus'} · `,
    descendants: `Descendants of ${atlasData.anchorName || 'focus'} · `,
    close: `Close branch of ${atlasData.anchorName || 'focus'} · `,
  };
  const meta = atlasData.meta || { totalPeople: realPts.length, bucketCount: realBuckets.length };
  const cappedPeopleNote = filters.groupBy === 'people' && realPts.length > 250 ? ' (showing top 250 pins)' : '';

  const statsMessage = realPts.length === 0
    ? (filters.locationMode === 'current' && meta.livingHiddenByPrivacy > 0
        ? 'Privacy Mode is hiding living relatives — toggle Privacy Mode off in ⚙️ Settings'
        : 'No matching locations for this filter — widen filters or click Reset')
    : `${modeLabels[filters.locationMode] || 'Locations'} · ${scopeLabels[filters.scope] || ''}${meta.totalPeople} ${meta.totalPeople === 1 ? 'person' : 'people'} · ${meta.bucketCount} ${unitLabels[filters.groupBy]}${filters.showFlows && atlasData.arcs.length ? ` · ${atlasData.arcs.length} corridors` : ''}${cappedPeopleNote}`;

  const needsAnchorPicker = ['ancestors', 'descendants', 'close'].includes(filters.scope);
  const treePeople = Array.isArray(opts.tree?.list) ? opts.tree.list : [];

  containerEl.innerHTML = `
    <div class="live-map-canvas" id="fts-live-map-canvas"></div>
    <div class="live-map-toolbar" role="toolbar" aria-label="Interactive map controls">
      <div class="live-map-seg" role="group" aria-label="Location type">
        <button type="button" class="live-map-btn ${filters.locationMode === 'birth' ? 'active' : ''}" data-loc="birth" title="Show birthplaces">👶 Birth</button>
        <button type="button" class="live-map-btn ${filters.locationMode === 'current' ? 'active' : ''}" data-loc="current" title="Show where living relatives are now">📍 Now</button>
        <button type="button" class="live-map-btn ${filters.locationMode === 'burial' ? 'active' : ''}" data-loc="burial" title="Show cemeteries & burial resting places">🪦 Burials</button>
      </div>
      <button type="button" class="live-map-btn live-map-pill ${activeFilterCount > 0 ? 'has-filters' : ''}" data-action="filters" aria-expanded="false" aria-controls="live-map-filters-panel" title="Filter people, grouping scale & eras">
        🎛️ Filters${activeFilterCount > 0 ? ` <span class="live-map-badge">${activeFilterCount}</span>` : ''}
      </button>
      <div class="live-map-seg hide-sm-map" role="group" aria-label="Map style">
        <button type="button" class="live-map-btn ${basemap === 'atlas' ? 'active' : ''}" data-bm="atlas">🗺️ Atlas</button>
        <button type="button" class="live-map-btn ${basemap === 'satellite' ? 'active' : ''}" data-bm="satellite">🛰️ Sat</button>
        <button type="button" class="live-map-btn ${basemap === 'terrain' ? 'active' : ''}" data-bm="terrain">⛰️ Topo</button>
      </div>
      <div class="live-map-seg">
        <button type="button" class="live-map-btn" data-action="zoom-out" title="Zoom out" aria-label="Zoom out">−</button>
        <button type="button" class="live-map-btn" data-action="zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
      </div>
      <button type="button" class="live-map-btn live-map-pill ${useGlobe ? 'active' : ''}" data-action="globe" title="Toggle 3D Globe / 2D Flat Atlas">🌐 3D</button>
      <button type="button" class="live-map-btn live-map-pill" data-action="fit" title="Fit visible locations into view">⟲ Fit</button>
    </div>

    <div id="live-map-filters-panel" class="live-map-filters-panel hidden" role="dialog" aria-label="Map filters and visualization options">
      <div class="lmf-head">
        <strong>🎛️ Map Filters &amp; Visualization</strong>
        <button type="button" class="icon-close" id="lmf-close" aria-label="Close map filters" style="width:28px;height:28px">✕</button>
      </div>

      <div class="lmf-section">
        <label class="lmf-label">Which Location to Map</label>
        <div class="lmf-pills">
          <button type="button" class="lmf-chip ${filters.locationMode === 'birth' ? 'active' : ''}" data-f-loc="birth">👶 Birthplaces</button>
          <button type="button" class="lmf-chip ${filters.locationMode === 'current' ? 'active' : ''}" data-f-loc="current">📍 Where Are They Now</button>
          <button type="button" class="lmf-chip ${filters.locationMode === 'burial' ? 'active' : ''}" data-f-loc="burial">🪦 Cemeteries &amp; Burials</button>
          <button type="button" class="lmf-chip ${filters.locationMode === 'latest' ? 'active' : ''}" data-f-loc="latest">🧭 Latest Known</button>
          <button type="button" class="lmf-chip ${filters.locationMode === 'all' ? 'active' : ''}" data-f-loc="all">✨ All Life Places</button>
        </div>
      </div>

      <div class="lmf-section">
        <label class="lmf-label">Group &amp; Visualize As</label>
        <div class="lmf-pills">
          <button type="button" class="lmf-chip ${filters.groupBy === 'cities' ? 'active' : ''}" data-f-group="cities">📍 Unique Cities</button>
          <button type="button" class="lmf-chip ${filters.groupBy === 'regions' ? 'active' : ''}" data-f-group="regions">🗺️ States / Regions</button>
          <button type="button" class="lmf-chip ${filters.groupBy === 'countries' ? 'active' : ''}" data-f-group="countries">🌍 Countries</button>
          <button type="button" class="lmf-chip ${filters.groupBy === 'heatmap' ? 'active' : ''}" data-f-group="heatmap">🔥 Heat Map</button>
          <button type="button" class="lmf-chip ${filters.groupBy === 'people' ? 'active' : ''}" data-f-group="people">👤 People Pins</button>
        </div>
      </div>

      <div class="lmf-section">
        <label class="lmf-label">Filter People</label>
        <div class="lmf-pills">
          <button type="button" class="lmf-chip ${filters.scope === 'all' ? 'active' : ''}" data-f-scope="all">Everyone</button>
          <button type="button" class="lmf-chip ${filters.scope === 'living' ? 'active' : ''}" data-f-scope="living">Living Only</button>
          <button type="button" class="lmf-chip ${filters.scope === 'descendants' ? 'active' : ''}" data-f-scope="descendants">Descendants Of…</button>
          <button type="button" class="lmf-chip ${filters.scope === 'ancestors' ? 'active' : ''}" data-f-scope="ancestors">Ancestors Of…</button>
          <button type="button" class="lmf-chip ${filters.scope === 'close' ? 'active' : ''}" data-f-scope="close">Close Branch</button>
        </div>
      </div>

      <div class="lmf-section ${needsAnchorPicker ? '' : 'hidden'}" id="lmf-anchor-wrap">
        <label class="lmf-label" for="lmf-anchor-select">Anchor Person (Type a Full Name)</label>
        <select id="lmf-anchor-select" class="studio-input"></select>
      </div>

      <div class="lmf-section">
        <label class="lmf-label">Time Era</label>
        <div class="lmf-pills">
          <button type="button" class="lmf-chip ${filters.era === 'all' ? 'active' : ''}" data-f-era="all">All Eras</button>
          <button type="button" class="lmf-chip ${filters.era === 'pre1900' ? 'active' : ''}" data-f-era="pre1900">&lt; 1900</button>
          <button type="button" class="lmf-chip ${filters.era === '1900-1950' ? 'active' : ''}" data-f-era="1900-1950">1900–1950</button>
          <button type="button" class="lmf-chip ${filters.era === '1950-2000' ? 'active' : ''}" data-f-era="1950-2000">1950–2000</button>
          <button type="button" class="lmf-chip ${filters.era === '2000+' ? 'active' : ''}" data-f-era="2000+">2000+</button>
        </div>
      </div>

      <div class="lmf-section lmf-row-between">
        <label class="switch-row" style="padding:2px 0;gap:10px;width:100%">
          <span style="font-size:12.5px;font-weight:600">〰️ Migration Flow Corridors</span>
          <input id="lmf-flows-toggle" class="switch-input" type="checkbox" ${filters.showFlows ? 'checked' : ''} />
          <span class="switch-track" aria-hidden="true"></span>
        </label>
      </div>

      <div class="lmf-section show-sm-map">
        <label class="lmf-label">Map Style</label>
        <div class="lmf-pills">
          <button type="button" class="lmf-chip ${basemap === 'atlas' ? 'active' : ''}" data-bm="atlas">🗺️ Atlas</button>
          <button type="button" class="lmf-chip ${basemap === 'satellite' ? 'active' : ''}" data-bm="satellite">🛰️ Satellite</button>
          <button type="button" class="lmf-chip ${basemap === 'terrain' ? 'active' : ''}" data-bm="terrain">⛰️ Terrain</button>
        </div>
      </div>

      ${activeFilterCount > 0 ? '<div class="lmf-footer"><button type="button" class="btn-pill btn-pill-secondary" id="lmf-reset" style="width:100%">Reset All Map Filters</button></div>' : ''}
    </div>

    <div id="live-map-roster" class="live-map-roster hidden" role="dialog" aria-label="People in selected location"></div>

    <div class="live-map-stats">
      <span class="live-map-dot"></span>
      <span>${esc(statsMessage)}</span>
    </div>
  `;

  const mapDiv = containerEl.querySelector('#fts-live-map-canvas');
  const filtersPanel = containerEl.querySelector('#live-map-filters-panel');
  const filtersBtn = containerEl.querySelector('[data-action="filters"]');
  const rosterEl = containerEl.querySelector('#live-map-roster');
  const rootItem = realPts.find(p => p.person.id === atlasData.rootId) || realPts[0] || null;

  let map;
  try {
    map = new gl.Map({
      container: mapDiv,
      style: buildMapLibreStyle(basemap, isDark, useGlobe),
      center: rootItem ? [rootItem.geo.lng, rootItem.geo.lat] : [-45, 42],
      zoom: rootItem ? (spanLng > 50 ? 2.4 : 4.2) : 2.1,
      minZoom: 0.85,
      pitch: useGlobe ? 22 : 0,
      maxPitch: 55,
      maxTileCacheSize: 96,
      fadeDuration: 150,
      renderWorldCopies: true,
      scrollZoom: true,
      dragPan: true,
      touchZoomRotate: true,
      doubleClickZoom: true,
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
    });
    if (typeof gl.AttributionControl === 'function') {
      map.addControl(new gl.AttributionControl({ compact: true }), 'bottom-right');
    }
  } catch {
    containerEl.innerHTML = '';
    return null;
  }

  const cleanupResilience = attachMapResilience(map, mapDiv, {
    onRestore: () => {
      map.setStyle(buildMapLibreStyle(basemap, isDark, useGlobe), { diff: false });
    },
  });

  const arcsGeoJson = buildAtlasArcsGeoJson(atlasData.arcs);
  const heatGeoJson = buildHeatmapGeoJson(realBuckets);
  const markers = new Map();
  const clusterMarkers = [];

  const fitBoundsToAll = (animate = true) => {
    const pts = realBuckets.length ? realBuckets : realPts.map(p => p.geo);
    if (!pts.length) return;
    const b = new gl.LngLatBounds();
    for (const item of pts) {
      if (typeof item.lng === 'number' && typeof item.lat === 'number') b.extend([item.lng, item.lat]);
    }
    const mobile = typeof window !== 'undefined' && window.innerWidth <= 768;
    map.fitBounds(b, {
      padding: mobile
        ? { top: 136, bottom: 118, left: 32, right: 32 }
        : { top: 150, bottom: 118, left: 72, right: 72 },
      maxZoom: 10.5,
      duration: animate ? 900 : 0,
      pitch: useGlobe ? 20 : 0,
    });
  };

  const applyLayers = () => {
    applyGlobeProjection(map, useGlobe, isDark, basemap);
    addAtlasArcLayers(map, arcsGeoJson, isDark, basemap, filters.showFlows);
    addHeatmapLayer(map, heatGeoJson, filters.groupBy === 'heatmap');
  };

  map.on('style.load', applyLayers);
  map.once('load', () => {
    if (realPts.length > 0) fitBoundsToAll(false);
  });

  // Helper: Open searchable Location Roster card when a City / State / Country cluster is clicked
  function openBucketRoster(bucket) {
    if (!rosterEl || !bucket) return;
    filtersPanel?.classList.add('hidden');
    filtersBtn?.setAttribute('aria-expanded', 'false');

    const isBurial = filters.locationMode === 'burial';
    const locTag = filters.locationMode === 'current'
      ? 'Currently / Last Known'
      : isBurial
        ? 'Cemetery / Resting Place'
        : filters.locationMode === 'latest'
          ? 'Latest Known'
          : 'Mapped Place';
    let filterQuery = '';

    const drawRoster = () => {
      const q = filterQuery.trim().toLowerCase();
      const filtered = q
        ? bucket.entries.filter(item => {
            const nm = displayName(item.person, opts.maskLiving, { usePreferredNames: opts.usePreferredNames !== false }).toLowerCase();
            return nm.includes(q) || (item.placeText || '').toLowerCase().includes(q);
          })
        : bucket.entries;

      const shown = filtered.slice(0, 60);
      const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(bucket.label)}`;
      rosterEl.innerHTML = `
        <div class="lmr-head">
          <div style="min-width:0">
            <strong>${isBurial ? '🪦 ' : ''}${esc(bucket.label)}</strong>
            <span>${bucket.count} ${bucket.count === 1 ? 'person' : 'people'} · ${locTag}</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            ${isBurial ? `<a class="map-pin-link" href="${directionsUrl}" target="_blank" rel="noopener noreferrer" title="Open pilgrimage driving directions in Google Maps" style="font-size:11px;white-space:nowrap">🗺️ Directions ↗</a>` : ''}
            <button type="button" class="icon-close" id="lmr-close" aria-label="Close location roster" style="width:28px;height:28px">✕</button>
          </div>
        </div>
        ${bucket.count > 8 ? `<input id="lmr-search" class="studio-input" type="search" value="${esc(filterQuery)}" placeholder="Filter ${bucket.count} people in ${esc(bucket.label)}…" style="margin:6px 0 8px" />` : ''}
        <div class="lmr-list">
          ${shown.map(item => {
            const p = item.person;
            const nm = displayName(p, opts.maskLiving, { usePreferredNames: opts.usePreferredNames !== false });
            const life = formatLifespan(p, opts.maskLiving);
            const fallbackNote = item.locationKind === 'birth-fallback'
              ? ' (birthplace)'
              : item.locationKind === 'earliest-record'
                ? ' (earliest known residence)'
                : item.locationKind === 'death-fallback'
                  ? ' (place of passing — birth unrecorded)'
                  : item.locationKind === 'household'
                    ? ' (with parents)'
                    : item.locationKind === 'death-memorial'
                      ? ' (place of passing)'
                      : '';
            const safePhoto = !opts.maskLiving ? safeImageUrl(p.photoDataUrl) : '';
            const av = safePhoto
              ? `<img ${mapImgSrcAttrs(safePhoto)} alt="" />`
              : `<span>${esc(getInitials(p, opts.usePreferredNames !== false))}</span>`;
            const fagUrl = isBurial
              ? `https://www.findagrave.com/memorial/search?firstname=${encodeURIComponent((p.given || '').split(' ')[0] || '')}&lastname=${encodeURIComponent(p.surname || '')}`
              : '';
            return `<div class="lmr-row">
              <button type="button" class="lmr-person-btn" data-roster-pid="${esc(p.id)}">
                <div class="lmr-av ${p.sex === 'F' ? 'is-f' : p.sex === 'M' ? 'is-m' : ''}">${av}</div>
                <div class="lmr-info">
                  <strong>${esc(nm)}</strong>
                  <span>${esc([life, item.placeText + fallbackNote].filter(Boolean).join(' · '))}</span>
                </div>
              </button>
              ${isBurial
                ? `<a class="lmr-desc-btn" href="${fagUrl}" target="_blank" rel="noopener noreferrer" title="Search Find A Grave memorial for ${esc(nm)}" style="text-decoration:none;display:inline-flex;align-items:center;justify-content:center">🪦</a>`
                : `<button type="button" class="lmr-desc-btn" data-edit-city-pid="${esc(p.id)}" title="Update current city for ${esc(nm)}">🏡</button>`}
              <button type="button" class="lmr-desc-btn" data-desc-pid="${esc(p.id)}" title="Map descendants of ${esc(nm)}">🌿</button>
            </div>`;
          }).join('')}
          ${filtered.length > 60 ? `<div class="lmr-more">Showing 60 of ${filtered.length} — type above to narrow.</div>` : ''}
        </div>
      `;
      opts.hydratePrivateMedia?.(rosterEl);

      rosterEl.querySelector('#lmr-close')?.addEventListener('click', () => rosterEl.classList.add('hidden'));
      const inp = rosterEl.querySelector('#lmr-search');
      if (inp) {
        inp.addEventListener('input', (e) => {
          filterQuery = e.target.value;
          drawRoster();
          const nextInp = rosterEl.querySelector('#lmr-search');
          if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(filterQuery.length, filterQuery.length); }
        });
      }
      rosterEl.querySelectorAll('[data-roster-pid]').forEach(btn => {
        btn.addEventListener('click', () => opts.onSelectPerson?.(btn.dataset.rosterPid));
      });
      rosterEl.querySelectorAll('[data-edit-city-pid]').forEach(btn => {
        btn.addEventListener('click', () => {
          rosterEl.classList.add('hidden');
          opts.onEditResidence?.(btn.dataset.editCityPid);
        });
      });
      rosterEl.querySelectorAll('[data-desc-pid]').forEach(btn => {
        btn.addEventListener('click', () => {
          rosterEl.classList.add('hidden');
          opts.onFiltersChange?.({ scope: 'descendants', scopePersonId: btn.dataset.descPid });
        });
      });
    };

    rosterEl.classList.remove('hidden');
    drawRoster();
    map.easeTo({ center: [bucket.lng, bucket.lat], zoom: Math.max(map.getZoom(), bucket.level === 'country' ? 3.5 : bucket.level === 'region' ? 5.2 : 6.8), duration: 650 });
  }

  // Place markers according to `filters.groupBy`
  if (filters.groupBy === 'people') {
    const clusterMap = new Map();
    const ordered = [...realPts].sort((a, b) => {
      const rank = (x) => (x.person.id === selectedId ? 4 : x.person.id === atlasData.rootId ? 3 : x.person.photoDataUrl ? 2 : x.hops <= 2 ? 1 : 0);
      return rank(b) - rank(a);
    }).slice(0, 250).reverse();

    for (const item of ordered) {
      const p = item.person;
      const key = `${item.geo.lat.toFixed(2)},${item.geo.lng.toFixed(2)}`;
      const idx = clusterMap.get(key) || 0;
      clusterMap.set(key, idx + 1);

      const angle = idx * 2.39996;
      const rad = idx === 0 ? 0 : Math.min(0.32, 0.045 + Math.sqrt(idx) * 0.045);
      const lng = item.geo.lng + Math.cos(angle) * rad * 1.25;
      const lat = Math.max(-82, Math.min(82, item.geo.lat + Math.sin(angle) * rad));

      const isRoot = p.id === atlasData.rootId;
      const isSel = p.id === selectedId;
      const shownName = displayName(p, opts.maskLiving, { usePreferredNames: opts.usePreferredNames !== false });
      const life = formatLifespan(p, opts.maskLiving);
      const dimmed = Boolean(opts.timeMachineSnap && item.tmInfo && item.tmInfo.status !== 'alive');

      const el = document.createElement('button');
      el.type = 'button';
      el.className = `live-map-pin ${isRoot ? 'is-root' : ''} ${isSel ? 'is-selected' : ''} ${p.sex === 'F' ? 'is-f' : p.sex === 'M' ? 'is-m' : ''} ${dimmed ? 'is-dimmed' : ''}`;
      el.dataset.personId = p.id;
      el.title = `${shownName}${life ? ` (${life})` : ''} — ${item.placeText}`;
      el.setAttribute('aria-label', `${shownName} — ${item.placeText}`);

      const safePhoto = !opts.maskLiving ? safeImageUrl(p.photoDataUrl) : '';
      const avatarHtml = safePhoto
        ? `<img ${mapImgSrcAttrs(safePhoto)} alt="" />`
        : `<span>${esc(getInitials(p, opts.usePreferredNames !== false))}</span>`;
      el.innerHTML = `${avatarHtml}<em class="live-map-pin-label">${esc(shownName)}</em>`;
      opts.hydratePrivateMedia?.(el);

      el.addEventListener('click', (e) => { e.stopPropagation(); opts.onSelectPerson?.(p.id); });
      el.addEventListener('dblclick', (e) => { e.stopPropagation(); opts.onFocusPerson?.(p.id); });

      const mk = new gl.Marker({ element: el, anchor: 'center' }).setLngLat([lng, lat]).addTo(map);
      markers.set(p.id, { marker: mk, el, lng, lat });
    }
  } else if (filters.groupBy === 'heatmap') {
    // Subtle clickable hotspot labels for top 16 hubs over the GPU heatmap
    for (const bucket of realBuckets.slice(0, 16)) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'live-map-heat-chip';
      el.textContent = `${bucket.label.split(',')[0]} · ${bucket.count}`;
      el.title = `${bucket.label} — ${bucket.count} people (click to view roster)`;
      el.addEventListener('click', (e) => { e.stopPropagation(); openBucketRoster(bucket); });
      const mk = new gl.Marker({ element: el, anchor: 'center' }).setLngLat([bucket.lng, bucket.lat]).addTo(map);
      clusterMarkers.push(mk);
    }
  } else {
    // Grouped Hierarchical Badges ('cities' | 'regions' | 'countries')
    const orderedBuckets = [...realBuckets].sort((a, b) => a.count - b.count);
    for (const bucket of orderedBuckets) {
      if (bucket.count === 1 && bucket.representative) {
        const item = bucket.representative;
        const p = item.person;
        const isRoot = p.id === atlasData.rootId;
        const isSel = p.id === selectedId;
        const shownName = displayName(p, opts.maskLiving, { usePreferredNames: opts.usePreferredNames !== false });
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `live-map-pin ${isRoot ? 'is-root' : ''} ${isSel ? 'is-selected' : ''} ${p.sex === 'F' ? 'is-f' : p.sex === 'M' ? 'is-m' : ''}`;
        el.dataset.personId = p.id;
        el.title = `${shownName} — ${bucket.label}`;
        el.setAttribute('aria-label', `${shownName} — ${bucket.label}`);
        const safePhoto = !opts.maskLiving ? safeImageUrl(p.photoDataUrl) : '';
        const avatarHtml = safePhoto
          ? `<img ${mapImgSrcAttrs(safePhoto)} alt="" />`
          : `<span>${esc(getInitials(p, opts.usePreferredNames !== false))}</span>`;
        el.innerHTML = `${avatarHtml}<em class="live-map-pin-label">${esc(shownName)} · ${esc(bucket.label.split(',')[0])}</em>`;
        opts.hydratePrivateMedia?.(el);
        el.addEventListener('click', (e) => { e.stopPropagation(); opts.onSelectPerson?.(p.id); });
        el.addEventListener('dblclick', (e) => { e.stopPropagation(); opts.onFocusPerson?.(p.id); });
        const mk = new gl.Marker({ element: el, anchor: 'center' }).setLngLat([bucket.lng, bucket.lat]).addTo(map);
        markers.set(p.id, { marker: mk, el, lng: bucket.lng, lat: bucket.lat });
      } else {
        const size = Math.round(Math.min(58, 34 + Math.log2(1 + bucket.count) * 4.8));
        const shortName = bucket.label.split(',')[0];
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `live-map-cluster ${bucket.hasSelected ? 'is-selected' : ''} ${bucket.hasRoot ? 'is-root' : ''} ${bucket.level === 'country' ? 'is-country' : bucket.level === 'region' ? 'is-region' : ''}`;
        el.style.width = `${size}px`;
        el.style.height = `${size}px`;
        el.title = `${bucket.label} — ${bucket.count} people (click to view list)`;
        el.setAttribute('aria-label', `${bucket.label}: ${bucket.count} people`);
        el.innerHTML = `<strong>${bucket.count}</strong><em class="live-map-cluster-label">${esc(shortName)}</em>`;
        el.addEventListener('click', (e) => { e.stopPropagation(); openBucketRoster(bucket); });
        const mk = new gl.Marker({ element: el, anchor: 'center' }).setLngLat([bucket.lng, bucket.lat]).addTo(map);
        clusterMarkers.push(mk);
      }
    }
  }

  // Wire Searchable Anchor Person Combobox inside Filters Popover
  const anchorSel = containerEl.querySelector('#lmf-anchor-select');
  if (anchorSel && treePeople.length > 0) {
    const chosenId = filters.scopePersonId || atlasData.rootId || treePeople[0].id;
    const chosenPerson = opts.tree?.individuals?.get(chosenId) || treePeople[0];
    anchorSel.innerHTML = chosenPerson
      ? `<option value="${esc(chosenPerson.id)}" selected>${esc(displayName(chosenPerson, opts.maskLiving, { usePreferredNames: opts.usePreferredNames !== false }))}</option>`
      : '';
    enhancePersonSelect(anchorSel, treePeople, {
      maskLiving: opts.maskLiving,
      usePreferredNames: opts.usePreferredNames !== false,
      placeholder: 'Type any relative’s full name…',
      onSelect: (pid) => {
        if (pid) opts.onFiltersChange?.({ scopePersonId: pid });
      },
    });
  }

  // Wire toolbar & filter popover interactions
  const syncToolbarUI = () => {
    containerEl.querySelectorAll('[data-bm]').forEach(b => b.classList.toggle('active', b.dataset.bm === basemap));
    containerEl.querySelector('[data-action="globe"]')?.classList.toggle('active', useGlobe);
  };

  const setFiltersOpen = (open) => {
    filtersPanel?.classList.toggle('hidden', !open);
    filtersBtn?.setAttribute('aria-expanded', String(open));
    if (open) rosterEl?.classList.add('hidden');
    opts.onFiltersOpenChange?.(Boolean(open));
  };

  if (opts.initialFiltersOpen) {
    filtersPanel?.classList.remove('hidden');
    filtersBtn?.setAttribute('aria-expanded', 'true');
  }

  filtersBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    setFiltersOpen(filtersPanel?.classList.contains('hidden'));
  });
  containerEl.querySelector('#lmf-close')?.addEventListener('click', () => setFiltersOpen(false));

  // Quick location toggle on toolbar
  containerEl.querySelectorAll('[data-loc]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.loc;
      if (next !== filters.locationMode) opts.onFiltersChange?.({ locationMode: next });
    });
  });

  // Popover filter buttons
  containerEl.querySelectorAll('[data-f-loc]').forEach(btn => {
    btn.addEventListener('click', () => opts.onFiltersChange?.({ locationMode: btn.dataset.fLoc }));
  });
  containerEl.querySelectorAll('[data-f-group]').forEach(btn => {
    btn.addEventListener('click', () => opts.onFiltersChange?.({ groupBy: btn.dataset.fGroup }));
  });
  containerEl.querySelectorAll('[data-f-scope]').forEach(btn => {
    btn.addEventListener('click', () => opts.onFiltersChange?.({ scope: btn.dataset.fScope }));
  });
  containerEl.querySelectorAll('[data-f-era]').forEach(btn => {
    btn.addEventListener('click', () => opts.onFiltersChange?.({ era: btn.dataset.fEra }));
  });
  containerEl.querySelector('#lmf-flows-toggle')?.addEventListener('change', (e) => {
    opts.onFiltersChange?.({ showFlows: Boolean(e.target.checked) });
  });
  containerEl.querySelector('#lmf-reset')?.addEventListener('click', () => {
    opts.onFiltersChange?.({
      locationMode: 'birth',
      scope: 'all',
      scopePersonId: null,
      groupBy: 'cities',
      era: 'all',
      showFlows: true,
    });
  });

  containerEl.querySelectorAll('[data-bm]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.bm;
      if (next === basemap) return;
      basemap = next;
      syncToolbarUI();
      map.setStyle(buildMapLibreStyle(basemap, isDark, useGlobe), { diff: false });
      opts.onBasemapChange?.(basemap);
    });
  });

  containerEl.querySelector('[data-action="globe"]')?.addEventListener('click', () => {
    useGlobe = !useGlobe;
    syncToolbarUI();
    applyGlobeProjection(map, useGlobe, isDark, basemap);
    map.easeTo({ pitch: useGlobe ? 28 : 0, duration: 550 });
    opts.onGlobeChange?.(useGlobe);
  });

  containerEl.querySelector('[data-action="zoom-in"]')?.addEventListener('click', () => map.zoomIn({ duration: 280 }));
  containerEl.querySelector('[data-action="zoom-out"]')?.addEventListener('click', () => map.zoomOut({ duration: 280 }));
  containerEl.querySelector('[data-action="fit"]')?.addEventListener('click', () => fitBoundsToAll(true));

  map.on('click', () => {
    setFiltersOpen(false);
    rosterEl?.classList.add('hidden');
  });

  return {
    getBasemap: () => basemap,
    setSelected(pid) {
      selectedId = pid;
      for (const [id, info] of markers.entries()) {
        info.el.classList.toggle('is-selected', id === pid);
      }
      const target = pid ? markers.get(pid) : null;
      if (target) {
        map.flyTo({
          center: [target.lng, target.lat],
          zoom: Math.max(map.getZoom(), 5.5),
          pitch: useGlobe ? 34 : 18,
          duration: 850,
        });
      }
    },
    updateTheme(nextDark) {
      if (Boolean(nextDark) === isDark) return;
      isDark = Boolean(nextDark);
      if (basemap === 'atlas') map.setStyle(buildMapLibreStyle(basemap, isDark, useGlobe), { diff: false });
    },
    zoomIn: () => map.zoomIn({ duration: 280 }),
    zoomOut: () => map.zoomOut({ duration: 280 }),
    fitAll: () => fitBoundsToAll(true),
    resize: () => { try { map.resize(); } catch {} },
    getSnapshotState() {
      try {
        const c = map.getCenter();
        return {
          basemap,
          useGlobe,
          zoom: map.getZoom(),
          center: c ? [c.lng, c.lat] : null,
          pitch: map.getPitch(),
        };
      } catch {
        return { basemap, useGlobe };
      }
    },
    captureCanvasDataUrl() {
      try {
        const canvas = map.getCanvas();
        return canvas ? canvas.toDataURL('image/png') : null;
      } catch {
        return null;
      }
    },
    destroy() {
      try {
        cleanupResilience?.();
        for (const info of markers.values()) info.marker.remove();
        for (const cm of clusterMarkers) cm.remove();
        markers.clear();
        clusterMarkers.length = 0;
        map.remove();
      } catch {}
    },
  };
}

/**
 * Smoothly interpolates `{ lng, lat, bearing }` at progress `t ∈ [0, 1]` along a geodesic coordinate polyline,
 * handling ±180° antimeridian wrap cleanly.
 */
export function interpolateArcPoint(coords = [], t = 0) {
  if (!Array.isArray(coords) || coords.length === 0) return { lng: 0, lat: 0, bearing: 0 };
  if (coords.length === 1) return { lng: coords[0][0], lat: coords[0][1], bearing: 0 };
  const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));

  const cum = [0];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lng1, lat1] = coords[i - 1];
    const [lng2, lat2] = coords[i];
    let dLng = lng2 - lng1;
    if (dLng > 180) dLng -= 360;
    else if (dLng < -180) dLng += 360;
    const dLat = lat2 - lat1;
    const cosLat = Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180);
    const segLen = Math.hypot(dLng * cosLat, dLat);
    total += segLen;
    cum.push(total);
  }

  if (total <= 1e-9) {
    return { lng: coords[coords.length - 1][0], lat: coords[coords.length - 1][1], bearing: 0 };
  }

  const target = clamped * total;
  let segIdx = 0;
  while (segIdx < cum.length - 2 && cum[segIdx + 1] < target) segIdx++;

  const segStart = cum[segIdx];
  const segSpan = Math.max(1e-9, cum[segIdx + 1] - segStart);
  const localT = Math.max(0, Math.min(1, (target - segStart) / segSpan));

  const [lng1, lat1] = coords[segIdx];
  const [lng2, lat2] = coords[segIdx + 1];
  let dLng = lng2 - lng1;
  if (dLng > 180) dLng -= 360;
  else if (dLng < -180) dLng += 360;

  let lng = lng1 + dLng * localT;
  if (lng > 180) lng -= 360;
  else if (lng < -180) lng += 360;
  const lat = lat1 + (lat2 - lat1) * localT;
  const bearing = (Math.abs(dLng) > 1e-7 || Math.abs(lat2 - lat1) > 1e-7)
    ? computeBearing(lat1, lng1, lat2, lng2)
    : 0;

  return { lng, lat, bearing, segIdx, localT };
}

/**
 * Slices a geodesic coordinate array `[0..t]` so active travel trails and convergence flights
 * draw progressively right behind the moving vehicle.
 */
export function sliceArcCoords(coords = [], t = 1) {
  if (!Array.isArray(coords) || coords.length < 2) return coords || [];
  const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 1));
  if (clamped <= 0) return [coords[0], coords[0]];
  if (clamped >= 1) return coords;
  const pt = interpolateArcPoint(coords, clamped);
  const sliced = coords.slice(0, (pt.segIdx ?? 0) + 1);
  sliced.push([pt.lng, pt.lat]);
  return sliced.length >= 2 ? sliced : [coords[0], [pt.lng, pt.lat]];
}

export function normalizePhotosPerStop(val, fallback = 'all') {
  if (val === 'all' || val === Infinity) return 'all';
  if (val !== undefined && val !== null && val !== '') {
    const n = Number(val);
    if (Number.isFinite(n) && n >= 1) return Math.max(1, Math.min(24, Math.round(n)));
  }
  return fallback;
}

export function normalizePhotoPauseMs(val, fallback = 1000) {
  if (val !== undefined && val !== null && val !== '') {
    const n = Number(val);
    if (Number.isFinite(n) && n >= 0) return Math.max(0, Math.min(10000, Math.round(n)));
  }
  return fallback;
}

function photoStableKey(ph) {
  if (!ph || typeof ph !== 'object') return '';
  return String(ph.id || ph.path || ph.photoUrl || ph.previewUrl || '').trim();
}

function stableHashInt(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildTreePhotoContext(tree, currentUserPersonId = null, rootId = null) {
  const individuals = tree?.individuals;
  const inTreeIds = new Set();
  const tokenToIds = new Map();
  if (individuals && typeof individuals.entries === 'function') {
    for (const [id, p] of individuals.entries()) {
      inTreeIds.add(id);
      const rawTokens = new Set();
      if (p?.preferredName) {
        const pref = String(p.preferredName).trim();
        rawTokens.add(pref);
        const prefFirst = pref.split(/\s+/)[0] || '';
        if (prefFirst) rawTokens.add(prefFirst);
      }
      if (Array.isArray(p?.nicknames)) {
        for (const n of p.nicknames) if (n) rawTokens.add(String(n).trim());
      }
      const firstGiven = String(p?.given || p?.name || '').trim().split(/\s+/)[0] || '';
      if (firstGiven) rawTokens.add(firstGiven);
      const fullName = String(p?.name || '').trim();
      if (fullName) rawTokens.add(fullName);

      for (const tok of rawTokens) {
        const clean = tok.toLowerCase().replace(/^["'“”]+|["'“”]+$/g, '').trim();
        if (clean.length < 3) continue;
        if (!tokenToIds.has(clean)) tokenToIds.set(clean, new Set());
        tokenToIds.get(clean).add(id);
      }
    }
  }

  const immediateFamilyIds = new Set();
  const collectImmediate = (anchorId) => {
    if (!anchorId || !individuals?.get) return;
    const p = individuals.get(anchorId);
    if (!p) return;
    immediateFamilyIds.add(anchorId);
    const fams = tree?.families;
    if (!fams?.get) return;
    for (const fid of [...(p.famc || []), ...(p.fams || [])]) {
      const f = fams.get(fid);
      if (!f) continue;
      if (f.husb) immediateFamilyIds.add(f.husb);
      if (f.wife) immediateFamilyIds.add(f.wife);
      for (const cid of f.children || []) immediateFamilyIds.add(cid);
    }
  };
  collectImmediate(currentUserPersonId);
  collectImmediate(rootId);

  return {
    hasTree: inTreeIds.size > 0,
    inTreeIds,
    tokenToIds,
    immediateFamilyIds,
    currentUserPersonId: (currentUserPersonId && inTreeIds.has(currentUserPersonId)) ? currentUserPersonId : null,
    rootId: (rootId && inTreeIds.has(rootId)) ? rootId : null,
  };
}

function analyzeTripPhotoSubjects(ph, ctx) {
  const matchedInTree = new Set();
  let explicitOutOfTreeCount = 0;

  const explicitPeople = Array.isArray(ph?.people) ? ph.people : [];
  for (const pid of explicitPeople) {
    const cleanId = String(pid || '').trim();
    if (!cleanId) continue;
    if (!ctx.hasTree || ctx.inTreeIds.has(cleanId)) {
      matchedInTree.add(cleanId);
    } else {
      explicitOutOfTreeCount++;
    }
  }

  if (ctx.hasTree && matchedInTree.size === 0) {
    const text = `${ph?.caption || ''} ${ph?.title || ''}`.toLowerCase();
    if (text.trim()) {
      for (const [tok, ids] of ctx.tokenToIds.entries()) {
        if (ids.size > 2) continue; // skip highly ambiguous common first names
        const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(text)) {
          for (const id of ids) matchedInTree.add(id);
        }
      }
    }
  }

  return {
    matchedInTree: Array.from(matchedInTree),
    explicitOutOfTreeCount,
  };
}

/**
 * Ranks & mixes photos for a single stop (and across consecutive stops in a trip) so:
 * 1) Photos featuring the signed-in / current user, immediate family, and active family tree come first.
 * 2) Photos tagged solely with people outside the active family tree are demoted.
 * 3) Consecutive stops avoid repeating the same photo or showing the exact same person(s) back-to-back.
 * 4) Changing `mixSeed` smoothly rotates variety among strong candidates on replay or 1-tap Mix.
 */
export function rankAndMixStopPhotos(validPhotos, {
  ctx,
  stopIdx = 0,
  mixSeed = 0,
  keystoneKey = '',
  usedPhotoKeys = new Set(),
  personAppearances = new Map(),
  prevStopLeadKey = '',
} = {}) {
  if (!Array.isArray(validPhotos) || validPhotos.length <= 1) {
    const only = validPhotos?.[0] || null;
    if (!only) return { ordered: [], leadIds: [] };
    const info = ctx ? analyzeTripPhotoSubjects(only, ctx) : { matchedInTree: [] };
    return { ordered: [only], leadIds: info.matchedInTree };
  }

  const scored = validPhotos.map((ph, origIdx) => {
    const key = photoStableKey(ph);
    const info = ctx ? analyzeTripPhotoSubjects(ph, ctx) : { matchedInTree: [], explicitOutOfTreeCount: 0 };
    const ids = info.matchedInTree;
    let score = 0;

    if (ctx?.hasTree) {
      if (ctx.currentUserPersonId && ids.includes(ctx.currentUserPersonId)) score += 76;
      if (ctx.rootId && ctx.rootId !== ctx.currentUserPersonId && ids.includes(ctx.rootId)) score += 24;

      let immBonus = 0;
      for (const id of ids) {
        if (id !== ctx.currentUserPersonId && ctx.immediateFamilyIds.has(id)) immBonus += 16;
      }
      score += Math.min(32, immBonus);
      score += Math.min(42, ids.length * 14);

      if (info.explicitOutOfTreeCount > 0 && ids.length === 0) {
        score -= 42;
      }
    }

    // Never duplicate a photo already shown on an earlier stop or as the journey keystone when fresh active-tree alternatives exist
    if (key && usedPhotoKeys.has(key)) score -= 145;
    if (key && keystoneKey && key === keystoneKey) score -= 125;

    // Cross-stop variety: penalize repeating the exact same featured person(s) across consecutive stops
    const leadSig = ids.slice().sort().join(',');
    if (leadSig && prevStopLeadKey && leadSig === prevStopLeadKey) {
      score -= 22;
    }
    if (ids.length > 0) {
      let repeatSum = 0;
      for (const id of ids) repeatSum += (personAppearances.get(id) || 0);
      const avgRepeats = repeatSum / ids.length;
      score -= Math.round(avgRepeats * 18);
    }

    // Deterministic seeded mix jitter (when mixSeed > 0, rotates strong relevant choices cleanly)
    const jitterSpan = mixSeed > 0 ? 28 : 4;
    const seedBonus = (stableHashInt(`${mixSeed}:${stopIdx}:${key || origIdx}`) % (jitterSpan + 1));
    score += seedBonus;

    return { ph, origIdx, score, ids, leadSig };
  });

  scored.sort((a, b) => (b.score - a.score) || (a.origIdx - b.origIdx));
  return {
    ordered: scored.map(x => x.ph),
    leadIds: scored[0]?.ids || [],
    leadSig: scored[0]?.leadSig || '',
  };
}

/**
 * Computes Stop Photo cards and En-Route ("Along the Way") Photo cards for both 3D MapLibre and SVG maps
 * according to `photoDensity` (`'all'` | `'stops'` | `'active'` | `'off'`), `photosPerStop` (`1` | `2` | `3` | `'all'`),
 * and optional active-user / family-tree relevance + variety mixing (`tree`, `currentUserPersonId`, `rootId`, `mixSeed`).
 */
export function planTripMapPhotos(trip, {
  photoDensity = 'all',
  photosPerStop,
  activeIdx = 0,
  passingLegToIdx = -1,
  passingProgress = -1,
  tree = null,
  currentUserPersonId = null,
  rootId = null,
  mixSeed = 0,
} = {}) {
  const stops = Array.isArray(trip?.stops) ? trip.stops : [];
  const density = ['all', 'stops', 'active', 'off'].includes(photoDensity) ? photoDensity : 'all';
  const normalizedCap = normalizePhotosPerStop(photosPerStop ?? trip?.playbackOptions?.photosPerStop, 'all');
  const perStopCap = normalizedCap === 'all' ? Infinity : normalizedCap;
  const stopPhotos = [];
  const wayPhotos = [];

  const ctx = buildTreePhotoContext(tree, currentUserPersonId, rootId);
  const keystoneKey = trip?.keystonePhoto ? photoStableKey(trip.keystonePhoto) : '';
  const usedPhotoKeys = new Set();
  const personAppearances = new Map();
  let prevStopLeadKey = '';

  stops.forEach((st, idx) => {
    const rawValidPhotos = (Array.isArray(st?.photos) ? st.photos : []).filter(ph => {
      const url = safeImageUrl(ph?.previewUrl || ph?.photoUrl || ph?.path || '');
      return Boolean(url);
    });

    const ranked = (ctx.hasTree || mixSeed > 0 || usedPhotoKeys.size > 0 || keystoneKey)
      ? rankAndMixStopPhotos(rawValidPhotos, {
          ctx,
          stopIdx: idx,
          mixSeed,
          keystoneKey,
          usedPhotoKeys,
          personAppearances,
          prevStopLeadKey,
        })
      : { ordered: rawValidPhotos, leadIds: [], leadSig: '' };
    const validPhotos = ranked.ordered;

    const explicitWay = [];
    const anchored = [];
    for (const ph of validPhotos) {
      const hasCustomCoord = idx > 0
        && typeof ph.lat === 'number' && typeof ph.lng === 'number'
        && typeof st.lat === 'number' && typeof st.lng === 'number'
        && (Math.abs(ph.lat - st.lat) > 0.025 || Math.abs(ph.lng - st.lng) > 0.025);
      if (idx > 0 && (ph.alongWay === true || typeof ph.routeProgress === 'number' || hasCustomCoord)) {
        explicitWay.push(ph);
      } else {
        anchored.push(ph);
      }
    }

    const primary = anchored[0] || explicitWay[0] || null;
    if (primary) {
      const pk = photoStableKey(primary);
      if (pk) usedPhotoKeys.add(pk);
      const pInfo = ctx.hasTree ? analyzeTripPhotoSubjects(primary, ctx) : { matchedInTree: [] };
      for (const pid of pInfo.matchedInTree) {
        personAppearances.set(pid, (personAppearances.get(pid) || 0) + 1);
      }
      prevStopLeadKey = pInfo.matchedInTree.slice().sort().join(',');
    }

    const remainingSlots = Number.isFinite(perStopCap)
      ? Math.max(0, perStopCap - (primary ? 1 : 0))
      : Infinity;

    let legCandidates = [];
    if (idx > 0 && remainingSlots > 0) {
      let rawLeg = explicitWay.filter(ph => ph !== primary);
      // When stops have 2+ photos and none were manually tagged alongWay, automatically place up to 2 extra
      // photos along the incoming route leg so 'All (Stops + Route)' showcases photos along the journey!
      if (rawLeg.length === 0 && anchored.length >= 2) {
        rawLeg = anchored.slice(1, 3).filter(ph => ph.alongWay !== false);
      }
      legCandidates = Number.isFinite(remainingSlots) ? rawLeg.slice(0, remainingSlots) : rawLeg;
    }

    // In 'stops' density (where route postcards are hidden on the map), keep all remaining per-stop slots anchored at the stop
    const routeConsumesSlots = density !== 'stops' ? legCandidates.length : 0;
    const extraStopSlots = Number.isFinite(remainingSlots)
      ? Math.max(0, remainingSlots - routeConsumesSlots)
      : Infinity;
    const extraAnchored = (density === 'stops'
      ? validPhotos.filter(ph => ph !== primary)
      : anchored.filter(ph => ph !== primary && !legCandidates.includes(ph)));
    const showcasedPhotos = primary
      ? [primary, ...(Number.isFinite(extraStopSlots) ? extraAnchored.slice(0, extraStopSlots) : extraAnchored)]
      : [];

    for (const ph of [...showcasedPhotos, ...legCandidates]) {
      const k = photoStableKey(ph);
      if (k) usedPhotoKeys.add(k);
    }

    const visibleOnMap = density === 'off'
      ? false
      : density === 'active'
        ? Boolean(primary && idx === activeIdx)
        : Boolean(primary);

    stopPhotos.push({
      stopIdx: idx,
      primary,
      orderedPhotos: validPhotos,
      showcasedPhotos,
      shownCount: showcasedPhotos.length + (density !== 'stops' ? legCandidates.length : 0),
      totalCount: validPhotos.length,
      visibleOnMap,
    });

    if (idx > 0 && legCandidates.length > 0) {
      const prev = stops[idx - 1];
      const hasGeo = typeof prev?.lat === 'number' && typeof prev?.lng === 'number'
        && typeof st?.lat === 'number' && typeof st?.lng === 'number';
      const legArc = hasGeo ? computeGeodesicArc(prev.lat, prev.lng, st.lat, st.lng, 40) : null;

      legCandidates.forEach((ph, wIdx) => {
        const defaultProg = legCandidates.length === 1
          ? 0.5
          : (wIdx + 1) / (legCandidates.length + 1);
        const prog = typeof ph.routeProgress === 'number'
          ? Math.max(0.12, Math.min(0.88, ph.routeProgress))
          : defaultProg;

        let lng = typeof ph.lng === 'number' ? ph.lng : null;
        let lat = typeof ph.lat === 'number' ? ph.lat : null;
        if ((lng === null || lat === null) && legArc) {
          const pt = interpolateArcPoint(legArc, prog);
          lng = pt.lng;
          lat = pt.lat;
        }

        const px = typeof prev?.x === 'number' && typeof st?.x === 'number'
          ? prev.x + (st.x - prev.x) * prog
          : (st?.x ?? 50);
        const py = typeof prev?.y === 'number' && typeof st?.y === 'number'
          ? prev.y + (st.y - prev.y) * prog - 4
          : (st?.y ?? 50);

        const isPassing = passingLegToIdx === idx
          && passingProgress >= 0
          && Math.abs(passingProgress - prog) <= 0.17;
        const wayVisible = density === 'off'
          ? false
          : density === 'all'
            ? true
            : isPassing;

        wayPhotos.push({
          id: ph.id || `way_${idx}_${wIdx}`,
          stopIdx: idx,
          photo: ph,
          routeProgress: prog,
          lng,
          lat,
          x: px,
          y: py,
          isPassing,
          visibleOnMap: wayVisible,
        });
      });
    }
  });

  return { stopPhotos, wayPhotos, perStopCap: normalizedCap };
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function cruiseZoomForMiles(miles) {
  if (!miles || miles <= 0) return 7.6;
  if (miles < 35) return 9.3;
  if (miles < 110) return 7.8;
  if (miles < 280) return 6.6;
  if (miles < 750) return 5.3;
  if (miles < 2000) return 4.1;
  return 3.1;
}

/**
 * 2) Smooth Vehicle-Tracking, Multi-Home Convergence & Photo-Postcard 3D Engine for Animated Trip Replay
 */
export function mountTripFlyoverMapLibre(containerEl, trip, opts = {}) {
  const gl = typeof window !== 'undefined' ? window.maplibregl : null;
  const stops = (trip?.stops || []).filter(s => typeof s.lat === 'number' && typeof s.lng === 'number');
  if (!gl || !containerEl || trip?.mapTheme === 'middle-earth' || stops.length === 0) return null;

  const isCompactViewport = () => typeof window !== 'undefined' && (
    window.innerWidth <= 768
    || window.innerHeight <= 500
    || Boolean(window.matchMedia?.('(pointer: coarse)')?.matches)
  );
  const initialCompact = isCompactViewport();

  let basemap = opts.basemap || 'atlas';
  const isDark = Boolean(opts.isDark);
  let useGlobe = opts.useGlobe !== undefined ? Boolean(opts.useGlobe) : !initialCompact;
  let cameraMode = opts.cameraMode || (opts.cinematicFly === false ? 'steady' : 'follow'); // 'follow' | 'steady' | 'fly'
  let photoDensity = opts.photoDensity || 'all'; // 'all' | 'stops' | 'active' | 'off'
  let photosPerStop = normalizePhotosPerStop(opts.photosPerStop ?? trip?.playbackOptions?.photosPerStop, 3);
  let photoPauseMs = normalizePhotoPauseMs(opts.photoPauseMs ?? trip?.playbackOptions?.photoPauseMs, 1000);
  let showConvergence = opts.showConvergence !== false;
  let activeIdx = Math.max(0, Math.min(stops.length - 1, opts.activeIdx || 0));
  const photoTree = opts.tree || null;
  const currentUserPersonId = opts.currentUserPersonId || null;
  const photoRootId = opts.rootId || null;
  let mixSeed = Number(opts.mixSeed) || 0;
  const photoPlanOpts = (extra = {}) => ({
    photoDensity,
    photosPerStop,
    activeIdx,
    tree: photoTree,
    currentUserPersonId,
    rootId: photoRootId,
    mixSeed,
    ...extra,
  });
  let freeTouchPan = false;

  let animFrameId = 0;
  let animCancelToken = 0;
  let activeLegState = null; // { fromIdx, toIdx, progress }
  let activeConvProgress = -1; // 0..1 while converging

  containerEl.innerHTML = `
    <div class="trip-gl-stage">
      <div class="trip-gl-canvas"></div>
      <div class="trip-gl-toolbar">
        <div class="live-map-seg">
          <button type="button" class="live-map-btn ${basemap === 'atlas' ? 'active' : ''}" data-bm="atlas">Atlas</button>
          <button type="button" class="live-map-btn ${basemap === 'satellite' ? 'active' : ''}" data-bm="satellite"><span class="trip-bm-full">Satellite</span><span class="trip-bm-short">Sat</span></button>
          <button type="button" class="live-map-btn ${basemap === 'terrain' ? 'active' : ''}" data-bm="terrain"><span class="trip-bm-full">Terrain</span><span class="trip-bm-short">Topo</span></button>
        </div>
        <div class="live-map-seg hide-sm-trip">
          <button type="button" class="live-map-btn" data-action="zoom-out" title="Zoom out" aria-label="Zoom out">−</button>
          <button type="button" class="live-map-btn" data-action="zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
        </div>
        <button type="button" class="live-map-btn live-map-pill ${useGlobe ? 'active' : ''}" data-action="globe" title="Toggle 3D Globe">🌐 3D</button>
        <button type="button" class="live-map-btn live-map-pill" data-action="fit" title="Overview entire route">⟲ All</button>
        <button type="button" class="live-map-btn live-map-pill show-sm-trip" data-action="pan-mode" title="Allow single-finger map panning instead of page scrolling" aria-pressed="false">🖐️ Pan</button>
      </div>
      <div class="trip-gl-badge" id="trip-gl-badge"></div>
    </div>
  `;

  const mapDiv = containerEl.querySelector('.trip-gl-canvas');
  const badgeEl = containerEl.querySelector('#trip-gl-badge');
  const firstStop = stops[activeIdx] || stops[0];

  let map;
  try {
    map = new gl.Map({
      container: mapDiv,
      style: buildMapLibreStyle(basemap, isDark, useGlobe),
      center: [firstStop.lng, firstStop.lat],
      zoom: 5.5,
      minZoom: 0.85,
      pitch: useGlobe && cameraMode !== 'steady' ? (initialCompact ? 24 : 34) : 0,
      maxPitch: 55,
      maxTileCacheSize: 96,
      fadeDuration: 150,
      renderWorldCopies: true,
      scrollZoom: true,
      dragPan: true,
      touchZoomRotate: true,
      doubleClickZoom: true,
      cooperativeGestures: initialCompact,
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
    });
    if (typeof gl.AttributionControl === 'function') {
      map.addControl(new gl.AttributionControl({ compact: true }), 'bottom-right');
    }
  } catch {
    containerEl.innerHTML = '';
    return null;
  }

  const collapseCompactAttribution = () => {
    try {
      const attrib = mapDiv.querySelector('.maplibregl-ctrl-attrib');
      if (!attrib) return;
      attrib.classList.add('maplibregl-compact');
      if (isCompactViewport()) {
        attrib.removeAttribute('open');
        attrib.classList.remove('maplibregl-compact-show');
      }
    } catch {}
  };
  collapseCompactAttribution();

  const syncTouchScrollBehavior = () => {
    const compact = isCompactViewport();
    const scrollSafe = compact && !freeTouchPan;
    mapDiv.classList.toggle('is-scroll-safe', scrollSafe);
    try {
      if (scrollSafe) {
        map.cooperativeGestures?.enable?.();
      } else {
        map.cooperativeGestures?.disable?.();
      }
    } catch {}
    const panBtn = containerEl.querySelector('[data-action="pan-mode"]');
    if (panBtn) {
      panBtn.classList.toggle('active', freeTouchPan);
      panBtn.setAttribute('aria-pressed', freeTouchPan ? 'true' : 'false');
      panBtn.textContent = freeTouchPan ? '🔒 Scroll' : '🖐️ Pan';
    }
  };
  syncTouchScrollBehavior();

  let stageResizeObserver = null;
  if (typeof ResizeObserver === 'function') {
    stageResizeObserver = new ResizeObserver(() => {
      try {
        map.resize();
        collapseCompactAttribution();
      } catch {}
    });
    stageResizeObserver.observe(mapDiv);
  }
  const onViewportResize = () => {
    syncTouchScrollBehavior();
    collapseCompactAttribution();
    try { map.resize(); } catch {}
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onViewportResize);
    window.addEventListener('orientationchange', onViewportResize);
  }

  const cleanupResilience = attachMapResilience(map, mapDiv, {
    onRestore: () => {
      map.setStyle(buildMapLibreStyle(basemap, isDark, useGlobe), { diff: false });
    },
  });

  // Precompute dense geodesic arcs for every stop leg & every home convergence flight
  const legArcs = [];
  for (let i = 0; i < stops.length - 1; i++) {
    legArcs.push(computeGeodesicArc(stops[i].lat, stops[i].lng, stops[i + 1].lat, stops[i + 1].lng, 56));
  }

  const validConvHomes = (Array.isArray(trip?.convergenceHomes) ? trip.convergenceHomes : [])
    .filter(h => typeof h.lat === 'number' && typeof h.lng === 'number');
  const convArcs = stops[0]
    ? validConvHomes.map(h => {
        const dLng = (stops[0].lng - h.lng) * Math.cos(((stops[0].lat + h.lat) * 0.5 * Math.PI) / 180);
        const approxMiles = Math.hypot(dLng, stops[0].lat - h.lat) * 69;
        return {
          home: h,
          approxMiles,
          emoji: h.emoji || (approxMiles > 320 ? '✈️' : '🚗'),
          shortLabel: ((h.from || h.name || 'Home').split(',')[0] || 'Home').trim(),
          arc: computeGeodesicArc(h.lat, h.lng, stops[0].lat, stops[0].lng, 56),
        };
      })
    : [];

  const buildRouteFeatures = (uptoIdx, partialLeg = null, convProg = -1) => {
    const fullFeatures = [];
    const doneFeatures = [];
    for (let i = 0; i < legArcs.length; i++) {
      const coords = legArcs[i];
      const geometry = coordsToGeoJsonGeometry(coords);
      if (!geometry) continue;
      fullFeatures.push({ type: 'Feature', properties: { idx: i }, geometry });

      if (partialLeg && i === partialLeg.fromIdx) {
        const sliced = sliceArcCoords(coords, partialLeg.progress);
        const partGeom = coordsToGeoJsonGeometry(sliced);
        if (partGeom) doneFeatures.push({ type: 'Feature', properties: { idx: i }, geometry: partGeom });
      } else if (i < uptoIdx) {
        doneFeatures.push({ type: 'Feature', properties: { idx: i }, geometry });
      }
    }

    const convFeatures = [];
    const convActiveFeatures = [];
    if (showConvergence && convArcs.length > 0) {
      convArcs.forEach((c, idx) => {
        const geom = coordsToGeoJsonGeometry(c.arc);
        if (geom) convFeatures.push({ type: 'Feature', properties: { name: c.home.name || '' }, geometry: geom });
        if (convProg >= 0) {
          const stagger = convArcs.length > 1 ? (idx / (convArcs.length - 1)) * 0.12 : 0;
          const localP = Math.max(0, Math.min(1, (convProg - stagger) / (1 - stagger)));
          if (localP > 0.01) {
            const pGeom = coordsToGeoJsonGeometry(sliceArcCoords(c.arc, localP));
            if (pGeom) convActiveFeatures.push({ type: 'Feature', properties: { name: c.home.name || '' }, geometry: pGeom });
          }
        }
      });
    }

    return {
      full: { type: 'FeatureCollection', features: fullFeatures },
      done: { type: 'FeatureCollection', features: doneFeatures },
      conv: { type: 'FeatureCollection', features: convFeatures },
      convActive: { type: 'FeatureCollection', features: convActiveFeatures },
    };
  };

  const syncGeoSources = () => {
    if (!map.isStyleLoaded()) return;
    const data = buildRouteFeatures(
      activeLegState ? activeLegState.fromIdx : activeIdx,
      activeLegState,
      activeConvProgress
    );
    map.getSource('trip-route-full')?.setData(data.full);
    map.getSource('trip-route-done')?.setData(data.done);
    map.getSource('trip-conv-arcs')?.setData(data.conv);
    map.getSource('trip-conv-active')?.setData(data.convActive);
  };

  const applyRouteLayers = () => {
    applyGlobeProjection(map, useGlobe, isDark, basemap);
    const data = buildRouteFeatures(
      activeLegState ? activeLegState.fromIdx : activeIdx,
      activeLegState,
      activeConvProgress
    );
    const hi = basemap === 'satellite' || isDark;

    const upsert = (srcId, fc) => {
      if (!map.getSource(srcId)) map.addSource(srcId, { type: 'geojson', data: fc });
      else map.getSource(srcId).setData(fc);
    };
    upsert('trip-route-full', data.full);
    upsert('trip-route-done', data.done);
    upsert('trip-conv-arcs', data.conv);
    upsert('trip-conv-active', data.convActive);

    if (!map.getLayer('trip-conv-layer')) {
      map.addLayer({
        id: 'trip-conv-layer',
        type: 'line',
        source: 'trip-conv-arcs',
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#D4A847', 'line-width': 2.0, 'line-dasharray': [2.2, 1.6], 'line-opacity': 0.72 },
      });
    }
    if (!map.getLayer('trip-conv-active-layer')) {
      map.addLayer({
        id: 'trip-conv-active-layer',
        type: 'line',
        source: 'trip-conv-active',
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#F4CA64', 'line-width': 3.4, 'line-opacity': 0.96 },
      });
    }
    if (!map.getLayer('trip-full-layer')) {
      map.addLayer({
        id: 'trip-full-layer',
        type: 'line',
        source: 'trip-route-full',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': hi ? '#E2E8F0' : '#7C725D', 'line-width': 2.4, 'line-dasharray': [2.2, 2], 'line-opacity': 0.72 },
      });
    }
    if (!map.getLayer('trip-done-layer')) {
      map.addLayer({
        id: 'trip-done-layer',
        type: 'line',
        source: 'trip-route-done',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': hi ? '#34D399' : '#1E4237', 'line-width': 4.2, 'line-opacity': 0.96 },
      });
    }
  };

  map.on('style.load', () => {
    applyRouteLayers();
    collapseCompactAttribution();
  });

  // Stop markers (auto-upgrade to framed photo pins when stop has visible photos!)
  const stopMarkers = [];
  stops.forEach((st, idx) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.dataset.mapStopIdx = String(idx);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const plan = planTripMapPhotos(trip, photoPlanOpts());
      const sp = plan.stopPhotos[idx];
      const shownPhoto = (spotlightStopIdx === idx && spotlightPhotoOverride) ? spotlightPhotoOverride : sp?.primary;
      if (idx === activeIdx && shownPhoto && sp?.visibleOnMap) {
        opts.onOpenPhoto?.(shownPhoto, idx);
      } else {
        opts.onPickStop?.(idx);
      }
    });
    const mk = new gl.Marker({ element: el, anchor: 'center' }).setLngLat([st.lng, st.lat]).addTo(map);
    stopMarkers.push({ mk, el, stop: st, idx });
  });

  // En-route ("Along the Way") photo postcard markers
  let wayMarkers = [];
  const rebuildWayMarkers = () => {
    for (const wm of wayMarkers) wm.mk.remove();
    wayMarkers = [];
    const basePlan = planTripMapPhotos(trip, photoPlanOpts({ photoDensity: 'all' }));
    const compact = isCompactViewport();
    for (const wp of basePlan.wayPhotos) {
      if (typeof wp.lng !== 'number' || typeof wp.lat !== 'number') continue;
      const imgSrc = safeImageUrl(wp.photo.previewUrl || wp.photo.photoUrl || wp.photo.path || '');
      if (!imgSrc) continue;
      const cap = wp.photo.caption || wp.photo.title || wp.photo.dateTaken || 'Along the way';
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'trip-gl-way-photo';
      el.title = `${cap} — click to enlarge`;
      el.innerHTML = `<img ${mapImgSrcAttrs(imgSrc)} alt="${esc(cap)}" /><em>${esc(cap)}</em>`;
      opts.hydratePrivateMedia?.(el);
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        opts.onOpenPhoto?.(wp.photo, wp.stopIdx);
      });
      const markerOpts = compact
        ? { element: el, anchor: 'center' }
        : { element: el, anchor: 'bottom', offset: [0, -14] };
      const mk = new gl.Marker(markerOpts).setLngLat([wp.lng, wp.lat]).addTo(map);
      wayMarkers.push({ mk, el, wp });
    }
  };
  rebuildWayMarkers();

  // Origin home markers for multi-family convergence
  let convHomeMarkers = [];
  const rebuildConvHomeMarkers = () => {
    for (const m of convHomeMarkers) m.remove();
    convHomeMarkers = [];
    if (!showConvergence) return;
    for (const h of validConvHomes) {
      const el = document.createElement('div');
      el.className = 'trip-gl-home';
      el.title = `${h.name || 'Traveler'} — ${h.from || 'Origin'}`;
      const label = ((h.name || h.from || '').split('(')[0].split('&')[0] || '').trim();
      const city = ((h.from || '').split(',')[0] || '').trim();
      el.innerHTML = `<i></i><span>${esc(city ? `${label} · ${city}` : label)}</span>`;
      convHomeMarkers.push(new gl.Marker({ element: el, anchor: 'center' }).setLngLat([h.lng, h.lat]).addTo(map));
    }
  };
  rebuildConvHomeMarkers();

  // Live moving vehicle marker (hidden until traveling between stops)
  const vehicleEl = document.createElement('div');
  vehicleEl.className = 'trip-gl-vehicle is-hidden';
  vehicleEl.innerHTML = `<div class="trip-gl-vehicle-ring"></div><span class="trip-gl-vehicle-icon">🚗</span>`;
  const vehicleMarker = new gl.Marker({ element: vehicleEl, anchor: 'center' })
    .setLngLat([firstStop.lng, firstStop.lat])
    .addTo(map);

  // Temporary convergence flight markers & configurable picture spotlight state
  let activeConvPlaneMarkers = [];
  let spotlightStopIdx = -1;
  let spotlightPhotoOverride = null;
  let spotlightStepLabel = '';
  let spotlightTimer = null;
  const clearConvPlaneMarkers = () => {
    for (const m of activeConvPlaneMarkers) m.mk.remove();
    activeConvPlaneMarkers = [];
  };

  const cancelRunningAnimation = () => {
    animCancelToken++;
    if (animFrameId) {
      cancelAnimationFrame(animFrameId);
      animFrameId = 0;
    }
    if (spotlightTimer) {
      clearTimeout(spotlightTimer);
      spotlightTimer = null;
    }
    spotlightStopIdx = -1;
    spotlightPhotoOverride = null;
    spotlightStepLabel = '';
    activeLegState = null;
    activeConvProgress = -1;
    vehicleEl.classList.add('is-hidden');
    clearConvPlaneMarkers();
  };

  const renderMarkersAndBadge = (customBadgeHtml = '') => {
    const plan = planTripMapPhotos(trip, photoPlanOpts({
      passingLegToIdx: activeLegState ? activeLegState.toIdx : -1,
      passingProgress: activeLegState ? activeLegState.progress : -1,
    }));

    stopMarkers.forEach(({ el, stop }, i) => {
      const sp = plan.stopPhotos[i];
      const isCur = !activeLegState && activeConvProgress < 0 && i === activeIdx;
      const isSpot = isCur && spotlightStopIdx === i;
      const isDone = activeLegState ? i <= activeLegState.fromIdx : i < activeIdx;
      const activePh = (isSpot && spotlightPhotoOverride) ? spotlightPhotoOverride : sp?.primary;
      const imgUrl = sp?.visibleOnMap ? safeImageUrl(activePh?.previewUrl || activePh?.photoUrl || activePh?.path || '') : '';

      if (imgUrl) {
        el.className = `trip-gl-photo-pin ${isCur ? 'active' : isDone ? 'done' : ''}${isSpot ? ' is-photo-pause' : ''}`;
        const shownN = sp.shownCount || 1;
        const extra = shownN > 1 ? `<b class="trip-gl-photo-cnt">+${shownN - 1}</b>` : '';
        const modeChip = `<i class="trip-gl-photo-mode">${stop.mode?.emoji || '📍'}</i>`;
        el.title = isCur
          ? `${i + 1}. ${stop.title} — click photo to view full size`
          : `${i + 1}. ${stop.title}`;
        el.innerHTML = `<img ${mapImgSrcAttrs(imgUrl)} alt="${esc(stop.title)}" />${modeChip}${extra}`;
        opts.hydratePrivateMedia?.(el);
      } else {
        el.className = `trip-gl-dot ${isCur ? 'active' : isDone ? 'done' : ''}`;
        el.title = `${i + 1}. ${stop.title}`;
        el.innerHTML = isCur ? `<span>${stop.mode?.emoji || '📍'}</span>` : `<span>${i + 1}</span>`;
      }
    });

    // Update en-route postcard visibility, passing state & pause spotlight
    wayMarkers.forEach(({ el, wp }) => {
      const match = plan.wayPhotos.find(x => x.id === wp.id);
      const vis = Boolean(match?.visibleOnMap);
      const passing = Boolean(match?.isPassing);
      const pausedHere = Boolean(passing && activeLegState?.pausedWayId === wp.id);
      el.classList.toggle('is-hidden', !vis);
      el.classList.toggle('is-passing', passing);
      el.classList.toggle('is-photo-pause', pausedHere);
    });

    if (badgeEl) {
      if (customBadgeHtml) {
        badgeEl.innerHTML = customBadgeHtml;
      } else {
        const cur = stops[activeIdx];
        if (cur) {
          const spotNote = spotlightStopIdx === activeIdx
            ? `<span>📷 ${esc(spotlightStepLabel || spotlightPhotoOverride?.caption || 'Viewing stop photo')}</span>`
            : (cur.date ? `<span>${esc(cur.date)}</span>` : '');
          badgeEl.innerHTML = `<strong>${cur.mode?.emoji || '📍'} ${esc(cur.title)}</strong>${spotNote}`;
        }
      }
    }

    syncGeoSources();
  };

  const ensureGeoPointFramedOnStage = (lng, lat, duration = 280) => {
    try {
      const proj = map.project([lng, lat]);
      const w = mapDiv?.clientWidth || 360;
      const h = mapDiv?.clientHeight || 260;
      const padX = isCompactViewport() ? 76 : 96;
      const padTop = isCompactViewport() ? 74 : 84;
      const padBot = isCompactViewport() ? 66 : 74;
      if (proj.x < padX || proj.x > w - padX || proj.y < padTop || proj.y > h - padBot) {
        map.easeTo({ center: [lng, lat], duration });
      }
    } catch {}
  };

  const pulseStopPhoto = (idx, durationMs = photoPauseMs, overridePhoto = null, stepLabel = '') => {
    if (spotlightTimer) {
      clearTimeout(spotlightTimer);
      spotlightTimer = null;
    }
    if (durationMs <= 0) {
      spotlightStopIdx = -1;
      spotlightPhotoOverride = null;
      spotlightStepLabel = '';
      renderMarkersAndBadge();
      return;
    }
    const targetStop = stops[idx];
    if (targetStop && cameraMode !== 'steady') {
      ensureGeoPointFramedOnStage(targetStop.lng, targetStop.lat, 260);
    }
    spotlightStopIdx = idx;
    spotlightPhotoOverride = overridePhoto || null;
    spotlightStepLabel = stepLabel || '';
    renderMarkersAndBadge();
    spotlightTimer = setTimeout(() => {
      spotlightTimer = null;
      if (spotlightStopIdx === idx) {
        spotlightStopIdx = -1;
        spotlightPhotoOverride = null;
        spotlightStepLabel = '';
        renderMarkersAndBadge();
      }
    }, Math.max(120, durationMs));
  };

  const fitAllStops = (animate = true, includeConv = showConvergence) => {
    const b = new gl.LngLatBounds();
    for (const st of stops) b.extend([st.lng, st.lat]);
    if (includeConv && validConvHomes.length > 0) {
      for (const h of validConvHomes) b.extend([h.lng, h.lat]);
    }
    const compact = isCompactViewport();
    map.fitBounds(b, {
      padding: compact
        ? { top: 64, bottom: 54, left: 48, right: 48 }
        : { top: 68, bottom: 58, left: 60, right: 60 },
      maxZoom: 8.8,
      duration: animate ? 800 : 0,
      pitch: useGlobe ? (compact ? 14 : 18) : 0,
    });
  };

  const focusStopCamera = (idx, animate = true) => {
    cancelRunningAnimation();
    activeIdx = Math.max(0, Math.min(stops.length - 1, idx));
    renderMarkersAndBadge();
    const cur = stops[activeIdx];
    if (!cur) return;

    if (cameraMode === 'steady') {
      return;
    }
    const compact = isCompactViewport();
    if (cameraMode === 'follow') {
      const miles = cur.milesFromPrev || (stops[activeIdx + 1]?.milesFromPrev) || 120;
      const z = Math.max(map.getZoom(), Math.min(8.6, cruiseZoomForMiles(miles) + 0.4));
      map.easeTo({
        center: [cur.lng, cur.lat],
        zoom: z,
        pitch: useGlobe ? (compact ? 24 : 34) : (compact ? 10 : 18),
        bearing: 0,
        duration: animate ? 680 : 0,
      });
      return;
    }

    // Classic cinematic swoop ('fly')
    const prev = activeIdx > 0 ? stops[activeIdx - 1] : null;
    const miles = cur.milesFromPrev || 0;
    const targetZoom = miles > 1800 ? 4.4 : miles > 500 ? 5.6 : miles > 120 ? 7.0 : 8.4;
    let bearing = 0;
    if (prev && (prev.lat !== cur.lat || prev.lng !== cur.lng)) {
      const b = computeBearing(prev.lat, prev.lng, cur.lat, cur.lng);
      bearing = Math.max(-22, Math.min(22, ((b + 180) % 360 - 180) * 0.12));
    }
    map.flyTo({
      center: [cur.lng, cur.lat],
      zoom: targetZoom,
      pitch: useGlobe ? (compact ? 28 : 42) : (compact ? 14 : 24),
      bearing,
      speed: 0.95,
      curve: 1.35,
      essential: true,
      duration: animate ? 1200 : 0,
    });
  };

  /**
   * Smoothly glides the vehicle marker along the geodesic arc from `fromIdx` to `toIdx`
   * without zoom-out / zoom-in camera whiplash, progressively drawing the route line and
   * pausing for `photoPauseMs` whenever encountering an en-route photo!
   */
  const animateLeg = (fromIdx, toIdx, { durationMs = 2200, photoPauseMs: legPauseMs, onProgress, onComplete } = {}) => {
    const effectivePauseMs = normalizePhotoPauseMs(legPauseMs ?? photoPauseMs, photoPauseMs);
    if (fromIdx < 0 || toIdx >= stops.length || toIdx !== fromIdx + 1) {
      focusStopCamera(toIdx, true);
      onComplete?.();
      return;
    }
    cancelRunningAnimation();
    const myToken = animCancelToken;
    const arc = legArcs[fromIdx];
    const fromStop = stops[fromIdx];
    const toStop = stops[toIdx];
    const modeEmoji = (trip?.showTransport !== false && trip?.kind !== 'life_journey')
      ? (toStop.mode?.emoji || '🚗')
      : (toStop.mode?.emoji || '📍');
    const modeLabel = toStop.mode?.label || 'Traveling';

    if (cameraMode === 'fly') {
      // Classic swoop fallback while still sliding vehicle along the arc
      focusStopCamera(toIdx, true);
    }

    const iconSpan = vehicleEl.querySelector('.trip-gl-vehicle-icon');
    if (iconSpan) iconSpan.textContent = modeEmoji;
    vehicleMarker.setLngLat([fromStop.lng, fromStop.lat]);
    vehicleEl.classList.remove('is-hidden');

    const legWayPhotos = (photoDensity === 'off' || photoDensity === 'stops')
      ? []
      : planTripMapPhotos(trip, photoPlanOpts({ photoDensity: 'all', activeIdx: fromIdx })).wayPhotos
          .filter(w => w.stopIdx === toIdx)
          .sort((a, b) => a.routeProgress - b.routeProgress);
    const pausedWayIds = new Set();
    let pauseUntil = 0;
    let pauseStartedAt = 0;
    let pausedProgress = -1;
    let pausedWayId = null;
    let totalPausedMs = 0;

    const compact = isCompactViewport();
    const startZoom = map.getZoom();
    const targetCruiseZoom = cruiseZoomForMiles(toStop.milesFromPrev || 120);
    const startPitch = map.getPitch();
    const targetPitch = useGlobe && cameraMode === 'follow' ? (compact ? 24 : 34) : 0;
    const startTime = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dur = Math.max(450, durationMs);

    const step = (nowTs) => {
      if (myToken !== animCancelToken) return;
      const now = typeof nowTs === 'number' ? nowTs : Date.now();

      if (pauseUntil > 0) {
        if (now < pauseUntil) {
          animFrameId = requestAnimationFrame(step);
          return;
        }
        totalPausedMs += (now - pauseStartedAt);
        pauseUntil = 0;
        pausedProgress = -1;
        pausedWayId = null;
      }

      const elapsed = Math.max(0, now - startTime - totalPausedMs);
      const rawT = Math.max(0, Math.min(1, elapsed / dur));
      let easedT = easeInOutCubic(rawT);

      if (effectivePauseMs > 0 && legWayPhotos.length > 0) {
        const hitWay = legWayPhotos.find(w => !pausedWayIds.has(w.id) && easedT >= w.routeProgress);
        if (hitWay) {
          pausedWayIds.add(hitWay.id);
          easedT = hitWay.routeProgress;
          pausedProgress = hitWay.routeProgress;
          pausedWayId = hitWay.id;
          pauseStartedAt = now;
          pauseUntil = now + effectivePauseMs;
        }
      }

      const pt = interpolateArcPoint(arc, easedT);

      vehicleMarker.setLngLat([pt.lng, pt.lat]);
      activeLegState = { fromIdx, toIdx, progress: easedT, pausedWayId };

      // Check if vehicle is currently passing / paused at an en-route photo
      const plan = planTripMapPhotos(trip, photoPlanOpts({
        activeIdx: fromIdx,
        passingLegToIdx: toIdx,
        passingProgress: easedT,
      }));
      const passingWay = plan.wayPhotos.find(w => w.isPassing);
      const badgeHtml = passingWay
        ? `<strong>📷 ${esc(passingWay.photo.caption || passingWay.photo.title || 'Along the way')}</strong><span>${modeEmoji} → ${esc(toStop.title)}</span>`
        : `<strong>${modeEmoji} ${esc(modeLabel)} → ${esc(toStop.title)}</strong>${toStop.milesFromPrev ? `<span>~${toStop.milesFromPrev.toLocaleString()} mi</span>` : ''}`;

      renderMarkersAndBadge(badgeHtml);

      if (cameraMode === 'follow') {
        const zBlend = Math.min(1, rawT * 2.1);
        const curZoom = startZoom + (targetCruiseZoom - startZoom) * easeInOutCubic(zBlend);
        const curPitch = startPitch + (targetPitch - startPitch) * easeInOutCubic(zBlend);
        map.jumpTo({
          center: [pt.lng, pt.lat],
          zoom: curZoom,
          pitch: curPitch,
          bearing: 0,
        });
      }

      onProgress?.(easedT, pt);

      if (pauseUntil > 0 || rawT < 1) {
        animFrameId = requestAnimationFrame(step);
      } else {
        animFrameId = 0;
        activeLegState = null;
        activeIdx = toIdx;
        vehicleEl.classList.add('is-hidden');
        renderMarkersAndBadge();
        onComplete?.();
      }
    };

    animFrameId = requestAnimationFrame(step);
  };

  /**
   * Animates all origin households flying / driving simultaneously from their hometowns
   * across the globe/continent and converging together into Stop 1!
   */
  const animateConvergence = ({ durationMs = 2800, onComplete } = {}) => {
    if (convArcs.length === 0 || !stops[0]) {
      onComplete?.();
      return;
    }
    cancelRunningAnimation();
    const myToken = animCancelToken;
    activeIdx = 0;

    // Frame all origin homes + Stop 1 cleanly so every flight path is visible
    const b = new gl.LngLatBounds();
    b.extend([stops[0].lng, stops[0].lat]);
    for (const c of convArcs) b.extend([c.home.lng, c.home.lat]);
    const compact = isCompactViewport();
    map.fitBounds(b, {
      padding: compact
        ? { top: 64, bottom: 54, left: 46, right: 46 }
        : { top: 70, bottom: 60, left: 64, right: 64 },
      maxZoom: 6.5,
      duration: 520,
      pitch: useGlobe ? (compact ? 16 : 22) : 0,
    });

    // Spawn a traveler plane/car pill for each converging home
    activeConvPlaneMarkers = convArcs.map(c => {
      const el = document.createElement('div');
      el.className = 'trip-gl-conv-vehicle';
      el.innerHTML = `<b>${c.emoji}</b><span>${esc(c.shortLabel)}</span>`;
      const mk = new gl.Marker({ element: el, anchor: 'center' })
        .setLngLat([c.home.lng, c.home.lat])
        .addTo(map);
      return { mk, el, c };
    });

    const startDelay = 420;
    const startTime = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + startDelay;
    const dur = Math.max(900, durationMs);

    const step = (nowTs) => {
      if (myToken !== animCancelToken) return;
      const now = typeof nowTs === 'number' ? nowTs : Date.now();
      if (now < startTime) {
        activeConvProgress = 0;
        renderMarkersAndBadge(`<strong>🛫 ${convArcs.length} households departing for ${esc(stops[0].title)}…</strong>`);
        animFrameId = requestAnimationFrame(step);
        return;
      }

      const rawT = Math.max(0, Math.min(1, (now - startTime) / dur));
      activeConvProgress = rawT;

      activeConvPlaneMarkers.forEach(({ mk, c }, idx) => {
        const stagger = convArcs.length > 1 ? (idx / (convArcs.length - 1)) * 0.12 : 0;
        const localRaw = Math.max(0, Math.min(1, (rawT - stagger) / (1 - stagger)));
        const localT = easeInOutCubic(localRaw);
        const pt = interpolateArcPoint(c.arc, localT);
        mk.setLngLat([pt.lng, pt.lat]);
      });

      renderMarkersAndBadge(
        `<strong>🛫 Family Converging → ${esc(stops[0].title)}</strong><span>${convArcs.length} origin cities</span>`
      );

      if (rawT < 1) {
        animFrameId = requestAnimationFrame(step);
      } else {
        animFrameId = 0;
        clearConvPlaneMarkers();
        activeConvProgress = 1; // Keep golden convergence trails lit upon arrival
        renderMarkersAndBadge(`<strong>🎉 Arrived Together in ${esc(stops[0].title)}!</strong>`);

        // Pulse Stop 1 marker and smoothly glide closer to Stop 1 for the ground itinerary
        const firstEl = stopMarkers[0]?.el;
        firstEl?.classList.add('just-arrived');
        setTimeout(() => firstEl?.classList.remove('just-arrived'), 900);

        if (cameraMode === 'follow' && stops.length > 1) {
          const z = Math.min(7.6, cruiseZoomForMiles(stops[1]?.milesFromPrev || 150));
          map.easeTo({
            center: [stops[0].lng, stops[0].lat],
            zoom: z,
            pitch: useGlobe ? (compact ? 24 : 34) : (compact ? 10 : 18),
            duration: 760,
          });
        }
        activeConvProgress = -1;
        onComplete?.();
      }
    };

    animFrameId = requestAnimationFrame(step);
  };

  map.once('load', () => {
    collapseCompactAttribution();
    renderMarkersAndBadge();
    if (stops.length > 1 && activeIdx === 0) {
      fitAllStops(false, showConvergence);
    } else {
      focusStopCamera(activeIdx, false);
    }
  });

  // Wire map corner controls
  const syncBtns = () => {
    containerEl.querySelectorAll('[data-bm]').forEach(b => b.classList.toggle('active', b.dataset.bm === basemap));
    containerEl.querySelector('[data-action="globe"]')?.classList.toggle('active', useGlobe);
  };
  containerEl.querySelectorAll('[data-bm]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.bm;
      if (next === basemap) return;
      basemap = next;
      syncBtns();
      map.setStyle(buildMapLibreStyle(basemap, isDark, useGlobe), { diff: false });
    });
  });
  containerEl.querySelector('[data-action="globe"]')?.addEventListener('click', () => {
    useGlobe = !useGlobe;
    syncBtns();
    applyGlobeProjection(map, useGlobe, isDark, basemap);
    map.easeTo({ pitch: useGlobe && cameraMode !== 'steady' ? (isCompactViewport() ? 24 : 34) : 0, duration: 480 });
  });
  containerEl.querySelector('[data-action="zoom-in"]')?.addEventListener('click', () => map.zoomIn({ duration: 260 }));
  containerEl.querySelector('[data-action="zoom-out"]')?.addEventListener('click', () => map.zoomOut({ duration: 260 }));
  containerEl.querySelector('[data-action="fit"]')?.addEventListener('click', () => {
    cancelRunningAnimation();
    fitAllStops(true, showConvergence);
  });
  containerEl.querySelector('[data-action="pan-mode"]')?.addEventListener('click', () => {
    freeTouchPan = !freeTouchPan;
    syncTouchScrollBehavior();
  });

  return {
    focusStop: (idx, animate = true) => focusStopCamera(idx, animate),
    animateLeg,
    animateConvergence,
    pulseStopPhoto,
    stopAnimation: () => {
      cancelRunningAnimation();
      renderMarkersAndBadge();
    },
    refreshPhotos: () => {
      rebuildWayMarkers();
      renderMarkersAndBadge();
    },
    setOptions: (nextOpts = {}) => {
      let needsWayRebuild = false;
      if (nextOpts.photoDensity && nextOpts.photoDensity !== photoDensity) {
        photoDensity = nextOpts.photoDensity;
      }
      if (nextOpts.photosPerStop !== undefined) {
        const nextCap = normalizePhotosPerStop(nextOpts.photosPerStop, photosPerStop);
        if (nextCap !== photosPerStop) {
          photosPerStop = nextCap;
          needsWayRebuild = true;
        }
      }
      if (nextOpts.photoPauseMs !== undefined) {
        photoPauseMs = normalizePhotoPauseMs(nextOpts.photoPauseMs, photoPauseMs);
      }
      if (nextOpts.mixSeed !== undefined && Number(nextOpts.mixSeed) !== mixSeed) {
        mixSeed = Number(nextOpts.mixSeed) || 0;
        needsWayRebuild = true;
      }
      if (nextOpts.cameraMode && nextOpts.cameraMode !== cameraMode) {
        cameraMode = nextOpts.cameraMode;
        if (cameraMode === 'steady') fitAllStops(true, showConvergence);
      }
      if (typeof nextOpts.showConvergence === 'boolean' && nextOpts.showConvergence !== showConvergence) {
        showConvergence = nextOpts.showConvergence;
        rebuildConvHomeMarkers();
      }
      if (nextOpts.photosMutated) needsWayRebuild = true;
      if (needsWayRebuild) rebuildWayMarkers();
      renderMarkersAndBadge();
    },
    zoomIn: () => map.zoomIn({ duration: 260 }),
    zoomOut: () => map.zoomOut({ duration: 260 }),
    fitAll: () => fitAllStops(true, showConvergence),
    resize: () => { try { map.resize(); } catch {} },
    destroy() {
      try {
        cancelRunningAnimation();
        stageResizeObserver?.disconnect?.();
        if (typeof window !== 'undefined') {
          window.removeEventListener('resize', onViewportResize);
          window.removeEventListener('orientationchange', onViewportResize);
        }
        cleanupResilience?.();
        vehicleMarker.remove();
        for (const s of stopMarkers) s.mk.remove();
        for (const w of wayMarkers) w.mk.remove();
        for (const m of convHomeMarkers) m.remove();
        map.remove();
      } catch {}
    },
  };
}
