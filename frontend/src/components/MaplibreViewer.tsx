'use client';
import { greatCircleLine } from '@/utils/greatCircleLine';
import type * as GeoJSON from 'geojson';

import { API_BASE } from '@/lib/api';
import { articleSourceUrl } from '@/lib/newsArticles';
import { clampZoom, ZOOM_MAX, ZOOM_FALLBACK } from '@/lib/mapZoom';
import React, { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import Map, {
  Source,
  Layer,
  MapRef,
  ViewState,
  Marker,
  MapLayerMouseEvent,
  AttributionControl,
} from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { HudAwarePopup as Popup } from '@/components/map/HudAwarePopup';
import { createPortal } from 'react-dom';

/** One consistent, local-time format for feed timestamps (sources mix GMT / +0000 / ISO). */
function formatDossierTime(raw: unknown): string {
  const text = String(raw ?? '');
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return text;
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
import { computeNightPolygon, subsolarPoint } from '@/utils/solarTerminator';
import { GLOBE_NIGHT_LAYER_ID, GlobeNightLayer } from '@/components/map/globeNightLayer';
import { mapCanvasAttributes } from '@/components/map/canvasAttributes';
import { useRebuildGuardedClick } from '@/components/map/hooks/useRebuildGuardedClick';
import {
  buildBasemapStyle,
  applyBasemapPalette,
  CARTO_ATTRIBUTION_HTML,
  OPENFREEMAP_ATTRIBUTION_HTML,
  OSM_ATTRIBUTION_HTML,
  recoverMapWebglContext,
  syncGlobeSky,
} from '@/components/map/styles/mapStyles';
import {
  ALTITUDE_LAYER_ID,
  collectionFingerprint,
  dropGhosts,
  lazyGroup,
  AltitudeObjectsLayer,
  aircraftObjectsSteps,
  satelliteObjects,
  serverReportTime,
} from '@/components/map/altitudeObjectsLayer';
import { tinygsObjects } from '@/components/map/tinygsAltitude';
import { attachTinygsGlobeNames } from '@/components/map/tinygsGlobeNames';
import { useBasemapConfig } from '@/hooks/useBasemapConfig';
import { useOperatorSession } from '@/hooks/useOperatorSession';
import * as maplibregl from 'maplibre-gl';
maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');
import { AlertTriangle, Radio, Activity, Play, Satellite, ExternalLink, Info } from 'lucide-react';
import WikiImage from '@/components/WikiImage';
import FishingDestinationRoute from '@/components/map/FishingDestinationRoute';
import { useTheme } from '@/lib/ThemeContext';
import { PIN_CATEGORY_LABELS, PIN_CATEGORY_COLORS, type AIIntelGeoJSON, type PinCategory } from '@/types/aiIntel';
import { getAllPinIcons } from '@/components/map/pinIcons';
import { AIIntelPinDetail } from '@/components/map/AIIntelPinDetail';
import { PinLayerSelect } from '@/components/map/PinLayerSelect';
import { useMarkerFormControls } from '@/components/map/useMarkerFormControls';

import {
  svgPlaneCyan,
  svgPlaneYellow,
  svgPlaneOrange,
  svgPlanePurple,
  svgFighter,
  svgHeli,
  svgHeliCyan,
  svgHeliDimCyan,
  svgHeliOrange,
  svgHeliPurple,
  svgHeliSlate,
  svgHeliAmber,
  svgTanker,
  svgRecon,
  svgPlanePink,
  svgPlaneAlertRed,
  svgPlaneDarkBlue,
  svgPlaneWhiteAlert,
  svgHeliPink,
  svgHeliAlertRed,
  svgHeliDarkBlue,
  svgHeliBlue,
  svgHeliLime,
  svgHeliWhiteAlert,
  svgPlaneBlack,
  svgHeliBlack,
  svgDrone,
  svgDataCenter,
  svgPowerPlant,
  svgRadioTower,
  svgShipGray,
  svgShipRed,
  svgShipYellow,
  svgShipBlue,
  svgShipWhite,
  svgShipPink,
  svgShipGreyBlue,
  svgShipAmber,
  svgCarrier,
  svgCctv,
  svgSatDish,
  svgLoRaSat,
  svgScannerTower,
  svgWarning,
  svgThreat,
  svgTriangleYellow,
  svgTriangleRed,
  svgTrianglePink,
  svgTriangleGreen,
  svgFireYellow,
  svgFireOrange,
  svgFireRed,
  svgFireDarkRed,
  svgFireRoutine,
  svgFireBurning,
  svgFireClusterSmall,
  svgFireClusterMed,
  svgFireClusterLarge,
  svgFireClusterXL,
  svgFireClusterRoutine,
  svgFireClusterBurning,
  svgPotusPlane,
  svgPotusHeli,
  svgAirlinerCyan,
  svgAirlinerDimCyan,
  svgAirlinerOrange,
  svgAirlinerPurple,
  svgAirlinerSlate,
  svgAirlinerYellow,
  svgAirlinerAmber,
  svgAirlinerPink,
  svgAirlinerRed,
  svgAirlinerDarkBlue,
  svgAirlinerBlue,
  svgAirlinerLime,
  svgAirlinerBlack,
  svgAirlinerWhite,
  svgTurbopropCyan,
  svgTurbopropDimCyan,
  svgTurbopropOrange,
  svgTurbopropPurple,
  svgTurbopropSlate,
  svgTurbopropYellow,
  svgTurbopropAmber,
  svgTurbopropPink,
  svgTurbopropRed,
  svgTurbopropDarkBlue,
  svgTurbopropBlue,
  svgTurbopropLime,
  svgTurbopropBlack,
  svgTurbopropWhite,
  svgBizjetCyan,
  svgBizjetDimCyan,
  svgBizjetOrange,
  svgBizjetPurple,
  svgBizjetSlate,
  svgBizjetYellow,
  svgBizjetAmber,
  svgBizjetPink,
  svgBizjetRed,
  svgBizjetDarkBlue,
  svgBizjetBlue,
  svgBizjetLime,
  svgBizjetBlack,
  svgBizjetWhite,
  svgAirlinerGrey,
  svgTurbopropGrey,
  svgBizjetGrey,
  svgHeliGrey,
  GROUNDED_ICON_MAP,
  COLOR_MAP_COMMERCIAL,
  COLOR_MAP_PRIVATE,
  COLOR_MAP_JETS,
  COLOR_MAP_MILITARY,
  MIL_SPECIAL_MAP,
  makeMilBaseSvg,
  makeMilBaseCircleSvg,
  MILBASE_ICON_SPECS,
  makeVolcanoSvg,
  VOLCANO_ICON_SPECS,
  WEATHER_ICON_SPECS,
  CT_ICON_SPECS,
} from '@/components/map/icons/AircraftIcons';
import { makeSatSvg, makeISSSvg, makeTrainSvg } from '@/components/map/icons/SatelliteIcons';
import { makeUfoSvg, makeUfoClusterSvg, makeWaterDropSvg, makeWaterDropClusterSvg } from '@/components/map/icons/OverlayIcons';
import { EMPTY_FC } from '@/components/map/mapConstants';
import { useImperativeSource } from '@/components/map/hooks/useImperativeSource';
import { selectionOpacity } from '@/components/map/selectionDim';
import { useDynamicMapLayersWorker } from '@/components/map/hooks/useDynamicMapLayersWorker';
import { useStaticMapLayersWorker } from '@/components/map/hooks/useStaticMapLayersWorker';
import { applyDynamicLayerInterp } from '@/components/map/applyDynamicLayerInterp';
import { filterShipsByActiveFilters } from '@/components/map/shipFilters';
import { shipsWithIcons, trackedFlightsWithIcons } from '@/components/map/labelSubjects';
import {
  ClusterCountLabels,
  TrackedFlightLabels,
  CarrierLabels,
  TrackedYachtLabels,
  UavLabels,
  EarthquakeLabels,
  ThreatMarkers,
  LabelDeclutter,
  TelegramOsintMarkers,
} from '@/components/map/MapMarkers';
import type { DashboardData, Flight, KiwiSDR, MaplibreViewerProps, Scanner, Ship, SigintSignal } from '@/types/dashboard';
import { useDataKeys } from '@/hooks/useDataStore';
import { emitViewState, onRequest as onMapControlRequest } from '@/lib/mapControlBus';
import { useInterpolation } from '@/components/map/hooks/useInterpolation';
import { useClusterLabels } from '@/components/map/hooks/useClusterLabels';
import { spreadAlertItems } from '@/utils/alertSpread';
import {
  applyTelegramAlertAvoidance,
  telegramClusterKey,
  telegramClusterNearNewsAlert,
  telegramMapPinCoords,
} from '@/components/map/geoJSONBuilders';

import { useViewportBounds } from '@/components/map/hooks/useViewportBounds';
import { buildLiveTvGeoJSON, buildRadioStationGeoJSON } from '@/components/map/geoJSONBuilders';
import { MediaWindows, openLiveTvWindow, openRadioWindow } from '@/components/MediaWindows';
import { openMediaWindow } from '@/lib/mediaWindows';
import { getLiveDataBounds } from '@/lib/liveDataViewport';
import { MeasurementLayers } from '@/components/map/layers/MeasurementLayers';
import { SantaSeason } from '@/components/map/santa/SantaSeason';
import { sameEntityId } from '@/components/map/featureIds';
import { buildCctvProxyUrl } from '@/lib/cctvProxy';
import { sanitizeSubmarineCables } from '@/lib/submarineCables';
import { CctvFullscreenModal } from '@/components/MaplibreViewer/CctvFullscreenModal';
import { SatellitePopup } from '@/components/MaplibreViewer/popups/SatellitePopup';
import { ShipPopup } from '@/components/MaplibreViewer/popups/ShipPopup';
import { SigintPopup } from '@/components/MaplibreViewer/popups/SigintPopup';
import { CorrelationPopup } from '@/components/MaplibreViewer/popups/CorrelationPopup';
import { WastewaterPopup } from '@/components/MaplibreViewer/popups/WastewaterPopup';
import { MilitaryBasePopup } from '@/components/MaplibreViewer/popups/MilitaryBasePopup';
import { RegionDossierPanel } from '@/components/MaplibreViewer/popups/RegionDossierPanel';
import { GtRiskPopup } from '@/components/MaplibreViewer/popups/GtRiskPopup';
import { routeReportGeoJSON, useRouteReport } from '@/lib/routeReport';
import { TelegramOsintPopup } from '@/components/MaplibreViewer/popups/TelegramOsintPopup';
import {
  buildSentinelTileUrl,
  hasSentinelCredentials,
  getSentinelToken,
  registerSentinelProtocol,
} from '@/lib/sentinelHub';
import {
  buildEarthquakesGeoJSON,
  buildJammingGeoJSON,
  buildCorrelationsGeoJSON,
  buildGtRiskGeoJSON,
  buildTinygsGeoJSON,
  buildShodanGeoJSON,
  buildAIIntelGeoJSON,
  type AIIntelPinData,
  buildFrontlineGeoJSON,
  buildUavGeoJSON,
  buildSatellitesGeoJSON,
  buildCarriersGeoJSON,
  findSelectedEntity,
  formatFireAge,
  formatFireTime,
  buildPredictiveGeoJSON,
  buildProximityRingsGeoJSON,
  buildUkraineAlertsGeoJSON,
  buildUkraineAlertLabelsGeoJSON,
  buildWeatherAlertsGeoJSON,
  buildWeatherAlertLabelsGeoJSON,
  buildSarAnomaliesGeoJSON,
  buildSarAoisGeoJSON,
  type FireProperties,
  type FlightLayerConfig,
} from '@/components/map/geoJSONBuilders';

type ViewBounds = { south: number; west: number; north: number; east: number };

type DynamicRoute = {
  orig_loc?: [number, number];
  dest_loc?: [number, number];
  origin_name?: string;
  dest_name?: string;
};

type GeoExtras = {
  lat?: number;
  lng?: number;
  lon?: number;
  geometry?: { coordinates?: [number, number] };
};

type KiwiProps = Partial<KiwiSDR> & GeoExtras;
type ScannerProps = Partial<Scanner> & GeoExtras;
type SigintProps = Partial<SigintSignal> & GeoExtras;
type TrailPoint = { lng: number; lat: number; alt?: number; sog?: number; ts?: number };
type TrailKind = 'flight' | 'ship';

const FLIGHT_SELECTION_TYPES = new Set([
  'flight',
  'private_flight',
  'military_flight',
  'private_jet',
  'tracked_flight',
]);

function parseTrailPoints(raw: unknown, kind: TrailKind): TrailPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p): TrailPoint | null => {
      if (Array.isArray(p)) {
        const lat = Number(p[0]);
        const lng = Number(p[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        if (kind === 'ship') {
          return { lat, lng, sog: Number(p[2]) || 0, ts: Number(p[3]) || 0 };
        }
        return { lat, lng, alt: Number(p[2]) || 0, ts: Number(p[3]) || 0 };
      }
      if (p && typeof p === 'object') {
        const point = p as { lat?: number; lng?: number; alt?: number; sog?: number; ts?: number };
        const lat = Number(point.lat);
        const lng = Number(point.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        return {
          lat,
          lng,
          alt: Number(point.alt) || 0,
          sog: Number(point.sog) || 0,
          ts: Number(point.ts) || 0,
        };
      }
      return null;
    })
    .filter((p): p is TrailPoint => Boolean(p && (p.lat !== 0 || p.lng !== 0)));
}

function hasKnownRouteName(value?: string | null): boolean {
  const normalized = String(value || '').trim().toUpperCase();
  return Boolean(normalized && normalized !== 'UNKNOWN');
}

function flightPayloadHasKnownRoute(entity: ReturnType<typeof findSelectedEntity>): boolean {
  if (!entity) return false;
  if (!('origin_loc' in entity) && !('origin_name' in entity)) return false;
  const flight = entity as Flight;
  return Boolean(
    (flight.origin_loc && flight.dest_loc)
      || (hasKnownRouteName(flight.origin_name) && hasKnownRouteName(flight.dest_name)),
  );
}

const MAP_EXTRA_DATA_KEYS = [
  'air_quality',
  'live_tv',
  'radio_stations',
  'cctv',
  'correlations',
  'crowdthreat',
  'malware_threats',
  'telegram_osint',
  'gt_risk',
  'datacenters',
  'firms_fires',
  'fishing_activity',
  'frontlines',
  'gps_jamming',
  'internet_outages',
  'kiwisdr',
  'military_bases',
  'power_plants',
  'psk_reporter',
  'sar_anomalies',
  'satellite_analysis',
  'satellites',
  'satnogs_stations',
  'scanners',
  'sigint',
  'tinygs_satellites',
  'trains',
  'uap_sightings',
  'ukraine_alerts',
  'viirs_change_nodes',
  'volcanoes',
  'wastewater',
  'weather_alerts',
] as const satisfies readonly (keyof DashboardData)[];

const VIIRS_TILE_TEMPLATES = [
  // The older daily Day/Night Band path now 404s in GIBS. Black Marble is the
  // current stable night-lights product and has a best-available endpoint.
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
];

function buildProbeRasterUrl(tileTemplate: string): string {
  return tileTemplate
    .replace('{z}', '0')
    .replace('{y}', '0')
    .replace('{x}', '0');
}

function probeRasterTile(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.referrerPolicy = 'no-referrer';
    img.src = url;
  });
}

function buildPolymarketUrl(prediction: { slug?: string; title?: string } | null | undefined): string {
  const slug = String(prediction?.slug || '').trim();
  if (slug) return `https://polymarket.com/event/${encodeURIComponent(slug)}`;
  const title = String(prediction?.title || '').trim();
  return title
    ? `https://polymarket.com/search?query=${encodeURIComponent(title)}`
    : 'https://polymarket.com/markets';
}


/** 3D aircraft for one feed, rebuilt only when the feed's content changes (globe only). */
function useAircraftFeed(
  fc: GeoJSON.FeatureCollection | null,
  enabled: boolean,
  baseTime: React.MutableRefObject<number>,
  exclude?: Set<string>,
) {
  const key = useMemo(() => (enabled ? collectionFingerprint(fc) : ''), [enabled, fc]);
  // Built lazily by the 3D layer in a task of its own, not here in React's render.
  return useMemo(
    () =>
      // Built in slices (a few ms each) by the layer, not in one long task.
      lazyGroup(function* () {
        if (!enabled) return [];
        const objs = dropGhosts(yield* aircraftObjectsSteps(fc, baseTime.current));
        // An aircraft in a more specific feed (tracked, military...) is drawn there only.
        return exclude?.size
          ? objs.filter((o) => !exclude.has(String(o.props.id)) && !exclude.has(String(o.props.icao24 ?? '')))
          : objs;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on content, not identity
    [enabled, key, exclude],
  );
}

/** Order-independent fingerprint of a feed's ids: changes only when its membership does. */
function idsFingerprint(fc: GeoJSON.FeatureCollection | null): string {
  let n = 0;
  let sum = 0;
  let xor = 0;
  for (const f of fc?.features ?? []) {
    const id = f.properties?.id;
    if (id == null) continue;
    const str = String(id);
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    sum = (sum + h) | 0;
    xor ^= h;
    n++;
  }
  return `${n}:${sum}:${xor}`;
}

/**
 * Ids of a feed's aircraft plus `above`, recomputed only when the feed's membership changes,
 * so a position update in one feed does not re-filter (and re-upload) the feeds below it.
 */
function useFeedIds(fc: GeoJSON.FeatureCollection | null, enabled: boolean, above?: Set<string>) {
  const key = useMemo(() => (enabled ? idsFingerprint(fc) : ''), [enabled, fc]);
  return useMemo(
    () => {
      const ids = new Set<string>(above);
      if (enabled) for (const f of fc?.features ?? []) if (f.properties?.id != null) ids.add(String(f.properties.id));
      return ids;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on content, not identity
    [enabled, key, above],
  );
}

const MaplibreViewer = ({
  activeLayers,
  activeStyle,
  projection = 'GLOBE',
  activeFilters,
  onEntityClick: onEntityClickProp,
  flyToLocation,
  selectedEntity,
  onMouseCoords,
  onRightClick,
  regionDossier,
  regionDossierLoading,
  onQueryRegionImagery,
  onViewStateChange,
  measureMode,
  onMeasureClick,
  measurePoints,
  gibsDate,
  gibsOpacity,
  sentinelDate,
  sentinelOpacity,
  sentinelPreset,
  viewBoundsRef,
  setTrackedSdr,
  setTrackedScanner,
  shodanResults,
  shodanStyle,
  pinPlacementMode,
  onPinPlaced,
  sarAoiDropMode,
  onSarAoiDropped,
  sarAoiListVersion,
}: Omit<MaplibreViewerProps, 'data'>) => {
  const coreData = useDataKeys([
    'tracked_flights',
    'commercial_flights',
    'military_flights',
    'private_flights',
    'private_jets',
    'news',
    'ships',
    'uavs',
    'earthquakes',
    'gdelt',
    'liveuamap',
  ]);
  const extraData = useDataKeys(MAP_EXTRA_DATA_KEYS);
  const data = useMemo(() => ({ ...coreData, ...extraData }) as DashboardData, [coreData, extraData]);
  const mapRef = useRef<MapRef>(null);
  const mapInitRef = useRef<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const { theme: uiTheme, sensor } = useTheme();
  // Sensor modes always grade the dark basemap; MAP TONE (light) applies to the EO view only.
  const theme = sensor !== 'off' ? 'dark' : uiTheme;
  // Sensor modes (FLIR / NVG / CRT) grade the whole map canvas with the website's optic
  // filters (globals.css), so the basemap itself always uses the navy palette.
  const isGlobe = projection === 'GLOBE';
  const previousProjectionRef = useRef(isGlobe);
  const onEntityClick = useRebuildGuardedClick(isGlobe, onEntityClickProp);
  const ensureAltitudeLayerRef = useRef<((map: maplibregl.Map) => void) | null>(null);
  const basemapPalette = isGlobe ? ('globe' as const) : ('navy' as const);
  const { cartoApiKey, loaded: basemapConfigLoaded } = useBasemapConfig();
  const mapThemeStyle = useMemo<maplibregl.StyleSpecification | string>(
    () => buildBasemapStyle(theme === 'light' ? 'light' : 'dark', cartoApiKey, activeStyle),
    [theme, cartoApiKey, activeStyle],
  );

  const initialViewState = useMemo<ViewState>(
    () => ({
      longitude: 0,
      latitude: 20,
      zoom: 2,
      bearing: 0,
      pitch: 0,
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
    }),
    [],
  );
  const viewStateRef = useRef<ViewState>(initialViewState);
  const [mapZoom, setMapZoom] = useState(initialViewState.zoom);
  const [dismissedAlerts, setDismissedAlerts] = useState<Set<string>>(new Set());
  const [viirsResolvedTileTemplate, setViirsResolvedTileTemplate] = useState<string | null>(null);
  const [isMapInteracting, setIsMapInteracting] = useState(false);

  // Pin placement state
  const [pendingPin, setPendingPin] = useState<{
    lat: number;
    lng: number;
    entity: { entity_type: string; entity_id: string; entity_label: string } | null;
  } | null>(null);
  const [pinLabel, setPinLabel] = useState('');
  const [pinNotes, setPinNotes] = useState('');
  const [pinCategory, setPinCategory] = useState<PinCategory>('custom');
  const [pinLayer, setPinLayer] = useState(''); // "" = ungrouped
  const [pinSaving, setPinSaving] = useState(false);
  const pinDialogRef = useMarkerFormControls();
  const [aiIntelPins, setAiIntelPins] = useState<AIIntelPinData[]>([]);
  const [aiIntelRefreshTick, setAiIntelRefreshTick] = useState(0);
  // Currently-open AI Intel pin detail popup (pin id)
  const [openPinDetailId, setOpenPinDetailId] = useState<string | null>(null);
  const pinLabelInputRef = useRef<HTMLInputElement | null>(null);

  // Force focus to the label input whenever the pin dialog opens — the
  // maplibre canvas otherwise keeps focus and global hotkeys eat keystrokes.
  useEffect(() => {
    if (!pendingPin) return;
    const t = setTimeout(() => pinLabelInputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [pendingPin]);

  const handleSavePin = useCallback(async () => {
    if (!pendingPin || !pinLabel.trim()) return;
    setPinSaving(true);
    try {
      const body: Record<string, unknown> = {
        lat: pendingPin.lat,
        lng: pendingPin.lng,
        label: pinLabel.trim(),
        description: pinNotes.trim(),
        source: 'user',
        category: pinCategory,
        layer_id: pinLayer,
      };
      if (pendingPin.entity) {
        body.entity_attachment = pendingPin.entity;
      }
      await fetch(`${API_BASE}/api/ai/pins`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      setPendingPin(null);
      setPinLabel('');
      setPinNotes('');
      setPinCategory('custom');
      setPinLayer('');
      setAiIntelRefreshTick((t) => t + 1);
      onPinPlaced?.();
    } catch (err) {
      console.error('Failed to save pin:', err);
    }
    setPinSaving(false);
  }, [pendingPin, pinLabel, pinNotes, pinCategory, pinLayer, onPinPlaced]);

  const showImageryReferenceOverlay =
    activeLayers.highres_satellite ||
    activeLayers.gibs_imagery ||
    activeLayers.viirs_nightlights ||
    activeLayers.sentinel_hub;
  const imageryReferenceOverlayOpacity = activeLayers.viirs_nightlights ? 1 : 0.9;
  const backendViewportSyncEnabled =
    activeLayers.ships_military ||
    activeLayers.ships_cargo ||
    activeLayers.ships_civilian ||
    activeLayers.ships_passenger ||
    activeLayers.ships_tracked_yachts;

  const { mapBounds, inView, updateBounds } = useViewportBounds(
    mapRef,
    viewBoundsRef as React.MutableRefObject<ViewBounds | null> | undefined,
    backendViewportSyncEnabled,
  );

  useEffect(() => {
    if (backendViewportSyncEnabled) {
      updateBounds();
    }
  }, [backendViewportSyncEnabled, updateBounds]);

  const viirsProbeDayKey = new Date().toISOString().slice(0, 10);
  useEffect(() => {
    if (!activeLayers.viirs_nightlights) {
      setViirsResolvedTileTemplate(null);
      return undefined;
    }
    let cancelled = false;

    const resolveViirsDate = async () => {
      for (const tileTemplate of VIIRS_TILE_TEMPLATES) {
        const ok = await probeRasterTile(buildProbeRasterUrl(tileTemplate));
        if (cancelled) return;
        if (ok) {
          setViirsResolvedTileTemplate(tileTemplate);
          return;
        }
      }
      if (!cancelled) {
        setViirsResolvedTileTemplate(VIIRS_TILE_TEMPLATES[0] ?? null);
      }
    };

    void resolveViirsDate();
    return () => {
      cancelled = true;
    };
  }, [activeLayers.viirs_nightlights, viirsProbeDayKey]);

  const [dynamicRoute, setDynamicRoute] = useState<DynamicRoute | null>(null);
  const [selectedTrailPoints, setSelectedTrailPoints] = useState<TrailPoint[]>([]);
  /** Which selection the trail points belong to. */
  const trailSelRef = useRef('');
  const prevCallsign = useRef<string | null>(null);

  // Oracle region intel for map entity popups
  const [oracleIntel, setOracleIntel] = useState<{
    found: boolean;
    top_headline?: string;
    oracle_score?: number;
    tier?: string;
    avg_sentiment?: number;
    nearby_count?: number;
    market?: { title: string; consensus_pct: number | null } | null;
  } | null>(null);

  // Global Incidents popup: dismiss no longer permanently removes alerts.
  // Clicking × just deselects, allowing re-opening from the right-panel feed.

  // --- Smooth interpolation via extracted hook ---
  const {
    interpFlight,
    interpShip,
    interpSat,
    interpTick,
    dtSeconds,
    resetTimestamp,
    dataTimestamp,
  } =
    useInterpolation();

  // Track when flight/ship/satellite data actually changes (new fetch arrived)
  useEffect(() => {
    resetTimestamp();
  }, [
    data?.commercial_flights,
    data?.private_flights,
    data?.military_flights,
    data?.private_jets,
    data?.tracked_flights,
    data?.ships,
    data?.satellites,
    resetTimestamp,
  ]);

  // --- Solar Terminator: recompute the night polygon every 60 seconds ---
  const [nightGeoJSON, setNightGeoJSON] = useState<GeoJSON.FeatureCollection>(() =>
    computeNightPolygon(),
  );
  useEffect(() => {
    const timer = setInterval(() => setNightGeoJSON(computeNightPolygon()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let isMounted = true;

    let callsign = null;
    let entityLat = 0;
    let entityLng = 0;
    if (selectedEntity && data) {
      let entity = null;
      if (selectedEntity.type === 'flight')
        entity = data?.commercial_flights?.find((f) => f.icao24 === selectedEntity.id);
      else if (selectedEntity.type === 'private_flight')
        entity = data?.private_flights?.find((f) => f.icao24 === selectedEntity.id);
      else if (selectedEntity.type === 'military_flight')
        entity = data?.military_flights?.find((f) => f.icao24 === selectedEntity.id);
      else if (selectedEntity.type === 'private_jet')
        entity = data?.private_jets?.find((f) => f.icao24 === selectedEntity.id);
      else if (selectedEntity.type === 'tracked_flight')
        entity = data?.tracked_flights?.find((f) => f.icao24 === selectedEntity.id);

      if (entity && entity.callsign) {
        callsign = entity.callsign;
        entityLat = entity.lat ?? 0;
        entityLng = entity.lng ?? 0;
      }
    }

    if (callsign && callsign !== prevCallsign.current) {
      prevCallsign.current = callsign;
      setDynamicRoute(null);
      fetch(`${API_BASE}/api/route/${callsign}?lat=${entityLat}&lng=${entityLng}`)
        .then((res) => res.json())
        .then((routeData) => {
          if (isMounted) setDynamicRoute(routeData);
        })
        .catch(() => {
          if (isMounted) setDynamicRoute(null);
        });
    } else if (!callsign) {
      prevCallsign.current = null;
      if (isMounted) setDynamicRoute(null);
    }

    return () => {
      isMounted = false;
    };
  }, [selectedEntity, data]);

  useEffect(() => {
    let cancelled = false;
    const entity = findSelectedEntity(selectedEntity, data);
    if (!selectedEntity || !entity) {
      trailSelRef.current = '';
      setSelectedTrailPoints([]);
      return () => {
        cancelled = true;
      };
    }

    const isFlight = FLIGHT_SELECTION_TYPES.has(selectedEntity.type);
    const isShip = selectedEntity.type === 'ship';
    if (!isFlight && !isShip) {
      setSelectedTrailPoints([]);
      return () => {
        cancelled = true;
      };
    }

    if (isFlight && flightPayloadHasKnownRoute(entity)) {
      setSelectedTrailPoints([]);
      return () => {
        cancelled = true;
      };
    }

    const kind: TrailKind = isShip ? 'ship' : 'flight';
    const fallback = parseTrailPoints((entity as Flight | Ship).trail, kind);
    // Even one recorded point is worth drawing: the trail runs from it to where the aircraft
    // is now (an aircraft the server has only just started recording). A data update for the
    // same selection keeps the longer trail already shown until the server's arrives, so the
    // trail does not shrink or vanish for a moment at each update.
    const selKeyNow = `${selectedEntity.type}:${selectedEntity.id}`;
    const sameSel = trailSelRef.current === selKeyNow;
    trailSelRef.current = selKeyNow;
    setSelectedTrailPoints((prev) => (sameSel && prev.length > fallback.length ? prev : fallback));

    const trailId = String(selectedEntity.id || '').trim();
    if (!trailId) {
      return () => {
        cancelled = true;
      };
    }
    if (isShip && !/^\d+$/.test(trailId)) {
      return () => {
        cancelled = true;
      };
    }

    const endpoint = isShip
      ? `${API_BASE}/api/trail/ship/${encodeURIComponent(trailId)}`
      : `${API_BASE}/api/trail/flight/${encodeURIComponent(trailId)}`;
    const refreshSelectedTrail = () => {
      fetch(endpoint, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((payload) => {
          if (cancelled || !payload) return;
          const points = parseTrailPoints(payload.trail, kind);
          // Whichever history is longest: the server's, the one that came with the feed, or
          // the one already shown (a short or failed answer must not shrink it for a moment).
          const best = points.length >= fallback.length ? points : fallback;
          setSelectedTrailPoints((prev) => (prev.length > best.length ? prev : best));
        })
        .catch(() => {
          if (!cancelled) setSelectedTrailPoints((prev) => (prev.length > fallback.length ? prev : fallback));
        });
    };
    refreshSelectedTrail();
    const trailRefreshTimer = window.setInterval(refreshSelectedTrail, 30000);

    return () => {
      cancelled = true;
      window.clearInterval(trailRefreshTimer);
    };
  }, [selectedEntity, data, dynamicRoute]);

  // Fetch oracle region intel for entity popups
  useEffect(() => {
    if (!selectedEntity) {
      setOracleIntel(null);
      return;
    }
    const oracleTypes = ['military_base', 'liveuamap', 'gps_jamming', 'earthquake', 'conflict_zone'];
    if (!oracleTypes.includes(selectedEntity.type)) {
      setOracleIntel(null);
      return;
    }
    const lat = selectedEntity.extra?.lat;
    const lng = selectedEntity.extra?.lng;
    if (lat == null || lng == null) {
      setOracleIntel(null);
      return;
    }
    let alive = true;
    fetch(`${API_BASE}/api/oracle/region-intel?lat=${lat}&lng=${lng}`)
      .then(r => r.json())
      .then(d => { if (alive) setOracleIntel(d); })
      .catch(() => { if (alive) setOracleIntel(null); });
    return () => { alive = false; };
  }, [selectedEntity]);

  useEffect(() => {
    if (!flyToLocation || !mapRef.current) return;
    const map = mapRef.current.getMap();

    if (flyToLocation.bounds) {
      // cameraForBounds returns undefined when padding exceeds the viewport,
      // and silently returns the map's maxZoom (22) for a degenerate box —
      // hence both the clamped padding and the explicit maxZoom.
      const { clientWidth, clientHeight } = map.getContainer();
      const padding = Math.min(64, Math.min(clientWidth, clientHeight) / 6);
      const cam = map.cameraForBounds(flyToLocation.bounds, { padding, maxZoom: ZOOM_MAX });
      map.flyTo({
        center: cam?.center ?? [flyToLocation.lng, flyToLocation.lat],
        zoom: cam ? clampZoom(cam.zoom ?? ZOOM_FALLBACK) : ZOOM_FALLBACK,
        duration: 1500,
      });
      return;
    }

    // Agent moves (sar_focus_aoi) carry their own zoom: a world-view revert
    // asks for ~2, a tight AOI for ~9. Ignoring it pinned every move at 8,
    // which turned "show the whole world" into a patch of empty ocean.
    mapRef.current.flyTo({
      center: [flyToLocation.lng, flyToLocation.lat],
      zoom: flyToLocation.zoom ?? 8,
      duration: 1500,
    });
  }, [flyToLocation]);

  // Voice-agent map control bus (U4 §3.5) — one additive effect answering the
  // easeTo / zoom / orbit / getViewState verbs. flyTo-family verbs keep
  // flowing through the tested flyToLocation prop above; orbit is a rAF
  // bearing animation cancelled by user drag or an explicit stop.
  useEffect(() => {
    let orbitRaf = 0;
    let moveendBound = false;
    const stopOrbit = () => {
      if (orbitRaf) cancelAnimationFrame(orbitRaf);
      orbitRaf = 0;
    };
    const unsub = onMapControlRequest((cmd) => {
      const map = mapRef.current?.getMap();
      if (!map) return { ok: false, action: cmd.type, error: 'map viewer is not ready' };
      if (!moveendBound) {
        moveendBound = true;
        map.on('moveend', () => {
          const c = map.getCenter();
          emitViewState({ center: { lat: c.lat, lng: c.lng }, zoom: map.getZoom() });
        });
      }
      switch (cmd.type) {
        case 'easeTo': {
          map.easeTo({ center: [cmd.lng, cmd.lat], zoom: cmd.zoom ?? map.getZoom(), duration: cmd.durationMs ?? 800 });
          return { ok: true, action: 'map_ease_to', center: { lat: cmd.lat, lng: cmd.lng }, zoom: cmd.zoom ?? map.getZoom() };
        }
        case 'zoom': {
          // GEV-style factor table: little ≈ +1 zoom level, medium ≈ +2, lot ≈ +4.
          const steps = cmd.amount === 'little' ? 1 : cmd.amount === 'lot' ? 4 : 2;
          const target = clampZoom(map.getZoom() + (cmd.direction === 'in' ? steps : -steps));
          map.easeTo({ zoom: target, duration: 400 });
          return { ok: true, action: 'map_zoom', zoom: target };
        }
        case 'orbit': {
          stopOrbit();
          if (cmd.stop) {
            map.once('dragstart', stopOrbit);
            return { ok: true, action: 'map_orbit', orbiting: false };
          }
          if (orbitRaf) cancelAnimationFrame(orbitRaf);
          const speed = cmd.speed && cmd.speed > 0 ? cmd.speed : 1;
          const startedAt = performance.now();
          const baseBearing = map.getBearing();
          const frame = (t: number) => {
            if (!orbitRaf) return;
            map.jumpTo({
              center: [cmd.lng, cmd.lat],
              zoom: Math.max(map.getZoom(), 7),
              bearing: baseBearing + ((t - startedAt) / 1000) * 18 * speed,
            });
            orbitRaf = requestAnimationFrame(frame);
          };
          orbitRaf = requestAnimationFrame(frame);
          map.once('dragstart', stopOrbit);
          return { ok: true, action: 'map_orbit', orbiting: true };
        }
        case 'getViewState': {
          const c = map.getCenter();
          return {
            ok: true,
            action: 'get_view_state',
            view: { center: { lat: c.lat, lng: c.lng }, zoom: map.getZoom() },
          };
        }
        default:
          return { ok: false, action: (cmd as { type: string }).type, error: 'unsupported map command' };
      }
    });
    return () => {
      unsub();
      stopOrbit();
    };
  }, []);

  const earthquakesGeoJSON = useMemo(
    () => (activeLayers.earthquakes ? buildEarthquakesGeoJSON(data?.earthquakes) : null),
    [activeLayers.earthquakes, data?.earthquakes],
  );

  const jammingGeoJSON = useMemo(
    () => (activeLayers.gps_jamming ? buildJammingGeoJSON(data?.gps_jamming) : null),
    [activeLayers.gps_jamming, data?.gps_jamming],
  );

  const correlationsGeoJSON = useMemo(
    () => {
      if (!activeLayers.correlations && !activeLayers.contradictions) return null;
      const alerts = data?.correlations?.filter((a) => {
        if (a.type === 'contradiction') return activeLayers.contradictions;
        return activeLayers.correlations;
      });
      return buildCorrelationsGeoJSON(alerts);
    },
    [activeLayers.correlations, activeLayers.contradictions, data?.correlations],
  );

  const gtRiskGeoJSON = useMemo(
    () => (activeLayers.gt_risk ? buildGtRiskGeoJSON(data?.gt_risk) : null),
    [activeLayers.gt_risk, data?.gt_risk],
  );

  const tinygsGeoJSON = useMemo(
    () => {
      void interpTick;
      return activeLayers.tinygs ? buildTinygsGeoJSON(data?.tinygs_satellites, inView, interpSat) : null;
    },
    [activeLayers.tinygs, data?.tinygs_satellites, inView, interpSat, interpTick],
  );

  const shodanGeoJSON = useMemo(
    () => (activeLayers.shodan_overlay ? buildShodanGeoJSON(shodanResults) : null),
    [activeLayers.shodan_overlay, shodanResults],
  );

  // AI Intel layer — pins from connected AI agents and the AI co-pilot
  const operatorSession = useOperatorSession();
  useEffect(() => {
    if (!activeLayers.ai_intel || !operatorSession) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const resp = await fetch(`${API_BASE}/api/ai/pins/geojson`);
        if (!resp.ok || cancelled) return;
        const gj: AIIntelGeoJSON = await resp.json();
        const pins = (gj.features || []).map((f) => ({
          ...f.properties,
          lat: f.geometry?.coordinates?.[1],
          lng: f.geometry?.coordinates?.[0],
        }));
        if (!cancelled) setAiIntelPins(pins);
      } catch {}
    };
    poll();
    const tid = setInterval(poll, 15_000); // poll every 15s
    return () => { cancelled = true; clearInterval(tid); };
  }, [activeLayers.ai_intel, aiIntelRefreshTick, operatorSession]);
  const aiIntelGeoJSON = useMemo(
    () => (activeLayers.ai_intel ? buildAIIntelGeoJSON(aiIntelPins, data) : null),
    [activeLayers.ai_intel, aiIntelPins, data],
  );

  const ukraineAlertsGeoJSON = useMemo(
    () => (activeLayers.ukraine_alerts ? buildUkraineAlertsGeoJSON(data?.ukraine_alerts) : null),
    [activeLayers.ukraine_alerts, data?.ukraine_alerts],
  );

  const ukraineAlertLabelsGeoJSON = useMemo(
    () => (activeLayers.ukraine_alerts ? buildUkraineAlertLabelsGeoJSON(data?.ukraine_alerts) : null),
    [activeLayers.ukraine_alerts, data?.ukraine_alerts],
  );

  const weatherAlertsGeoJSON = useMemo(
    () => (activeLayers.weather_alerts ? buildWeatherAlertsGeoJSON(data?.weather_alerts) : null),
    [activeLayers.weather_alerts, data?.weather_alerts],
  );

  const weatherAlertLabelsGeoJSON = useMemo(
    () => (activeLayers.weather_alerts ? buildWeatherAlertLabelsGeoJSON(data?.weather_alerts) : null),
    [activeLayers.weather_alerts, data?.weather_alerts],
  );

  // Sentinel Hub — tile URL (only built when layer is active + credentials are set)
  const sentinelTileUrl = useMemo(() => {
    if (!activeLayers.sentinel_hub) return null;
    if (!hasSentinelCredentials()) return null;
    return buildSentinelTileUrl(sentinelPreset || 'TRUE-COLOR', sentinelDate || '');
  }, [activeLayers.sentinel_hub, sentinelPreset, sentinelDate]);

  // Register sentinel:// custom protocol for Process API tile fetching
  useEffect(() => {
    registerSentinelProtocol(maplibregl);
  }, []);

  // Pre-fetch Sentinel Hub token when layer is toggled on
  useEffect(() => {
    if (!activeLayers.sentinel_hub) return;
    getSentinelToken().catch((err) => console.warn('Sentinel Hub token error:', err));
  }, [activeLayers.sentinel_hub, sentinelPreset, sentinelDate]);

  // Initialize images/sources as soon as the local style is available.
  // Do not wait for remote basemap tiles to load, because blocked tile hosts
  // would otherwise prevent the map "load" event from ever firing.
  const initializeMap = useCallback((map: maplibregl.Map) => {
    if (mapInitRef.current === map) return;
    mapInitRef.current = map;

    // Track which images are still loading so we can retry on styleimagemissing
    const pendingImages: Record<string, string> = {};

    const loadImg = (id: string, url: string) => {
      if (!map.hasImage(id)) {
        pendingImages[id] = url;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = url;
        img.onload = () => {
          if (!map.hasImage(id)) map.addImage(id, img);
          delete pendingImages[id];
        };
      }
    };

    // Suppress "image not found" warnings — retry when the async load finishes
    map.on('styleimagemissing', (ev: maplibregl.MapStyleImageMissingEvent) => {
      const id = ev.id;
      const url = pendingImages[id];
      if (url) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = url;
        img.onload = () => {
          if (!map.hasImage(id)) map.addImage(id, img);
          delete pendingImages[id];
        };
      }
    });

    // AI Intel teardrop pin icons — one per category color
    for (const [id, url] of getAllPinIcons()) {
      loadImg(id, url);
    }

    // Critical icons — needed immediately for default-on layers
    loadImg('svgPlaneCyan', svgPlaneCyan);
    loadImg('svgPlaneYellow', svgPlaneYellow);
    loadImg('svgPlaneOrange', svgPlaneOrange);
    loadImg('svgPlanePurple', svgPlanePurple);
    loadImg('svgHeli', svgHeli);
    loadImg('svgHeliCyan', svgHeliCyan);
    loadImg('svgHeliDimCyan', svgHeliDimCyan);
    loadImg('svgHeliOrange', svgHeliOrange);
    loadImg('svgHeliPurple', svgHeliPurple);
    loadImg('svgHeliSlate', svgHeliSlate);
    loadImg('svgHeliAmber', svgHeliAmber);
    loadImg('svgHeliBlue', svgHeliBlue);
    loadImg('svgHeliLime', svgHeliLime);
    loadImg('svgFighter', svgFighter);
    loadImg('svgTanker', svgTanker);
    loadImg('svgRecon', svgRecon);
    loadImg('svgAirlinerCyan', svgAirlinerCyan);
    loadImg('svgAirlinerDimCyan', svgAirlinerDimCyan);
    loadImg('svgAirlinerOrange', svgAirlinerOrange);
    loadImg('svgAirlinerPurple', svgAirlinerPurple);
    loadImg('svgAirlinerSlate', svgAirlinerSlate);
    loadImg('svgAirlinerYellow', svgAirlinerYellow);
    loadImg('svgAirlinerAmber', svgAirlinerAmber);
    loadImg('svgTurbopropCyan', svgTurbopropCyan);
    loadImg('svgTurbopropDimCyan', svgTurbopropDimCyan);
    loadImg('svgTurbopropOrange', svgTurbopropOrange);
    loadImg('svgTurbopropPurple', svgTurbopropPurple);
    loadImg('svgTurbopropSlate', svgTurbopropSlate);
    loadImg('svgTurbopropYellow', svgTurbopropYellow);
    loadImg('svgTurbopropAmber', svgTurbopropAmber);
    loadImg('svgBizjetCyan', svgBizjetCyan);
    loadImg('svgBizjetDimCyan', svgBizjetDimCyan);
    loadImg('svgBizjetOrange', svgBizjetOrange);
    loadImg('svgBizjetPurple', svgBizjetPurple);
    loadImg('svgBizjetSlate', svgBizjetSlate);
    loadImg('svgBizjetYellow', svgBizjetYellow);
    loadImg('svgBizjetAmber', svgBizjetAmber);
    loadImg('svgAirlinerGrey', svgAirlinerGrey);
    loadImg('svgTurbopropGrey', svgTurbopropGrey);
    loadImg('svgBizjetGrey', svgBizjetGrey);
    loadImg('svgHeliGrey', svgHeliGrey);
    loadImg('svgShipGray', svgShipGray);
    loadImg('svgShipRed', svgShipRed);
    loadImg('svgShipYellow', svgShipYellow);
    loadImg('svgShipBlue', svgShipBlue);
    loadImg('svgShipWhite', svgShipWhite);
    loadImg('svgShipPink', svgShipPink);
    loadImg('svgShipGreyBlue', svgShipGreyBlue);
    loadImg('svgShipAmber', svgShipAmber);
    loadImg('svgCarrier', svgCarrier);
    loadImg('svgWarning', svgWarning);
    loadImg('icon-threat', svgThreat);

    // Deferred icons — for off-by-default layers and rare variants
    // Loaded in next frame to avoid blocking initial map render
    setTimeout(() => {
      loadImg('svgRadioTower', svgRadioTower);
      loadImg('svgSatDish', svgSatDish);
      loadImg('svgLoRaSat', svgLoRaSat);
      loadImg('svgScannerTower', svgScannerTower);
      loadImg('svgLiveTv', "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2230%22%20height%3D%2230%22%20viewBox%3D%220%200%2030%2030%22%3E%3Ccircle%20cx%3D%2215%22%20cy%3D%2215%22%20r%3D%2214%22%20fill%3D%22%23111a05%22%20stroke%3D%22%23a3e635%22%20stroke-width%3D%221.6%22%2F%3E%3Cpath%20d%3D%22M11%208.5l4%203.5%204-3.5%22%20fill%3D%22none%22%20stroke%3D%22%23bef264%22%20stroke-width%3D%221.6%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%2F%3E%3Crect%20x%3D%227.5%22%20y%3D%2212%22%20width%3D%2215%22%20height%3D%2210%22%20rx%3D%222%22%20fill%3D%22%23a3e635%22%2F%3E%3Crect%20x%3D%229.5%22%20y%3D%2214%22%20width%3D%2211%22%20height%3D%226%22%20rx%3D%221%22%20fill%3D%22%23111a05%22%2F%3E%3Ccircle%20cx%3D%2215%22%20cy%3D%2217%22%20r%3D%221.4%22%20fill%3D%22%23bef264%22%2F%3E%3C%2Fsvg%3E");
      loadImg('svgRadioStation', "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%3E%3Ccircle%20cx%3D%2212%22%20cy%3D%2212%22%20r%3D%2211%22%20fill%3D%22%23140f24%22%20stroke%3D%22%23a78bfa%22%20stroke-width%3D%221.4%22%2F%3E%3Ccircle%20cx%3D%2212%22%20cy%3D%2212%22%20r%3D%222.2%22%20fill%3D%22%23c4b5fd%22%2F%3E%3Cpath%20d%3D%22M8.2%208.2a5.4%205.4%200%200%200%200%207.6M15.8%208.2a5.4%205.4%200%200%201%200%207.6%22%20fill%3D%22none%22%20stroke%3D%22%23a78bfa%22%20stroke-width%3D%221.5%22%20stroke-linecap%3D%22round%22%2F%3E%3Cpath%20d%3D%22M5.6%205.6a9%209%200%200%200%200%2012.8M18.4%205.6a9%209%200%200%201%200%2012.8%22%20fill%3D%22none%22%20stroke%3D%22%23a78bfa%22%20stroke-opacity%3D%220.55%22%20stroke-width%3D%221.3%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E");
      loadImg('svgPlanePink', svgPlanePink);
      loadImg('svgPlaneAlertRed', svgPlaneAlertRed);
      loadImg('svgPlaneDarkBlue', svgPlaneDarkBlue);
      loadImg('svgPlaneWhiteAlert', svgPlaneWhiteAlert);
      loadImg('svgPlaneBlack', svgPlaneBlack);
      loadImg('svgHeliPink', svgHeliPink);
      loadImg('svgHeliAlertRed', svgHeliAlertRed);
      loadImg('svgHeliDarkBlue', svgHeliDarkBlue);
      loadImg('svgHeliWhiteAlert', svgHeliWhiteAlert);
      loadImg('svgHeliBlack', svgHeliBlack);
      loadImg('svgPotusPlane', svgPotusPlane);
      loadImg('svgPotusHeli', svgPotusHeli);
      loadImg('svgAirlinerPink', svgAirlinerPink);
      loadImg('svgAirlinerRed', svgAirlinerRed);
      loadImg('svgAirlinerDarkBlue', svgAirlinerDarkBlue);
      loadImg('svgAirlinerBlue', svgAirlinerBlue);
      loadImg('svgAirlinerLime', svgAirlinerLime);
      loadImg('svgAirlinerBlack', svgAirlinerBlack);
      loadImg('svgAirlinerWhite', svgAirlinerWhite);
      loadImg('svgTurbopropPink', svgTurbopropPink);
      loadImg('svgTurbopropRed', svgTurbopropRed);
      loadImg('svgTurbopropDarkBlue', svgTurbopropDarkBlue);
      loadImg('svgTurbopropBlue', svgTurbopropBlue);
      loadImg('svgTurbopropLime', svgTurbopropLime);
      loadImg('svgTurbopropBlack', svgTurbopropBlack);
      loadImg('svgTurbopropWhite', svgTurbopropWhite);
      loadImg('svgBizjetPink', svgBizjetPink);
      loadImg('svgBizjetRed', svgBizjetRed);
      loadImg('svgBizjetDarkBlue', svgBizjetDarkBlue);
      loadImg('svgBizjetBlue', svgBizjetBlue);
      loadImg('svgBizjetLime', svgBizjetLime);
      loadImg('svgBizjetBlack', svgBizjetBlack);
      loadImg('svgBizjetWhite', svgBizjetWhite);
      loadImg('svgDrone', svgDrone);
      loadImg('svgCctv', svgCctv);
      loadImg('icon-liveua-yellow', svgTriangleYellow);
      loadImg('icon-liveua-red', svgTriangleRed);
      loadImg('icon-aprs-triangle', svgTrianglePink);
      loadImg('icon-mesh-triangle', svgTriangleGreen);
      // FIRMS fire icons
      loadImg('fire-yellow', svgFireYellow);
      loadImg('fire-orange', svgFireOrange);
      loadImg('fire-red', svgFireRed);
      loadImg('fire-darkred', svgFireDarkRed);
      loadImg('fire-routine', svgFireRoutine);
      loadImg('fire-burning', svgFireBurning);
      loadImg('fire-cluster-sm', svgFireClusterSmall);
      loadImg('fire-cluster-md', svgFireClusterMed);
      loadImg('fire-cluster-lg', svgFireClusterLarge);
      loadImg('fire-cluster-xl', svgFireClusterXL);
      loadImg('fire-cluster-routine', svgFireClusterRoutine);
      loadImg('fire-cluster-burning', svgFireClusterBurning);
      // Data center icon
      loadImg('datacenter', svgDataCenter);
      // Power plant icon
      loadImg('power-plant', svgPowerPlant);
      // Satellite mission-type icons
      loadImg('sat-mil', makeSatSvg('#ff3333'));
      loadImg('sat-sar', makeSatSvg('#00e5ff'));
      loadImg('sat-sigint', makeSatSvg('#ffffff'));
      loadImg('sat-nav', makeSatSvg('#4488ff'));
      loadImg('sat-ew', makeSatSvg('#ff00ff'));
      loadImg('sat-com', makeSatSvg('#44ff44'));
      loadImg('sat-station', makeSatSvg('#ffdd00'));
      loadImg('sat-gen', makeSatSvg('#aaaaaa'));
      // ISS special icon (larger, with built-in halo ring)
      loadImg('sat-iss', makeISSSvg());
      // Train icons
      loadImg('train-amtrak', makeTrainSvg('#ffffff'));
      loadImg('train-fin', makeTrainSvg('#ffffff'));
      // Military base icons (square with X or circle)
      for (const spec of MILBASE_ICON_SPECS) {
        loadImg(
          spec.id,
          spec.svg ?? (spec.shape === 'circle'
            ? makeMilBaseCircleSvg(spec.fill, spec.inner)
            : makeMilBaseSvg(spec.fill, spec.inner)),
        );
      }
      // Volcano icons (triangle cone)
      for (const spec of VOLCANO_ICON_SPECS) {
        loadImg(spec.id, makeVolcanoSvg(spec.fill));
      }
      // Weather alert icons
      for (const spec of WEATHER_ICON_SPECS) {
        loadImg(spec.id, spec.svg);
      }
      // CrowdThreat category icons
      for (const spec of CT_ICON_SPECS) {
        loadImg(spec.id, spec.svg);
      }
      // UAP (UFO) icons — individual + cluster
      loadImg('ufo-icon', makeUfoSvg());
      loadImg('ufo-cluster', makeUfoClusterSvg());
      // Wastewater water drop icons — individual + cluster
      loadImg('ww-clean', makeWaterDropSvg('#00e5ff'));
      loadImg('ww-alert', makeWaterDropSvg('#ff2222', '#ff4444'));
      loadImg('ww-stale', makeWaterDropSvg('#556677'));
      loadImg('ww-cluster', makeWaterDropClusterSvg('#00e5ff'));
    }, 0);

  }, []);

  // Load Images into the Map Style once loaded
  const onMapLoad = useCallback((e: { target: maplibregl.Map }) => {
    if (theme !== 'light') applyBasemapPalette(e.target, basemapPalette);
    initializeMap(e.target);
    syncGlobeSky(e.target, isGlobe);
    ensureAltitudeLayerRef.current?.(e.target);
    setMapReady(true);
  }, [initializeMap, theme, basemapPalette, isGlobe]);

  const onMapStyleData = useCallback((e: { target: maplibregl.Map }) => {
    if (theme !== 'light') applyBasemapPalette(e.target, basemapPalette);
    initializeMap(e.target);
    syncGlobeSky(e.target, isGlobe);
    // A basemap switch drops custom layers; put the 3D layer back.
    ensureAltitudeLayerRef.current?.(e.target);
    setMapReady(true);
  }, [initializeMap, theme, basemapPalette, isGlobe]);

  // The atmosphere glow belongs to the globe only; the flat map keeps its plain look.
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map) return;
    if (theme !== 'light') applyBasemapPalette(map, basemapPalette);
    syncGlobeSky(map, isGlobe);
  }, [isGlobe, theme, basemapPalette]);

  // Recover cleanly from GPU / WebGL context loss (e.g. Edge/Windows GPU sleep or driver reset)
  // instead of leaving the 3D globe canvas stranded as a blank starry sky.
  const webglRecoveryOptsRef = useRef({ isGlobe, theme, basemapPalette });
  useEffect(() => {
    webglRecoveryOptsRef.current = { isGlobe, theme, basemapPalette };
  }, [isGlobe, theme, basemapPalette]);

  useEffect(() => {
    if (!mapReady) return;
    const map = mapRef.current?.getMap();
    const canvas = map?.getCanvas?.();
    if (!map || !canvas) return;
    const onLost = (evt: Event) => {
      evt.preventDefault();
    };
    const onRestored = () => {
      const opts = webglRecoveryOptsRef.current;
      recoverMapWebglContext(map, {
        isGlobe: opts.isGlobe,
        theme: opts.theme,
        basemapPalette: opts.basemapPalette,
        customLayerIds: [ALTITUDE_LAYER_ID, GLOBE_NIGHT_LAYER_ID],
        ensureCustomLayers: (m) => ensureAltitudeLayerRef.current?.(m),
      });
    };
    canvas.addEventListener('webglcontextlost', onLost, false);
    canvas.addEventListener('webglcontextrestored', onRestored, false);
    return () => {
      canvas.removeEventListener('webglcontextlost', onLost, false);
      canvas.removeEventListener('webglcontextrestored', onRestored, false);
    };
  }, [mapReady]);



  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (map) {
      initializeMap(map);
      setMapReady(true);
    }
  }, [initializeMap, theme]);

  // Build a set of tracked icao24s to exclude from other flight layers
  const trackedFlights = data?.tracked_flights;
  const trackedIcaoSet = useMemo(() => {
    const s = new Set<string>();
    if (trackedFlights) {
      for (const t of trackedFlights) {
        if (t.icao24) s.add(t.icao24.toLowerCase());
      }
    }
    return s;
  }, [trackedFlights]);

  // Satellite GeoJSON with interpolated positions
  const satellitesGeoJSON = useMemo(
    () => {
      void interpTick;
      // On the globe satellites sit high above the ground, so one over an off-screen ground
      // point can still be in view: keep them all (a few hundred) instead of culling.
      const keep = isGlobe ? () => true : inView;
      return activeLayers.satellites ? buildSatellitesGeoJSON(data?.satellites, keep, interpSat) : null;
    },
    [activeLayers.satellites, data?.satellites, inView, interpSat, interpTick, isGlobe],
  );

  const commConfig = useMemo<FlightLayerConfig>(
    () => ({
      colorMap: COLOR_MAP_COMMERCIAL,
      groundedMap: GROUNDED_ICON_MAP,
      typeLabel: 'flight',
      idPrefix: 'flight-',
      useTrackHeading: true,
    }),
    [],
  );
  const privConfig = useMemo<FlightLayerConfig>(
    () => ({
      colorMap: COLOR_MAP_PRIVATE,
      groundedMap: GROUNDED_ICON_MAP,
      typeLabel: 'private_flight',
      idPrefix: 'pflight-',
    }),
    [],
  );
  const jetsConfig = useMemo<FlightLayerConfig>(
    () => ({
      colorMap: COLOR_MAP_JETS,
      groundedMap: GROUNDED_ICON_MAP,
      typeLabel: 'private_jet',
      idPrefix: 'pjet-',
    }),
    [],
  );
  const milConfig = useMemo<FlightLayerConfig>(
    () => ({
      colorMap: COLOR_MAP_MILITARY,
      groundedMap: GROUNDED_ICON_MAP,
      typeLabel: 'military_flight',
      idPrefix: 'mflight-',
      milSpecialMap: MIL_SPECIAL_MAP,
    }),
    [],
  );

  const shipsLayerEnabled = backendViewportSyncEnabled;
  const sigintLayerEnabled = activeLayers.sigint_meshtastic || activeLayers.sigint_aprs;
  const globalIncidentsEnabled = activeLayers.global_incidents;

  const dynamicCommercialFlights = activeLayers.flights ? data?.commercial_flights : undefined;
  const dynamicPrivateFlights = activeLayers.private ? data?.private_flights : undefined;
  const dynamicPrivateJets = activeLayers.jets ? data?.private_jets : undefined;
  const dynamicMilitaryFlights = activeLayers.military ? data?.military_flights : undefined;
  const dynamicTrackedFlights = activeLayers.tracked ? data?.tracked_flights : undefined;
  const dynamicShips = shipsLayerEnabled ? data?.ships : undefined;
  const dynamicSigint = sigintLayerEnabled ? data?.sigint : undefined;

  const staticCctv = activeLayers.cctv ? data?.cctv : undefined;
  const staticKiwisdr = activeLayers.kiwisdr ? data?.kiwisdr : undefined;
  const staticPskReporter = activeLayers.psk_reporter ? data?.psk_reporter : undefined;
  const staticSatnogsStations = activeLayers.satnogs ? data?.satnogs_stations : undefined;
  const staticScanners = activeLayers.scanners ? data?.scanners : undefined;
  const liveTvGeoJSON = useMemo(
    () => (activeLayers.live_tv ? buildLiveTvGeoJSON(data?.live_tv) : null),
    [activeLayers.live_tv, data?.live_tv],
  );
  const radioStationsGeoJSON = useMemo(
    () => (activeLayers.radio_stations ? buildRadioStationGeoJSON(data?.radio_stations) : null),
    [activeLayers.radio_stations, data?.radio_stations],
  );
  // TV and radio markers open their own player windows instead of a map popup.
  useEffect(() => {
    if (selectedEntity?.type === 'live_tv') {
      const country = data?.live_tv?.find((c) => c.id === selectedEntity.id);
      if (country) {
        const p = mapRef.current?.project([country.lng, country.lat]);
        openLiveTvWindow({ countryCode: country.country, seed: country, anchor: p ? { x: p.x, y: p.y } : undefined });
      }
      onEntityClick?.(null);
    } else if (selectedEntity?.type === 'radio_station') {
      const station = data?.radio_stations?.find((s) => s.id === selectedEntity.id);
      if (station && station.lat != null && station.lng != null) {
        const p = mapRef.current?.project([station.lng, station.lat]);
        openRadioWindow({ station, anchor: p ? { x: p.x, y: p.y } : undefined });
      } else if (station) {
        openRadioWindow({ station });
      }
      onEntityClick?.(null);
    }
  }, [selectedEntity, data?.live_tv, data?.radio_stations, onEntityClick]);
  const staticFirmsFires = activeLayers.firms ? data?.firms_fires : undefined;
  const staticInternetOutages = activeLayers.internet_outages ? data?.internet_outages : undefined;
  const staticDatacenters = activeLayers.datacenters ? data?.datacenters : undefined;
  const staticPowerPlants = activeLayers.power_plants ? data?.power_plants : undefined;
  const staticViirsChangeNodes = activeLayers.viirs_nightlights ? data?.viirs_change_nodes : undefined;
  const staticMilitaryBases = activeLayers.military_bases ? data?.military_bases : undefined;
  const staticGdelt = globalIncidentsEnabled ? data?.gdelt : undefined;
  const staticLiveuamap = globalIncidentsEnabled ? data?.liveuamap : undefined;
  const staticAirQuality = activeLayers.air_quality ? data?.air_quality : undefined;
  const staticVolcanoes = activeLayers.volcanoes ? data?.volcanoes : undefined;
  const staticFishingActivity = activeLayers.fishing_activity ? data?.fishing_activity : undefined;
  const staticTrains = activeLayers.trains ? data?.trains : undefined;
  const staticUapSightings = activeLayers.uap_sightings ? data?.uap_sightings : undefined;
  const staticWastewater = activeLayers.wastewater ? data?.wastewater : undefined;
  const staticCrowdthreat = activeLayers.crowdthreat ? data?.crowdthreat : undefined;
  const staticMalwareThreats = activeLayers.malware_c2 ? data?.malware_threats?.threats : undefined;
  const staticTelegramOsintPosts = activeLayers.telegram_osint
    ? data?.telegram_osint?.posts
    : undefined;

  const [submarineCablesGeoJSON, setSubmarineCablesGeoJSON] = useState<GeoJSON.FeatureCollection | null>(null);
  useEffect(() => {
    if (!activeLayers.submarine_cables) {
      setSubmarineCablesGeoJSON(null);
      return;
    }
    let cancelled = false;
    fetch('/data/submarine-cables.json')
      .then((r) => r.json())
      .then((geo) => {
        if (!cancelled) setSubmarineCablesGeoJSON(sanitizeSubmarineCables(geo));
      })
      .catch(() => {
        if (!cancelled) setSubmarineCablesGeoJSON(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLayers.submarine_cables]);

  const dynamicMapLayers = useDynamicMapLayersWorker(
    {
      commercialFlights: dynamicCommercialFlights,
      privateFlights: dynamicPrivateFlights,
      privateJets: dynamicPrivateJets,
      militaryFlights: dynamicMilitaryFlights,
      trackedFlights: dynamicTrackedFlights,
      ships: dynamicShips,
      sigint: dynamicSigint,
      commConfig,
      privConfig,
      jetsConfig,
      milConfig,
    },
    [
      dynamicCommercialFlights,
      dynamicPrivateFlights,
      dynamicPrivateJets,
      dynamicMilitaryFlights,
      dynamicTrackedFlights,
      dynamicShips,
      dynamicSigint,
      commConfig,
      privConfig,
      jetsConfig,
      milConfig,
    ],
    {
      bounds: mapBounds,
      serverBboxScoped: getLiveDataBounds() !== null,
      // Worker stamps base positions; main-thread applyDynamicLayerInterp
      // dead-reckons between polls without rebuilding FeatureCollections.
      dtSeconds: 0,
      trackedIcaos: Array.from(trackedIcaoSet),
      activeLayers: {
        flights: activeLayers.flights,
        private: activeLayers.private,
        jets: activeLayers.jets,
        military: activeLayers.military,
        tracked: activeLayers.tracked,
        ships_military: activeLayers.ships_military,
        ships_cargo: activeLayers.ships_cargo,
        ships_civilian: activeLayers.ships_civilian,
        ships_passenger: activeLayers.ships_passenger,
        ships_tracked_yachts: activeLayers.ships_tracked_yachts,
        sigint_meshtastic: activeLayers.sigint_meshtastic,
        sigint_aprs: activeLayers.sigint_aprs,
      },
      activeFilters: activeFilters || {},
    },
    [
      mapBounds,
      trackedIcaoSet,
      activeLayers.flights,
      activeLayers.private,
      activeLayers.jets,
      activeLayers.military,
      activeLayers.tracked,
      activeLayers.ships_military,
      activeLayers.ships_cargo,
      activeLayers.ships_civilian,
      activeLayers.ships_passenger,
      activeLayers.ships_tracked_yachts,
      activeLayers.sigint_meshtastic,
      activeLayers.sigint_aprs,
      activeFilters,
    ],
  );

  const interpolatedDynamicMapLayers = useMemo(
    () => {
      void interpTick;
      return applyDynamicLayerInterp(dynamicMapLayers, dtSeconds.current);
    },
    [dynamicMapLayers, interpTick, dtSeconds],
  );

  const {
    commercialFlightsGeoJSON: commFlightsGeoJSON,
    privateFlightsGeoJSON: privFlightsGeoJSON,
    privateJetsGeoJSON: privJetsGeoJSON,
    militaryFlightsGeoJSON: milFlightsGeoJSON,
    trackedFlightsGeoJSON,
    shipsGeoJSON,
    meshtasticGeoJSON,
    aprsGeoJSON,
  } = interpolatedDynamicMapLayers;

  // Label subjects follow the worker output (pre-interp, stable between
  // rebuilds) so labels track the same data filters as the icons.
  const trackedFlightsForLabels = useMemo(
    () => trackedFlightsWithIcons(data?.tracked_flights, dynamicMapLayers.trackedFlightsGeoJSON),
    [data?.tracked_flights, dynamicMapLayers.trackedFlightsGeoJSON],
  );
  const shipsForYachtLabels = useMemo(
    () => shipsWithIcons(data?.ships, dynamicMapLayers.shipsGeoJSON),
    [data?.ships, dynamicMapLayers.shipsGeoJSON],
  );

  const staticMapLayers = useStaticMapLayersWorker(
    {
      cctv: staticCctv,
      kiwisdr: staticKiwisdr,
      pskReporter: staticPskReporter,
      satnogsStations: staticSatnogsStations,
      scanners: staticScanners,
      firmsFires: staticFirmsFires,
      internetOutages: staticInternetOutages,
      datacenters: staticDatacenters,
      powerPlants: staticPowerPlants,
      viirsChangeNodes: staticViirsChangeNodes,
      militaryBases: staticMilitaryBases,
      gdelt: staticGdelt,
      liveuamap: staticLiveuamap,
      airQuality: staticAirQuality,
      volcanoes: staticVolcanoes,
      fishingActivity: staticFishingActivity,
      ships: data?.ships,
      trains: staticTrains,
      uapSightings: staticUapSightings,
      wastewater: staticWastewater,
      crowdthreat: staticCrowdthreat,
      malwareThreats: staticMalwareThreats,
      telegramOsintPosts: staticTelegramOsintPosts,
    },
    [
      staticCctv,
      staticKiwisdr,
      staticPskReporter,
      staticSatnogsStations,
      staticScanners,
      staticFirmsFires,
      staticInternetOutages,
      staticDatacenters,
      staticPowerPlants,
      staticViirsChangeNodes,
      staticMilitaryBases,
      staticGdelt,
      staticLiveuamap,
      staticAirQuality,
      staticVolcanoes,
      staticFishingActivity,
      data?.ships,
      staticTrains,
      staticUapSightings,
      staticWastewater,
      staticCrowdthreat,
      staticMalwareThreats,
      staticTelegramOsintPosts,
      mapZoom,
    ],
    {
      bounds: mapBounds,
      activeLayers: {
        cctv: activeLayers.cctv,
        kiwisdr: activeLayers.kiwisdr,
        psk_reporter: activeLayers.psk_reporter,
        satnogs: activeLayers.satnogs,
        scanners: activeLayers.scanners,
        firms: activeLayers.firms,
        internet_outages: activeLayers.internet_outages,
        datacenters: activeLayers.datacenters,
        power_plants: activeLayers.power_plants,
        viirs_nightlights: activeLayers.viirs_nightlights,
        military_bases: activeLayers.military_bases,
        global_incidents: activeLayers.global_incidents,
        air_quality: activeLayers.air_quality,
        volcanoes: activeLayers.volcanoes,
        fishing_activity: activeLayers.fishing_activity,
        trains: activeLayers.trains,
        uap_sightings: activeLayers.uap_sightings,
        wastewater: activeLayers.wastewater,
        crowdthreat: activeLayers.crowdthreat,
        malware_c2: activeLayers.malware_c2,
        telegram_osint: activeLayers.telegram_osint,
      },
    },
    [
      mapBounds,
      activeLayers.cctv,
      activeLayers.kiwisdr,
      activeLayers.psk_reporter,
      activeLayers.satnogs,
      activeLayers.scanners,
      activeLayers.firms,
      activeLayers.internet_outages,
      activeLayers.datacenters,
      activeLayers.power_plants,
      activeLayers.viirs_nightlights,
      activeLayers.military_bases,
      activeLayers.global_incidents,
      activeLayers.air_quality,
      activeLayers.volcanoes,
      activeLayers.fishing_activity,
      activeLayers.trains,
      activeLayers.uap_sightings,
      activeLayers.wastewater,
      activeLayers.crowdthreat,
      activeLayers.malware_c2,
      activeLayers.telegram_osint,
    ],
  );

  const {
    cctvGeoJSON,
    kiwisdrGeoJSON,
    pskReporterGeoJSON,
    satnogsGeoJSON,
    scannerGeoJSON,
    firmsGeoJSON,
    internetOutagesGeoJSON,
    dataCentersGeoJSON,
    powerPlantsGeoJSON,
    viirsChangeNodesGeoJSON,
    militaryBasesGeoJSON,
    gdeltGeoJSON,
    liveuaGeoJSON,
    airQualityGeoJSON,
    volcanoesGeoJSON,
    fishingGeoJSON,
    trainsGeoJSON,
    uapSightingsGeoJSON,
    wastewaterGeoJSON,
    crowdthreatGeoJSON,
    malwareGeoJSON,
    telegramOsintGeoJSON,
  } = staticMapLayers;

  const telegramOsintGeoJSONPlaced = useMemo(
    () => applyTelegramAlertAvoidance(telegramOsintGeoJSON, data?.news),
    [telegramOsintGeoJSON, data?.news],
  );

  // Extract cluster label positions via shared hook
  const shipClusters = useClusterLabels(mapRef, 'ships-clusters-layer', shipsGeoJSON);
  const eqClusters = useClusterLabels(mapRef, 'eq-clusters-layer', earthquakesGeoJSON);

  // Carriers bypass the worker, so apply the operator's vessel filters here.
  const carrierShips = useMemo(
    () => (activeLayers.ships_military ? filterShipsByActiveFilters(data?.ships, activeFilters) : []),
    [activeLayers.ships_military, data?.ships, activeFilters],
  );
  const carriersGeoJSON = useMemo(
    () => (activeLayers.ships_military ? buildCarriersGeoJSON(carrierShips) : null),
    [activeLayers.ships_military, carrierShips],
  );

  // SAR anomaly pins (Mode B) + AOI watchbox circles.  AOIs render whenever
  // the SAR layer is on; anomalies only appear when Mode B has produced
  // something.  The render path is fully imperative via useImperativeSource.
  //
  // AOIs come from their own endpoint (/api/sar/aois) rather than the
  // dashboard payload because they're operator-managed metadata, not a
  // polled feed — the list rarely changes and we don't want to bloat
  // dashboard responses with it.
  const [sarAoisList, setSarAoisList] = useState<
    import('@/types/dashboard').SarAoi[]
  >([]);
  useEffect(() => {
    if (!activeLayers.sar) return;
    let cancelled = false;
    const run = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/sar/aois`, {
          credentials: 'include',
        });
        if (!res.ok || cancelled) return;
        const body = await res.json();
        if (!cancelled && Array.isArray(body?.aois)) {
          setSarAoisList(body.aois);
        }
      } catch {
        // ignore — AOIs are a nice-to-have
      }
    };
    run();
    // Refresh every 2 minutes while the layer is on so operator edits
    // propagate without a full page reload.
    const iv = setInterval(run, 120_000);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
  }, [activeLayers.sar, sarAoiListVersion]);

  const sarAnomaliesGeoJSON = useMemo(
    () => (activeLayers.sar ? buildSarAnomaliesGeoJSON(data?.sar_anomalies) : null),
    [activeLayers.sar, data?.sar_anomalies],
  );
  const sarAoisGeoJSON = useMemo(
    () => (activeLayers.sar ? buildSarAoisGeoJSON(sarAoisList) : null),
    [activeLayers.sar, sarAoisList],
  );

  const altitudeLayerRef = useRef<AltitudeObjectsLayer | null>(null);
  /** Globe: where an aircraft's 3D model is on screen, for the name under it. */
  const drawnModelPoint = useCallback((id: string) => altitudeLayerRef.current?.aircraftScreenPoint(id) ?? null, []);
  const getSelectedEntityLiveCoords = useCallback(
    (entity: ReturnType<typeof findSelectedEntity>): [number, number] | null => {
      if (!entity || entity.lat == null || entity.lng == null) return null;
      // Globe: under the 3D model as drawn (moved on the GPU), so rings and route sit there.
      const drawn = isGlobe ? altitudeLayerRef.current?.selectedLngLat() : null;
      if (drawn) return drawn;
      switch (selectedEntity?.type) {
        case 'ship':
          return interpShip(entity);
        case 'flight':
        case 'private_flight':
        case 'military_flight':
        case 'private_jet':
        case 'tracked_flight':
        case 'uav':
          return interpFlight(entity);
        default:
          return [entity.lng, entity.lat];
      }
    },
    [interpFlight, interpShip, selectedEntity?.type, isGlobe],
  );

  const activeRouteGeoJSON = useMemo(() => {
    void interpTick;
    const entity = findSelectedEntity(selectedEntity, data);
    if (!entity) return null;

    const currentLoc = getSelectedEntityLiveCoords(entity) ?? [entity.lng, entity.lat];
    let originLoc = 'origin_loc' in entity ? entity.origin_loc : null;
    let destLoc = 'dest_loc' in entity ? entity.dest_loc : null;
    let originName = 'origin_name' in entity ? entity.origin_name : '';
    let destName = 'dest_name' in entity ? entity.dest_name : '';

    if (dynamicRoute && dynamicRoute.orig_loc && dynamicRoute.dest_loc) {
      originLoc = dynamicRoute.orig_loc;
      destLoc = dynamicRoute.dest_loc;
      originName = dynamicRoute.origin_name || originName;
      destName = dynamicRoute.dest_name || destName;
    }

    if (!originLoc && !destLoc) return null;

    const features: GeoJSON.Feature[] = [];
    // Extract IATA codes from "IATA: Airport Name" format
    const originCode = (originName || '').split(':')[0]?.trim() || '';
    const destCode = (destName || '').split(':')[0]?.trim() || '';

    if (originLoc) {
      features.push({
        type: 'Feature',
        properties: { type: 'route-origin' },
        geometry: { type: 'LineString', coordinates: greatCircleLine(currentLoc, originLoc) },
      });
      features.push({
        type: 'Feature',
        properties: { type: 'airport', code: originCode, role: 'DEP' },
        geometry: { type: 'Point', coordinates: originLoc },
      });
    }
    if (destLoc) {
      features.push({
        type: 'Feature',
        properties: { type: 'route-dest' },
        geometry: { type: 'LineString', coordinates: greatCircleLine(currentLoc, destLoc) },
      });
      features.push({
        type: 'Feature',
        properties: { type: 'airport', code: destCode, role: 'ARR' },
        geometry: { type: 'Point', coordinates: destLoc },
      });
    }

    if (features.length === 0) return null;
    return { type: 'FeatureCollection' as const, features };
  }, [selectedEntity, data, dynamicRoute, getSelectedEntityLiveCoords, interpTick]);

  // Trail history GeoJSON: shows where the selected unknown-route aircraft or vessel has been.
  const trailGeoJSON = useMemo(() => {
    void interpTick;
    const entity = findSelectedEntity(selectedEntity, data);
    if (!entity || selectedTrailPoints.length < 1) return null;
    if (selectedEntity && FLIGHT_SELECTION_TYPES.has(selectedEntity.type) && flightPayloadHasKnownRoute(entity)) {
      return null;
    }

    // Trails are loaded only for the selected asset to avoid open-map clutter.
    const isShipTrail = selectedEntity?.type === 'ship';
    const points = [...selectedTrailPoints];

    const currentLoc = getSelectedEntityLiveCoords(entity);
    // The server's trail can be a report ahead of the feed the aircraft is drawn from: leave
    // out points it has not reached yet along its heading (they return once it gets there),
    // so the trail never runs past the aircraft and doubles back.
    // Only points newer than the report it is drawn from can be ahead of it (a hovering or
    // turning helicopter's older points may lie "ahead" along its heading: they stay), and
    // its oldest point always stays.
    const heading = Number((entity as { heading?: number | null }).heading);
    const rep = entity as { pos_ts?: number | null; _seen_at?: number };
    const reportTs = typeof rep.pos_ts === 'number' ? rep.pos_ts : rep._seen_at;
    // At most the newest two: the server is a report or two ahead at most, and a turned
    // aircraft's newer points can all lie "ahead" along its new heading (which emptied a
    // helicopter's trail for a moment after it turned).
    if (currentLoc && Number.isFinite(heading)) {
      const h = (heading * Math.PI) / 180;
      const cosLat = Math.cos((currentLoc[1] * Math.PI) / 180);
      const keep = Math.max(1, points.length - 2);
      while (points.length > keep) {
        const p = points[points.length - 1];
        if (typeof reportTs === 'number' && typeof p.ts === 'number' && p.ts <= reportTs + 1) break;
        const dLng = ((((p.lng - currentLoc[0]) % 360) + 540) % 360) - 180;
        const ahead = dLng * cosLat * Math.sin(h) + (p.lat - currentLoc[1]) * Math.cos(h);
        if (ahead > 0.002) points.pop(); // ~200 m ahead
        else break;
      }
    }
    if (currentLoc && points.length > 0) {
      const lastPt = points[points.length - 1];
      points.push({
        lng: currentLoc[0],
        lat: currentLoc[1],
        alt: lastPt.alt,
        sog: lastPt.sog,
        ts: Date.now() / 1000,
      });
    }

    if (points.length < 2) return null;

    // Split into segments colored by altitude for gradient effect
    // Color ramp: ground(magenta) → low(blue) → mid(cyan) → high(green) → very high(yellow) → max(orange/red)
    const altToColor = (altM: number): string => {
      const ft = altM / 0.3048;
      if (ft < 1000) return '#ff44ff';     // magenta — ground/taxi
      if (ft < 5000) return '#6366f1';     // indigo — low
      if (ft < 15000) return '#22d3ee';    // cyan — mid climb/descent
      if (ft < 25000) return '#22c55e';    // green — medium
      if (ft < 35000) return '#eab308';    // yellow — high
      return '#f97316';                     // orange — cruise
    };

    const features: GeoJSON.Feature[] = [];
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      const progress = i / (points.length - 1);
      features.push({
        type: 'Feature' as const,
        properties: {
          type: 'trail',
          color: isShipTrail ? '#22d3ee' : altToColor(((a.alt ?? 0) + (b.alt ?? 0)) / 2),
          opacity: 0.4 + progress * 0.5, // older segments more transparent
          segIndex: i,
        },
        geometry: {
          type: 'LineString' as const,
          coordinates: [[a.lng, a.lat], [b.lng, b.lat]],
        },
      });
    }

    return { type: 'FeatureCollection' as const, features };
  }, [selectedEntity, data, selectedTrailPoints, getSelectedEntityLiveCoords, interpTick]);

  // Predictive vector GeoJSON: dotted line projecting ~5 min ahead based on heading + speed
  // Skip when entity has a known route (origin+dest) — the route line already shows where it's going
  // On the globe it starts at the selected model as drawn (the follow below keeps it there),
  // not at the position interpolated once a second, which trails the model by a few hundred
  // metres.
  const predictiveEntityRef = useRef<Record<string, unknown> | null>(null);
  const predictiveGeoJSON = useMemo(() => {
    void interpTick;
    predictiveEntityRef.current = null;
    const entity = findSelectedEntity(selectedEntity, data);
    if (dynamicRoute?.orig_loc || dynamicRoute?.dest_loc) {
      return null;
    }
    if (
      entity &&
      'dest_name' in entity &&
      entity.dest_name &&
      entity.dest_name !== 'UNKNOWN'
    ) {
      return null;
    }
    const currentLoc =
      (isGlobe && selectedEntity ? altitudeLayerRef.current?.selectedLngLat() : null) ??
      getSelectedEntityLiveCoords(entity);
    if (!entity || !currentLoc) return buildPredictiveGeoJSON(entity);
    predictiveEntityRef.current = entity as unknown as Record<string, unknown>;
    return buildPredictiveGeoJSON({
      ...entity,
      lng: currentLoc[0],
      lat: currentLoc[1],
    });
  }, [selectedEntity, data, dynamicRoute, getSelectedEntityLiveCoords, interpTick, isGlobe]);

  // Proximity range rings: 10nm, 50nm, 100nm around selected entity
  const proximityRingsGeoJSON = useMemo(() => {
    void interpTick;
    const entity = findSelectedEntity(selectedEntity, data);
    const currentLoc = getSelectedEntityLiveCoords(entity);
    if (!currentLoc) return null;
    return buildProximityRingsGeoJSON(currentLoc[1], currentLoc[0], [10, 50, 100]);
  }, [selectedEntity, data, getSelectedEntityLiveCoords, interpTick]);

  const news = data?.news;
  const spreadAlerts = useMemo(() => {
    if (!news) return [];
    // Limit visible alerts by zoom: at low zoom show only top threats,
    // at high zoom show more. Prevents map clutter with dozens of boxes.
    const maxAlerts = mapZoom < 4 ? 6 : mapZoom < 6 ? 10 : 16;
    const sorted = [...news].sort((a, b) => (b.risk_score || 0) - (a.risk_score || 0));
    return spreadAlertItems(sorted.slice(0, maxAlerts), mapZoom, dismissedAlerts);
  }, [news, mapZoom, dismissedAlerts]);

  // Globe: news stories sit on the ground as flat markers (a screen-space callout box would
  // hang off the planet into space); clicking one opens its callout.
  const newsGroundGeoJSON = useMemo<GeoJSON.FeatureCollection | null>(() => {
    if (!isGlobe || !activeLayers.global_incidents || !spreadAlerts.length) return null;
    return {
      type: 'FeatureCollection',
      features: spreadAlerts.map((n) => ({
        type: 'Feature' as const,
        properties: {
          id: n.alertKey,
          type: 'news',
          name: n.title,
          risk: n.risk_score || 0,
          count: n.cluster_count || 1,
        },
        geometry: { type: 'Point' as const, coordinates: [n.coords[1], n.coords[0]] },
      })),
    };
  }, [isGlobe, activeLayers.global_incidents, spreadAlerts]);

  const uavGeoJSON = useMemo(
    () => (activeLayers.military ? buildUavGeoJSON(data?.uavs, inView) : null),
    [activeLayers.military, data?.uavs, inView],
  );

  // UAV range circles removed — real ADS-B drones don't have a fixed orbit center

  const frontlineGeoJSON = useMemo(
    () => (activeLayers.ukraine_frontline ? buildFrontlineGeoJSON(data?.frontlines) : null),
    [activeLayers.ukraine_frontline, data?.frontlines],
  );

  // Interactive layer IDs for click handling
  const activeInteractiveLayerIds = [
    commFlightsGeoJSON && 'commercial-flights-layer',
    privFlightsGeoJSON && 'private-flights-layer',
    privJetsGeoJSON && 'private-jets-layer',
    milFlightsGeoJSON && 'military-flights-layer',
    shipsGeoJSON && 'ships-clusters-layer',
    shipsGeoJSON && 'ships-layer',
    carriersGeoJSON && 'carriers-layer',
    trackedFlightsGeoJSON && 'tracked-flights-layer',
    uavGeoJSON && 'uav-layer',
    newsGroundGeoJSON && 'news-ground-layer',
    (isGlobe ? telegramOsintGeoJSON : telegramOsintGeoJSONPlaced) && 'telegram-osint-layer',
    gdeltGeoJSON && 'gdelt-layer',
    liveuaGeoJSON && 'liveuamap-layer',
    frontlineGeoJSON && 'ukraine-frontline-layer',
    earthquakesGeoJSON && 'earthquakes-layer',
    satellitesGeoJSON && 'satellites-layer',
    cctvGeoJSON && 'cctv-clusters',
    cctvGeoJSON && 'cctv-cluster-count',
    cctvGeoJSON && 'cctv-layer',
    kiwisdrGeoJSON && 'kiwisdr-clusters',
    kiwisdrGeoJSON && 'kiwisdr-layer',
    pskReporterGeoJSON && 'psk-reporter-clusters',
    pskReporterGeoJSON && 'psk-reporter-layer',
    satnogsGeoJSON && 'satnogs-clusters',
    satnogsGeoJSON && 'satnogs-layer',
    tinygsGeoJSON && 'tinygs-layer',
    scannerGeoJSON && 'scanner-clusters',
    scannerGeoJSON && 'scanner-layer',
    liveTvGeoJSON && 'live-tv-layer',
    radioStationsGeoJSON && 'radio-clusters',
    radioStationsGeoJSON && 'radio-layer',
    internetOutagesGeoJSON && 'internet-outages-layer',
    dataCentersGeoJSON && 'datacenters-layer',
    powerPlantsGeoJSON && 'power-plants-layer',
    viirsChangeNodesGeoJSON && 'viirs-change-nodes-layer',
    shodanGeoJSON && 'shodan-clusters',
    shodanGeoJSON && 'shodan-cluster-count',
    shodanGeoJSON && 'shodan-layer',
    militaryBasesGeoJSON && 'military-bases-layer',
    firmsGeoJSON && 'firms-viirs-layer',
    meshtasticGeoJSON && 'meshtastic-clusters',
    meshtasticGeoJSON && 'meshtastic-cluster-count',
    meshtasticGeoJSON && 'meshtastic-circles',
    aprsGeoJSON && 'aprs-clusters',
    aprsGeoJSON && 'aprs-cluster-count',
    aprsGeoJSON && 'aprs-triangles',
    ukraineAlertsGeoJSON && 'ukraine-alerts-fill',
    weatherAlertsGeoJSON && 'weather-alerts-fill',
    weatherAlertLabelsGeoJSON && 'weather-alert-icons',
    airQualityGeoJSON && 'air-quality-layer',
    volcanoesGeoJSON && 'volcanoes-layer',
    fishingGeoJSON && 'fishing-clusters',
    fishingGeoJSON && 'fishing-layer',
    trainsGeoJSON && 'trains-layer',
    uapSightingsGeoJSON && 'uap-sightings-cluster-bg',
    uapSightingsGeoJSON && 'uap-sightings-clusters',
    uapSightingsGeoJSON && 'uap-sightings-dot',
    uapSightingsGeoJSON && 'uap-sightings-layer',
    wastewaterGeoJSON && 'wastewater-cluster-bg',
    wastewaterGeoJSON && 'wastewater-clusters',
    wastewaterGeoJSON && 'wastewater-dot',
    wastewaterGeoJSON && 'wastewater-layer',
    crowdthreatGeoJSON && 'crowdthreat-layer',
    malwareGeoJSON && 'malware-clusters',
    malwareGeoJSON && 'malware-layer',
    submarineCablesGeoJSON && 'submarine-cables-layer',
    sarAnomaliesGeoJSON && 'sar-anomalies-layer',
    sarAoisGeoJSON && 'sar-aois-fill',
    aiIntelGeoJSON && 'ai-intel-clusters',
    aiIntelGeoJSON && 'ai-intel-pin-layer',
    correlationsGeoJSON && 'corr-rf-fill',
    correlationsGeoJSON && 'corr-mil-fill',
    correlationsGeoJSON && 'corr-infra-fill',
    correlationsGeoJSON && 'corr-contra-fill',
    correlationsGeoJSON && 'corr-analysis-fill',
    gtRiskGeoJSON && 'gt-risk-heatmap',
  ].filter(Boolean) as string[];

  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map) return;

    const emphasizedLayers = [
      'uap-sightings-cluster-bg',
      'uap-sightings-clusters',
      'uap-sightings-dot',
      'uap-sightings-layer',
      'wastewater-cluster-bg',
      'wastewater-clusters',
      'wastewater-dot',
      'wastewater-layer',
    ];

    const moveEmphasizedLayersToTop = () => {
      for (const layerId of emphasizedLayers) {
        if (map.getLayer(layerId)) {
          map.moveLayer(layerId);
        }
      }
    };

    const rafId = window.requestAnimationFrame(moveEmphasizedLayersToTop);
    const timeoutId = window.setTimeout(moveEmphasizedLayersToTop, 120);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timeoutId);
    };
  }, [activeLayers.uap_sightings, activeLayers.wastewater, theme]);

  // --- Imperative source updates: bypass React reconciliation for GeoJSON layers ---
  const mapForHook = mapReady ? mapRef.current : null;
  useImperativeSource(mapForHook, 'commercial-flights', isGlobe ? null : commFlightsGeoJSON);
  useImperativeSource(mapForHook, 'private-flights', isGlobe ? null : privFlightsGeoJSON);
  useImperativeSource(mapForHook, 'private-jets', isGlobe ? null : privJetsGeoJSON);
  useImperativeSource(mapForHook, 'military-flights', isGlobe ? null : milFlightsGeoJSON);
  useImperativeSource(mapForHook, 'tracked-flights', isGlobe ? null : trackedFlightsGeoJSON);
  useImperativeSource(mapForHook, 'uavs', isGlobe ? null : uavGeoJSON);

  // Globe only: satellites and aircraft as 3D models at their real altitude, and
  // day/night shaded per pixel from the real Sun.
  const nightLayerRef = useRef<GlobeNightLayer | null>(null);
  const dayNightOn = Boolean(activeLayers.day_night);
  useEffect(() => {
    // Move the Sun every minute: day/night, satellite lighting and the sky follow it.
    if (!isGlobe) return;
    const tick = () => {
      const sun = subsolarPoint(new Date());
      nightLayerRef.current?.setSubsolarPoint(sun.lng, sun.lat);
      altitudeLayerRef.current?.setSubsolarPoint(sun.lng, sun.lat);
      const map = mapRef.current?.getMap();
      if (map) syncGlobeSky(map, true);
    };
    tick();
    const timer = window.setInterval(tick, 60_000);
    // The horizon dims when the view moves onto the night side.
    const map = mapRef.current?.getMap();
    const onMoveEnd = () => {
      if (map) syncGlobeSky(map, true);
    };
    map?.on('moveend', onMoveEnd);
    return () => {
      window.clearInterval(timer);
      map?.off('moveend', onMoveEnd);
    };
  }, [mapReady, isGlobe, dayNightOn]);
  useEffect(() => {
    if (previousProjectionRef.current === isGlobe) return;
    previousProjectionRef.current = isGlobe;
    altitudeLayerRef.current = null;
    nightLayerRef.current = null;
    setMapReady(false);
  }, [isGlobe]);
  const ensureAltitudeLayer = useCallback(
    (map: maplibregl.Map | undefined) => {
      if (!map) return;
      try {
        if (isGlobe) {
          if (!altitudeLayerRef.current) {
            const sun = subsolarPoint(new Date());
            altitudeLayerRef.current = new AltitudeObjectsLayer();
            altitudeLayerRef.current.setSubsolarPoint(sun.lng, sun.lat);
          }
          // A hot reload can leave an older layer object on the map: swap it for ours.
          const current = map.getLayer(ALTITUDE_LAYER_ID) as { implementation?: unknown } | undefined;
          if (current && current.implementation !== altitudeLayerRef.current) map.removeLayer(ALTITUDE_LAYER_ID);
          if (!map.getLayer(ALTITUDE_LAYER_ID)) map.addLayer(altitudeLayerRef.current);
          // Above every icon and cluster layer, including ones added later by a layer toggle.
          const order = map.getLayersOrder();
          if (order[order.length - 1] !== ALTITUDE_LAYER_ID) map.moveLayer(ALTITUDE_LAYER_ID);
        } else if (map.getLayer(ALTITUDE_LAYER_ID)) {
          map.removeLayer(ALTITUDE_LAYER_ID);
        }
        // On the globe always: it draws the atmosphere rim, and the day/night shading when on.
        if (isGlobe) {
          if (!nightLayerRef.current) {
            const sun = subsolarPoint(new Date());
            nightLayerRef.current = new GlobeNightLayer();
            nightLayerRef.current.setSubsolarPoint(sun.lng, sun.lat);
          }
          nightLayerRef.current.setNightVisible(dayNightOn);
          const currentNight = map.getLayer(GLOBE_NIGHT_LAYER_ID) as { implementation?: unknown } | undefined;
          if (currentNight && currentNight.implementation !== nightLayerRef.current) {
            map.removeLayer(GLOBE_NIGHT_LAYER_ID);
          }
          if (!map.getLayer(GLOBE_NIGHT_LAYER_ID)) {
            // Over land, sea, roads and buildings (buildings appear from zoom 13 and would
            // otherwise cover a city's night); under borders (so countries keep their shape at
            // night), labels and every data layer.
            const layers = map.getStyle()?.layers ?? [];
            // The basemap's own layers share the water layer's source; data layers do not.
            const base = (layers.find((l) => l.id === 'water') as { source?: string } | undefined)?.source;
            let lastGround = -1;
            layers.forEach((l, i) => {
              const src = (l as { source?: string }).source;
              if ((l.type === 'fill' || l.type === 'line') && src === base && !/boundary|admin/.test(l.id)) lastGround = i;
            });
            const firstAbove =
              lastGround >= 0
                ? layers[lastGround + 1]
                : layers.find((l) => l.type === 'symbol' || /boundary|admin/.test(l.id));
            map.addLayer(nightLayerRef.current, firstAbove?.id);
            // Airfields stay readable after dark (as lit runways do): their runways, taxiways
            // and areas go just above the night shading, in their own order.
            if (firstAbove) {
              for (const l of layers) {
                if (l.id.startsWith('aeroway') && (l.type === 'fill' || l.type === 'line')) map.moveLayer(l.id, firstAbove.id);
              }
            }
          }
        } else if (map.getLayer(GLOBE_NIGHT_LAYER_ID)) {
          map.removeLayer(GLOBE_NIGHT_LAYER_ID);
        }
      } catch {
        // Style still loading; the next styledata event retries.
      }
    },
    [isGlobe, dayNightOn],
  );
  useEffect(() => {
    if (mapReady) ensureAltitudeLayer(mapRef.current?.getMap());
  }, [mapReady, ensureAltitudeLayer]);
  useEffect(() => {
    ensureAltitudeLayerRef.current = ensureAltitudeLayer;
  }, [ensureAltitudeLayer]);
  // One object list per feed, each rebuilt only when its own feed changes; the 3D layer
  // reuses the instance data of feeds passed again unchanged.
  // Satellites from their reported positions (not the per-tick interpolated copy): the 3D
  // layer moves them along their ground track on the GPU.
  // Stamped when the satellite data itself changes. (dataTimestamp is reset in an effect,
  // after this render, so it still held the previous update's time: every satellite then
  // looked ahead of its new report, and the whole shell slowed down or faded at once.)
  // The server's own time for them is better still: the positions were computed then, and
  // reach the page up to a poll later (receipt time put every satellite seconds ahead).
  const [satStamp, setSatStamp] = useState(() =>
    serverReportTime(data?.freshness?.satellites, Date.now()),
  );
  const [satStampFor, setSatStampFor] = useState(data?.satellites);
  if (satStampFor !== data?.satellites) {
    setSatStampFor(data?.satellites);
    setSatStamp(serverReportTime(data?.freshness?.satellites, Date.now()));
  }
  const satObjs = useMemo(
    () =>
      isGlobe && activeLayers.satellites && satStampFor === data?.satellites
        ? satelliteObjects(
            buildSatellitesGeoJSON(data?.satellites, () => true, (s) => [s.lng, s.lat]),
            satStamp,
          )
        : [],
    [isGlobe, activeLayers.satellites, data?.satellites, satStamp, satStampFor],
  );
  // Amateur (TinyGS) satellites, also as 3D models at orbit height: placed from their orbits
  // and moved along the ground track on the GPU, re-placed from the orbit every 30 s.
  const [orbitTick, setOrbitTick] = useState(0);
  useEffect(() => {
    if (!isGlobe || !activeLayers.tinygs) return;
    const t = setInterval(() => setOrbitTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [isGlobe, activeLayers.tinygs]);
  const tinygsObjs = useMemo(
    () => {
      void orbitTick;
      return isGlobe && activeLayers.tinygs ? tinygsObjects(data?.tinygs_satellites, Date.now()) : [];
    },
    [isGlobe, activeLayers.tinygs, data?.tinygs_satellites, orbitTick],
  );
  // Their names, beside the models (a map label can only sit on the ground).
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!mapReady || !map || !isGlobe || !activeLayers.tinygs) return;
    return attachTinygsGlobeNames(map, () => altitudeLayerRef.current);
  }, [mapReady, isGlobe, activeLayers.tinygs]);
  // Aircraft come from the worker's last positions, not the per-tick interpolated copies:
  // the 3D layer moves them on the GPU from their report time, so a tick costs nothing.
  // Aircraft come from the worker's last positions, not the per-tick interpolated copies:
  // the 3D layer moves them on the GPU from their report time. The worker also re-sends
  // unchanged collections several times a second, so each feed rebuilds only when its
  // content changes.
  // Priority when one aircraft is in several feeds: tracked, military, jets, private, commercial.
  const trackedIds = useFeedIds(dynamicMapLayers.trackedFlightsGeoJSON, isGlobe);
  const aboveJets = useFeedIds(dynamicMapLayers.militaryFlightsGeoJSON, isGlobe, trackedIds);
  const abovePriv = useFeedIds(dynamicMapLayers.privateJetsGeoJSON, isGlobe, aboveJets);
  const aboveComm = useFeedIds(dynamicMapLayers.privateFlightsGeoJSON, isGlobe, abovePriv);
  const trackedObjs = useAircraftFeed(dynamicMapLayers.trackedFlightsGeoJSON, isGlobe, dataTimestamp);
  const milObjs = useAircraftFeed(dynamicMapLayers.militaryFlightsGeoJSON, isGlobe, dataTimestamp, trackedIds);
  const jetObjs = useAircraftFeed(dynamicMapLayers.privateJetsGeoJSON, isGlobe, dataTimestamp, aboveJets);
  const privObjs = useAircraftFeed(dynamicMapLayers.privateFlightsGeoJSON, isGlobe, dataTimestamp, abovePriv);
  const commObjs = useAircraftFeed(dynamicMapLayers.commercialFlightsGeoJSON, isGlobe, dataTimestamp, aboveComm);
  // Drones: every one (not just those in view), keyed on content, and only those not already
  // drawn from an aircraft feed (which carries their motion).
  const uavGlobeGeoJSON = useMemo(
    () => (isGlobe && activeLayers.military ? buildUavGeoJSON(data?.uavs) : null),
    [isGlobe, activeLayers.military, data?.uavs],
  );
  const allAircraftIds = useFeedIds(dynamicMapLayers.commercialFlightsGeoJSON, isGlobe, aboveComm);
  const uavObjs = useAircraftFeed(uavGlobeGeoJSON, isGlobe && !!activeLayers.military, dataTimestamp, allAircraftIds);
  useEffect(() => {
    // Worked out in tasks of their own, not inside React's commit.
    altitudeLayerRef.current?.queueObjectGroups([commObjs, privObjs, jetObjs, milObjs, trackedObjs, uavObjs, satObjs, tinygsObjs]);
  }, [mapReady, isGlobe, satObjs, tinygsObjs, commObjs, privObjs, jetObjs, milObjs, trackedObjs, uavObjs]);
  // Globe: the starfield turns a little with the view instead of staying stuck to the screen.
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map || !isGlobe) return;
    const container = map.getContainer().closest('[data-map-projection]') as HTMLElement | null;
    if (!container) return;
    const layers = 19; // star layers in globals.css; the last background layer stays put
    const move = () => {
      const c = map.getCenter();
      const b = map.getBearing();
      const dx = Math.round((-c.lng * 2.2 - b * 1.5) * 10) / 10;
      const dy = Math.round(c.lat * 2.2 * 10) / 10;
      container.style.backgroundPosition = `${Array(layers).fill(`${dx}px ${dy}px`).join(', ')}, 0 0`;
    };
    move();
    map.on('move', move);
    return () => {
      map.off('move', move);
      container.style.backgroundPosition = '';
    };
  }, [isGlobe, mapReady]);

  // Globe: keep the satellite popup's tip on the 3D model, which sits at orbit height
  // rather than on the ground point the popup is anchored to.
  const satPopupRef = useRef<maplibregl.Popup | null>(null);
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map || !isGlobe || selectedEntity?.type !== 'satellite') return;
    let last = '';
    let hidden: HTMLElement | null = null;
    // A thin leader line from the model to the popup, for when the popup has to sit away
    // from it (beside a panel, at a screen edge), so it is clear which satellite it is for.
    const NS = 'http://www.w3.org/2000/svg';
    const leader = document.createElementNS(NS, 'svg');
    leader.setAttribute('class', 'sb-sat-leader');
    // Fixed above the side panels: the satellite may sit beyond one, the popup this side.
    leader.style.cssText =
      'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:60;overflow:visible';
    const line = document.createElementNS(NS, 'line');
    const ring = document.createElementNS(NS, 'circle');
    for (const el of [line, ring]) {
      el.setAttribute('stroke', 'rgba(0,200,255,0.75)');
      el.setAttribute('stroke-width', '1.5');
      el.setAttribute('fill', 'none');
    }
    line.setAttribute('stroke-dasharray', '4 3');
    // Over the side panels the line is faint, so it does not cross out their text.
    const mask = document.createElementNS(NS, 'mask');
    mask.setAttribute('id', 'sb-sat-leader-mask');
    mask.setAttribute('maskUnits', 'userSpaceOnUse');
    const maskAll = document.createElementNS(NS, 'rect');
    maskAll.setAttribute('fill', '#fff');
    const maskPanels = [0, 1].map(() => {
      const r = document.createElementNS(NS, 'rect');
      r.setAttribute('fill', '#8a8a8a');
      return r;
    });
    mask.append(maskAll, ...maskPanels);
    const defs = document.createElementNS(NS, 'defs');
    defs.append(mask);
    line.setAttribute('mask', 'url(#sb-sat-leader-mask)');
    leader.append(defs, line, ring);
    leader.style.display = 'none';
    document.body.appendChild(leader);
    const drawLeader = () => {
      const at = altitudeLayerRef.current?.selectedScreenPoint();
      const popEl = satPopupRef.current?.getElement();
      if (!at || !popEl || popEl.style.visibility === 'hidden') {
        leader.style.display = 'none';
        return;
      }
      const box = map.getContainer().getBoundingClientRect();
      const r = popEl.querySelector('.maplibregl-popup-content')?.getBoundingClientRect() ?? popEl.getBoundingClientRect();
      const ax = box.left + at.x;
      const ay = box.top + at.y;
      const px = Math.min(Math.max(ax, r.left), r.right);
      const py = Math.min(Math.max(ay, r.top), r.bottom);
      const d = Math.hypot(px - ax, py - ay);
      if (d < at.r + 24) {
        leader.style.display = 'none';
        return;
      }
      const ringR = Math.max(at.r + 3, 7);
      const ux = (px - ax) / d;
      const uy = (py - ay) / d;
      line.setAttribute('x1', String(ax + ux * ringR));
      line.setAttribute('y1', String(ay + uy * ringR));
      line.setAttribute('x2', String(px));
      line.setAttribute('y2', String(py));
      ring.setAttribute('cx', String(ax));
      ring.setAttribute('cy', String(ay));
      ring.setAttribute('r', String(ringR));
      const set = (el: Element, x: number, y: number, w: number, h: number) => {
        el.setAttribute('x', String(x));
        el.setAttribute('y', String(y));
        el.setAttribute('width', String(Math.max(0, w)));
        el.setAttribute('height', String(Math.max(0, h)));
      };
      set(maskAll, 0, 0, window.innerWidth, window.innerHeight);
      ['.sb-left-col', '.sb-right-col'].forEach((sel, i) => {
        const pr = document.querySelector(sel)?.getBoundingClientRect();
        if (pr && pr.width > 0) set(maskPanels[i], pr.left, pr.top, pr.width, pr.height);
        else set(maskPanels[i], 0, 0, 0, 0);
      });
      leader.style.display = '';
    };
    const place = () => {
      const popup = satPopupRef.current;
      const at = altitudeLayerRef.current?.selectedScreenPoint();
      if (!popup) return;
      // Model off screen or behind the planet: hide the popup until it is back, rather than
      // leaving it stranded where it last was.
      const popEl = popup.getElement();
      if (!at) {
        if (popEl) popEl.style.visibility = 'hidden';
        hidden = popEl;
        return;
      }
      if (popEl?.style.visibility) popEl.style.visibility = '';
      hidden = null;
      const ground = map.project(popup.getLngLat());
      // Open above the model, or below it when there is no room above (a high orbit near
      // the top of the screen). Hysteresis keeps it from flipping back and forth.
      const el = popup.getElement();
      // In a small window the map between the side panels can be narrower than the popup:
      // shrink it to fit (down to 80%, still readable) rather than open it under a panel.
      const content = el?.querySelector('.maplibregl-popup-content') as HTMLElement | null;
      const zoomNow = Number(content?.style.zoom || 1) || 1;
      const natW = (el?.offsetWidth ?? 0) / zoomNow;
      const natH = (el?.offsetHeight ?? 0) / zoomNow;
      {
        const b = map.getCanvas().getBoundingClientRect();
        const lc = document.querySelector('.sb-left-col')?.getBoundingClientRect();
        const rc = document.querySelector('.sb-right-col')?.getBoundingClientRect();
        const freeW =
          (rc && rc.width > 0 ? rc.left - b.left : b.width) - (lc && lc.width > 0 ? lc.right - b.left : 0) - 16;
        const fit = natW > 0 && natH > 0 ? Math.min(1, freeW / natW, (b.height - 24) / natH) : 1;
        const z = Math.max(0.8, fit);
        if (content && Math.abs(z - zoomNow) > 0.02) {
          content.style.zoom = z < 0.999 ? String(z) : '';
          last = '';
        }
      }
      const zoomed = Number(content?.style.zoom || 1) || 1;
      const height = natH * zoomed;
      const width = natW * zoomed;
      const current = popup.options.anchor ?? 'bottom';
      const vertical = current.startsWith('top')
        ? at.y - at.r - height > 40
          ? 'bottom'
          : 'top'
        : at.y - at.r - height < 12
          ? 'top'
          : 'bottom';
      // Keep it clear of the side panels: when a centred popup would run under one, open it
      // to the other side of the model, with the tip at its corner.
      const box = map.getCanvas().getBoundingClientRect();
      const leftCol = document.querySelector('.sb-left-col')?.getBoundingClientRect();
      const rightCol = document.querySelector('.sb-right-col')?.getBoundingClientRect();
      const minX = (leftCol && leftCol.width > 0 ? leftCol.right - box.left : 0) + 8;
      const maxX = (rightCol && rightCol.width > 0 ? rightCol.left - box.left : box.width) - 8;
      const side =
        at.x + width / 2 > maxX && at.x - width >= minX - 40
          ? '-right'
          : at.x - width / 2 < minX && at.x + width <= maxX + 40
            ? '-left'
            : '';
      const gap = at.r + 6;
      // Any panel over the map (search, time machine...) where the popup would open? Then
      // open it on the other side of the model.
      const container = map.getContainer();
      // Thin strips (the scale and measure bar, the dock) can slip between grid samples.
      const strips = [...document.querySelectorAll('.sb-scalebar, .sb-dock')]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      const boxCovered = (left: number, top: number) => {
        const x0 = box.left + left;
        const y0 = box.top + top;
        for (const r of strips)
          if (x0 < r.right && x0 + width > r.left && y0 < r.bottom && y0 + height > r.top) return true;
        // A 5 x 5 grid out to the edges, so small side tabs are seen as well as panels.
        for (const fx of [0.01, 0.25, 0.5, 0.75, 0.99])
          for (const fy of [0.01, 0.25, 0.5, 0.75, 0.99]) {
            const hit = document.elementFromPoint(box.left + left + width * fx, box.top + top + height * fy);
            // Off the window (no element) counts as covered too.
            if (!hit || !container.contains(hit)) return true;
          }
        return false;
      };
      const covered = (v: string) =>
        boxCovered(
          side === '-right' ? at.x - width : side === '-left' ? at.x : at.x - width / 2,
          v === 'top' ? at.y + gap : at.y - gap - height,
        );
      const other = vertical === 'top' ? 'bottom' : 'top';
      const finalVertical = height && covered(vertical) && !covered(other) ? other : vertical;
      let anchor = `${finalVertical}${side}` as typeof current;
      // Its tip points at the model; beside it, far from the model's height, there is
      // nothing to point at, so the tip is hidden.
      let tipFar = false;
      let offset: [number, number] = [
        Math.round(at.x - ground.x),
        Math.round(at.y + (finalVertical === 'top' ? gap : -gap) - ground.y),
      ];
      // Covered above and below (a model at the screen edge, under a side panel): open beside
      // it instead, on the side with more free map, kept clear of the panels and on screen.
      if (height && covered(finalVertical)) {
        const leftEdge = Math.min(at.x - gap, maxX);
        const rightEdge = Math.max(at.x + gap, minX);
        const toLeft = leftEdge - minX >= maxX - rightEdge;
        // The height nearest the model where the popup is clear of docks and bars.
        const clampY = (v: number) => Math.min(Math.max(v, height / 2 + 8), box.height - height / 2 - 8);
        const bx = toLeft ? leftEdge - width : rightEdge;
        let y = clampY(at.y);
        for (let d = 0; d < box.height; d += 16) {
          const up = clampY(at.y - d);
          if (!boxCovered(bx, up - height / 2)) {
            y = up;
            break;
          }
          const down = clampY(at.y + d);
          if (!boxCovered(bx, down - height / 2)) {
            y = down;
            break;
          }
        }
        anchor = toLeft ? 'right' : 'left';
        offset = [Math.round((toLeft ? leftEdge : rightEdge) - ground.x), Math.round(y - ground.y)];
        tipFar = Math.abs(y - at.y) > 60;
      }
      if (tipFar !== popup.getElement()?.classList.contains('sb-popup-notip')) {
        if (tipFar) popup.addClassName('sb-popup-notip');
        else popup.removeClassName('sb-popup-notip');
      }
      if (popup.options.anchor !== anchor) {
        popup.options.anchor = anchor;
        last = '';
      }
      const key = offset.join(',');
      if (key === last) return;
      last = key;
      popup.setOffset(offset);
    };
    const follow = () => {
      place();
      drawLeader();
    };
    map.on('render', follow);
    follow();
    return () => {
      map.off('render', follow);
      leader.remove();
      if (hidden) hidden.style.visibility = '';
    };
  }, [isGlobe, selectedEntity, mapReady]);
  // Globe: when the Telegram popup opens partly under a side panel or tab, pan the map just
  // enough to bring it clear.
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map || !isGlobe || selectedEntity?.type !== 'telegram_osint') return;
    const timer = setTimeout(() => {
      const el = map.getContainer().querySelector('.maplibregl-popup.threat-popup') as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const container = map.getContainer();
      const box = container.getBoundingClientRect();
      // The clear area: narrowed by side panels and tabs the popup's edges run under, and
      // from below or above by strips running across it (the dock, the scale bar).
      let minX = box.left + 8;
      let maxX = box.right - 8;
      let minY = box.top + 8;
      let maxY = box.bottom - 8;
      for (const fy of [0.05, 0.3, 0.5, 0.7, 0.95]) {
        const y = r.top + r.height * fy;
        for (const side of [-1, 1]) {
          const hit = document.elementFromPoint(side < 0 ? r.left + 2 : r.right - 2, y);
          if (!hit || container.contains(hit)) continue;
          const h = hit.getBoundingClientRect();
          if (h.left <= r.left + 4 && h.right >= r.right - 4 && h.height < 120) {
            if (h.top > r.top + r.height / 2) maxY = Math.min(maxY, h.top - 12);
            else minY = Math.max(minY, h.bottom + 12);
          } else if (side < 0) minX = Math.max(minX, h.right + 12);
          else maxX = Math.min(maxX, h.left - 12);
        }
      }
      // Shift into the clear area; one too small keeps the popup's left and top edges clear,
      // so a pan never pushes it under the opposite panel.
      const fit = (lo: number, hi: number, a: number, b: number) =>
        a < lo || b - a > hi - lo ? lo - a : b > hi ? hi - b : 0;
      const dx = fit(minX, maxX, r.left, r.right);
      const dy = fit(minY, maxY, r.top, r.bottom);
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) map.panBy([-dx, -dy], { duration: 300 });
    }, 350);
    return () => clearTimeout(timer);
  }, [isGlobe, selectedEntity, mapReady]);
  // Globe: the selected object's range rings and route start follow its model as drawn
  // (moved on the GPU every frame), set straight on the map sources a few times a second.
  const activeRouteRef = useRef(activeRouteGeoJSON);
  const trailRef = useRef(trailGeoJSON);
  // New data was written (from the reported position): the follow below redoes its ends at
  // the drawn aircraft even if that has not moved (a hovering helicopter).
  const followStaleRef = useRef(false);
  useEffect(() => {
    activeRouteRef.current = activeRouteGeoJSON;
    trailRef.current = trailGeoJSON;
    followStaleRef.current = true;
  }, [activeRouteGeoJSON, trailGeoJSON]);
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map || !isGlobe || !selectedEntity) return;
    let lastT = 0;
    let lastCleared = -Infinity;
    let lastAt: [number, number] | null = null;
    const follow = () => {
      const t = performance.now();
      if (t - lastT < 150) return;
      lastT = t;
      const layer = altitudeLayerRef.current;
      const at = layer?.selectedLngLat();
      // Its model is no longer drawn (it left the 3D feed): rings, route and trail would mark
      // an empty spot, so they go too (once a second, as data updates may put them back).
      if (!at && layer?.selectionLost() && t - lastCleared > 1000) {
        lastCleared = t;
        lastAt = null;
        for (const id of ['proximity-rings', 'active-route', 'flight-trail']) {
          (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
        }
        return;
      }
      if (
        !at ||
        (!followStaleRef.current && lastAt && Math.abs(at[0] - lastAt[0]) < 1e-6 && Math.abs(at[1] - lastAt[1]) < 1e-6)
      )
        return;
      lastAt = at;
      followStaleRef.current = false;
      try {
        const rings = map.getSource('proximity-rings') as maplibregl.GeoJSONSource | undefined;
        rings?.setData(buildProximityRingsGeoJSON(at[1], at[0], [10, 50, 100]) as GeoJSON.FeatureCollection);
        // The predicted path starts at the model as drawn too.
        const predEntity = predictiveEntityRef.current;
        const predSrc = map.getSource('predictive-path') as maplibregl.GeoJSONSource | undefined;
        if (predEntity && predSrc) {
          const pred = buildPredictiveGeoJSON({ ...predEntity, lng: at[0], lat: at[1] } as never);
          if (pred) predSrc.setData(pred as GeoJSON.FeatureCollection);
        }
        const route = activeRouteRef.current;
        const src = map.getSource('active-route') as maplibregl.GeoJSONSource | undefined;
        if (route && src) {
          src.setData({
            ...route,
            features: route.features.map((f) =>
              f.geometry.type === 'LineString' &&
              (f.properties?.type === 'route-origin' || f.properties?.type === 'route-dest')
                ? { ...f, geometry: { ...f.geometry, coordinates: greatCircleLine(at, f.geometry.coordinates[f.geometry.coordinates.length - 1]) } }
                : f,
            ),
          });
        }
        // The trail's newest segment ends at the aircraft as drawn.
        const trail = trailRef.current;
        const trailSrc = map.getSource('flight-trail') as maplibregl.GeoJSONSource | undefined;
        const lastSeg = trail?.features[trail.features.length - 1];
        if (trail && trailSrc && lastSeg?.geometry.type === 'LineString') {
          trailSrc.setData({
            ...trail,
            features: [
              ...trail.features.slice(0, -1),
              { ...lastSeg, geometry: { ...lastSeg.geometry, coordinates: [lastSeg.geometry.coordinates[0], at] } },
            ],
          });
        }
      } catch {
        // Sources not added yet (style loading): the next frame tries again.
      }
    };
    map.on('render', follow);
    return () => {
      map.off('render', follow);
    };
  }, [isGlobe, selectedEntity, mapReady]);
  // Selection changed or cleared: the follow above may have written rings, route and trail
  // that React's data never had (an aircraft with no data entry), so nothing else clears them.
  const selKey = selectedEntity ? `${selectedEntity.type}:${selectedEntity.id}` : '';
  const prevSelKey = useRef(selKey);
  useEffect(() => {
    if (prevSelKey.current === selKey) return;
    prevSelKey.current = selKey;
    const map = mapRef.current?.getMap();
    if (!map || !isGlobe) return;
    for (const id of ['proximity-rings', 'active-route', 'flight-trail']) {
      (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
    }
  }, [selKey, isGlobe]);
  useEffect(() => {
    altitudeLayerRef.current?.setSelected(
      selectedEntity ? { type: selectedEntity.type, id: selectedEntity.id } : null,
    );
  }, [selectedEntity, mapReady, isGlobe]);
  // Globe: written already ending at (centred on) the selected model as drawn, not at its
  // reported position, so they do not jump there and back until the follow catches up.
  const drawnSelected = () => (isGlobe && selectedEntity ? (altitudeLayerRef.current?.selectedLngLat() ?? null) : null);
  const trailForMap = useMemo(() => {
    const at = drawnSelected();
    const lastSeg = trailGeoJSON?.features[trailGeoJSON.features.length - 1];
    if (!at || !trailGeoJSON || lastSeg?.geometry.type !== 'LineString') return trailGeoJSON;
    return {
      ...trailGeoJSON,
      features: [
        ...trailGeoJSON.features.slice(0, -1),
        { ...lastSeg, geometry: { ...lastSeg.geometry, coordinates: [lastSeg.geometry.coordinates[0], at] } },
      ],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the layer's drawn point when the data changes
  }, [trailGeoJSON, isGlobe, selectedEntity]);
  const routeForMap = useMemo(() => {
    const at = drawnSelected();
    if (!at || !activeRouteGeoJSON) return activeRouteGeoJSON;
    return {
      ...activeRouteGeoJSON,
      features: activeRouteGeoJSON.features.map((f) =>
        f.geometry.type === 'LineString' &&
        (f.properties?.type === 'route-origin' || f.properties?.type === 'route-dest')
          ? { ...f, geometry: { ...f.geometry, coordinates: greatCircleLine(at, f.geometry.coordinates[f.geometry.coordinates.length - 1]) } }
          : f,
      ),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the layer's drawn point when the data changes
  }, [activeRouteGeoJSON, isGlobe, selectedEntity]);
  const ringsForMap = useMemo(() => {
    const at = drawnSelected();
    return at && proximityRingsGeoJSON ? buildProximityRingsGeoJSON(at[1], at[0], [10, 50, 100]) : proximityRingsGeoJSON;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the layer's drawn point when the data changes
  }, [proximityRingsGeoJSON, isGlobe, selectedEntity]);
  useImperativeSource(mapForHook, 'satellites', isGlobe ? null : satellitesGeoJSON);
  useImperativeSource(mapForHook, 'tinygs', tinygsGeoJSON);
  useImperativeSource(mapForHook, 'cctv', cctvGeoJSON, 75);
  useImperativeSource(mapForHook, 'kiwisdr', kiwisdrGeoJSON, 75);
  useImperativeSource(mapForHook, 'psk-reporter', pskReporterGeoJSON, 75);
  useImperativeSource(mapForHook, 'satnogs', satnogsGeoJSON, 75);
  useImperativeSource(mapForHook, 'scanners', scannerGeoJSON, 75);
  useImperativeSource(mapForHook, 'live-tv', liveTvGeoJSON, 75);
  useImperativeSource(mapForHook, 'radio-stations', radioStationsGeoJSON, 75);
  useImperativeSource(mapForHook, 'firms-fires', firmsGeoJSON, 900);
  useImperativeSource(mapForHook, 'internet-outages', internetOutagesGeoJSON, 100);
  useImperativeSource(mapForHook, 'datacenters', dataCentersGeoJSON, 120);
  useImperativeSource(mapForHook, 'power-plants', powerPlantsGeoJSON, 140);
  useImperativeSource(mapForHook, 'viirs-change-nodes', viirsChangeNodesGeoJSON, 120);
  useImperativeSource(mapForHook, 'military-bases', militaryBasesGeoJSON, 75);
  useImperativeSource(mapForHook, 'gdelt', gdeltGeoJSON, 75);
  useImperativeSource(mapForHook, 'liveuamap', liveuaGeoJSON, 75);
  useImperativeSource(mapForHook, 'air-quality-source', airQualityGeoJSON, 100);
  useImperativeSource(mapForHook, 'volcanoes-source', volcanoesGeoJSON, 100);
  useImperativeSource(mapForHook, 'fishing-source', fishingGeoJSON, 100);
  useImperativeSource(mapForHook, 'uap-sightings-source', uapSightingsGeoJSON, 100);
  useImperativeSource(mapForHook, 'wastewater-source', wastewaterGeoJSON, 100);
  useImperativeSource(mapForHook, 'crowdthreat-source', crowdthreatGeoJSON, 100);
  useImperativeSource(mapForHook, 'malware-source', malwareGeoJSON, 100);
  // The flat map nudges Telegram pins clear of news callouts; on the globe those callouts are
  // closed until clicked, so pins stay on their true spot.
  useImperativeSource(
    mapForHook,
    'telegram-osint-source',
    isGlobe ? telegramOsintGeoJSON : telegramOsintGeoJSONPlaced,
    100,
  );
  useImperativeSource(mapForHook, 'news-ground', newsGroundGeoJSON, 150);
  useImperativeSource(mapForHook, 'submarine-cables-source', submarineCablesGeoJSON, 600);
  useImperativeSource(mapForHook, 'ships', shipsGeoJSON, 75);
  useImperativeSource(mapForHook, 'meshtastic-source', meshtasticGeoJSON, 60);
  useImperativeSource(mapForHook, 'aprs-source', aprsGeoJSON, 60);
  useImperativeSource(mapForHook, 'trains', trainsGeoJSON, 60);
  useImperativeSource(mapForHook, 'sar-aois', sarAoisGeoJSON, 120);
  useImperativeSource(mapForHook, 'sar-anomalies', sarAnomaliesGeoJSON, 120);
  // Route & traffic report: the one route the operator asked for, until cleared
  const routeReport = useRouteReport();
  const routeReportFC = useMemo(() => routeReportGeoJSON(routeReport), [routeReport]);
  useImperativeSource(mapForHook, 'route-report', routeReportFC);
  // Remaining reactive sources → imperative (avoids React reconciling FeatureCollections)
  // On the globe the day/night shading is drawn per pixel by GlobeNightLayer instead.
  useImperativeSource(mapForHook, 'night-overlay', isGlobe ? null : nightGeoJSON, 250);
  // Twilight feather: the terminator line alone (no polygon closing edges), drawn wide and
  // blurred over the night fill's hard edge so day fades into night instead of a seam.
  const terminatorLine = useMemo<GeoJSON.FeatureCollection>(() => {
    const poly = nightGeoJSON.features[0]?.geometry;
    const ring = poly && poly.type === 'Polygon' ? poly.coordinates[0] : [];
    const line = ring.filter(([lng, lat]) => Math.abs(lat) < 84.9 && Math.abs(lng) <= 180).slice(0, 361);
    return {
      type: 'FeatureCollection',
      features: line.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }] : [],
    };
  }, [nightGeoJSON]);
  useImperativeSource(mapForHook, 'night-twilight', isGlobe ? null : terminatorLine, 250);
  useImperativeSource(mapForHook, 'frontlines', frontlineGeoJSON, 200);
  useImperativeSource(mapForHook, 'earthquakes', earthquakesGeoJSON, 100);
  useImperativeSource(mapForHook, 'gps-jamming', jammingGeoJSON, 150);
  useImperativeSource(mapForHook, 'gt-risk-source', gtRiskGeoJSON, 150);
  useImperativeSource(mapForHook, 'correlations', correlationsGeoJSON, 100);
  useImperativeSource(mapForHook, 'shodan-overlay', shodanGeoJSON, 100);
  useImperativeSource(mapForHook, 'ai-intel-source', aiIntelGeoJSON, 80);
  useImperativeSource(mapForHook, 'ukraine-alerts-source', ukraineAlertsGeoJSON, 120);
  useImperativeSource(mapForHook, 'ukraine-alert-labels-source', ukraineAlertLabelsGeoJSON, 120);
  useImperativeSource(mapForHook, 'weather-alerts-source', weatherAlertsGeoJSON, 120);
  useImperativeSource(mapForHook, 'weather-alert-labels-source', weatherAlertLabelsGeoJSON, 120);
  useImperativeSource(mapForHook, 'carriers', carriersGeoJSON, 75);
  useImperativeSource(mapForHook, 'active-route', routeForMap, 50);
  useImperativeSource(mapForHook, 'flight-trail', trailForMap, 40);
  useImperativeSource(mapForHook, 'predictive-path', predictiveGeoJSON, 40);
  useImperativeSource(mapForHook, 'proximity-rings', ringsForMap, 60);

  const handleMouseMove = useCallback(
    (evt: MapLayerMouseEvent) => {
      if (onMouseCoords) onMouseCoords({ lat: evt.lngLat.lat, lng: evt.lngLat.lng });
      // 3D satellites and aircraft are not map features, so set the pointer for them here.
      // Skipped while dragging or animating: no hover to show, and it saves a pick per move.
      if (isGlobe && !evt.originalEvent.buttons && !evt.target.isMoving()) {
        const hit = altitudeLayerRef.current?.pick(evt.point.x, evt.point.y);
        const canvas = evt.target.getCanvas();
        if (hit) canvas.style.cursor = 'pointer';
        else if (canvas.style.cursor === 'pointer' && !evt.features?.length) canvas.style.cursor = '';
      }
    },
    [onMouseCoords, isGlobe],
  );

  const opacityFilter = selectionOpacity(selectedEntity);

  return (
    <div
      data-map-projection={isGlobe ? 'globe' : 'flat'}
      className={`relative h-full w-full z-0 isolate ${selectedEntity && ['region_dossier', 'gdelt', 'liveuamap', 'news', 'telegram_osint', 'gt_risk'].includes(selectedEntity.type) ? 'map-focus-active' : ''}`}
      style={pinPlacementMode || sarAoiDropMode ? { cursor: 'crosshair' } : undefined}
    >
      {/* Resolve optional CARTO config before first paint. Without a CARTO key,
          buildBasemapStyle uses the keyless OpenFreeMap style instead. */}
      {basemapConfigLoaded && (
      <Map
        key={isGlobe ? 'globe' : 'flat'}
        ref={mapRef}
        canvasContextAttributes={mapCanvasAttributes(isGlobe)}
        maxTileCacheSize={200}
        fadeDuration={0}
        style={{ width: '100%', height: '100%' }}
        initialViewState={viewStateRef.current}
        projection={isGlobe ? 'globe' : 'mercator'}
        onMoveStart={() => {
          setIsMapInteracting((prev) => (prev ? prev : true));
        }}
        onMove={(evt) => {
          viewStateRef.current = evt.viewState;
        }}
        onMoveEnd={() => {
          setIsMapInteracting(false);
          const currentViewState = viewStateRef.current;
          setMapZoom((prevZoom) =>
            Math.abs(prevZoom - currentViewState.zoom) > 0.01 ? currentViewState.zoom : prevZoom,
          );
          onViewStateChange?.({
            zoom: currentViewState.zoom,
            latitude: currentViewState.latitude,
          });
          updateBounds();
        }}
        onMouseMove={handleMouseMove}
        onContextMenu={(evt) => {
          evt.preventDefault();
          onRightClick?.({ lat: evt.lngLat.lat, lng: evt.lngLat.lng });
        }}
        mapStyle={mapThemeStyle}
        mapLib={maplibregl}
        attributionControl={false}
        onLoad={onMapLoad}
        onStyleData={onMapStyleData}
        onIdle={() => {
          setIsMapInteracting(false);
          updateBounds();
        }}
        interactiveLayerIds={activeInteractiveLayerIds}
        onClick={(e) => {
          // Measurement mode: place waypoints instead of selecting entities
          if (measureMode && onMeasureClick) {
            onMeasureClick({ lat: e.lngLat.lat, lng: e.lngLat.lng });
            return;
          }
          // SAR AOI drop mode
          if (sarAoiDropMode) {
            onSarAoiDropped?.({ lat: e.lngLat.lat, lng: e.lngLat.lng });
            return;
          }
          // Pin placement mode
          if (pinPlacementMode) {
            const clickedFeature = e.features?.[0];
            const clickedProps = clickedFeature?.properties || {};
            const isEntity = clickedFeature && clickedProps.type && clickedProps.id && !clickedProps.cluster;
            setPendingPin({
              lat: e.lngLat.lat,
              lng: e.lngLat.lng,
              entity: isEntity ? {
                entity_type: String(clickedProps.type || ''),
                entity_id: String(clickedProps.id || ''),
                entity_label: String(clickedProps.name || clickedProps.callsign || clickedProps.label || ''),
              } : null,
            });
            return;
          }
          // AI Intel pin click → open detail popup (takes precedence over entity selection)
          if (e.features && e.features.length > 0) {
            const aiPin = e.features.find(
              (f) => f.layer?.id === 'ai-intel-pin-layer' && !(f.properties as Record<string, unknown> | null)?.cluster,
            );
            if (aiPin && aiPin.properties?.id) {
              setOpenPinDetailId(String(aiPin.properties.id));
              return;
            }
          }
          // News and Telegram markers on the ground are large, deliberate targets; tiny aircraft
          // flying over them (thousands over Europe) must not swallow the click.
          // Asked of the map itself, not only e.features: the click's feature list depends on
          // which layers are marked interactive, and a marker missing from it let a nearby
          // aircraft take the click.
          const storyLayers = ['news-ground-layer', 'telegram-osint-layer'].filter((id) => e.target.getLayer(id));
          const groundStory =
            e.features?.some((f) => f.layer?.id === 'news-ground-layer' || f.layer?.id === 'telegram-osint-layer') ||
            (isGlobe && storyLayers.length > 0 && e.target.queryRenderedFeatures(e.point, { layers: storyLayers }).length > 0);
          // ...unless the click lands right on a 3D model as drawn.
          const directPick = isGlobe ? altitudeLayerRef.current?.pick(e.point.x, e.point.y, 0, true) : null;
          const altitudePick =
            isGlobe && !groundStory ? altitudeLayerRef.current?.pick(e.point.x, e.point.y) : directPick;
          if (selectedEntity) {
            onEntityClick?.(null);
          } else if (altitudePick) {
            const props = altitudePick.props as Record<string, string | number | undefined>;
            onEntityClick?.({
              id: props.id as string | number,
              type: String(props.type ?? ''),
              name: props.name as string | undefined,
              media_url: props.media_url as string | undefined,
              extra: props,
            });
          } else if (e.features && e.features.length > 0) {
            // SAR AOI fill spans large polygons (often hundreds of km wide)
            // and renders above entity layers. If an entity (flight, ship,
            // SDR receiver, etc.) is also under the cursor, prefer it — the
            // AOI should only win when the user clicks empty space inside it.
            const nonAoiFeature = e.features.find(
              (f) => f.layer?.id !== 'sar-aois-fill',
            );
            const storyFeature = e.features.find(
              (f) => f.layer?.id === 'news-ground-layer' || f.layer?.id === 'telegram-osint-layer',
            );
            const feature = storyFeature ?? nonAoiFeature ?? e.features[0];
            const props = feature.properties || {};

            // If the clicked feature is a cluster, zoom into it instead of selecting an entity
            if (props.cluster) {
              const targetZoom = (mapRef.current?.getMap().getZoom() ?? mapZoom) + 2;
              mapRef.current?.flyTo({
                center: [e.lngLat.lng, e.lngLat.lat],
                zoom: targetZoom,
                duration: 500,
              });
              return;
            }
            onEntityClick?.({
              id: props.id,
              type: props.type,
              name: props.name,
              media_url: props.media_url,
              extra: props,
            });
          } else {
            onEntityClick?.(null);
          }
        }}
      >
        <AttributionControl
          compact
          customAttribution={[
            OSM_ATTRIBUTION_HTML,
            cartoApiKey ? CARTO_ATTRIBUTION_HTML : OPENFREEMAP_ATTRIBUTION_HTML,
            '<a href="https://adsb.lol" target="_blank" rel="noopener">adsb.lol (ODbL)</a>',
            '<a href="https://opensky-network.org" target="_blank" rel="noopener">OpenSky</a>',
            '<a href="https://avioadsb.org" target="_blank" rel="noopener">Data: AvioADSB (CC BY-NC 4.0)</a>',
            '<a href="https://adsb.fi" target="_blank" rel="noopener">adsb.fi</a>',
            '<a href="https://airframes.io" target="_blank" rel="noopener">Airframes.io</a>',
            '<a href="https://portal.swim.faa.gov" target="_blank" rel="noopener">FAA SWIM SCDS (non-operational)</a>',
            '<a href="https://celestrak.org" target="_blank" rel="noopener">CelesTrak</a>',
            '<a href="https://aisstream.io" target="_blank" rel="noopener">aisstream.io</a>',
            '<a href="https://meshtastic.liamcottle.net" target="_blank" rel="noopener">Meshtastic map by Liam Cottle</a>',
            'NASA · NOAA · USGS · GDELT',
            '<a href="https://github.com/BigBodyCobain/Shadowbroker/blob/main/DATA-ATTRIBUTION.md" target="_blank" rel="noopener">full sources</a>',
          ]}
        />
        {/* Imagery anchor: an empty layer added before every data layer. Raster imagery
            (satellite / GIBS / Sentinel) is inserted *below* it, so imagery never paints over
            aircraft, ships, clusters or any other data layer that mounts later. */}
        <Source id="sb-imagery-anchor" type="geojson" data={EMPTY_FC}>
          <Layer id="sb-imagery-anchor" type="circle" paint={{ 'circle-radius': 0, 'circle-opacity': 0 }} />
        </Source>
        {/* Esri World Imagery — high-res static satellite (zoom 0-18+) */}
        {activeLayers.highres_satellite && (
          <Source
            id="esri-world-imagery"
            type="raster"
            tiles={[
              'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            ]}
            tileSize={256}
            maxzoom={18}
            attribution="Esri, Maxar, Earthstar Geographics"
          >
            <Layer
              id="esri-world-imagery-layer"
              beforeId="sb-imagery-anchor"
              type="raster"
              paint={{
                'raster-opacity': 1,
                'raster-fade-duration': 300,
                // sensor modes dim the imagery itself so aircraft/ships stay brighter than the ground
                // NVG gain blooms bright ground (ice, desert) into flat mint, so it gets the hardest roll-off
                'raster-brightness-max': sensor === 'off' ? 1 : sensor === 'flir' ? 0.62 : sensor === 'crt' ? 0.42 : 0.4,
                'raster-saturation': sensor === 'off' ? 0 : sensor === 'nvg' ? -0.6 : -0.35,
                'raster-contrast': sensor === 'off' ? 0 : sensor === 'crt' ? -0.05 : sensor === 'nvg' ? -0.05 : 0.12,
              }}
            />
          </Source>
        )}

        {/* NASA GIBS MODIS Terra — daily satellite imagery overlay */}
        {activeLayers.gibs_imagery && gibsDate && (
          <Source
            key={`gibs-${gibsDate}`}
            id="gibs-modis"
            type="raster"
            tiles={[
              `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${gibsDate}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
            ]}
            tileSize={256}
            maxzoom={9}
          >
            <Layer
              id="gibs-modis-layer"
              beforeId="sb-imagery-anchor"
              type="raster"
              paint={{
                'raster-opacity': gibsOpacity ?? 0.6,
                'raster-fade-duration': 0,
              }}
            />
          </Source>
        )}

        {/* NASA GIBS VIIRS Night Lights — Black Marble night-lights overlay */}
        {activeLayers.viirs_nightlights && viirsResolvedTileTemplate && (() => {
          const viirsTileTemplate = viirsResolvedTileTemplate;
          return (
            <Source
              key={`viirs-nl-${viirsTileTemplate}`}
              id="viirs-nightlights"
              type="raster"
              tiles={[viirsTileTemplate]}
              tileSize={256}
              maxzoom={8}
            >
              <Layer
                id="viirs-nightlights-layer"
                beforeId="sb-imagery-anchor"
                type="raster"
                paint={{
                  'raster-opacity': 0.9,
                  'raster-fade-duration': 0,
                }}
              />
            </Source>
          );
        })()}

        {/* Sentinel Hub — user-provided Copernicus CDSE WMTS tiles */}
        {activeLayers.sentinel_hub && sentinelTileUrl && (
          <Source
            key={`sentinel-${sentinelDate}-${sentinelPreset}`}
            id="sentinel-hub"
            type="raster"
            tiles={[sentinelTileUrl]}
            tileSize={256}
            minzoom={5}
            maxzoom={14}
          >
            <Layer
              id="sentinel-hub-layer"
              beforeId="sb-imagery-anchor"
              type="raster"
              paint={{
                'raster-opacity': sentinelOpacity ?? 0.6,
                'raster-fade-duration': 0,
              }}
            />
          </Source>
        )}

        {/* Esri Reference Overlay — borders, labels, and places on top of imagery layers */}
        {showImageryReferenceOverlay && (
          <Source
            id="esri-reference-overlay"
            type="raster"
            tiles={[
              'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
            ]}
            tileSize={256}
            maxzoom={18}
          >
            <Layer
              id="esri-reference-overlay-layer"
              beforeId="sb-imagery-anchor"
              type="raster"
              paint={{
                'raster-opacity': imageryReferenceOverlayOpacity,
                'raster-fade-duration': 300,
              }}
            />
          </Source>
        )}

        {/* NASA FIRMS VIIRS — fire hotspot icons from FIRMS CSV feed */}
        {/* firms-fires: data pushed imperatively via useImperativeSource */}
        <Source
          id="firms-fires"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterRadius={40}
          clusterMaxZoom={10}
          clusterProperties={{
            fresh: ['+', ['get', 'fresh']],
            burning: ['+', ['get', 'burning']],
          }}
        >
          {/* Cluster fire icons — flame shape to differentiate from Global Incidents circles.
              The number counts new fires only; a grey flame holds nothing but routine heat,
              a ringed one holds new heat from the last three hours. */}
          <Layer
            id="firms-clusters"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'icon-image': [
                'case',
                ['>', ['get', 'burning'], 0],
                'fire-cluster-burning',
                [
                  'step',
                  ['get', 'fresh'],
                  'fire-cluster-routine',
                  1,
                  'fire-cluster-sm',
                  10,
                  'fire-cluster-md',
                  50,
                  'fire-cluster-lg',
                  200,
                  'fire-cluster-xl',
                ],
              ],
              'icon-size': ['step', ['get', 'fresh'], 1.0, 10, 1.1, 50, 1.2, 200, 1.3],
              // Ringed flames on top, then the groups with the most new fires.
              'symbol-sort-key': ['+', ['get', 'fresh'], ['*', ['get', 'burning'], 100000]],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'text-field': [
                'case',
                ['any', ['==', ['get', 'fresh'], 0], ['==', ['get', 'fresh'], ['get', 'point_count']]],
                ['to-string', ['get', 'point_count_abbreviated']],
                ['to-string', ['get', 'fresh']],
              ],
              'text-font': ['Noto Sans Bold'],
              'text-size': ['step', ['get', 'fresh'], 9, 10, 10, 50, 11, 200, 12],
              'text-offset': [0, 0.15],
              'text-allow-overlap': true,
            }}
            paint={{
              'text-color': '#ffffff',
              'text-halo-color': 'rgba(0,0,0,0.8)',
              'text-halo-width': 1.2,
            }}
          />
          {/* Individual fire icons — flame shape sized by FRP */}
          <Layer
            id="firms-viirs-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.4, 5, 0.6, 8, 0.8, 12, 1.0],
              'symbol-sort-key': ['+', ['get', 'fresh'], ['get', 'burning']],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            }}
          />
        </Source>

        {/* SOLAR TERMINATOR — night overlay */}
        {activeLayers.day_night && (
          <Source id="night-overlay" type="geojson" data={EMPTY_FC}>
            <Layer
              id="night-overlay-layer"
              type="fill"
              layout={{ visibility: isGlobe ? 'none' : 'visible' }}
              paint={{
                // light tone: a faint blue dusk instead of a grey lens
                'fill-color': theme === 'light' ? '#1d3a66' : isGlobe ? '#01040c' : '#0a0e1a',
                // softer on the light basemap so the terminator isn't a hard grey slab;
                // stronger on the brighter globe so the night side reads at a glance
                'fill-opacity': theme === 'light' ? 0.08 : isGlobe ? 0.55 : 0.35,
                'fill-antialias': true,
              }}
            />
          </Source>
        )}
        {activeLayers.day_night && (
          <Source id="night-twilight" type="geojson" data={EMPTY_FC}>
            <Layer
              id="night-twilight-layer"
              type="line"
              layout={{ visibility: isGlobe ? 'none' : 'visible' }}
              paint={{
                'line-color': theme === 'light' ? '#1d3a66' : isGlobe ? '#01040c' : '#0a0e1a',
                'line-width': ['interpolate', ['linear'], ['zoom'], 1, 180, 4, 320, 7, 460],
                'line-blur': ['interpolate', ['linear'], ['zoom'], 1, 180, 4, 320, 7, 460],
                'line-opacity': theme === 'light' ? 0.08 : isGlobe ? 0.5 : 0.34,
              }}
            />
          </Source>
        )}

        {/* ═══ GROUND OVERLAYS — rendered below ships, mesh, and flights ═══ */}

        <Source id="frontlines" type="geojson" data={EMPTY_FC}>
          <Layer
            id="ukraine-frontline-layer"
            type="fill"
            paint={{
              'fill-color': '#ff0000',
              'fill-opacity': 0.3,
              'fill-outline-color': '#ff5500',
            }}
          />
        </Source>

        <Source
          id="earthquakes"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterMaxZoom={10}
          clusterRadius={60}
        >
          {/* Earthquake cluster circles */}
          <Layer
            id="eq-clusters-layer"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-color': 'rgba(255, 170, 0, 0.85)',
              'circle-radius': ['step', ['get', 'point_count'], 12, 5, 16, 10, 20, 20, 24],
              'circle-stroke-width': 2,
              'circle-stroke-color': 'rgba(255, 200, 0, 1.0)',
            }}
          />
          {/* Individual (unclustered) earthquake icons */}
          <Layer
            id="earthquakes-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': 'icon-threat',
              'icon-size': 0.5,
              'icon-allow-overlap': true,
            }}
            paint={{ 'icon-opacity': 1.0 }}
          />
        </Source>

        {/* GPS Jamming Zones — red translucent grid squares */}
        <Source id="gps-jamming" type="geojson" data={EMPTY_FC}>
          <Layer
            id="gps-jamming-fill"
            type="fill"
            paint={{
              'fill-color': '#ff0040',
              'fill-opacity': ['get', 'opacity'],
            }}
          />
          <Layer
            id="gps-jamming-outline"
            type="line"
            paint={{
              'line-color': '#ff0040',
              'line-width': 1.5,
              'line-opacity': 0.6,
            }}
          />
          <Layer
            id="gps-jamming-label"
            type="symbol"
            layout={{
              'text-font': ['Noto Sans Bold'],
              'text-field': [
                'concat',
                'GPS JAM ',
                ['to-string', ['round', ['*', 100, ['get', 'ratio']]]],
                '%',
              ],
              'text-size': ['interpolate', ['linear'], ['zoom'], 2, 8, 5, 10, 8, 12],
              'text-allow-overlap': false,
              'text-ignore-placement': false,
            }}
            paint={{
              'text-color': '#ff4060',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
        </Source>

        {/* Strategic Risk Heatmap — Bayesian posterior scores */}
        <Source id="gt-risk-source" type="geojson" data={EMPTY_FC}>
          <Layer
            id="gt-risk-heatmap"
            type="circle"
            minzoom={2}
            paint={{
              'circle-radius': [
                'interpolate',
                ['linear'],
                ['zoom'],
                2,
                ['+', 6, ['*', 14, ['get', 'risk']]],
                6,
                ['+', 10, ['*', 28, ['get', 'risk']]],
                10,
                ['+', 14, ['*', 40, ['get', 'risk']]],
              ],
              'circle-color': [
                'interpolate',
                ['linear'],
                ['get', 'risk'],
                0.15,
                '#22c55e',
                0.35,
                '#84cc16',
                0.5,
                '#eab308',
                0.65,
                '#f97316',
                0.8,
                '#ef4444',
              ],
              'circle-opacity': [
                'interpolate',
                ['linear'],
                ['get', 'risk'],
                0.15,
                0.22,
                0.8,
                0.72,
              ],
              'circle-stroke-width': 1,
              'circle-stroke-color': '#fbbf24',
              'circle-stroke-opacity': 0.35,
            }}
          />
        </Source>

        {/* Correlation Alerts — Emergent Intelligence grid squares */}
        <Source id="correlations" type="geojson" data={EMPTY_FC}>
          {/* RF Anomaly — grey */}
          <Layer
            id="corr-rf-fill"
            type="fill"
            filter={['==', ['get', 'corr_type'], 'rf_anomaly']}
            minzoom={3}
            paint={{
              'fill-color': '#6b7280',
              'fill-opacity': ['get', 'opacity'],
            }}
          />
          <Layer
            id="corr-rf-outline"
            type="line"
            filter={['==', ['get', 'corr_type'], 'rf_anomaly']}
            minzoom={3}
            paint={{
              'line-color': '#6b7280',
              'line-width': 1.5,
              'line-opacity': 0.6,
            }}
          />
          <Layer
            id="corr-rf-label"
            type="symbol"
            filter={['==', ['get', 'corr_type'], 'rf_anomaly']}
            minzoom={3}
            layout={{
              'text-font': ['Noto Sans Bold'],
              'text-field': ['concat', 'RF ANOMALY\n', ['get', 'drivers']],
              'text-size': ['interpolate', ['linear'], ['zoom'], 3, 7, 5, 9, 8, 11],
              'text-allow-overlap': false,
              'text-ignore-placement': false,
            }}
            paint={{
              'text-color': '#9ca3af',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
          {/* Military Buildup — red dashed */}
          <Layer
            id="corr-mil-fill"
            type="fill"
            filter={['==', ['get', 'corr_type'], 'military_buildup']}
            minzoom={3}
            paint={{
              'fill-color': '#dc2626',
              'fill-opacity': ['get', 'opacity'],
            }}
          />
          <Layer
            id="corr-mil-outline"
            type="line"
            filter={['==', ['get', 'corr_type'], 'military_buildup']}
            minzoom={3}
            paint={{
              'line-color': '#dc2626',
              'line-width': 2,
              'line-opacity': 0.7,
              'line-dasharray': [4, 2],
            }}
          />
          <Layer
            id="corr-mil-label"
            type="symbol"
            filter={['==', ['get', 'corr_type'], 'military_buildup']}
            minzoom={3}
            layout={{
              'text-font': ['Noto Sans Bold'],
              'text-field': ['concat', 'MIL BUILDUP\n', ['get', 'drivers']],
              'text-size': ['interpolate', ['linear'], ['zoom'], 3, 7, 5, 9, 8, 11],
              'text-allow-overlap': false,
              'text-ignore-placement': false,
            }}
            paint={{
              'text-color': '#f87171',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
          {/* Infrastructure Cascade — black */}
          <Layer
            id="corr-infra-fill"
            type="fill"
            filter={['==', ['get', 'corr_type'], 'infra_cascade']}
            minzoom={3}
            paint={{
              'fill-color': '#1f2937',
              'fill-opacity': ['get', 'opacity'],
            }}
          />
          <Layer
            id="corr-infra-outline"
            type="line"
            filter={['==', ['get', 'corr_type'], 'infra_cascade']}
            minzoom={3}
            paint={{
              'line-color': '#374151',
              'line-width': 1.5,
              'line-opacity': 0.7,
            }}
          />
          <Layer
            id="corr-infra-label"
            type="symbol"
            filter={['==', ['get', 'corr_type'], 'infra_cascade']}
            minzoom={3}
            layout={{
              'text-font': ['Noto Sans Bold'],
              'text-field': ['concat', 'INFRA CASCADE\n', ['get', 'drivers']],
              'text-size': ['interpolate', ['linear'], ['zoom'], 3, 7, 5, 9, 8, 11],
              'text-allow-overlap': false,
              'text-ignore-placement': false,
            }}
            paint={{
              'text-color': '#9ca3af',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
          {/* Possible Contradiction — amber pulsing, hypothesis not verdict */}
          <Layer
            id="corr-contra-fill"
            type="fill"
            filter={['==', ['get', 'corr_type'], 'contradiction']}
            minzoom={2}
            paint={{
              'fill-color': '#f59e0b',
              'fill-opacity': ['get', 'opacity'],
            }}
          />
          <Layer
            id="corr-contra-outline"
            type="line"
            filter={['==', ['get', 'corr_type'], 'contradiction']}
            minzoom={2}
            paint={{
              'line-color': '#f59e0b',
              'line-width': 2,
              'line-opacity': 0.7,
              'line-dasharray': [6, 3],
            }}
          />
          <Layer
            id="corr-contra-label"
            type="symbol"
            filter={['==', ['get', 'corr_type'], 'contradiction']}
            minzoom={2}
            layout={{
              'text-font': ['Noto Sans Bold'],
              'text-field': ['concat', '? CONTRADICTION\n', ['get', 'context'], ' · ', ['get', 'drivers']],
              'text-size': ['interpolate', ['linear'], ['zoom'], 2, 7, 5, 9, 8, 11],
              'text-allow-overlap': false,
              'text-ignore-placement': false,
            }}
            paint={{
              'text-color': '#fbbf24',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
          {/* Analysis Zone fill */}
          <Layer
            id="corr-analysis-fill"
            type="fill"
            filter={['==', ['get', 'corr_type'], 'analysis_zone']}
            paint={{
              'fill-color': ['match', ['get', 'zone_category'],
                'contradiction', '#f59e0b',
                'warning', '#ef4444',
                'observation', '#3b82f6',
                'hypothesis', '#a855f7',
                '#06b6d4',
              ],
              'fill-opacity': ['get', 'opacity'],
            }}
          />
          {/* Analysis Zone dashed outline */}
          <Layer
            id="corr-analysis-outline"
            type="line"
            filter={['==', ['get', 'corr_type'], 'analysis_zone']}
            paint={{
              'line-color': ['match', ['get', 'zone_category'],
                'contradiction', '#f59e0b',
                'warning', '#ef4444',
                'observation', '#3b82f6',
                'hypothesis', '#a855f7',
                '#06b6d4',
              ],
              'line-width': 1.5,
              'line-dasharray': [4, 3],
              'line-opacity': 0.7,
            }}
          />
          {/* Analysis Zone label */}
          <Layer
            id="corr-analysis-label"
            type="symbol"
            filter={['==', ['get', 'corr_type'], 'analysis_zone']}
            minzoom={2}
            layout={{
              'text-font': ['Noto Sans Bold'],
              'text-field': ['concat', ['get', 'zone_title'], '\n', ['get', 'drivers']],
              'text-size': ['interpolate', ['linear'], ['zoom'], 2, 7, 5, 9, 8, 11],
              'text-allow-overlap': false,
              'text-ignore-placement': false,
              'text-max-width': 18,
            }}
            paint={{
              'text-color': '#67e8f9',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
        </Source>

        {/* CCTV Cameras — clustered white dots */}
        <Source
          id="cctv"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterRadius={50}
          clusterMaxZoom={14}
        >
          {/* Cluster circles — white, sized by count */}
          <Layer
            id="cctv-clusters"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-color': '#ffffff',
              'circle-radius': ['step', ['get', 'point_count'], 14, 10, 18, 50, 24, 200, 30],
              'circle-opacity': 0.8,
              'circle-stroke-width': 2,
              'circle-stroke-color': '#a0a0a0',
            }}
          />
          {/* Cluster count labels */}
          <Layer
            id="cctv-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'text-font': ['Noto Sans Bold'],
              'text-field': '{point_count_abbreviated}',
              'text-size': 12,
              'text-allow-overlap': true,
            }}
            paint={{
              'text-color': '#000000',
              'text-halo-color': '#ffffff',
              'text-halo-width': 1,
            }}
          />
          {/* Individual camera dots */}
          <Layer
            id="cctv-layer"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            paint={{
              'circle-color': '#ffffff',
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 2, 8, 4, 14, 6],
              'circle-opacity': 0.9,
              'circle-stroke-width': 1,
              'circle-stroke-color': '#a0a0a0',
            }}
          />
        </Source>

        {/* KiwiSDR Receivers — radio tower icons with pulse rings */}
        <Source
          id="kiwisdr"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterRadius={50}
          clusterMaxZoom={14}
        >
          {/* Pulse ring behind clusters */}
          <Layer
            id="kiwisdr-cluster-pulse"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 20, 10, 26, 50, 32, 200, 40],
              'circle-color': 'rgba(245, 158, 11, 0.08)',
              'circle-stroke-width': 1.5,
              'circle-stroke-color': 'rgba(245, 158, 11, 0.35)',
              'circle-blur': 0.4,
            }}
          />
          {/* Clusters — tower icon with count */}
          <Layer
            id="kiwisdr-clusters"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'icon-image': 'svgRadioTower',
              'icon-size': 0.9,
              'icon-allow-overlap': true,
              'text-field': '{point_count_abbreviated}',
              'text-size': 10,
              'text-offset': [0, 1.4],
              'text-allow-overlap': true,
              'text-font': ['Noto Sans Bold'],
            }}
            paint={{
              'text-color': '#f59e0b',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
          {/* Pulse ring behind individual towers */}
          <Layer
            id="kiwisdr-pulse"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 6, 8, 10, 14, 14],
              'circle-color': 'rgba(245, 158, 11, 0.06)',
              'circle-stroke-width': 1,
              'circle-stroke-color': 'rgba(245, 158, 11, 0.3)',
              'circle-blur': 0.5,
            }}
          />
          {/* Individual tower icons */}
          <Layer
            id="kiwisdr-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': 'svgRadioTower',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 8, 0.8, 14, 1.0],
              'icon-allow-overlap': true,
            }}
          />
        </Source>

        {/* PSK Reporter — green HF digital mode spots with clustering */}
        <Source
          id="psk-reporter"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterRadius={50}
          clusterMaxZoom={14}
        >
          {/* Pulse ring behind clusters */}
          <Layer
            id="psk-reporter-cluster-pulse"
            type="circle"
            filter={['has', 'point_count']}
            minzoom={4}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 20, 10, 26, 50, 32, 200, 40],
              'circle-color': 'rgba(34, 197, 94, 0.08)',
              'circle-stroke-width': 1.5,
              'circle-stroke-color': 'rgba(34, 197, 94, 0.35)',
              'circle-blur': 0.4,
            }}
          />
          {/* Clusters — count */}
          <Layer
            id="psk-reporter-clusters"
            type="circle"
            filter={['has', 'point_count']}
            minzoom={4}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 12, 10, 16, 50, 20, 200, 26],
              'circle-color': 'rgba(34, 197, 94, 0.6)',
              'circle-stroke-width': 1.5,
              'circle-stroke-color': 'rgba(34, 197, 94, 0.9)',
            }}
          />
          <Layer
            id="psk-reporter-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            minzoom={4}
            layout={{
              'text-field': '{point_count_abbreviated}',
              'text-size': 10,
              'text-allow-overlap': true,
              'text-font': ['Noto Sans Bold'],
            }}
            paint={{
              'text-color': '#ffffff',
              'text-halo-color': '#000000',
              'text-halo-width': 1,
            }}
          />
          {/* Individual spots — small green dots */}
          <Layer
            id="psk-reporter-pulse"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            minzoom={4}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 4, 8, 6, 14, 8],
              'circle-color': 'rgba(34, 197, 94, 0.06)',
              'circle-stroke-width': 1,
              'circle-stroke-color': 'rgba(34, 197, 94, 0.3)',
              'circle-blur': 0.5,
            }}
          />
          <Layer
            id="psk-reporter-layer"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            minzoom={4}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 2.5, 8, 4, 14, 6],
              'circle-color': '#22c55e',
              'circle-stroke-width': 0.5,
              'circle-stroke-color': 'rgba(34, 197, 94, 0.8)',
            }}
          />
        </Source>

        {/* SatNOGS Ground Stations — teal satellite dish icons with clustering */}
        <Source
          id="satnogs"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterRadius={50}
          clusterMaxZoom={14}
        >
          <Layer
            id="satnogs-cluster-pulse"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 20, 10, 26, 50, 32, 200, 40],
              'circle-color': 'rgba(20, 184, 166, 0.08)',
              'circle-stroke-width': 1.5,
              'circle-stroke-color': 'rgba(20, 184, 166, 0.35)',
              'circle-blur': 0.4,
            }}
          />
          <Layer
            id="satnogs-clusters"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'icon-image': 'svgSatDish',
              'icon-size': 0.9,
              'icon-allow-overlap': true,
              'text-field': '{point_count_abbreviated}',
              'text-size': 10,
              'text-offset': [0, 1.4],
              'text-allow-overlap': true,
              'text-font': ['Noto Sans Bold'],
            }}
            paint={{
              'text-color': '#14b8a6',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
          <Layer
            id="satnogs-pulse"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 6, 8, 10, 14, 14],
              'circle-color': 'rgba(20, 184, 166, 0.06)',
              'circle-stroke-width': 1,
              'circle-stroke-color': 'rgba(20, 184, 166, 0.3)',
              'circle-blur': 0.5,
            }}
          />
          <Layer
            id="satnogs-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': 'svgSatDish',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 8, 0.8, 14, 1.0],
              'icon-allow-overlap': true,
            }}
          />
        </Source>

        {/* TinyGS LoRa Satellites — purple satellite icons (no clustering, small count) */}
        <Source id="tinygs" type="geojson" data={EMPTY_FC}>
          <Layer
            id="tinygs-layer"
            type="symbol"
            layout={{
              // On the globe these are round 3D models at orbit height instead (tinygsAltitude)
              visibility: isGlobe ? 'none' : 'visible',
              'icon-image': 'svgLoRaSat',
              'icon-size': 0.8,
              'icon-allow-overlap': true,
              'text-field': ['get', 'name'],
              'text-font': ['Noto Sans Regular'],
              'text-size': 10,
              'text-offset': [0, 1.4],
              'text-optional': true,
            }}
            paint={{
              'text-color': '#c084fc',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
        </Source>

        {/* Police Scanners (OpenMHZ) — red scanner icons with clusters */}
        <Source
          id="scanners"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterRadius={50}
          clusterMaxZoom={14}
        >
          {/* Pulse ring behind clusters */}
          <Layer
            id="scanner-cluster-pulse"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 20, 10, 26, 50, 32, 200, 40],
              'circle-color': 'rgba(220, 38, 38, 0.08)',
              'circle-stroke-width': 1.5,
              'circle-stroke-color': 'rgba(220, 38, 38, 0.35)',
              'circle-blur': 0.4,
            }}
          />
          {/* Cluster icons + count */}
          <Layer
            id="scanner-clusters"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'icon-image': 'svgScannerTower',
              'icon-size': 0.9,
              'icon-allow-overlap': true,
              'text-field': '{point_count_abbreviated}',
              'text-size': 10,
              'text-offset': [0, 1.4],
              'text-allow-overlap': true,
              'text-font': ['Noto Sans Bold'],
            }}
            paint={{
              'text-color': '#dc2626',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
          {/* Pulse ring behind individual scanners */}
          <Layer
            id="scanner-pulse"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 6, 8, 10, 14, 14],
              'circle-color': 'rgba(220, 38, 38, 0.06)',
              'circle-stroke-width': 1,
              'circle-stroke-color': 'rgba(220, 38, 38, 0.3)',
              'circle-blur': 0.5,
            }}
          />
          {/* Individual scanner icons */}
          <Layer
            id="scanner-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': 'svgScannerTower',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 8, 0.8, 14, 1.0],
              'icon-allow-overlap': true,
            }}
          />
        </Source>


        {/* Live TV — one amber marker per country, sized by channel count.
            Its point is the country's centre, which is also where GDELT puts country-level
            events, so the marker is drawn a fixed distance to the right of the point (glow,
            icon and label together) and the incident dot underneath stays visible. */}
        <Source id="live-tv" type="geojson" data={EMPTY_FC}>
          <Layer
            id="live-tv-glow"
            type="circle"
            paint={{
              'circle-translate': ['interpolate', ['linear'], ['zoom'], 1, ['literal', [19.6, 0]], 4, ['literal', [23.8, 0]], 8, ['literal', [28, 0]]],
              'circle-radius': ['interpolate', ['linear'], ['get', 'channel_count'], 1, 10, 20, 16, 100, 24, 300, 30],
              'circle-color': 'rgba(245, 158, 11, 0.10)',
              'circle-stroke-width': 1,
              'circle-stroke-color': 'rgba(245, 158, 11, 0.45)',
              'circle-blur': 0.3,
            }}
          />
          <Layer
            id="live-tv-layer"
            type="symbol"
            layout={{
              'icon-image': 'svgLiveTv',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.7, 4, 0.85, 8, 1],
              // 28 px at full size; icon-offset scales with icon-size, so the glow above and
              // the label below use the same distance at each zoom (label: px / 9 px text).
              'icon-offset': [28, 0],
              'icon-allow-overlap': true,
              'text-field': ['concat', ['to-string', ['get', 'channel_count']], ' CH'],
              'text-size': 9,
              'text-offset': ['interpolate', ['linear'], ['zoom'], 1, ['literal', [2.18, 1.7]], 4, ['literal', [2.64, 1.7]], 8, ['literal', [3.11, 1.7]]],
              'text-allow-overlap': false,
              'text-optional': true,
              'text-font': ['Noto Sans Bold'],
            }}
            paint={{
              'text-color': '#bef264',
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
        </Source>

        {/* Broadcast radio stations (Radio Browser) — violet dots with clusters */}
        <Source id="radio-stations" type="geojson" data={EMPTY_FC} cluster={true} clusterRadius={40} clusterMaxZoom={12}>
          <Layer
            id="radio-clusters"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 10, 10, 14, 50, 18, 200, 24],
              'circle-color': 'rgba(139, 92, 246, 0.35)',
              'circle-stroke-width': 1.5,
              'circle-stroke-color': '#a78bfa',
            }}
          />
          <Layer
            id="radio-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'text-field': '{point_count_abbreviated}',
              'text-size': 10,
              'text-allow-overlap': true,
              'text-font': ['Noto Sans Bold'],
            }}
            paint={{
              'text-color': '#ede9fe',
              'text-halo-color': '#000000',
              'text-halo-width': 1.2,
            }}
          />
          <Layer
            id="radio-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': 'svgRadioStation',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.6, 8, 0.85, 14, 1],
              'icon-allow-overlap': true,
            }}
          />
        </Source>

        {/* Internet Outages — region-level grey markers with % and labels */}
        <Source id="internet-outages" type="geojson" data={EMPTY_FC}>
          {/* Outer ring */}
          <Layer
            id="internet-outages-pulse"
            type="circle"
            paint={{
              'circle-radius': [
                'interpolate',
                ['linear'],
                ['get', 'severity'],
                0,
                14,
                50,
                18,
                80,
                22,
              ],
              'circle-color': 'rgba(180, 180, 180, 0.1)',
              'circle-stroke-width': 1.5,
              'circle-stroke-color': 'rgba(180, 180, 180, 0.35)',
            }}
          />
          {/* Inner solid circle — all grey, size conveys severity */}
          <Layer
            id="internet-outages-layer"
            type="circle"
            paint={{
              'circle-radius': [
                'interpolate',
                ['linear'],
                ['get', 'severity'],
                0,
                6,
                50,
                9,
                80,
                12,
              ],
              'circle-color': '#888888',
              'circle-stroke-width': 2,
              'circle-stroke-color': 'rgba(0, 0, 0, 0.6)',
              'circle-opacity': 0.9,
            }}
          />
          {/* Severity % inside circle */}
          <Layer
            id="internet-outages-pct"
            type="symbol"
            layout={{
              'text-field': [
                'case',
                ['>', ['get', 'severity'], 0],
                ['concat', ['to-string', ['get', 'severity']], '%'],
                '!',
              ],
              'text-size': 9,
              'text-font': ['Noto Sans Bold'],
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            }}
            paint={{
              'text-color': '#ffffff',
              'text-halo-color': 'rgba(0,0,0,0.8)',
              'text-halo-width': 1,
            }}
          />
          {/* Region name label below — grey */}
          <Layer
            id="internet-outages-label"
            type="symbol"
            layout={{
              'text-field': ['get', 'region'],
              'text-size': 10,
              'text-font': ['Noto Sans Bold'],
              'text-offset': [0, 1.8],
              'text-anchor': 'top',
              'text-allow-overlap': false,
            }}
            paint={{
              'text-color': '#aaaaaa',
              'text-halo-color': 'rgba(0,0,0,0.9)',
              'text-halo-width': 1.5,
            }}
          />
        </Source>

        {/* Data Center positions */}
        <Source
          id="datacenters"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterRadius={30}
          clusterMaxZoom={8}
        >
          {/* Cluster circles */}
          <Layer
            id="datacenters-clusters"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-color': '#7c3aed',
              'circle-radius': ['step', ['get', 'point_count'], 12, 10, 16, 50, 20],
              'circle-opacity': 0.7,
              'circle-stroke-width': 1,
              'circle-stroke-color': '#a78bfa',
            }}
          />
          <Layer
            id="datacenters-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'text-field': '{point_count_abbreviated}',
              'text-font': ['Noto Sans Bold'],
              'text-size': 10,
              'text-allow-overlap': true,
            }}
            paint={{
              'text-color': '#e9d5ff',
            }}
          />
          {/* Individual DC icons */}
          <Layer
            id="datacenters-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': 'datacenter',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 6, 0.7, 10, 1.0],
              'icon-allow-overlap': true,
              'text-field': ['step', ['zoom'], '', 6, ['get', 'name']],
              'text-font': ['Noto Sans Regular'],
              'text-size': 9,
              'text-offset': [0, 1.2],
              'text-anchor': 'top',
              'text-allow-overlap': false,
            }}
            paint={{
              'text-color': '#c4b5fd',
              'text-halo-color': 'rgba(0,0,0,0.9)',
              'text-halo-width': 1,
            }}
          />
        </Source>

        {/* Power Plant positions */}
        {powerPlantsGeoJSON && (
            <Source id="power-plants" type="geojson" data={EMPTY_FC} cluster={true} clusterRadius={30} clusterMaxZoom={8}>
                {/* Cluster circles */}
                <Layer
                    id="power-plants-clusters"
                    type="circle"
                    minzoom={4}
                    filter={['has', 'point_count']}
                    paint={{
                        'circle-color': '#92400e',
                        'circle-radius': ['step', ['get', 'point_count'], 12, 10, 16, 50, 20],
                        'circle-opacity': 0.7,
                        'circle-stroke-width': 1,
                        'circle-stroke-color': '#f59e0b',
                    }}
                />
                <Layer
                    id="power-plants-cluster-count"
                    type="symbol"
                    minzoom={4}
                    filter={['has', 'point_count']}
                    layout={{
                        'text-field': '{point_count_abbreviated}',
                        'text-font': ['Noto Sans Bold'],
                        'text-size': 10,
                        'text-allow-overlap': true,
                    }}
                    paint={{
                        'text-color': '#fde68a',
                    }}
                />
                {/* Individual power plant icons */}
                <Layer
                    id="power-plants-layer"
                    type="symbol"
                    minzoom={4}
                    filter={['!', ['has', 'point_count']]}
                    layout={{
                        'icon-image': 'power-plant',
                        'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 6, 0.7, 10, 1.0],
                        'icon-allow-overlap': true,
                        'text-field': ['step', ['zoom'], '', 6, ['get', 'name']],
                        'text-font': ['Noto Sans Regular'],
                        'text-size': 9,
                        'text-offset': [0, 1.2],
                        'text-anchor': 'top',
                        'text-allow-overlap': false,
                    }}
                    paint={{
                        'text-color': '#fbbf24',
                        'text-halo-color': 'rgba(0,0,0,0.9)',
                        'text-halo-width': 1,
                    }}
                />
            </Source>
        )}

        {/* VIIRS Change Detection Nodes */}
        {viirsChangeNodesGeoJSON && (
            <Source id="viirs-change-nodes" type="geojson" data={EMPTY_FC}>
                <Layer
                    id="viirs-change-nodes-layer"
                    type="circle"
                    paint={{
                        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 4, 6, 8, 10, 12],
                        'circle-color': ['get', 'color'],
                        'circle-opacity': 0.85,
                        'circle-stroke-width': 1,
                        'circle-stroke-color': 'rgba(255,255,255,0.4)',
                    }}
                />
            </Source>
        )}

        {/* Route & traffic report — route line, A/B ends, incidents, numbered cameras, slow spots */}
        <Source id="route-report" type="geojson" data={EMPTY_FC}>
          <Layer
            id="route-report-casing"
            type="line"
            filter={['==', ['get', 'kind'], 'route']}
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            paint={{ 'line-color': '#022c22', 'line-width': 7, 'line-opacity': 0.85 }}
          />
          <Layer
            id="route-report-line"
            type="line"
            filter={['==', ['get', 'kind'], 'route']}
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            paint={{ 'line-color': '#34d399', 'line-width': 3.5 }}
          />
          <Layer
            id="route-report-points"
            type="circle"
            filter={['!=', ['get', 'kind'], 'route']}
            paint={{
              'circle-radius': ['match', ['get', 'kind'], 'end', 9, 'camera', 8, 'incident', 6, 5],
              'circle-color': [
                'match',
                ['get', 'kind'],
                'end', '#10b981',
                'camera', '#0891b2',
                'incident', '#ef4444',
                'slow', '#f59e0b',
                '#ffffff',
              ],
              'circle-stroke-width': 1.5,
              'circle-stroke-color': '#000000',
            }}
          />
          <Layer
            id="route-report-labels"
            type="symbol"
            filter={['in', ['get', 'kind'], ['literal', ['end', 'camera']]]}
            layout={{
              'text-field': ['get', 'label'],
              'text-font': ['Noto Sans Bold'],
              'text-size': 10,
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            }}
            paint={{ 'text-color': '#ffffff' }}
          />
        </Source>

        {/* SAR AOIs — operator watchbox circles, drawn beneath anomaly pins */}
        {sarAoisGeoJSON && (
          <Source id="sar-aois" type="geojson" data={EMPTY_FC}>
            <Layer
              id="sar-aois-fill"
              type="fill"
              paint={{
                'fill-color': [
                  'match',
                  ['get', 'category'],
                  'conflict', '#ef4444',
                  'geohazard', '#f97316',
                  'infrastructure', '#06b6d4',
                  'geopolitical', '#a855f7',
                  '#eab308',
                ],
                'fill-opacity': 0.08,
              }}
            />
            <Layer
              id="sar-aois-outline"
              type="line"
              paint={{
                'line-color': [
                  'match',
                  ['get', 'category'],
                  'conflict', '#ef4444',
                  'geohazard', '#f97316',
                  'infrastructure', '#06b6d4',
                  'geopolitical', '#a855f7',
                  '#eab308',
                ],
                'line-width': 1.2,
                'line-opacity': 0.55,
                'line-dasharray': [2, 2],
              }}
            />
            <Layer
              id="sar-aois-label"
              type="symbol"
              minzoom={4}
              layout={{
                'text-field': ['get', 'name'],
                'text-font': ['Noto Sans Regular'],
                'text-size': 10,
                'text-offset': [0, 0.5],
                'text-anchor': 'top',
                'text-allow-overlap': false,
              }}
              paint={{
                'text-color': '#fde68a',
                'text-halo-color': 'rgba(0,0,0,0.9)',
                'text-halo-width': 1,
              }}
            />
          </Source>
        )}

        {/* SAR Anomalies — Mode B pre-processed findings (OPERA/EGMS/GFM/EMS/UNOSAT) */}
        {sarAnomaliesGeoJSON && (
          <Source id="sar-anomalies" type="geojson" data={EMPTY_FC}>
            <Layer
              id="sar-anomalies-halo"
              type="circle"
              paint={{
                'circle-radius': [
                  'interpolate', ['linear'], ['zoom'],
                  2, 6, 6, 10, 10, 16,
                ],
                'circle-color': ['get', 'color'],
                'circle-opacity': 0.2,
                'circle-blur': 0.6,
              }}
            />
            <Layer
              id="sar-anomalies-layer"
              type="circle"
              paint={{
                'circle-radius': [
                  'interpolate', ['linear'], ['zoom'],
                  2, 3, 6, 5, 10, 8,
                ],
                'circle-color': ['get', 'color'],
                'circle-opacity': 0.9,
                'circle-stroke-width': 1.5,
                'circle-stroke-color': '#000',
              }}
            />
            <Layer
              id="sar-anomalies-label"
              type="symbol"
              minzoom={7}
              layout={{
                'text-field': ['get', 'title'],
                'text-font': ['Noto Sans Regular'],
                'text-size': 10,
                'text-offset': [0, 1.2],
                'text-anchor': 'top',
                'text-allow-overlap': false,
                'text-max-width': 12,
              }}
              paint={{
                'text-color': '#fef3c7',
                'text-halo-color': 'rgba(0,0,0,0.9)',
                'text-halo-width': 1,
              }}
            />
          </Source>
        )}

        {/* Shodan — operator-triggered local overlay, clustered and clearly distinct */}
        {(() => {
          const sc = shodanStyle ?? { shape: 'circle' as const, color: '#16a34a', size: 'md' as const };
          const sizeMap = { sm: [3, 4, 5] as const, md: [4, 6, 8] as const, lg: [6, 9, 12] as const };
          const textSizeMap = { sm: 10, md: 14, lg: 20 };
          const shapeGlyphs: Record<string, string> = { triangle: '▲', diamond: '◆', square: '■' };
          const radii = sizeMap[sc.size] ?? sizeMap.md;
          const isCircle = sc.shape === 'circle';
          const labelOffset = isCircle ? 1.1 : (sc.size === 'lg' ? 1.6 : sc.size === 'sm' ? 0.9 : 1.2);
          return (
            <Source
              id="shodan-overlay"
              type="geojson"
              data={EMPTY_FC}
              cluster={true}
              clusterRadius={42}
              clusterMaxZoom={9}
            >
              {/* Cluster circles — always circles, inherit color */}
              <Layer
                id="shodan-clusters"
                type="circle"
                filter={['has', 'point_count']}
                paint={{
                  'circle-color': sc.color,
                  'circle-radius': ['step', ['get', 'point_count'], 14, 10, 18, 50, 22, 200, 26],
                  'circle-opacity': 0.8,
                  'circle-stroke-width': 1.5,
                  'circle-stroke-color': `${sc.color}66`,
                }}
              />
              <Layer
                id="shodan-cluster-count"
                type="symbol"
                filter={['has', 'point_count']}
                layout={{
                  'text-field': '{point_count_abbreviated}',
                  'text-font': ['Noto Sans Bold'],
                  'text-size': 10,
                  'text-allow-overlap': true,
                }}
                paint={{
                  'text-color': '#ffffff',
                }}
              />
              {/* Individual markers — circle layer (hidden when non-circle shape) */}
              {isCircle && (
                <Layer
                  id="shodan-layer"
                  type="circle"
                  filter={['!', ['has', 'point_count']]}
                  paint={{
                    'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, radii[0], 6, radii[1], 10, radii[2]],
                    'circle-color': sc.color,
                    'circle-opacity': 0.9,
                    'circle-stroke-width': 1.5,
                    'circle-stroke-color': '#ffffff44',
                  }}
                />
              )}
              {/* Individual markers — symbol layer for triangle/diamond/square */}
              {!isCircle && (
                <Layer
                  id="shodan-layer"
                  type="symbol"
                  filter={['!', ['has', 'point_count']]}
                  layout={{
                    'text-field': shapeGlyphs[sc.shape] ?? '●',
                    'text-font': ['Noto Sans Bold'],
                    'text-size': textSizeMap[sc.size] ?? 14,
                    'text-allow-overlap': true,
                    'text-ignore-placement': true,
                  }}
                  paint={{
                    'text-color': sc.color,
                    'text-halo-color': 'rgba(0,0,0,0.7)',
                    'text-halo-width': 1,
                  }}
                />
              )}
              {/* Labels */}
              <Layer
                id="shodan-labels"
                type="symbol"
                filter={['!', ['has', 'point_count']]}
                layout={{
                  'text-field': ['step', ['zoom'], '', 7, ['get', 'name']],
                  'text-font': ['Noto Sans Bold'],
                  'text-size': 10,
                  'text-offset': [0, labelOffset],
                  'text-anchor': 'top',
                  'text-allow-overlap': false,
                }}
                paint={{
                  'text-color': sc.color,
                  'text-halo-color': 'rgba(0,0,0,0.85)',
                  'text-halo-width': 1,
                }}
              />
            </Source>
          );
        })()}

        {/* AI Intel Layer — pins from connected AI agents / AI co-pilot (data via useImperativeSource) */}
        <Source
          id="ai-intel-source"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterRadius={40}
          clusterMaxZoom={10}
        >
            <Layer
              id="ai-intel-clusters"
              type="circle"
              filter={['has', 'point_count']}
              paint={{
                'circle-color': '#8b5cf6',
                'circle-radius': ['step', ['get', 'point_count'], 14, 5, 18, 20, 22, 100, 28],
                'circle-opacity': 0.85,
                'circle-stroke-width': 2,
                'circle-stroke-color': '#a78bfa66',
              }}
            />
            <Layer
              id="ai-intel-cluster-count"
              type="symbol"
              filter={['has', 'point_count']}
              layout={{
                'text-field': '{point_count_abbreviated}',
                'text-font': ['Noto Sans Bold'],
                'text-size': 12,
              }}
              paint={{ 'text-color': '#ffffff' }}
            />
            <Layer
              id="ai-intel-pin-layer"
              type="symbol"
              filter={['!', ['has', 'point_count']]}
              layout={{
                'icon-image': ['concat', 'ai-pin-', ['get', 'category']],
                'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.45, 6, 0.7, 10, 0.9, 14, 1.0],
                'icon-anchor': 'bottom',
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
                'text-field': ['step', ['zoom'], '', 6, ['get', 'label']],
                'text-font': ['Noto Sans Bold'],
                'text-size': 11,
                'text-offset': [0, 0.5],
                'text-anchor': 'top',
                'text-optional': true,
              }}
              paint={{
                'text-color': ['get', 'color'],
                'text-halo-color': 'rgba(0,0,0,0.85)',
                'text-halo-width': 1,
              }}
            />
          </Source>

        {/* Military Bases — per-country colors */}
        <Source id="military-bases" type="geojson" data={EMPTY_FC}>
          <Layer
            id="military-bases-layer"
            type="symbol"
            layout={{
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 6, 0.8, 10, 1.0],
              'icon-allow-overlap': true,
            }}
          />
          <Layer
            id="military-bases-label"
            type="symbol"
            layout={{
              'text-field': ['step', ['zoom'], '', 5, ['get', 'name']],
              'text-font': ['Noto Sans Bold'],
              'text-size': 10,
              'text-offset': [0, 1.4],
              'text-anchor': 'top',
              'text-allow-overlap': false,
            }}
            paint={{
              'text-color': ['get', 'color'],
              'text-halo-color': 'rgba(0,0,0,0.9)',
              'text-halo-width': 1,
            }}
          />
        </Source>

        {/* Ukraine Air Raid Alerts — red/orange oblast polygons */}
        <Source id="ukraine-alerts-source" type="geojson" data={EMPTY_FC}>
          <Layer
            id="ukraine-alerts-fill"
            type="fill"
            paint={{
              'fill-color': ['get', 'color'],
              'fill-opacity': 0.18,
            }}
          />
          <Layer
            id="ukraine-alerts-outline"
            type="line"
            paint={{
              'line-color': ['get', 'color'],
              'line-width': 2.5,
              'line-opacity': 0.8,
              'line-dasharray': [6, 3],
            }}
          />
        </Source>
        <Source id="ukraine-alert-labels-source" type="geojson" data={EMPTY_FC}>
          <Layer
            id="ukraine-alert-labels"
            type="symbol"
            layout={{
              'text-field': ['concat', ['get', 'alert_label'], '\n', ['get', 'name_en']],
              'text-font': ['Noto Sans Bold'],
              'text-size': 11,
              'text-allow-overlap': false,
              'text-max-width': 12,
            }}
            paint={{
              'text-color': ['get', 'color'],
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
        </Source>

        {/* Weather Alerts — severity-colored polygons with icon + label overlay */}
        <Source id="weather-alerts-source" type="geojson" data={EMPTY_FC}>
          <Layer
            id="weather-alerts-fill"
            type="fill"
            paint={{
              'fill-color': ['get', 'color'],
              'fill-opacity': 0.12,
            }}
          />
          <Layer
            id="weather-alerts-outline"
            type="line"
            paint={{
              'line-color': ['get', 'color'],
              'line-width': 2,
              'line-opacity': 0.7,
              'line-dasharray': [4, 3],
            }}
          />
        </Source>
        <Source id="weather-alert-labels-source" type="geojson" data={EMPTY_FC}>
          <Layer
            id="weather-alert-icons"
            type="symbol"
            layout={{
              'icon-image': ['get', 'iconId'],
              'icon-size': 1.1,
              'icon-allow-overlap': true,
              'icon-anchor': 'bottom',
              'text-field': ['get', 'event'],
              'text-font': ['Noto Sans Bold'],
              'text-size': 11,
              'text-offset': [0, 0.4],
              'text-anchor': 'top',
              'text-allow-overlap': false,
              'text-max-width': 14,
            }}
            paint={{
              'text-color': ['get', 'color'],
              'text-halo-color': '#000000',
              'text-halo-width': 1.5,
            }}
          />
        </Source>

        {/* Air Quality — AQI-colored circles */}
        <Source id="air-quality-source" type="geojson" data={EMPTY_FC} cluster={true} clusterMaxZoom={8} clusterRadius={40}>
          <Layer
            id="air-quality-clusters"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 12, 10, 16, 50, 20],
              'circle-color': '#94a3b8',
              'circle-opacity': 0.6,
            }}
          />
          <Layer
            id="air-quality-layer"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 3, 6, 5, 10, 8],
              'circle-color': ['get', 'color'],
              'circle-opacity': 0.75,
              'circle-stroke-width': 1,
              'circle-stroke-color': '#000',
            }}
          />
        </Source>

        {/* Volcanoes — activity-colored triangle icons */}
        <Source id="volcanoes-source" type="geojson" data={EMPTY_FC}>
          <Layer
            id="volcanoes-layer"
            type="symbol"
            layout={{
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.4, 6, 0.7, 10, 1.0],
              'icon-allow-overlap': true,
            }}
          />
          <Layer
            id="volcanoes-label"
            type="symbol"
            layout={{
              'text-field': ['step', ['zoom'], '', 6, ['get', 'name']],
              'text-font': ['Noto Sans Bold'],
              'text-size': 10,
              'text-offset': [0, 1.2],
              'text-anchor': 'top',
              'text-allow-overlap': false,
            }}
            paint={{
              'text-color': '#f97316',
              'text-halo-color': 'rgba(0,0,0,0.9)',
              'text-halo-width': 1,
            }}
          />
        </Source>

        {/* Fishing Activity — AIS-style ship clusters and icons */}
        <Source
          id="fishing-source"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterMaxZoom={6}
          clusterRadius={50}
          clusterProperties={{
            cargo_count: ['+', ['case', ['==', ['get', 'shipCategory'], 'cargo'], 1, 0]],
            passenger_count: ['+', ['case', ['==', ['get', 'shipCategory'], 'passenger'], 1, 0]],
            military_count: ['+', ['case', ['==', ['get', 'shipCategory'], 'military'], 1, 0]],
            yacht_count: ['+', ['case', ['==', ['get', 'shipCategory'], 'yacht'], 1, 0]],
            civilian_count: ['+', ['case', ['==', ['get', 'shipCategory'], 'civilian'], 1, 0]],
          }}
        >
          <Layer
            id="fishing-clusters"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'icon-image': 'svgShipBlue',
              'icon-size': ['step', ['get', 'point_count'], 1.35, 10, 1.55, 50, 1.8, 250, 2.05, 1000, 2.3],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'icon-rotate': 90,
              'icon-rotation-alignment': 'viewport',
            }}
            paint={{
              'icon-opacity': 0.98,
            }}
          />
          <Layer
            id="fishing-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'text-field': '{point_count_abbreviated}',
              'text-font': ['Noto Sans Bold'],
              'text-size': ['step', ['get', 'point_count'], 10, 10, 11, 50, 12, 250, 13, 1000, 14],
              'text-offset': [0, 0.82],
              'text-anchor': 'center',
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            }}
            paint={{
              'text-color': '#ffffff',
              'text-halo-color': 'rgba(0, 0, 0, 0.95)',
              'text-halo-width': 1.8,
            }}
          />
          <Layer
            id="fishing-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.4, 6, 0.65, 10, 0.9],
              'icon-allow-overlap': true,
              'icon-rotate': ['get', 'rotation'],
              'icon-rotation-alignment': 'map',
            }}
            paint={{
              'icon-opacity': 0.85,
            }}
          />
        </Source>

        {/* UAP Sightings — purple UFO icons with detail labels */}
        <Source id="uap-sightings-source" type="geojson" data={EMPTY_FC} cluster={true} clusterMaxZoom={10} clusterRadius={40}>
          {/* Cluster glow — faint backdrop behind UFO icon */}
          <Layer
            id="uap-sightings-cluster-bg"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 12, 10, 14, 50, 18],
              'circle-color': 'rgba(139, 92, 246, 0.10)',
              'circle-stroke-width': 0,
              'circle-stroke-color': 'transparent',
            }}
          />
          {/* Cluster UFO icon + count */}
          <Layer
            id="uap-sightings-clusters"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'icon-image': 'ufo-cluster',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 0, 1.45, 2, 1.5, 4, 1.52, 6, 1.48, 8, 1.44, 10, 1.4],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'text-field': '{point_count_abbreviated}',
              'text-font': ['Noto Sans Bold'],
              'text-size': ['interpolate', ['linear'], ['zoom'], 0, 10, 4, 11, 8, 12],
              'text-offset': [0, 0.05],
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            }}
            paint={{
              'icon-opacity': 1,
              'text-color': '#ffffff',
              'text-halo-color': 'rgba(88, 28, 135, 1)',
              'text-halo-width': 2.4,
            }}
          />
          {/* Individual glow — faint backdrop behind UFO icon */}
          <Layer
            id="uap-sightings-dot"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 3, 6, 4, 10, 5],
              'circle-color': 'rgba(139, 92, 246, 0.20)',
              'circle-stroke-width': 0.75,
              'circle-stroke-color': 'rgba(216, 180, 254, 0.25)',
            }}
          />
          {/* Individual UFO icon overlay */}
          <Layer
            id="uap-sightings-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': 'ufo-icon',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.7, 3, 0.8, 6, 0.95, 10, 1.1, 14, 1.2],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'text-field': ['step', ['zoom'], '', 5, ['get', 'label']],
              'text-font': ['Noto Sans Bold'],
              'text-size': ['interpolate', ['linear'], ['zoom'], 5, 9, 10, 11],
              'text-offset': [0, 2.0],
              'text-anchor': 'top',
              'text-allow-overlap': false,
              'text-optional': true,
              'text-max-width': 16,
            }}
            paint={{
              'icon-opacity': 1,
              'text-color': '#d8b4fe',
              'text-halo-color': 'rgba(0,0,0,0.98)',
              'text-halo-width': 1.25,
            }}
          />
        </Source>

        {/* WastewaterSCAN — pathogen surveillance network (water drops) */}
        <Source id="wastewater-source" type="geojson" data={EMPTY_FC} cluster={true} clusterMaxZoom={10} clusterRadius={35}>
          {/* Cluster glow — faint backdrop behind water drop icon */}
          <Layer
            id="wastewater-cluster-bg"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 12, 10, 14, 50, 18],
              'circle-color': 'rgba(0, 229, 255, 0.10)',
              'circle-stroke-width': 0,
              'circle-stroke-color': 'transparent',
            }}
          />
          {/* Cluster water drop icon + count */}
          <Layer
            id="wastewater-clusters"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'icon-image': 'ww-cluster',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 0, 1.5, 2, 1.55, 4, 1.57, 6, 1.52, 8, 1.46, 10, 1.4],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'text-field': '{point_count_abbreviated}',
              'text-font': ['Noto Sans Bold'],
              'text-size': ['interpolate', ['linear'], ['zoom'], 0, 10, 4, 11, 8, 12],
              'text-offset': [0, 0.1],
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            }}
            paint={{
              'icon-opacity': 1,
              'text-color': '#ffffff',
              'text-halo-color': 'rgba(0, 80, 100, 1)',
              'text-halo-width': 2.4,
            }}
          />
          {/* Individual glow — faint backdrop behind water drop icon */}
          <Layer
            id="wastewater-dot"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 3, 8, 4, 12, 5, 16, 6],
              'circle-color': ['case', ['>', ['get', 'alert_count'], 0], 'rgba(255, 34, 34, 0.20)', 'rgba(0, 229, 255, 0.20)'],
              'circle-stroke-width': 0.75,
              'circle-stroke-color': ['case', ['>', ['get', 'alert_count'], 0], 'rgba(255, 82, 82, 0.25)', 'rgba(128, 222, 234, 0.25)'],
            }}
          />
          {/* Individual water drop icon overlay */}
          <Layer
            id="wastewater-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': ['get', 'icon'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.7, 3, 0.8, 6, 0.95, 10, 1.1, 14, 1.2],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'text-field': ['step', ['zoom'], '', 7, ['get', 'label']],
              'text-font': ['Noto Sans Bold'],
              'text-size': ['interpolate', ['linear'], ['zoom'], 7, 9, 10, 11],
              'text-offset': [0, 2.0],
              'text-anchor': 'top',
              'text-allow-overlap': false,
              'text-optional': true,
              'text-max-width': 16,
            }}
            paint={{
              'icon-opacity': 1,
              'text-color': ['case', ['>', ['get', 'alert_count'], 0], '#ff5252', '#80deea'],
              'text-halo-color': 'rgba(0,0,0,0.98)',
              'text-halo-width': 1.25,
            }}
          />
        </Source>

        {/* CrowdThreat — crowdsourced threat intelligence with category icons */}
        <Source id="crowdthreat-source" type="geojson" data={EMPTY_FC} cluster={true} clusterMaxZoom={8} clusterRadius={40}>
          <Layer
            id="crowdthreat-clusters"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 14, 10, 18, 50, 24],
              'circle-color': 'rgba(239, 68, 68, 0.7)',
              'circle-stroke-width': 2,
              'circle-stroke-color': '#ef4444',
            }}
          />
          <Layer
            id="crowdthreat-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'text-field': '{point_count_abbreviated}',
              'text-font': ['Noto Sans Bold'],
              'text-size': 12,
            }}
            paint={{
              'text-color': '#ffffff',
            }}
          />
          <Layer
            id="crowdthreat-layer"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.6, 6, 0.8, 10, 1.0],
              'icon-allow-overlap': true,
            }}
          />
          <Layer
            id="crowdthreat-label"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'text-field': ['step', ['zoom'], '', 8, ['get', 'threat_type']],
              'text-font': ['Noto Sans Bold'],
              'text-size': 9,
              'text-offset': [0, 1.6],
              'text-anchor': 'top',
              'text-allow-overlap': false,
            }}
            paint={{
              'text-color': '#fca5a5',
              'text-halo-color': 'rgba(0,0,0,0.9)',
              'text-halo-width': 1,
            }}
          />
        </Source>

        {/* Telegram OSINT — one pin per geocoded city; scroll posts in popup */}
        <Source id="telegram-osint-source" type="geojson" data={EMPTY_FC}>
          <Layer
            id="telegram-osint-layer"
            type="circle"
            minzoom={isGlobe ? 0 : 2}
            paint={{
              // Globe: painted flat on the planet's surface, like the map itself.
              'circle-pitch-alignment': isGlobe ? 'map' : 'viewport',
              'circle-radius': [
                'interpolate',
                ['linear'],
                ['zoom'],
                4,
                ['case', ['>', ['get', 'post_count'], 1], 14, 11],
                8,
                ['case', ['>', ['get', 'post_count'], 1], 20, 16],
                12,
                ['case', ['>', ['get', 'post_count'], 1], 26, 22],
              ],
              'circle-color': '#ef4444',
              'circle-stroke-width': isGlobe ? 2 : 1,
              'circle-stroke-color': '#fca5a5',
              // Keep a visible MapLibre fallback while the HTML pins are
              // temporarily suppressed during map interaction. On the globe these are the pins.
              'circle-opacity': isGlobe ? 0.85 : 0.65,
            }}
          />
        </Source>

        {/* Globe: news stories as flat markers on the ground, coloured by risk */}
        <Source id="news-ground" type="geojson" data={EMPTY_FC}>
          <Layer
            id="news-ground-glow"
            type="circle"
            paint={{
              'circle-pitch-alignment': 'map',
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, 13, 4, 18, 8, 26],
              'circle-color': [
                'step',
                ['get', 'risk'],
                '#22d3ee',
                4,
                '#eab308',
                7,
                '#f97316',
                9,
                '#ef4444',
              ],
              'circle-opacity': 0.18,
              'circle-blur': 0.6,
            }}
          />
          <Layer
            id="news-ground-layer"
            type="circle"
            paint={{
              'circle-pitch-alignment': 'map',
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, 6, 4, 8, 8, 12],
              // A dark tint of the risk colour, so the marker does not read as a hole.
              'circle-color': ['step', ['get', 'risk'], '#0b3440', 4, '#3d3209', 7, '#43230b', 9, '#45110f'],
              'circle-stroke-width': 2.5,
              'circle-stroke-color': [
                'step',
                ['get', 'risk'],
                '#22d3ee',
                4,
                '#eab308',
                7,
                '#f97316',
                9,
                '#ef4444',
              ],
              'circle-opacity': 0.9,
            }}
          />
        </Source>

        {/* Malware C2 — abuse.ch Feodo Tracker, ViriBack C2 Tracker, C2IntelFeeds */}
        <Source id="malware-source" type="geojson" data={EMPTY_FC} cluster={true} clusterMaxZoom={6} clusterRadius={35}>
          <Layer
            id="malware-clusters"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-radius': ['step', ['get', 'point_count'], 12, 8, 16, 30, 22],
              'circle-color': 'rgba(255, 61, 61, 0.75)',
              'circle-stroke-width': 2,
              'circle-stroke-color': '#ff3d3d',
            }}
          />
          <Layer
            id="malware-layer"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            paint={{
              'circle-radius': 5,
              'circle-color': '#ff1744',
              'circle-stroke-width': 1,
              'circle-stroke-color': '#ff8a80',
            }}
          />
        </Source>

        {/* Submarine cables — static TeleGeography GeoJSON */}
        <Source id="submarine-cables-source" type="geojson" data={EMPTY_FC}>
          <Layer
            id="submarine-cables-layer"
            type="line"
            paint={{
              'line-color': '#eab308',
              'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.5, 6, 1.2, 10, 2],
              'line-opacity': 0.75,
            }}
          />
        </Source>

        {/* Ships — rendered below flights (water surface level) */}
        <Source
          id="ships"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterMaxZoom={6}
          clusterRadius={40}
        >
          {/* Clustered circles */}
          <Layer
            id="ships-clusters-layer"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-opacity': opacityFilter,
              'circle-stroke-opacity': opacityFilter,
              // brand palette: deep navy-blue fill with a cyan rim (was Tailwind indigo)
              'circle-color': 'rgba(10, 52, 96, 0.88)',
              'circle-radius': [
                'step',
                ['get', 'point_count'],
                12,
                10,
                15,
                100,
                20,
                1000,
                25,
                5000,
                30,
              ],
              'circle-stroke-width': 1.75,
              'circle-stroke-color': 'rgba(69, 216, 255, 0.95)',
            }}
          />

          {/* Cluster count - rendered via HTML markers below */}
          <Layer
            id="ships-cluster-count-layer"
            type="circle"
            filter={['has', 'point_count']}
            paint={{ 'circle-radius': 0, 'circle-opacity': 0 }}
          />

          {/* Unclustered individual ships (Cargo, Tankers, etc.) */}
          <Layer
            id="ships-layer"
            type="symbol"
            minzoom={2}
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.35, 5, 0.55, 8, 0.8, 12, 1.0],
              'icon-allow-overlap': true,
              'icon-rotate': ['get', 'rotation'],
              'icon-rotation-alignment': 'map',
            }}
            paint={{
              'icon-opacity': opacityFilter,
            }}
          />
        </Source>

        <Source id="carriers" type="geojson" data={EMPTY_FC}>
          <Layer
            id="carriers-layer"
            type="symbol"
            layout={{
              'icon-image': 'svgCarrier',
              'icon-size': 0.8,
              'icon-allow-overlap': true,
              'icon-rotate': ['get', 'rotation'],
              'icon-rotation-alignment': 'map',
            }}
            paint={{ 'icon-opacity': opacityFilter }}
          />
        </Source>

        {/* Meshtastic — green triangle clusters that break apart on zoom */}
        <Source
          id="meshtastic-source"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterRadius={42}
          clusterMaxZoom={8}
        >
          <Layer
            id="meshtastic-clusters"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'icon-image': 'icon-mesh-triangle',
              'icon-size': [
                'step',
                ['get', 'point_count'],
                1.1,
                10,
                1.35,
                50,
                1.65,
                100,
                1.95,
                500,
                2.3,
              ],
              'icon-allow-overlap': true,
            }}
            paint={{
              'icon-opacity': 0.95,
            }}
          />
          <Layer
            id="meshtastic-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'text-field': ['get', 'point_count_abbreviated'],
              'text-size': 11,
              'text-font': ['Noto Sans Bold'],
              'text-offset': [0, 0.05],
              'text-anchor': 'center',
              'text-allow-overlap': true,
            }}
            paint={{
              'text-color': '#052e16',
              'text-halo-color': '#86efac',
              'text-halo-width': 0.8,
            }}
          />
          <Layer
            id="meshtastic-circles"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': 'icon-mesh-triangle',
              'icon-size': 0.7,
              'icon-allow-overlap': true,
            }}
            paint={{
              'icon-opacity': 0.85,
            }}
          />
          <Layer
            id="meshtastic-labels"
            type="symbol"
            minzoom={8}
            layout={{
              'text-field': ['get', 'callsign'],
              'text-size': 9,
              'text-offset': [0, 1.2],
              'text-anchor': 'top',
              'text-font': ['Noto Sans Regular'],
              'text-allow-overlap': false,
            }}
            paint={{
              'text-color': '#86efac',
              'text-halo-color': 'rgba(0,0,0,0.8)',
              'text-halo-width': 1,
            }}
          />
        </Source>

        {/* APRS / JS8Call — pink triangles with clustering */}
        <Source
          id="aprs-source"
          type="geojson"
          data={EMPTY_FC}
          cluster={true}
          clusterRadius={42}
          clusterMaxZoom={8}
        >
          <Layer
            id="aprs-clusters"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'icon-image': 'icon-aprs-triangle',
              'icon-size': [
                'step',
                ['get', 'point_count'],
                1.1,
                10,
                1.35,
                50,
                1.65,
                100,
                1.95,
                500,
                2.3,
              ],
              'icon-allow-overlap': true,
            }}
            paint={{
              'icon-opacity': 0.95,
            }}
          />
          <Layer
            id="aprs-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'text-field': ['get', 'point_count_abbreviated'],
              'text-size': 11,
              'text-font': ['Noto Sans Bold'],
              'text-offset': [0, 0.05],
              'text-anchor': 'center',
              'text-allow-overlap': true,
            }}
            paint={{
              'text-color': '#4a0525',
              'text-halo-color': '#f9a8d4',
              'text-halo-width': 0.8,
            }}
          />
          <Layer
            id="aprs-triangles"
            type="symbol"
            filter={['!', ['has', 'point_count']]}
            layout={{
              'icon-image': 'icon-aprs-triangle',
              'icon-size': 0.7,
              'icon-allow-overlap': true,
            }}
            paint={{
              'icon-opacity': 0.85,
            }}
          />
          <Layer
            id="aprs-labels"
            type="symbol"
            minzoom={8}
            layout={{
              'text-field': ['get', 'callsign'],
              'text-size': 9,
              'text-offset': [0, 1.2],
              'text-anchor': 'top',
              'text-font': ['Noto Sans Regular'],
              'text-allow-overlap': false,
            }}
            paint={{
              'text-color': '#f9a8d4',
              'text-halo-color': 'rgba(0,0,0,0.8)',
              'text-halo-width': 1,
            }}
          />
        </Source>

        {/* ═══ FLIGHTS — always rendered above ground/ship/mesh layers ═══ */}
        <Source id="commercial-flights" type="geojson" data={EMPTY_FC}>
          <Layer
            id="commercial-flights-layer"
            type="symbol"
            layout={{
              // On the globe these are drawn as 3D models at altitude instead (altitudeObjectsLayer)
              visibility: isGlobe ? 'none' : 'visible',
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 8, 1.0, 12, 2.0],
              'icon-allow-overlap': true,
              'icon-rotate': ['get', 'rotation'],
              'icon-rotation-alignment': 'map',
            }}
            paint={{ 'icon-opacity': opacityFilter }}
          />
        </Source>

        <Source id="private-flights" type="geojson" data={EMPTY_FC}>
          <Layer
            id="private-flights-layer"
            type="symbol"
            layout={{
              // On the globe these are drawn as 3D models at altitude instead (altitudeObjectsLayer)
              visibility: isGlobe ? 'none' : 'visible',
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 8, 1.0, 12, 2.0],
              'icon-allow-overlap': true,
              'icon-rotate': ['get', 'rotation'],
              'icon-rotation-alignment': 'map',
            }}
            paint={{ 'icon-opacity': opacityFilter }}
          />
        </Source>

        <Source id="private-jets" type="geojson" data={EMPTY_FC}>
          <Layer
            id="private-jets-layer"
            type="symbol"
            layout={{
              // On the globe these are drawn as 3D models at altitude instead (altitudeObjectsLayer)
              visibility: isGlobe ? 'none' : 'visible',
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 8, 1.0, 12, 2.0],
              'icon-allow-overlap': true,
              'icon-rotate': ['get', 'rotation'],
              'icon-rotation-alignment': 'map',
            }}
            paint={{ 'icon-opacity': opacityFilter }}
          />
        </Source>

        <Source id="military-flights" type="geojson" data={EMPTY_FC}>
          <Layer
            id="military-flights-layer"
            type="symbol"
            layout={{
              // On the globe these are drawn as 3D models at altitude instead (altitudeObjectsLayer)
              visibility: isGlobe ? 'none' : 'visible',
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 8, 1.0, 12, 2.0],
              'icon-allow-overlap': true,
              'icon-rotate': ['get', 'rotation'],
              'icon-rotation-alignment': 'map',
            }}
            paint={{ 'icon-opacity': opacityFilter }}
          />
        </Source>

        <Source id="active-route" type="geojson" data={EMPTY_FC}>
          <Layer
            id="active-route-layer"
            type="line"
            filter={['in', ['get', 'type'], ['literal', ['route-origin', 'route-dest']]]}
            paint={{
              'line-color': [
                'match',
                ['get', 'type'],
                'route-origin',
                '#38bdf8',
                'route-dest',
                '#fcd34d',
                '#ffffff',
              ],
              'line-width': 2,
              'line-dasharray': [2, 2],
              'line-opacity': 0.8,
            }}
          />
          {/* Airport dots at origin/destination */}
          <Layer
            id="airport-dots"
            type="circle"
            filter={['==', ['get', 'type'], 'airport']}
            paint={{
              'circle-radius': 5,
              'circle-color': [
                'match',
                ['get', 'role'],
                'DEP',
                '#38bdf8',
                'ARR',
                '#fcd34d',
                '#ffffff',
              ],
              'circle-stroke-color': '#000',
              'circle-stroke-width': 1.5,
              'circle-opacity': 0.9,
            }}
          />
          {/* IATA code labels at airports */}
          <Layer
            id="airport-labels"
            type="symbol"
            filter={['==', ['get', 'type'], 'airport']}
            layout={{
              'text-field': ['get', 'code'],
              'text-font': ['Noto Sans Bold'],
              'text-size': 11,
              'text-offset': [0, -1.4],
              'text-anchor': 'bottom',
              'text-allow-overlap': true,
            }}
            paint={{
              'text-color': [
                'match',
                ['get', 'role'],
                'DEP',
                '#38bdf8',
                'ARR',
                '#fcd34d',
                '#ffffff',
              ],
              'text-halo-color': '#000',
              'text-halo-width': 1.5,
            }}
          />
        </Source>

        {/* Flight trail history (where the aircraft has been) — altitude-colored gradient */}
        <Source id="flight-trail" type="geojson" data={EMPTY_FC}>
          <Layer
            id="flight-trail-layer"
            type="line"
            paint={{
              'line-color': ['get', 'color'],
              'line-width': 3,
              'line-opacity': ['coalesce', ['get', 'opacity'], 0.7],
            }}
            layout={{
              'line-cap': 'round',
              'line-join': 'round',
            }}
          />
        </Source>

        {/* Predictive vector (where entity is heading — 5 min forward projection) */}
        <Source id="predictive-path" type="geojson" data={EMPTY_FC}>
          <Layer
            id="predictive-path-layer"
            type="line"
            filter={['==', ['get', 'type'], 'predictive-line']}
            paint={{
              'line-color': '#22d3ee',
              'line-width': 1.5,
              'line-opacity': 0.4,
              'line-dasharray': [4, 4],
            }}
          />
          <Layer
            id="predictive-endpoint"
            type="circle"
            filter={['==', ['get', 'type'], 'predictive-endpoint']}
            paint={{
              'circle-radius': 4,
              'circle-color': 'transparent',
              'circle-stroke-width': 1.5,
              'circle-stroke-color': '#22d3ee',
              'circle-stroke-opacity': 0.4,
              'circle-opacity': 0,
            }}
          />
        </Source>

        {/* Proximity range rings (10nm, 50nm, 100nm around selected entity) */}
        <Source id="proximity-rings" type="geojson" data={EMPTY_FC}>
          <Layer
            id="proximity-rings-layer"
            type="line"
            paint={{
              'line-color': 'rgba(34, 211, 238, 0.15)',
              'line-width': 1,
              'line-dasharray': [6, 4],
            }}
          />
          <Layer
            id="proximity-rings-labels"
            type="symbol"
            layout={{
              'symbol-placement': 'line',
              'text-field': ['get', 'label'],
              'text-size': 10,
              'text-font': ['Noto Sans Regular'],
              'text-offset': [0, -0.8],
            }}
            paint={{
              'text-color': 'rgba(34, 211, 238, 0.35)',
              'text-halo-color': '#000',
              'text-halo-width': 1,
            }}
          />
        </Source>

        {/* GDELT & LiveUA — ground-level incidents, rendered below flights */}
        <Source id="gdelt" type="geojson" data={EMPTY_FC}>
          <Layer
            id="gdelt-layer"
            type="circle"
            minzoom={4}
            paint={{
              'circle-radius': 5,
              'circle-color': '#ff8c00',
              'circle-stroke-color': '#ff0000',
              'circle-stroke-width': 1,
              'circle-opacity': 0.7,
            }}
          />
        </Source>

        <Source id="liveuamap" type="geojson" data={EMPTY_FC}>
          <Layer
            id="liveuamap-layer"
            type="symbol"
            minzoom={4}
            layout={{
              'icon-image': ['get', 'iconId'],
              'icon-size': 0.8,
              'icon-allow-overlap': true,
            }}
          />
        </Source>

        {/* tracked-flights & UAVs: rendered above ground layers (airborne) */}
        <Source id="tracked-flights" type="geojson" data={EMPTY_FC}>
          {/* Gold halo ring — POTUS aircraft only (Air Force One/Two, Marine One) */}
          <Layer
            id="tracked-flights-halo"
            type="circle"
            layout={{ visibility: isGlobe ? 'none' : 'visible' }}
            filter={[
              'any',
              ['==', ['get', 'iconId'], 'svgPotusPlane'],
              ['==', ['get', 'iconId'], 'svgPotusHeli'],
            ]}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 18, 8, 22, 12, 40],
              'circle-color': 'transparent',
              'circle-stroke-width': 2,
              'circle-stroke-color': 'gold',
              'circle-stroke-opacity': opacityFilter,
              'circle-opacity': 0,
            }}
          />
          <Layer
            id="tracked-flights-layer"
            type="symbol"
            layout={{
              // On the globe these are drawn as 3D models at altitude instead (altitudeObjectsLayer)
              visibility: isGlobe ? 'none' : 'visible',
              'icon-image': ['get', 'iconId'],
              'icon-size': [
                'interpolate', ['linear'], ['zoom'],
                5, ['case',
                  ['==', ['get', 'iconId'], 'svgPotusPlane'], 1.3,
                  ['==', ['get', 'iconId'], 'svgPotusHeli'], 1.3,
                  0.8,
                ],
                8, ['case',
                  ['==', ['get', 'iconId'], 'svgPotusPlane'], 1.6,
                  ['==', ['get', 'iconId'], 'svgPotusHeli'], 1.6,
                  1.0,
                ],
                12, ['case',
                  ['==', ['get', 'iconId'], 'svgPotusPlane'], 2.6,
                  ['==', ['get', 'iconId'], 'svgPotusHeli'], 2.6,
                  2.0,
                ],
              ],
              'icon-allow-overlap': true,
              'icon-rotate': ['get', 'rotation'],
              'icon-rotation-alignment': 'map',
            }}
            paint={{ 'icon-opacity': opacityFilter }}
          />
        </Source>

        <Source id="uavs" type="geojson" data={EMPTY_FC}>
          <Layer
            id="uav-layer"
            type="symbol"
            layout={{
              // On the globe these are drawn as 3D models at altitude instead (altitudeObjectsLayer)
              visibility: isGlobe ? 'none' : 'visible',
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 8, 1.0, 12, 2.0],
              'icon-allow-overlap': true,
              'icon-rotate': ['get', 'rotation'],
              'icon-rotation-alignment': 'map',
            }}
            paint={{ 'icon-opacity': opacityFilter }}
          />
        </Source>

        {/* HTML labels for ship cluster counts (hidden when any entity popup is active) */}
        {shipsGeoJSON && !selectedEntity && !isMapInteracting && (
          <ClusterCountLabels clusters={shipClusters} prefix="sc" />
        )}

        {/* HTML labels for tracked flights — color-matched, zoom-gated for non-HVA */}
        {trackedFlightsGeoJSON && !selectedEntity && !isMapInteracting && trackedFlightsForLabels.length > 0 && (
          <TrackedFlightLabels
            flights={trackedFlightsForLabels}
            zoom={mapZoom}
            inView={inView}
            interpFlight={interpFlight}
            modelPoint={isGlobe ? drawnModelPoint : null}
          />
        )}

        {/* HTML labels for carriers (orange names, with ESTIMATED badge for OSINT positions) */}
        {carriersGeoJSON && !selectedEntity && !isMapInteracting && carrierShips.length > 0 && (
          <CarrierLabels ships={carrierShips} inView={inView} interpShip={interpShip} />
        )}

        {/* HTML labels for tracked yachts (pink owner names) */}
        {shipsGeoJSON && activeLayers.ships_tracked_yachts && !selectedEntity && !isMapInteracting && shipsForYachtLabels.length > 0 && (
          <TrackedYachtLabels ships={shipsForYachtLabels} inView={inView} interpShip={interpShip} />
        )}

        {/* HTML labels for earthquake cluster counts (hidden when any entity popup is active) */}
        {earthquakesGeoJSON && !selectedEntity && !isMapInteracting && (
          <ClusterCountLabels clusters={eqClusters} prefix="eqc" />
        )}

        {/* HTML labels for UAVs (orange names) */}
        {uavGeoJSON && !selectedEntity && !isMapInteracting && data?.uavs && (
          <UavLabels
            uavs={data.uavs}
            inView={inView}
            zoom={mapZoom}
            modelPoint={isGlobe ? drawnModelPoint : null}
          />
        )}

        {/* HTML labels for earthquakes (yellow) - only show when zoomed in (~2000 miles = zoom ~5) */}
        {earthquakesGeoJSON && !selectedEntity && !isMapInteracting && mapZoom >= 5 && data?.earthquakes && (
          <EarthquakeLabels earthquakes={data.earthquakes} inView={inView} />
        )}

        {/* one cross-layer pass that keeps callouts and labels from printing over each other */}
        <LabelDeclutter />

        {/* Maplibre HTML Custom Markers for high-importance Threat Overlays (highest z-index) */}
        {activeLayers.global_incidents && !isMapInteracting && (
          <ThreatMarkers
            groundMode={isGlobe}
            spreadAlerts={spreadAlerts}
            zoom={mapZoom}
            selectedEntity={selectedEntity}
            onEntityClick={onEntityClick}
            onDismiss={(alertKey: string) => {
              setDismissedAlerts((prev) => new Set(prev).add(alertKey));
              onEntityClick?.(null);
            }}
          />
        )}

        {activeLayers.telegram_osint && !isGlobe && !isMapInteracting && telegramOsintGeoJSONPlaced?.features?.length ? (
          <TelegramOsintMarkers
            features={telegramOsintGeoJSONPlaced.features}
            onEntityClick={onEntityClick}
          />
        ) : null}

        {/* Satellite positions — mission-type icons */}
        {/* satellites: data pushed imperatively */}
        <Source id="satellites" type="geojson" data={EMPTY_FC}>
          {/* Golden halo ring — ISS only */}
          <Layer
            id="satellites-iss-halo"
            type="circle"
            layout={{ visibility: isGlobe ? 'none' : 'visible' }}
            filter={['==', ['get', 'isISS'], true]}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, 10, 3, 14, 6, 18, 10, 24],
              'circle-color': 'transparent',
              'circle-stroke-width': 2,
              'circle-stroke-color': '#ffdd00',
              'circle-stroke-opacity': opacityFilter,
              'circle-opacity': 0,
            }}
          />
          <Layer
            id="satellites-layer"
            type="symbol"
            layout={{
              // On the globe these are drawn as 3D models at altitude instead (altitudeObjectsLayer)
              visibility: isGlobe ? 'none' : 'visible',
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 0, 0.4, 3, 0.5, 6, 0.7, 10, 1.0],
              'icon-allow-overlap': true,
            }}
            paint={{ 'icon-opacity': opacityFilter }}
          />
        </Source>

        {/* Train positions */}
        <Source id="trains" type="geojson" data={EMPTY_FC}>
          <Layer
            id="trains-layer"
            type="symbol"
            layout={{
              'icon-image': ['get', 'iconId'],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 0, 0.3, 4, 0.5, 8, 0.8, 12, 1.0],
              'icon-allow-overlap': true,
            }}
            paint={{ 'icon-opacity': opacityFilter }}
          />
        </Source>

        {/* Satellite click popup (with ISS live feed + maneuver alerts) */}
        {selectedEntity?.type === 'satellite' &&
          (() => {
            const sat = data?.satellites?.find((s) => sameEntityId(s.id, selectedEntity.id));
            if (!sat) return null;
            const maneuverAlert = data?.satellite_analysis?.maneuvers?.find(
              (m) => m.norad_id === sat.id
            );
            return (
              <SatellitePopup
                sat={sat}
                followModel={isGlobe}
                popupRef={satPopupRef}
                maneuverAlert={maneuverAlert}
                onClose={() => onEntityClick?.(null)}
              />
            );
          })()}

        {/* Correlation / Contradiction click popup */}
        {selectedEntity?.type === 'correlation' &&
          (() => {
            const corrIndex = typeof selectedEntity.extra?.corr_index === 'number'
              ? selectedEntity.extra.corr_index
              : parseInt(String(selectedEntity.id).replace('corr-', ''), 10);
            const alert = data?.correlations?.[corrIndex];
            if (!alert) return null;
            return (
              <CorrelationPopup
                alert={alert}
                onClose={() => onEntityClick?.(null)}
              />
            );
          })()}

        {/* UAP Sighting popup */}
        {selectedEntity?.type === 'uap_sighting' &&
          (() => {
            const props = selectedEntity.extra || {};
            const sighting = data?.uap_sightings?.find((s) => sameEntityId(s.id, selectedEntity.id));
            const lat = sighting?.lat ?? props.lat;
            const lng = sighting?.lng ?? props.lng;
            if (lat == null || lng == null) return null;
            const location = [props.city, props.state, props.country].filter(Boolean).join(', ') || 'Unknown location';
            const count = props.count ?? 1;
            const hasShape = props.shape && props.shape !== 'unknown';
            const hasSummary = props.summary && props.summary !== 'Sighting reported' && !props.summary?.match(/^\d+ sighting\(s\) reported$/);
            return (
              <Popup longitude={lng} latitude={lat} closeButton={false} closeOnClick={false} onClose={() => onEntityClick?.(null)} className="threat-popup" maxWidth="320px">
                <div className="map-popup bg-[#1a0a30] min-w-[220px]" style={{ borderColor: '#a855f766' }}>
                  <div className="map-popup-title pb-1 flex items-center gap-2" style={{ color: '#c084fc', borderBottom: '1px solid #a855f733' }}>
                    <span style={{ fontSize: 16 }}>👽</span>
                    <span>UAP Sighting</span>
                    <button onClick={() => onEntityClick?.(null)} className="ml-auto text-[var(--text-secondary)] hover:text-[var(--text-primary)]">✕</button>
                  </div>

                  {/* Core details */}
                  <div className="map-popup-row">Location: <span className="text-white">{location}</span></div>
                  {props.date_time && <div className="map-popup-row">Date: <span className="text-white">{props.date_time}</span></div>}
                  {count > 1 && <div className="map-popup-row">Sightings: <span className="text-purple-300 font-bold">{count}</span></div>}

                  {/* Enriched details from NUFORC database */}
                  {(hasShape || props.duration) && (
                    <div className="mt-1.5 pt-1.5 border-t border-purple-500/20">
                      {hasShape && (
                        <div className="map-popup-row">Shape: <span className="text-purple-200 font-semibold">{props.shape_raw || props.shape}</span></div>
                      )}
                      {props.duration && (
                        <div className="map-popup-row">Duration: <span className="text-white">{props.duration}</span></div>
                      )}
                    </div>
                  )}

                  {/* Witness summary */}
                  {hasSummary && (
                    <div className="mt-1.5 pt-1.5 border-t border-purple-500/20">
                      <div className="text-[11px] font-mono tracking-widest text-purple-400/50 mb-1">WITNESS REPORT</div>
                      <div className="text-[10px] leading-relaxed" style={{ color: '#d8b4fe' }}>
                        &ldquo;{props.summary}&rdquo;
                      </div>
                    </div>
                  )}

                  <div className="mt-2 pt-1 border-t border-purple-500/10 text-[11px] tracking-wider" style={{ color: '#a855f799' }}>
                    {props.source || 'NUFORC'} — UAP SIGHTING REPORT
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* Wastewater plant popup */}
        {selectedEntity?.type === 'wastewater' &&
          (() => {
            const plant = data?.wastewater?.find((w) => sameEntityId(w.id, selectedEntity.id));
            if (!plant) return null;
            return (
              <WastewaterPopup
                plant={plant}
                onClose={() => onEntityClick?.(null)}
              />
            );
          })()}

        {/* CrowdThreat popup */}
        {selectedEntity?.type === 'crowdthreat' &&
          (() => {
            const props = selectedEntity.extra || {};
            const ct = data?.crowdthreat?.find((c) => `ct-${c.id}` === selectedEntity.id);
            const lat = ct?.lat ?? props.lat;
            const lng = ct?.lng ?? props.lng;
            if (lat == null || lng == null) return null;
            const accent = props.category_colour || '#6b7280';
            const location = [props.address || props.city, props.country].filter(Boolean).join(', ') || 'Unknown';
            return (
              <Popup longitude={lng} latitude={lat} closeButton={false} closeOnClick={false} onClose={() => onEntityClick?.(null)} className="threat-popup" maxWidth="320px">
                <div className="map-popup min-w-[220px]" style={{ borderColor: `${accent}66`, background: 'var(--bg-secondary)' }}>
                  <div className="map-popup-title pb-1 flex items-center gap-2" style={{ color: accent, borderBottom: `1px solid ${accent}33` }}>
                    <span className="font-bold text-[11px] leading-tight flex-1">{props.title}</span>
                    <button onClick={() => onEntityClick?.(null)} className="ml-auto text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0">✕</button>
                  </div>
                  {props.summary && (
                    <div className="text-[10px] text-white/80 leading-relaxed mt-1 mb-1.5">{props.summary}</div>
                  )}
                  <div className="map-popup-row">Category: <span className="font-semibold" style={{ color: accent }}>{props.category}</span></div>
                  {props.subcategory && <div className="map-popup-row">Subcategory: <span className="text-white">{props.subcategory}</span></div>}
                  {props.threat_type && <div className="map-popup-row">Type: <span className="text-white">{props.threat_type}</span></div>}
                  <div className="map-popup-row">Location: <span className="text-white">{location}</span></div>
                  {props.occurred && <div className="map-popup-row">Occurred: <span className="text-white">{props.occurred}</span></div>}
                  {props.timeago && <div className="map-popup-row">Reported: <span className="text-white">{props.timeago}</span></div>}
                  {props.verification && (
                    <div className="map-popup-row">Status: <span className={props.verification === 'approved' ? 'text-green-400 font-bold' : 'text-yellow-400'}>{props.verification.toUpperCase()}</span></div>
                  )}
                  {props.severity && (
                    <div className="map-popup-row">Severity: <span className="text-red-400 font-bold">{props.severity}</span></div>
                  )}
                  {props.source_url && (
                    <div className="mt-1.5 pt-1.5 border-t border-[var(--border-primary)]">
                      <a href={props.source_url} target="_blank" rel="noreferrer" className="text-[10px] font-bold underline" style={{ color: accent }}>View Source</a>
                    </div>
                  )}
                  <div className="mt-1.5 text-[11px] tracking-wider" style={{ color: `${accent}88` }}>
                    CROWDTHREAT — VERIFIED THREAT INTELLIGENCE
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* Train click popup */}
        {selectedEntity?.type === 'train' &&
          (() => {
            const train = data?.trains?.find((t) => sameEntityId(t.id, selectedEntity.id));
            if (!train) return null;
            const isAmtrak = train.source === 'amtrak';
            const sourceLabel = train.source_label || train.source.toUpperCase();
            const subtitleParts = [sourceLabel];
            if (train.operator && train.operator !== sourceLabel) subtitleParts.push(train.operator);
            return (
              <Popup
                longitude={train.lng}
                latitude={train.lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                anchor="bottom"
                offset={12}
              >
                <div className="map-popup border border-orange-500/30">
                  <div className="flex justify-between items-start mb-0.5">
                  <div className={`map-popup-title ${isAmtrak ? 'text-[#ff8800]' : 'text-[#00aaff]'}`}>
                      {train.name}
                    </div>
                    <button onClick={() => onEntityClick?.(null)}
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] ml-2">✕</button>
                  </div>
                  <div className="map-popup-subtitle text-[#8899aa] border-b border-gray-700/50 pb-1">
                    {subtitleParts.join(' / ')}{train.number ? ` — #${train.number}` : ''}
                  </div>
                  {train.country && (
                    <div className="map-popup-row">
                      Country: <span className="text-white">{train.country}</span>
                    </div>
                  )}
                  {train.route && (
                    <div className="map-popup-row">
                      Route: <span className="text-white">{train.route}</span>
                    </div>
                  )}
                  {train.speed_kmh != null && (
                    <div className="map-popup-row">
                      Speed: <span className="text-[#44ff88]">{train.speed_kmh} km/h</span>
                    </div>
                  )}
                  <div className="map-popup-row">
                    Status: <span className={train.status?.toLowerCase().includes('late') || train.status?.toLowerCase().includes('delay')
                      ? 'text-red-400' : 'text-green-400'}>{train.status || 'Active'}</span>
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* UAV click popup — real ADS-B detected drones */}
        {selectedEntity?.type === 'uav' &&
          (() => {
            const uav = data?.uavs?.find((u) => sameEntityId(u.id, selectedEntity.id));
            if (!uav) return null;
            return (
              <Popup
                longitude={uav.lng}
                latitude={uav.lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                anchor="bottom"
                offset={12}
              >
                <div className="map-popup border border-red-500/40">
                  <div className="map-popup-title text-[#ff4444]">{uav.callsign}</div>
                  <div className="map-popup-subtitle text-[#ff8844]">LIVE ADS-B TRANSPONDER</div>
                  {uav.aircraft_model && (
                    <div className="map-popup-row">
                      Model: <span className="text-white">{uav.aircraft_model}</span>
                    </div>
                  )}
                  {uav.uav_type && (
                    <div className="map-popup-row">
                      Classification: <span className="text-[#ffcc00]">{uav.uav_type}</span>
                    </div>
                  )}
                  {uav.country && (
                    <div className="map-popup-row">
                      Registration: <span className="text-white">{uav.country}</span>
                    </div>
                  )}
                  {uav.icao24 && (
                    <div className="map-popup-row">
                      ICAO: <span className="text-[#888]">{uav.icao24}</span>
                    </div>
                  )}
                  <div className="map-popup-row">
                    Altitude: <span className="text-[#44ff88]">{uav.alt?.toLocaleString()} m</span>
                  </div>
                  {(uav.speed_knots ?? 0) > 0 && (
                    <div className="map-popup-row">
                      Speed: <span className="text-[#00e5ff]">{uav.speed_knots} kn</span>
                    </div>
                  )}
                  {uav.squawk && (
                    <div className="map-popup-row">
                      Squawk: <span className="text-[#888]">{uav.squawk}</span>
                    </div>
                  )}
                  {uav.wiki && (
                    <div className="mt-2 border-t border-[var(--border-primary)]/50 pt-2">
                      <WikiImage
                        wikiUrl={uav.wiki}
                        label={uav.callsign}
                        maxH="max-h-28"
                        accent="hover:border-red-500/50"
                      />
                    </div>
                  )}
                </div>
              </Popup>
            );
          })()}

        {/* KiwiSDR Receivers Popup */}
        {selectedEntity?.type === 'kiwisdr' &&
          (() => {
            const receiver = data?.kiwisdr?.find(
              (k) => k.name === selectedEntity.name || k.name === String(selectedEntity.id),
            );
            // use extra if available from the click event, otherwise fallback
            const props = (selectedEntity.extra || receiver || {}) as KiwiProps;
            const lat =
              props.lat ??
              selectedEntity.extra?.lat ??
              selectedEntity.extra?.geometry?.coordinates?.[1];
            const lng =
              props.lon ??
              props.lng ??
              selectedEntity.extra?.lon ??
              selectedEntity.extra?.geometry?.coordinates?.[0];
            if (lat == null || lng == null) return null;
            return (
              <Popup
                longitude={lng}
                latitude={lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                anchor="bottom"
                offset={12}
              >
                <div
                  className="map-popup !border-amber-500/40"
                  style={{ borderWidth: 1, borderStyle: 'solid' }}
                >
                  <div className="flex justify-between items-start mb-1">
                    <div className="map-popup-title text-amber-400">
                      {(props.name || 'UNKNOWN SDR RECEIVER').toUpperCase()}
                    </div>
                    <button
                      onClick={() => onEntityClick?.(null)}
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] ml-2"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="map-popup-subtitle text-amber-600/80 border-b border-amber-900/30 pb-1 flex items-center gap-1.5">
                    <Radio size={10} /> PUBLIC NETWORK RECEIVER
                  </div>

                  {props.location && (
                    <div className="map-popup-row mt-1">
                      Location: <span className="text-white">{props.location}</span>
                    </div>
                  )}
                  {props.users !== undefined && (
                    <div className="map-popup-row">
                      Active Users:{' '}
                      <span
                        className={
                          props.users >= (props.users_max || 4) ? 'text-red-400' : 'text-amber-400'
                        }
                      >
                        {props.users} / {props.users_max || '?'}
                      </span>
                    </div>
                  )}
                  {props.antenna && (
                    <div className="map-popup-row">
                      Antenna: <span className="text-[#888]">{props.antenna}</span>
                    </div>
                  )}
                  {props.bands && (
                    <div className="map-popup-row">
                      Bands:{' '}
                      <span className="text-cyan-400">
                        {(Number(props.bands.split('-')[0]) / 1e6).toFixed(0)}-
                        {(Number(props.bands.split('-')[1]) / 1e6).toFixed(0)} MHz
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-2 mt-3 pt-2 border-t border-[var(--border-primary)]">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (setTrackedSdr) {
                          setTrackedSdr({
                            lat,
                            lon: lng,
                            name: props.name || 'Unknown',
                            url: props.url,
                            users: props.users,
                            users_max: props.users_max,
                            bands: props.bands,
                            antenna: props.antenna,
                            location: props.location,
                          });
                        }
                        onEntityClick?.(null);
                      }}
                      className="flex-1 text-center px-2 py-1.5 rounded bg-amber-950/40 border border-amber-500/30 hover:bg-amber-900/60 hover:border-amber-400 text-amber-400 text-[10px] font-mono tracking-widest transition-colors flex justify-center items-center gap-1.5"
                    >
                      <Activity size={10} /> TRACK
                    </button>
                    {props.url && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (setTrackedSdr) {
                            setTrackedSdr({
                              lat,
                              lon: lng,
                              name: props.name || 'Unknown',
                              url: props.url,
                              users: props.users,
                              users_max: props.users_max,
                              bands: props.bands,
                              antenna: props.antenna,
                              location: props.location,
                            });
                          }
                          onEntityClick?.(null);
                        }}
                        className="flex-1 text-center px-2 py-1.5 rounded bg-amber-500/20 border border-amber-500/50 hover:bg-amber-500/30 hover:border-amber-400 text-amber-300 text-[10px] font-mono tracking-widest transition-colors flex justify-center items-center gap-1.5"
                      >
                        <Play size={10} /> TUNE IN
                      </button>
                    )}
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* SatNOGS Ground Station Popup */}
        {selectedEntity?.type === 'satnogs_station' &&
          (() => {
            const props = (selectedEntity.extra || {}) as Record<string, unknown>;
            const lat = (props.lat as number) ?? selectedEntity.extra?.geometry?.coordinates?.[1];
            const lng = (props.lng as number) ?? selectedEntity.extra?.geometry?.coordinates?.[0];
            if (lat == null || lng == null) return null;
            return (
              <Popup
                longitude={lng}
                latitude={lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                anchor="bottom"
                offset={12}
              >
                <div
                  className="map-popup !border-teal-500/40"
                  style={{ borderWidth: 1, borderStyle: 'solid' }}
                >
                  <div className="flex justify-between items-start mb-1">
                    <div className="map-popup-title text-teal-400">
                      {((props.name as string) || 'UNKNOWN STATION').toUpperCase()}
                    </div>
                    <button
                      onClick={() => onEntityClick?.(null)}
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] ml-2"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="map-popup-subtitle text-teal-600/80 border-b border-teal-900/30 pb-1 flex items-center gap-1.5">
                    <Satellite size={10} /> SATNOGS GROUND STATION
                  </div>
                  {String(props.antenna || '') !== '' && (
                    <div className="map-popup-row mt-1">
                      Antenna: <span className="text-[#888]">{String(props.antenna)}</span>
                    </div>
                  )}
                  {Number(props.observations || 0) > 0 && (
                    <div className="map-popup-row">
                      Observations: <span className="text-teal-400">{Number(props.observations).toLocaleString()}</span>
                    </div>
                  )}
                  {String(props.last_seen || '') !== '' && (
                    <div className="map-popup-row">
                      Last seen: <span className="text-[#888]">{new Date(String(props.last_seen)).toLocaleString()}</span>
                    </div>
                  )}
                  <div className="map-popup-row text-[10px] text-[#555] mt-1">
                    {lat.toFixed(4)}°, {lng.toFixed(4)}°
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* TinyGS LoRa Satellite Popup */}
        {selectedEntity?.type === 'tinygs_satellite' &&
          (() => {
            const props = (selectedEntity.extra || {}) as Record<string, unknown>;
            const lat = (props.lat as number) ?? selectedEntity.extra?.geometry?.coordinates?.[1];
            const lng = (props.lng as number) ?? selectedEntity.extra?.geometry?.coordinates?.[0];
            if (lat == null || lng == null) return null;
            return (
              <Popup
                longitude={lng}
                latitude={lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                anchor="bottom"
                offset={12}
              >
                <div
                  className="map-popup !border-purple-500/40"
                  style={{ borderWidth: 1, borderStyle: 'solid' }}
                >
                  <div className="flex justify-between items-start mb-1">
                    <div className="map-popup-title text-purple-400">
                      {String(props.name || 'UNKNOWN SATELLITE').toUpperCase()}
                    </div>
                    <button
                      onClick={() => onEntityClick?.(null)}
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] ml-2"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="map-popup-subtitle text-purple-600/80 border-b border-purple-900/30 pb-1 flex items-center gap-1.5">
                    <Satellite size={10} /> LORA SATELLITE
                    {props.tinygs_confirmed ? (
                      <span className="text-green-400 text-[11px] ml-1">TINYGS LIVE</span>
                    ) : props.sgp4_propagated ? (
                      <span className="text-purple-400 text-[11px] ml-1">SGP4 ORBIT</span>
                    ) : null}
                  </div>
                  {Number(props.alt_km || 0) > 0 && (
                    <div className="map-popup-row mt-1">
                      Altitude: <span className="text-purple-400">{Number(props.alt_km).toFixed(0)} km</span>
                    </div>
                  )}
                  {String(props.modulation || '') !== '' && (
                    <div className="map-popup-row">
                      Modulation: <span className="text-purple-400">{String(props.modulation)}</span>
                    </div>
                  )}
                  {String(props.frequency || '') !== '' && (
                    <div className="map-popup-row">
                      Frequency: <span className="text-purple-400">{String(props.frequency)} MHz</span>
                    </div>
                  )}
                  {String(props.status || '') !== '' && (
                    <div className="map-popup-row">
                      Status: <span className="text-[#888]">{String(props.status)}</span>
                    </div>
                  )}
                  <div className="map-popup-row text-[10px] text-[#555] mt-1">
                    {lat.toFixed(4)}°, {lng.toFixed(4)}°
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* CCTV popup removed — now handled by fullscreen OPTIC INTERCEPT modal */}

        {/* Police Scanner click popup */}
        {selectedEntity?.type === 'scanner' &&
          (() => {
            const props = (selectedEntity.extra || {}) as ScannerProps;
            const lat = props.lat ?? selectedEntity.extra?.geometry?.coordinates?.[1];
            const lng = props.lng ?? selectedEntity.extra?.geometry?.coordinates?.[0];
            if (lat == null || lng == null) return null;
            return (
              <Popup
                longitude={lng}
                latitude={lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                anchor="bottom"
                offset={12}
              >
                <div
                  className="map-popup !border-red-500/40"
                  style={{ borderWidth: 1, borderStyle: 'solid' }}
                >
                  <div className="flex justify-between items-start mb-1">
                    <div className="map-popup-title text-red-400">
                      {(props.name || 'UNKNOWN SYSTEM').toUpperCase()}
                    </div>
                    <button
                      onClick={() => onEntityClick?.(null)}
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] ml-2"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="map-popup-subtitle text-red-600/80 border-b border-red-900/30 pb-1 flex items-center gap-1.5">
                    <Radio size={10} /> TRUNKED RADIO SYSTEM
                  </div>

                  {(props.city || props.state) && (
                    <div className="map-popup-row mt-1">
                      Location:{' '}
                      <span className="text-white">
                        {[props.city, props.state].filter(Boolean).join(', ')}
                      </span>
                    </div>
                  )}
                  <div className="map-popup-row">
                    Active Listeners: <span className="text-red-400">{props.clientCount || 0}</span>
                  </div>
                  {props.description && (
                    <div className="map-popup-row">
                      <span className="text-[#888]">{String(props.description).slice(0, 120)}</span>
                    </div>
                  )}

                  <div className="flex items-center gap-2 mt-3 pt-2 border-t border-[var(--border-primary)]">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (setTrackedScanner) {
                          setTrackedScanner({
                            shortName: props.shortName || '',
                            name: props.name || '',
                            lat,
                            lng,
                            city: props.city || '',
                            state: props.state || '',
                            clientCount: props.clientCount || 0,
                            description: props.description || '',
                          });
                        }
                        onEntityClick?.(null);
                      }}
                      className="flex-1 text-center px-2 py-1.5 rounded bg-red-950/40 border border-red-500/30 hover:bg-red-900/60 hover:border-red-400 text-red-400 text-[10px] font-mono tracking-widest transition-colors flex justify-center items-center gap-1.5"
                    >
                      <Activity size={10} /> TRACK
                    </button>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        const sn = props.shortName || '';
                        if (setTrackedScanner) {
                          setTrackedScanner({
                            shortName: sn,
                            name: props.name || '',
                            lat,
                            lng,
                            city: props.city || '',
                            state: props.state || '',
                            clientCount: props.clientCount || 0,
                            description: props.description || '',
                          });
                        }
                        onEntityClick?.(null);
                      }}
                      className="flex-1 text-center px-2 py-1.5 rounded bg-red-500/20 border border-red-500/50 hover:bg-red-500/30 hover:border-red-400 text-red-300 text-[10px] font-mono tracking-widest transition-colors flex justify-center items-center gap-1.5"
                    >
                      <Play size={10} /> OPEN PLAYER
                    </button>
                  </div>
                </div>
              </Popup>
            );
          })()}


        {/* Live TV, radio and kept-open CCTV windows (movable, resizable) */}
        <MediaWindows />

        {/* SIGINT signal click popup */}
        {selectedEntity?.type === 'sigint' &&
          (() => {
            const props = (selectedEntity.extra || {}) as SigintProps;
            const sig = data?.sigint?.find(
              (s) => `${s.source}:${s.callsign}` === selectedEntity.id,
            );
            const d = sig || props;
            const lat = sig?.lat ?? props.geometry?.coordinates?.[1];
            const lng = sig?.lng ?? props.geometry?.coordinates?.[0];
            if (lat == null || lng == null) return null;
            return (
              <SigintPopup
                data={d}
                lat={lat}
                lng={lng}
                kiwisdrs={data?.kiwisdr || []}
                setTrackedSdr={setTrackedSdr}
                onClose={() => onEntityClick?.(null)}
              />
            );
          })()}

        {/* Ship / carrier click popup */}
        {selectedEntity?.type === 'ship' &&
          (() => {
            const ship = data?.ships?.find((s, i: number) => {
              return (
                sameEntityId(s.mmsi || s.name || `ship-${i}`, selectedEntity.id) ||
                sameEntityId(s.mmsi || s.name || `carrier-${i}`, selectedEntity.id)
              );
            });
            if (!ship) return null;
            const [iLng, iLat] = interpShip(ship);
            return (
              <ShipPopup
                ship={ship}
                longitude={iLng}
                latitude={iLat}
                onClose={() => onEntityClick?.(null)}
              />
            );
          })()}

        {/* SAR anomaly click popup */}
        {selectedEntity?.type === 'sar_anomaly' &&
          (() => {
            const extra = (selectedEntity.extra || {}) as Record<string, unknown>;
            const anomaly = data?.sar_anomalies?.find(
              (a) => a.anomaly_id === selectedEntity.id,
            );
            const a = anomaly || extra;
            const lat = typeof a.lat === 'number' ? a.lat : Number(extra.center_lat);
            const lng =
              typeof (a as { lon?: number }).lon === 'number'
                ? (a as { lon: number }).lon
                : Number(extra.center_lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
            const kind = String(a.kind || extra.kind || 'anomaly');
            const title = String(a.title || extra.title || `SAR ${kind}`);
            const summary = String(a.summary || extra.summary || '');
            const solver = String(a.solver || extra.solver || '');
            const constellation = String(
              (a as { source_constellation?: string }).source_constellation ||
                extra.source_constellation ||
                '',
            );
            const magnitude = Number(a.magnitude ?? extra.magnitude ?? 0);
            const unit = String(a.magnitude_unit || extra.magnitude_unit || '');
            const confidence = Number(a.confidence ?? extra.confidence ?? 0);
            const lastSeen = Number(a.last_seen ?? extra.last_seen ?? 0);
            const provenance = String(a.provenance_url || extra.provenance_url || '');
            const aoiId = String(a.aoi_id || extra.aoi_id || '');
            const color = String(extra.color || '#eab308');
            return (
              <Popup
                longitude={lng}
                latitude={lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                className="threat-popup"
                maxWidth="320px"
              >
                <div
                  className="map-popup bg-zinc-950/95 text-amber-100 min-w-[240px]"
                  style={{ border: `1px solid ${color}66` }}
                >
                  <div
                    className="map-popup-title flex items-center justify-between gap-2 border-b pb-1"
                    style={{ borderColor: `${color}33`, color }}
                  >
                    <span className="font-semibold">{title}</span>
                    <button
                      type="button"
                      onClick={() => onEntityClick?.(null)}
                      className="text-amber-200/60 hover:text-amber-100"
                      aria-label="Close"
                    >
                      ✕
                    </button>
                  </div>
                  {summary && (
                    <div className="map-popup-row text-[11px] text-amber-100/80 leading-snug">
                      {summary}
                    </div>
                  )}
                  <div className="map-popup-row text-[11px]">
                    Kind:{' '}
                    <span className="text-amber-200 font-mono">
                      {kind.replace(/_/g, ' ')}
                    </span>
                  </div>
                  {solver && (
                    <div className="map-popup-row text-[11px]">
                      Solver: <span className="text-amber-200">{solver}</span>
                    </div>
                  )}
                  {constellation && (
                    <div className="map-popup-row text-[11px]">
                      Source: <span className="text-amber-200">{constellation}</span>
                    </div>
                  )}
                  {magnitude !== 0 && (
                    <div className="map-popup-row text-[11px]">
                      Magnitude:{' '}
                      <span className="text-amber-200">
                        {magnitude.toFixed(3)} {unit}
                      </span>
                    </div>
                  )}
                  <div className="map-popup-row text-[11px]">
                    Confidence:{' '}
                    <span className="text-amber-200">{(confidence * 100).toFixed(0)}%</span>
                  </div>
                  {lastSeen > 0 && (
                    <div className="map-popup-row text-[11px]">
                      Last seen:{' '}
                      <span className="text-amber-200">
                        {new Date(lastSeen * 1000).toISOString().replace('T', ' ').slice(0, 19)}Z
                      </span>
                    </div>
                  )}
                  {aoiId && (
                    <div className="map-popup-row text-[11px]">
                      AOI: <span className="text-amber-200 font-mono">{aoiId}</span>
                    </div>
                  )}
                  {provenance && (
                    <div className="map-popup-row text-[11px]">
                      <a
                        href={provenance}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-cyan-300 hover:text-cyan-200 underline"
                      >
                        Provenance ↗
                      </a>
                    </div>
                  )}
                </div>
              </Popup>
            );
          })()}

        {/* SAR AOI click popup — operator watchbox details */}
        {selectedEntity?.type === 'sar_aoi' &&
          (() => {
            const extra = (selectedEntity.extra || {}) as Record<string, unknown>;
            const lat = Number(extra.center_lat);
            const lng = Number(extra.center_lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
            const name = String(extra.name || selectedEntity.id);
            const description = String(extra.description || '');
            const category = String(extra.category || 'watchlist');
            const radius = Number(extra.radius_km || 0);
            return (
              <Popup
                longitude={lng}
                latitude={lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                className="threat-popup"
                maxWidth="300px"
              >
                <div className="map-popup bg-zinc-950/95 border border-amber-400/40 text-amber-100 min-w-[220px]">
                  <div className="map-popup-title flex items-center justify-between gap-2 text-amber-300 border-b border-amber-400/20 pb-1">
                    <span>AOI · {name}</span>
                    <button
                      type="button"
                      onClick={() => onEntityClick?.(null)}
                      className="text-amber-200/60 hover:text-amber-100"
                      aria-label="Close"
                    >
                      ✕
                    </button>
                  </div>
                  {description && (
                    <div className="map-popup-row text-[11px] text-amber-100/80 leading-snug">
                      {description}
                    </div>
                  )}
                  <div className="map-popup-row text-[11px]">
                    Category:{' '}
                    <span className="text-amber-200 font-mono">{category}</span>
                  </div>
                  <div className="map-popup-row text-[11px]">
                    Radius: <span className="text-amber-200">{radius.toFixed(0)} km</span>
                  </div>
                  <div className="map-popup-row text-[11px]">
                    Center:{' '}
                    <span className="text-amber-200 font-mono">
                      {lat.toFixed(3)}, {lng.toFixed(3)}
                    </span>
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* Data Center click popup */}
        {selectedEntity?.type === 'datacenter' &&
          (() => {
            const dc = data?.datacenters?.find((_, i: number) => `dc-${i}` === selectedEntity.id);
            if (!dc) return null;
            // Check if any internet outage is in the same country
            const outagesInCountry = (data?.internet_outages || []).filter(
              (o) =>
                o.country_name &&
                dc.country &&
                o.country_name.toLowerCase() === dc.country.toLowerCase(),
            );
            return (
              <Popup
                longitude={dc.lng}
                latitude={dc.lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                className="threat-popup"
                maxWidth="280px"
              >
                <div className="map-popup bg-[#1a1035] border border-violet-400/40 text-[#e9d5ff] min-w-[200px]">
                  <div className="map-popup-title text-violet-400 border-b border-violet-400/20 pb-1">
                    {dc.name}
                  </div>
                  {dc.company && (
                    <div className="map-popup-row">
                      Operator: <span className="text-[#c4b5fd]">{dc.company}</span>
                    </div>
                  )}
                  {dc.street && (
                    <div className="map-popup-row">
                      Address:{' '}
                      <span className="text-white">
                        {dc.street}
                        {dc.zip ? ` ${dc.zip}` : ''}
                      </span>
                    </div>
                  )}
                  {dc.city && (
                    <div className="map-popup-row">
                      Location:{' '}
                      <span className="text-white">
                        {dc.city}
                        {dc.country ? `, ${dc.country}` : ''}
                      </span>
                    </div>
                  )}
                  {!dc.city && dc.country && (
                    <div className="map-popup-row">
                      Country: <span className="text-white">{dc.country}</span>
                    </div>
                  )}
                  {outagesInCountry.length > 0 && (
                    <div className="mt-1.5 px-2 py-1 bg-red-500/15 border border-red-400/40 rounded text-[10px] text-[#ff6b6b]">
                      OUTAGE IN REGION —{' '}
                      {outagesInCountry.map((o) => `${o.region_name} (${o.severity}%)`).join(', ')}
                    </div>
                  )}
                  <div className="mt-1.5 text-[10px] text-violet-600 tracking-wider">
                    DATA CENTER
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* Power Plant click popup */}
        {selectedEntity?.type === 'power_plant' && (() => {
            const pp = data?.power_plants?.find((_, i) => `pp-${i}` === selectedEntity.id);
            if (!pp) return null;
            return (
                <Popup
                    longitude={pp.lng}
                    latitude={pp.lat}
                    closeButton={false}
                    closeOnClick={false}
                    onClose={() => onEntityClick?.(null)}
                    className="threat-popup"
                    maxWidth="280px"
                >
                    <div className="map-popup bg-[#1a0f00] border border-amber-400/40 text-[#fde68a] min-w-[200px]">
                        <div className="map-popup-title text-amber-400 border-b border-amber-400/20 pb-1">
                            {pp.name}
                        </div>
                        {pp.fuel_type && (
                            <div className="map-popup-row">
                                Fuel: <span className="text-[#fbbf24]">{pp.fuel_type}</span>
                            </div>
                        )}
                        {pp.capacity_mw != null && (
                            <div className="map-popup-row">
                                Capacity: <span className="text-white">{pp.capacity_mw.toLocaleString()} MW</span>
                            </div>
                        )}
                        {pp.owner && (
                            <div className="map-popup-row">
                                Operator: <span className="text-white">{pp.owner}</span>
                            </div>
                        )}
                        {pp.country && (
                            <div className="map-popup-row">
                                Country: <span className="text-white">{pp.country}</span>
                            </div>
                        )}
                        <div className="mt-1.5 text-[10px] text-amber-600 tracking-wider">
                            POWER PLANT
                        </div>
                    </div>
                </Popup>
            );
        })()}

        {/* VIIRS Change Node click popup */}
        {selectedEntity?.type === 'viirs_change_node' && (() => {
            const node = data?.viirs_change_nodes?.find(
                (_, i) => `viirs-${i}` === selectedEntity.id
            );
            if (!node) return null;
            const isLoss = node.mean_change_pct < 0;
            return (
                <Popup
                    longitude={node.lng}
                    latitude={node.lat}
                    closeButton={false}
                    closeOnClick={false}
                    onClose={() => onEntityClick?.(null)}
                    className="threat-popup"
                    maxWidth="280px"
                >
                    <div className="map-popup bg-black/90 border border-cyan-500/30 text-white min-w-[200px]">
                        <div className="map-popup-title text-cyan-400 border-b border-cyan-500/20 pb-1 tracking-wider">
                            VIIRS NIGHT LIGHTS
                        </div>
                        <div className="map-popup-row">
                            Region: <span className="text-white">{node.aoi_name}</span>
                        </div>
                        <div className="map-popup-row">
                            Change: <span className={`text-lg font-bold ${isLoss ? 'text-red-400' : 'text-green-400'}`}>
                                {isLoss ? '' : '+'}{node.mean_change_pct.toFixed(1)}%
                            </span>
                        </div>
                        <div className="map-popup-row">
                            Severity: <span className="text-white uppercase">{node.severity.replace('_', ' ')}</span>
                        </div>
                        <div className="mt-1.5 text-[10px] text-cyan-600 tracking-wider">
                            {isLoss ? 'LIGHTS WENT DARK' : 'LIGHTS INCREASED'}
                        </div>
                    </div>
                </Popup>
            );
        })()}

        {selectedEntity?.type === 'military_base' &&
          (() => {
            const base = data?.military_bases?.find(
              (_, i: number) => `milbase-${i}` === selectedEntity.id,
            );
            if (!base) return null;
            return (
              <MilitaryBasePopup
                base={base}
                oracleIntel={oracleIntel}
                onClose={() => onEntityClick?.(null)}
              />
            );
          })()}

        {/* Ukraine Air Raid Alert popup */}
        {selectedEntity?.type === 'ukraine_alert' &&
          (() => {
            const alert = data?.ukraine_alerts?.find((a) => String(a.id) === String(selectedEntity.id));
            if (!alert) return null;
            const accent = alert.color || '#ef4444';
            const geom = alert.geometry;
            const coords = geom?.type === 'Polygon' ? geom.coordinates?.[0]?.[0] : geom?.type === 'MultiPolygon' ? geom.coordinates?.[0]?.[0]?.[0] : null;
            if (!coords) return null;
            const started = alert.started_at ? new Date(alert.started_at) : null;
            const durationMin = started ? Math.round((Date.now() - started.getTime()) / 60000) : null;
            const durationStr = durationMin != null ? (durationMin >= 60 ? `${Math.floor(durationMin / 60)}h ${durationMin % 60}m` : `${durationMin}m`) : '';
            const alertLabel = ({ air_raid: 'AIR RAID', artillery_shelling: 'SHELLING', urban_fights: 'URBAN COMBAT', chemical: 'CHEMICAL', nuclear: 'NUCLEAR' } as Record<string, string>)[alert.alert_type] || alert.alert_type.toUpperCase();
            return (
              <Popup longitude={coords[0]} latitude={coords[1]} closeButton={false} closeOnClick={false} onClose={() => onEntityClick?.(null)} className="threat-popup" maxWidth="300px">
                <div className="map-popup bg-[#1a1035] min-w-[220px]" style={{ borderColor: `${accent}66` }}>
                  <div className="map-popup-title pb-1" style={{ color: accent, borderBottom: `1px solid ${accent}33` }}>
                    {alertLabel}
                  </div>
                  <div className="map-popup-row text-white text-[11px]">{alert.name_en || alert.location_title}</div>
                  <div className="map-popup-row">Oblast: <span className="text-white">{alert.location_title}</span></div>
                  {started && <div className="map-popup-row">Since: <span className="text-white">{started.toLocaleTimeString()}</span></div>}
                  {durationStr && <div className="map-popup-row">Duration: <span style={{ color: accent }}>{durationStr}</span></div>}
                  <div className="mt-1.5 text-[10px] tracking-wider text-gray-500">UKRAINE AIR RAID — ALERTS.IN.UA</div>
                </div>
              </Popup>
            );
          })()}

        {/* Weather Alert popup */}
        {selectedEntity?.type === 'weather_alert' &&
          (() => {
            const alert = data?.weather_alerts?.find((a) => sameEntityId(a.id, selectedEntity.id));
            if (!alert) return null;
            const sevColors: Record<string, string> = { Extreme: '#ef4444', Severe: '#f97316', Moderate: '#eab308', Minor: '#3b82f6' };
            const accent = sevColors[alert.severity] || '#3b82f6';
            const geom = alert.geometry;
            const coords = geom?.type === 'Polygon' ? geom.coordinates?.[0]?.[0] : geom?.type === 'MultiPolygon' ? geom.coordinates?.[0]?.[0]?.[0] : null;
            if (!coords) return null;
            return (
              <Popup longitude={coords[0]} latitude={coords[1]} closeButton={false} closeOnClick={false} onClose={() => onEntityClick?.(null)} className="threat-popup" maxWidth="300px">
                <div className="map-popup bg-[#1a1035] min-w-[220px]" style={{ borderColor: `${accent}66` }}>
                  <div className="map-popup-title pb-1" style={{ color: accent, borderBottom: `1px solid ${accent}33` }}>
                    {alert.event}
                  </div>
                  <div className="map-popup-row text-white text-[10px] leading-snug">{alert.headline}</div>
                  <div className="map-popup-row">Severity: <span style={{ color: accent }}>{alert.severity}</span></div>
                  {alert.expires && <div className="map-popup-row">Expires: <span className="text-white">{new Date(alert.expires).toLocaleString()}</span></div>}
                  <div className="mt-1 text-[10px] text-gray-400 leading-snug max-h-[60px] overflow-hidden">{alert.description}</div>
                </div>
              </Popup>
            );
          })()}

        {/* Air Quality popup */}
        {selectedEntity?.type === 'air_quality' &&
          (() => {
            const station = data?.air_quality?.find((s) => `aq-${s.id}` === selectedEntity.id);
            if (!station) return null;
            const aqiColors: Record<string, string> = { Good: '#22c55e', Moderate: '#eab308', 'Unhealthy (Sensitive)': '#f97316', Unhealthy: '#ef4444', 'Very Unhealthy': '#a855f7', Hazardous: '#7f1d1d' };
            const label = station.aqi <= 50 ? 'Good' : station.aqi <= 100 ? 'Moderate' : station.aqi <= 150 ? 'Unhealthy (Sensitive)' : station.aqi <= 200 ? 'Unhealthy' : station.aqi <= 300 ? 'Very Unhealthy' : 'Hazardous';
            const accent = aqiColors[label] || '#22c55e';
            return (
              <Popup longitude={station.lng} latitude={station.lat} closeButton={false} closeOnClick={false} onClose={() => onEntityClick?.(null)} className="threat-popup" maxWidth="260px">
                <div className="map-popup bg-[#1a1035] min-w-[180px]" style={{ borderColor: `${accent}66` }}>
                  <div className="map-popup-title pb-1" style={{ color: accent, borderBottom: `1px solid ${accent}33` }}>
                    {station.name}
                  </div>
                  <div className="map-popup-row">AQI: <span style={{ color: accent, fontWeight: 'bold' }}>{station.aqi}</span> <span className="text-gray-400">({label})</span></div>
                  <div className="map-popup-row">PM2.5: <span className="text-white">{station.pm25} µg/m³</span></div>
                  {station.country && <div className="map-popup-row">Country: <span className="text-white">{station.country}</span></div>}
                  <div className="mt-1.5 text-[10px] tracking-wider text-gray-500">AIR QUALITY — OPENAQ</div>
                </div>
              </Popup>
            );
          })()}

        {/* Earthquake popup */}
        {selectedEntity?.type === 'earthquake' &&
          (() => {
            const extra = (selectedEntity.extra || {}) as Record<string, unknown>;
            const idx = Number(selectedEntity.id);
            const eq = Number.isFinite(idx)
              ? data?.earthquakes?.[idx]
              : data?.earthquakes?.find((e) => e.id === String(selectedEntity.id));
            const lat = typeof eq?.lat === 'number' ? eq.lat : Number(extra.lat);
            const lng = typeof eq?.lng === 'number' ? eq.lng : Number(extra.lng);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
            const mag = eq?.mag ?? Number(extra.mag);
            const place = eq?.place || String(extra.place || selectedEntity.name || 'Unknown location');
            const accent = mag >= 6 ? '#ef4444' : mag >= 4.5 ? '#f97316' : '#eab308';
            return (
              <Popup
                longitude={lng}
                latitude={lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                className="threat-popup"
                maxWidth="280px"
              >
                <div className="map-popup bg-[#1a1035] min-w-[200px]" style={{ borderColor: `${accent}66` }}>
                  <div className="map-popup-title pb-1" style={{ color: accent, borderBottom: `1px solid ${accent}33` }}>
                    M{Number.isFinite(mag) ? mag.toFixed(1) : '?'} — EARTHQUAKE
                  </div>
                  <div className="map-popup-row">
                    Location: <span className="text-white">{place}</span>
                  </div>
                  <div className="map-popup-row">
                    Coords:{' '}
                    <span className="text-white font-mono">
                      {lat.toFixed(3)}, {lng.toFixed(3)}
                    </span>
                  </div>
                  {oracleIntel?.found && (
                    <div className="mt-2 pt-2 border-t border-yellow-500/20">
                      <div className="text-[10px] font-mono text-yellow-500/80 tracking-wider mb-1">REGION INTEL</div>
                      <div className="text-[10px] font-mono text-white/70">
                        ORACLE: {oracleIntel.tier}
                        {oracleIntel.avg_sentiment != null && (
                          <span className="text-gray-400">
                            {' '}
                            · SENT {oracleIntel.avg_sentiment > 0 ? '+' : ''}
                            {oracleIntel.avg_sentiment.toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                  <div className="mt-1.5 text-[10px] tracking-wider" style={{ color: `${accent}99` }}>
                    SEISMIC — USGS
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* Fire popup */}
        {selectedEntity?.type === 'firms_fire' &&
          (() => {
            const fire = selectedEntity.extra as FireProperties | undefined;
            if (!fire) return null;
            const days = fire.earlier_days;
            const accent = fire.fresh ? '#f97316' : '#9ca3af';
            return (
              <Popup longitude={fire.lng} latitude={fire.lat} closeButton={false} closeOnClick={false} onClose={() => onEntityClick?.(null)} className="threat-popup" maxWidth="260px">
                <div className="map-popup bg-[#1a1035] min-w-[180px]" style={{ borderColor: `${accent}66` }}>
                  <div className="map-popup-title pb-1" style={{ color: accent, borderBottom: `1px solid ${accent}33` }}>
                    {days === undefined ? 'FIRE' : fire.fresh ? 'NEW HEAT' : 'ROUTINE HEAT'}
                  </div>
                  <div className="map-popup-row">Last seen: <span className="text-white">{formatFireAge(fire.acq_date, fire.acq_time)} ({formatFireTime(fire.acq_date, fire.acq_time)})</span></div>
                  {fire.first_date && fire.first_time && `${fire.first_date}${fire.first_time}` !== `${fire.acq_date}${fire.acq_time}` && (
                    <div className="map-popup-row">First seen: <span className="text-white">{formatFireAge(fire.first_date, fire.first_time)}</span></div>
                  )}
                  <div className="map-popup-row">Power: <span className="text-white">{fire.frp.toFixed(1)} MW</span></div>
                  <div className="map-popup-row">Confidence: <span className="text-white">{fire.confidence}</span></div>
                  {days !== undefined && (
                    <div className="map-popup-row">Hot here earlier this week: <span className="text-white">{days === 0 ? 'no' : `${days} ${days === 1 ? 'day' : 'days'}`}</span></div>
                  )}
                  {fire.satellite && <div className="map-popup-row">Satellite: <span className="text-white">{fire.satellite}</span></div>}
                  {fire.live && <div className="map-popup-row">The spot can be off by a few miles</div>}
                  {!fire.fresh && <div className="map-popup-row">Likely a gas flare or a factory</div>}
                  <div className="mt-1.5 text-[10px] tracking-wider" style={{ color: `${accent}99` }}>
                    HEAT SEEN BY SATELLITE — NASA FIRMS
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* Volcano popup */}
        {selectedEntity?.type === 'volcano' &&
          (() => {
            const idx = parseInt(String(selectedEntity.id).replace('volcano-', ''), 10);
            const volcano = data?.volcanoes?.[idx];
            if (!volcano) return null;
            const now = new Date().getFullYear();
            const yearsAgo = volcano.last_eruption_year ? now - volcano.last_eruption_year : null;
            const accent = yearsAgo !== null && yearsAgo <= 50 ? '#ef4444' : yearsAgo !== null && yearsAgo <= 500 ? '#f97316' : '#6b7280';
            return (
              <Popup longitude={volcano.lng} latitude={volcano.lat} closeButton={false} closeOnClick={false} onClose={() => onEntityClick?.(null)} className="threat-popup" maxWidth="260px">
                <div className="map-popup bg-[#1a1035] min-w-[180px]" style={{ borderColor: `${accent}66` }}>
                  <div className="map-popup-title pb-1" style={{ color: accent, borderBottom: `1px solid ${accent}33` }}>
                    {volcano.name}
                  </div>
                  <div className="map-popup-row">Type: <span className="text-white">{volcano.type}</span></div>
                  <div className="map-popup-row">Country: <span className="text-white">{volcano.country}</span></div>
                  {volcano.region && <div className="map-popup-row">Region: <span className="text-white">{volcano.region}</span></div>}
                  <div className="map-popup-row">Elevation: <span className="text-white">{volcano.elevation?.toLocaleString()}m</span></div>
                  <div className="map-popup-row">Last Eruption: <span className="text-white">{volcano.last_eruption_year || 'Unknown'}</span></div>
                  <div className="mt-1.5 text-[10px] tracking-wider" style={{ color: `${accent}99` }}>
                    VOLCANO — SMITHSONIAN GVP
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* Fishing Event popup — cross-references with AIS when available */}
        {selectedEntity?.type === 'fishing_event' &&
          (() => {
            const event = data?.fishing_activity?.find((e) => (e.id || '') === selectedEntity.id);
            if (!event) return null;
            // Cross-reference with AIS ships by vessel name
            const vesselNameUpper = (event.vessel_name || '').toUpperCase().trim();
            const aisMatch = vesselNameUpper && data?.ships?.find((s) => {
              const shipName = (s.name || '').toUpperCase().trim();
              return shipName && (shipName === vesselNameUpper || shipName.includes(vesselNameUpper) || vesselNameUpper.includes(shipName));
            });
            return (
              <Popup longitude={event.lng} latitude={event.lat} closeButton={false} closeOnClick={false} onClose={() => onEntityClick?.(null)} className="threat-popup" maxWidth="320px">
                <div className="map-popup bg-[#1a1035] min-w-[220px]" style={{ borderColor: '#0ea5e966' }}>
                  <div className="flex justify-between items-start">
                    <div className="map-popup-title pb-1 flex-1" style={{ color: '#0ea5e9', borderBottom: '1px solid #0ea5e933' }}>
                      {event.vessel_name}
                    </div>
                    <button onClick={() => onEntityClick?.(null)} className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] ml-2 shrink-0">✕</button>
                  </div>
                  <div className="map-popup-row">Flag: <span className="text-white">{event.vessel_flag || 'Unknown'}</span></div>
                  <div className="map-popup-row">Activity: <span className="text-cyan-400 capitalize">{event.type}</span></div>
                  <div className="map-popup-row">Duration: <span className="text-white">{event.duration_hrs}h</span></div>
                  {event.start && <div className="map-popup-row">Start: <span className="text-white">{new Date(event.start).toLocaleDateString()}</span></div>}

                  {/* AIS cross-reference data */}
                  {aisMatch && (
                    <div className="mt-2 pt-2 border-t border-cyan-500/20">
                      <div className="text-[11px] font-mono text-cyan-400 tracking-wider mb-1">AIS CROSS-REFERENCE</div>
                      {aisMatch.mmsi && <div className="map-popup-row">MMSI: <span className="text-white">{aisMatch.mmsi}</span></div>}
                      {aisMatch.callsign && <div className="map-popup-row">Callsign: <span className="text-white">{aisMatch.callsign}</span></div>}
                      {aisMatch.type && <div className="map-popup-row">Vessel Type: <span className="text-cyan-400 uppercase">{aisMatch.type}</span></div>}
                      {aisMatch.destination && <div className="map-popup-row">Destination: <span className="text-cyan-400">{aisMatch.destination}</span></div>}
                      {aisMatch.sog > 0 && <div className="map-popup-row">Speed: <span className="text-white">{aisMatch.sog} kts</span></div>}
                      {aisMatch.cog > 0 && <div className="map-popup-row">Course: <span className="text-white">{Math.round(aisMatch.cog)}°</span></div>}
                      {aisMatch.country && <div className="map-popup-row">Country: <span className="text-white">{aisMatch.country}</span></div>}
                      {aisMatch.imo && <div className="map-popup-row">IMO: <span className="text-white">{aisMatch.imo}</span></div>}
                    </div>
                  )}

                  <div className="mt-1.5 text-[11px] tracking-wider text-gray-500">
                    FISHING — GLOBAL FISHING WATCH
                    {aisMatch && <span className="text-cyan-500"> + AIS</span>}
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* Fishing vessel → AIS destination route line */}
        {selectedEntity?.type === 'fishing_event' &&
          (() => {
            const event = data?.fishing_activity?.find((e) => (e.id || '') === selectedEntity.id);
            if (!event) return null;
            const vesselNameUpper = (event.vessel_name || '').toUpperCase().trim();
            if (!vesselNameUpper) return null;
            const aisMatch = data?.ships?.find((s) => {
              const shipName = (s.name || '').toUpperCase().trim();
              return shipName && (shipName === vesselNameUpper || shipName.includes(vesselNameUpper) || vesselNameUpper.includes(shipName));
            });
            const dest = aisMatch?.destination;
            if (!dest || dest === 'UNKNOWN') return null;
            return <FishingDestinationRoute vesselLat={event.lat} vesselLng={event.lng} destination={dest} />;
          })()}

        {(() => {
          if (selectedEntity?.type !== 'gt_risk' || !selectedEntity.extra) return null;
          const props = selectedEntity.extra as Record<string, unknown>;
          const lat = Number(props.lat);
          const lng = Number(props.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          return (
            <GtRiskPopup
              region={String(props.region || props.name || selectedEntity.id)}
              risk={Number(props.risk ?? 0)}
              financial={Number(props.financial ?? 0)}
              unrest={Number(props.unrest ?? 0)}
              conflict={Number(props.conflict ?? 0)}
              contagion={Number(props.contagion ?? 0)}
              interpretation={String(props.interpretation || '')}
              lat={lat}
              lng={lng}
              onClose={() => onEntityClick?.(null)}
            />
          );
        })()}

        {(() => {
          if (selectedEntity?.type !== 'telegram_osint' || !data?.telegram_osint?.posts) return null;
          const allPosts = data.telegram_osint.posts;
          const clusterPosts = allPosts.filter((p) => {
            if (!p.coords || p.coords.length < 2) return false;
            const key = telegramClusterKey(p.coords[0], p.coords[1]);
            return key === selectedEntity.id || p.id === selectedEntity.id;
          });
          const anchor = clusterPosts[0]?.coords;
          if (!anchor || anchor.length < 2) return null;
          const avoidAlert = telegramClusterNearNewsAlert(anchor[0], anchor[1], data?.news);
          const [pinLat, pinLng] = telegramMapPinCoords(anchor[0], anchor[1], avoidAlert);
          return (
            <TelegramOsintPopup
              posts={clusterPosts}
              lat={pinLat}
              lng={pinLng}
              fetchedAt={data.telegram_osint.timestamp}
              onClose={() => onEntityClick?.(null)}
              fitToScreen={isGlobe}
            />
          );
        })()}

        {(() => {
          if (selectedEntity?.type !== 'gdelt' || !data?.gdelt) return null;
          const item = data.gdelt.find(
            (g) => (g.properties?.name || String(g.geometry?.coordinates)) === selectedEntity.id,
          );
          if (!item?.geometry?.coordinates) return null;
          return (
            <Popup
              longitude={item.geometry.coordinates[0]}
              latitude={item.geometry.coordinates[1]}
              closeButton={false}
              closeOnClick={false}
              onClose={() => onEntityClick?.(null)}
              anchor="bottom"
              offset={15}
            >
              <div className="bg-[var(--bg-secondary)]/90 backdrop-blur-md border border-orange-800 rounded-lg flex flex-col z-[100] font-mono shadow-[0_4px_30px_rgba(255,140,0,0.4)] pointer-events-auto overflow-hidden w-[440px]">
                <div className="p-2 border-b border-orange-500/30 bg-orange-950/40 flex justify-between items-center">
                  <h2 className="text-[11px] tracking-widest font-bold text-orange-400 flex items-center gap-1">
                    <AlertTriangle size={13} className="text-orange-400" /> NEWS ON THE GROUND
                  </h2>
                  <button
                    onClick={() => onEntityClick?.(null)}
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    ✕
                  </button>
                </div>
                <div className="p-3 flex flex-col gap-2">
                  <div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-1">
                    <span className="text-[var(--text-muted)] text-[10px]">LOCATION</span>
                    <span className="text-white text-[12px] font-bold text-right ml-2 break-words max-w-[260px]">
                      {item.properties?.name || 'UNKNOWN REGION'}
                    </span>
                  </div>
                  {/* Enriched GDELT fields */}
                  {item.properties?.event_date && (
                    <div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-1">
                      <span className="text-[var(--text-muted)] text-[10px]">DATE</span>
                      <span className="text-white text-[11px] font-bold">
                        {String(item.properties.event_date).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')}
                      </span>
                    </div>
                  )}
                  {((item.properties?.actors?.length ?? 0) > 0) && (
                    <div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-1">
                      <span className="text-[var(--text-muted)] text-[10px]">ACTORS</span>
                      <span className="text-orange-300 text-[11px] font-bold text-right ml-2 max-w-[280px] truncate">
                        {item.properties.actors!.join(' vs ')}
                      </span>
                    </div>
                  )}
                  {item.properties?.goldstein != null && item.properties.goldstein !== 0 && (
                    <div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-1">
                      <span className="text-[var(--text-muted)] text-[10px]">INTENSITY</span>
                      <span className={`text-[11px] font-bold ${item.properties.goldstein <= -5 ? 'text-red-400' : item.properties.goldstein <= -2 ? 'text-orange-400' : 'text-yellow-400'}`}>
                        {item.properties.goldstein > 0 ? '+' : ''}{item.properties.goldstein} Goldstein
                      </span>
                    </div>
                  )}
                  <div className="flex gap-3 border-b border-[var(--border-primary)] pb-1">
                    <div className="flex-1 flex justify-between items-center">
                      <span className="text-[var(--text-muted)] text-[10px]">EVENTS</span>
                      <span className="text-white text-[11px] font-bold">{item.properties?.count || 1}</span>
                    </div>
                    {(item.properties?.num_sources ?? 0) > 0 && (
                      <div className="flex-1 flex justify-between items-center">
                        <span className="text-[var(--text-muted)] text-[10px]">SOURCES</span>
                        <span className="text-white text-[11px] font-bold">{item.properties.num_sources}</span>
                      </div>
                    )}
                    {(item.properties?.num_articles ?? 0) > 0 && (
                      <div className="flex-1 flex justify-between items-center">
                        <span className="text-[var(--text-muted)] text-[10px]">ARTICLES</span>
                        <span className="text-white text-[11px] font-bold">{item.properties.num_articles}</span>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-1 mt-1">
                    <span className="text-[var(--text-muted)] text-[10px]">
                      LATEST REPORTS: ({(item.properties?._urls_list || []).length})
                    </span>
                    <div className="flex flex-col gap-2 max-h-[320px] overflow-y-auto styled-scrollbar mt-1">
                      {(() => {
                        const urls: string[] = item.properties?._urls_list || [];
                        const headlines: string[] = item.properties?._headlines_list || [];
                        const snippets: string[] = item.properties?._snippets_list || [];
                        if (urls.length === 0)
                          return (
                            <span className="text-[var(--text-muted)] text-[11px]">
                              No articles available.
                            </span>
                          );
                        return urls.map((url: string, idx: number) => {
                          const headline = headlines[idx] || '';
                          const snippet = snippets[idx] || '';
                          let domain = '';
                          try {
                            domain = new URL(url).hostname.replace('www.', '');
                          } catch {
                            domain = '';
                          }
                          return (
                            <a
                              key={idx}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="block py-2 border-b border-[var(--border-primary)]/50 last:border-0 cursor-pointer group"
                              style={{ pointerEvents: 'all' }}
                            >
                              <span className="text-orange-400 text-[13px] font-bold leading-snug group-hover:text-orange-300 block">
                                {headline || domain || 'View Article'}
                              </span>
                              {snippet && (
                                <span className="text-[var(--text-secondary)] text-[11px] leading-relaxed block mt-1">
                                  {snippet}
                                </span>
                              )}
                              {domain && (
                                <span className="text-[var(--text-muted)] text-[10px] block mt-1">
                                  {domain}
                                </span>
                              )}
                            </a>
                          );
                        });
                      })()}
                    </div>
                  </div>
                </div>
              </div>
            </Popup>
          );
        })()}

        {selectedEntity?.type === 'liveuamap' &&
          data?.liveuamap?.find((l) => String(l.id) === String(selectedEntity.id)) &&
          (() => {
            const item = data.liveuamap.find((l) => String(l.id) === String(selectedEntity.id));
            if (!item) return null;
            return (
              <Popup
                longitude={item.lng}
                latitude={item.lat}
                closeButton={false}
                closeOnClick={false}
                onClose={() => onEntityClick?.(null)}
                anchor="bottom"
                offset={15}
              >
                <div className="bg-[var(--bg-secondary)]/90 backdrop-blur-md border border-yellow-800 rounded-lg flex flex-col z-[100] font-mono shadow-[0_4px_30px_rgba(255,255,0,0.3)] pointer-events-auto overflow-hidden w-[280px]">
                  <div className="p-2 border-b border-yellow-500/30 bg-yellow-950/40 flex justify-between items-center">
                    <h2 className="text-[10px] tracking-widest font-bold text-yellow-400 flex items-center gap-1">
                      <AlertTriangle size={12} className="text-yellow-400" /> REGIONAL TACTICAL
                      EVENT
                    </h2>
                    <button
                      onClick={() => onEntityClick?.(null)}
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="p-3 flex flex-col gap-2">
                    <div className="flex flex-col gap-1 border-b border-[var(--border-primary)] pb-1">
                      <span className="text-yellow-400 text-[10px] font-bold leading-tight">
                        {item.title}
                      </span>
                    </div>
                    {item.description && (
                      <div className="text-[10px] text-white/70 leading-relaxed border-b border-[var(--border-primary)] pb-1.5">
                        {item.description}
                      </div>
                    )}
                    <div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-1">
                      <span className="text-[var(--text-muted)] text-[10px]">REGION</span>
                      <span className="text-white text-[10px] font-bold">{item.region || 'Unknown'}</span>
                    </div>
                    <div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-1">
                      <span className="text-[var(--text-muted)] text-[10px]">TIME</span>
                      <span className="text-white text-[10px] font-bold">
                        {item.date || (item.timestamp ? new Date(Number(item.timestamp) * 1000).toLocaleString() : 'UNKNOWN')}
                      </span>
                    </div>
                    {item.category && (
                      <div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-1">
                        <span className="text-[var(--text-muted)] text-[10px]">TYPE</span>
                        <span className="text-yellow-300 text-[10px] font-bold">{item.category}</span>
                      </div>
                    )}
                    {item.source && (
                      <div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-1">
                        <span className="text-[var(--text-muted)] text-[10px]">SOURCE</span>
                        <span className="text-white/60 text-[10px]">{item.source}</span>
                      </div>
                    )}
                    {item.link && (
                      <div className="flex justify-between items-center mt-1">
                        <a
                          href={item.link}
                          target="_blank"
                          rel="noreferrer"
                          className="text-yellow-400 hover:text-yellow-300 text-[10px] font-bold underline"
                        >
                          View Source Report
                        </a>
                      </div>
                    )}
                    {oracleIntel?.found && (
                      <div className="mt-2 pt-2 border-t border-cyan-500/20">
                        <div className="text-[11px] font-mono text-cyan-400 tracking-wider mb-1">ORACLE INTEL</div>
                        <div className="text-[11px] font-mono text-cyan-300/80">
                          <span className={oracleIntel.tier === 'CRITICAL' ? 'text-red-400' : oracleIntel.tier === 'ELEVATED' ? 'text-yellow-400' : 'text-green-400'}>
                            {oracleIntel.tier}
                          </span>
                          {' // '}
                          <span className={oracleIntel.avg_sentiment != null && oracleIntel.avg_sentiment < -0.05 ? 'text-red-400' : 'text-gray-400'}>
                            {oracleIntel.avg_sentiment != null ? `${oracleIntel.avg_sentiment > 0 ? '+' : ''}${oracleIntel.avg_sentiment.toFixed(2)} SENT` : ''}
                          </span>
                          {oracleIntel.market && (
                            <span className="text-purple-400">{' // '}{oracleIntel.market.consensus_pct}%</span>
                          )}
                        </div>
                        {oracleIntel.top_headline && (
                          <div className="text-[10px] text-white/60 mt-0.5 truncate">{oracleIntel.top_headline}</div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </Popup>
            );
          })()}

        {/* ── THREAT INTERCEPT — fullscreen intelligence dossier modal ── */}
        {(() => {
          if (selectedEntity?.type !== 'news' || !data?.news) return null;
          const item = data.news.find((n) => {
            const key = n.alertKey || `${n.title}|${n.coords?.[0]},${n.coords?.[1]}`;
            return key === selectedEntity.id;
          });
          if (!item) return null;

          const rs = item.risk_score ?? 0;
          let threatHex = '#eab308';
          let threatColor = 'text-yellow-400';
          let borderColor = 'border-yellow-800';
          let bgHeaderColor = 'bg-yellow-950/50';
          if (rs >= 8) {
            threatHex = '#ef4444'; threatColor = 'text-red-400'; borderColor = 'border-red-700'; bgHeaderColor = 'bg-red-950/50';
          } else if (rs <= 4) {
            threatHex = '#22c55e'; threatColor = 'text-green-400'; borderColor = 'border-green-800'; bgHeaderColor = 'bg-green-950/50';
          }

          const sent = item.sentiment;
          const oScore = item.oracle_score;
          // Same tiers as the backend's machine assessment (oracle_service._build_assessment).
          const oTier = oScore != null ? (oScore >= 7 ? 'CRITICAL' : oScore >= 4 ? 'ELEVATED' : 'ROUTINE') : null;
          const oTierColor = oScore != null ? (oScore >= 7 ? 'text-red-400' : oScore >= 4 ? 'text-yellow-400' : 'text-cyan-300') : ''; // routine = neutral cyan, not an all-clear green
          const oTierBg = oScore != null ? (oScore >= 7 ? 'bg-red-500/10 border-red-500/30' : oScore >= 4 ? 'bg-yellow-500/10 border-yellow-500/30' : 'bg-cyan-500/10 border-cyan-500/30') : '';
          const sentColor = sent != null ? (sent < -0.1 ? 'text-red-400' : sent > 0.1 ? 'text-green-400' : 'text-gray-400') : '';
          const sentBg = sent != null ? (sent < -0.1 ? 'bg-red-500/10 border-red-500/30' : sent > 0.1 ? 'bg-green-500/10 border-green-500/30' : 'bg-gray-500/10 border-gray-500/30') : '';
          const sentArrow = sent != null ? (sent < -0.1 ? '▼' : sent > 0.1 ? '▲' : '●') : '';
          const sentLabel = sent != null ? (sent < -0.1 ? 'NEGATIVE' : sent > 0.1 ? 'POSITIVE' : 'NEUTRAL') : '';
          const pred = item.prediction_odds;
          // the cluster's article list includes the lead story itself; show only the others
          const articles = (item.articles || []).filter(
            (a) => !(a?.title === item.title && (a?.source || '') === (item.source || '')),
          );
          const clusterCount = articles.length;
          const isBreaking = item.breaking === true;

          if (typeof document === 'undefined') return null;
          // Portalled to <body> so it sits above the HUD columns (the map has its own stacking context).
          return createPortal(
            <div
              style={{
                position: 'fixed',
                top: 0, left: 0, right: 0, bottom: 0,
                zIndex: 9999,
                background: 'rgba(2,5,11,0.8)',
                backdropFilter: 'blur(12px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '40px 20px',
              }}
              onClick={(e) => { if (e.target === e.currentTarget) onEntityClick?.(null); }}
              onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => { if (e.key === 'Escape') onEntityClick?.(null); }}
              tabIndex={-1}
              ref={(el) => el?.focus()}
            >
              <div
                className={`sb-panel sb-modal border ${borderColor} flex flex-col font-mono overflow-hidden`}
                style={{
                  borderColor: `${threatHex}99`,
                  width: 'min(clamp(700px, 36vw, 900px), calc(100vw - 40px))',
                  maxHeight: 'calc(100vh - 80px)',
                  boxShadow: `0 0 36px ${threatHex}26, 0 30px 90px -30px rgba(0,0,0,0.9), inset 0 1px 0 rgba(255,255,255,0.05)`,
                }}
              >
                {/* ══════ HEADER ══════ */}
                <div className={`px-5 py-3 border-b ${borderColor}/60 ${bgHeaderColor} flex justify-between items-center shrink-0`}>
                  <div className="flex items-center gap-3">
                    <AlertTriangle size={18} className={threatColor} />
                    <span className={`text-[14px] tracking-[0.25em] font-bold ${threatColor}`}>
                      {isBreaking ? 'BREAKING INTERCEPT' : 'THREAT INTERCEPT'}
                    </span>
                    {isBreaking && <span className="text-[10px] bg-red-500 text-white px-2 py-0.5 rounded-sm font-bold animate-pulse">LIVE</span>}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`text-[14px] ${threatColor} font-bold ${rs >= 8 ? 'animate-pulse' : ''}`}>
                      ALERT LVL: {rs}/10
                    </span>
                    <button
                      onClick={() => onEntityClick?.(null)}
                      aria-label="Close dossier"
                      className={`${threatColor} hover:text-white text-xl leading-none px-1.5 hover:bg-white/10 rounded-lg transition-colors`}
                    >
                      ✕
                    </button>
                  </div>
                </div>

                {/* ══════ SCROLLABLE BODY ══════ */}
                <div className="overflow-y-auto styled-scrollbar sb-scroll-fade flex flex-col flex-1 min-h-0 pb-4">

                  {/* ── HEADLINE ── */}
                  <div className="px-5 pt-4 pb-3">
                    <h2 className={`font-[family-name:var(--font-display)] text-[22px] font-semibold tracking-[0.01em] !leading-[1.25] [text-wrap:pretty] ${threatColor}`}>
                      {item.title}
                    </h2>
                    <div className="flex items-center gap-3 mt-2.5 text-[12px] text-[var(--text-muted)]">
                      <span className="text-white font-bold text-[12.5px]">{item.source || 'UNKNOWN'}</span>
                      {item.published && <span>• {formatDossierTime(item.published)}</span>}
                      {clusterCount > 0 && <span className="text-cyan-400 font-bold">• {clusterCount} RELATED {clusterCount === 1 ? 'REPORT' : 'REPORTS'}</span>}
                      {item.coords && (
                        <span className="ml-auto text-[11.5px] font-mono text-[var(--text-muted)]">
                          {item.coords[0].toFixed(3)}°, {item.coords[1].toFixed(3)}°
                        </span>
                      )}
                    </div>
                  </div>

                  {/* ── INTEL GRID: Oracle + Sentiment + Risk ── */}
                  <div className="px-5 pb-3">
                    <div className="grid grid-cols-3 gap-2">
                      {/* Oracle Score */}
                      <label className={`border rounded-xl p-3 text-center transition-colors hover:border-white/40 cursor-pointer ${oTierBg || 'bg-black/40 border-cyan-800/30'}`}>
                        <input type="checkbox" className="peer sr-only" aria-label="Explain Oracle Score" />
                        <div className="flex items-center justify-center gap-1 text-[11.5px] text-[var(--text-muted)] tracking-[0.14em] mb-1.5">
                          <span>ORACLE SCORE</span>
                          <Info size={12} />
                        </div>
                        <div className={`text-[28px] font-bold leading-none ${oTierColor || 'text-gray-500'}`}>
                          {oScore != null ? oScore.toFixed(1) : '—'}
                        </div>
                        {oTier && <div className={`text-[10px] font-bold ${oTierColor} mt-1`}>{oTier}</div>}
                        <div className="hidden peer-checked:block mt-2 border-t border-white/10 pt-2 text-left text-[10px] leading-relaxed text-cyan-100">
                          <div className="text-cyan-400 font-bold tracking-[0.16em] mb-1">SCALE</div>
                          <p>0-10 weighted signal score combining alert risk and source confidence.</p>
                          <p className="mt-1 text-[var(--text-muted)]">0-3 low, 4-5 moderate, 6-7 elevated, 8-10 critical.</p>
                        </div>
                      </label>
                      {/* Sentiment */}
                      <label className={`border rounded-xl p-3 text-center transition-colors hover:border-white/40 cursor-pointer ${sentBg || 'bg-black/40 border-cyan-800/30'}`}>
                        <input type="checkbox" className="peer sr-only" aria-label="Explain Sentiment" />
                        <div className="flex items-center justify-center gap-1 text-[11.5px] text-[var(--text-muted)] tracking-[0.14em] mb-1.5">
                          <span>SENTIMENT</span>
                          <Info size={12} />
                        </div>
                        <div className={`text-[28px] font-bold leading-none ${sentColor || 'text-gray-500'}`}>
                          {sent != null ? <><span className={sentArrow === '●' ? 'text-[0.6em] align-middle' : ''}>{sentArrow}</span> {sent > 0 ? '+' : ''}{sent.toFixed(2)}</> : '—'}
                        </div>
                        {sentLabel && <div className={`text-[10px] font-bold ${sentColor} mt-1`}>{sentLabel}</div>}
                        <div className="hidden peer-checked:block mt-2 border-t border-white/10 pt-2 text-left text-[10px] leading-relaxed text-cyan-100">
                          <div className="text-cyan-400 font-bold tracking-[0.16em] mb-1">SCALE</div>
                          <p>-1.00 to +1.00 headline tone. Negative reads more adverse; positive reads more constructive.</p>
                          <p className="mt-1 text-[var(--text-muted)]">Below -0.10 negative, -0.10 to +0.10 neutral, above +0.10 positive. It measures tone, not truth.</p>
                        </div>
                      </label>
                      {/* Threat Level */}
                      <label className={`border rounded-xl p-3 text-center transition-colors hover:border-white/40 cursor-pointer ${rs >= 8 ? 'bg-red-500/10 border-red-500/30' : rs >= 6 ? 'bg-orange-500/10 border-orange-500/30' : rs >= 4 ? 'bg-yellow-500/10 border-yellow-500/30' : 'bg-green-500/10 border-green-500/30'}`}>
                        <input type="checkbox" className="peer sr-only" aria-label="Explain Risk Level" />
                        <div className="flex items-center justify-center gap-1 text-[11.5px] text-[var(--text-muted)] tracking-[0.14em] mb-1.5">
                          <span>RISK LEVEL</span>
                          <Info size={12} />
                        </div>
                        <div className={`text-[28px] font-bold leading-none ${threatColor}`}>{rs}/10</div>
                        <div className={`text-[10px] font-bold ${threatColor} mt-1`}>
                          {rs >= 9 ? 'CRITICAL' : rs >= 7 ? 'HIGH' : rs >= 4 ? 'MEDIUM' : 'LOW'}
                        </div>
                        <div className="hidden peer-checked:block mt-2 border-t border-white/10 pt-2 text-left text-[10px] leading-relaxed text-cyan-100">
                          <div className="text-cyan-400 font-bold tracking-[0.16em] mb-1">SCALE</div>
                          <p>0-10 operational severity estimate based on source, topic, keywords, corroboration, and alert context.</p>
                          <p className="mt-1 text-[var(--text-muted)]">0-3 low, 4-6 medium, 7-8 high, 9-10 critical.</p>
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* ── PREDICTION MARKET ANALYSIS ── */}
                  {pred && pred.consensus_pct != null && (
                    <div className="px-5 pb-3">
                      <div className="bg-purple-950/30 border border-purple-500/40 rounded p-4">
                        <div className="flex items-center justify-between gap-3 mb-2">
                          <div className="text-[10px] text-purple-400 tracking-[0.2em] font-bold">
                            PREDICTION MARKET ANALYSIS
                          </div>
                          {pred.polymarket_pct != null && (
                            <button
                              type="button"
                              onClick={() => window.open(buildPolymarketUrl(pred), '_blank', 'noopener,noreferrer')}
                              className="inline-flex items-center gap-1 text-[10px] text-purple-200 hover:text-white border border-purple-500/30 hover:border-purple-300/70 px-2 py-1 rounded transition-colors"
                              title="Open this market on Polymarket"
                            >
                              POLYMARKET <ExternalLink size={10} />
                            </button>
                          )}
                        </div>
                        <div className="text-[14px] text-purple-200 font-bold leading-snug mb-3">
                          &quot;{pred.title}&quot;
                        </div>
                        {/* Progress bar */}
                        <div className="bg-black/50 rounded overflow-hidden h-8 relative border border-purple-500/20 mb-3">
                          <div
                            className="h-full bg-gradient-to-r from-purple-700 to-purple-400 transition-all"
                            style={{ width: `${pred.consensus_pct}%` }}
                          />
                          <span className="absolute inset-0 flex items-center justify-center text-[14px] font-bold text-white drop-shadow-lg">
                            {pred.consensus_pct}% CONSENSUS PROBABILITY
                          </span>
                        </div>
                        <div className="flex gap-6 text-[11px]">
                          {pred.polymarket_pct != null && (
                            <button
                              type="button"
                              onClick={() => window.open(buildPolymarketUrl(pred), '_blank', 'noopener,noreferrer')}
                              className="flex items-center gap-2 hover:text-white transition-colors"
                              title="Open this market on Polymarket"
                            >
                              <span className="text-purple-400/70">Polymarket</span>
                              <span className="text-white font-bold text-[13px]">{pred.polymarket_pct}%</span>
                              <ExternalLink size={10} className="text-purple-400/70" />
                            </button>
                          )}
                          {pred.kalshi_pct != null && (
                            <div className="flex items-center gap-2">
                              <span className="text-purple-400/70">Kalshi</span>
                              <span className="text-white font-bold text-[13px]">{pred.kalshi_pct}%</span>
                            </div>
                          )}
                          {pred.match_score != null && (
                            <span className="text-purple-400/40 ml-auto text-[10px]">headline match: {(pred.match_score * 100).toFixed(0)}%</span>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* SYS.ANALYSIS text omitted here: the score tiles above already show oracle tier and sentiment. */}

                  {/* ── CORROBORATING SOURCES ── */}
                  {articles.length > 0 && (
                    <div className="px-5 pb-3">
                      <div className="text-[10px] text-[var(--text-muted)] tracking-[0.2em] font-bold mb-2">
                        RELATED COVERAGE ({articles.length})
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {articles.map((sub, si) => {
                          const subRs = sub.risk_score ?? 0;
                          const subColor = subRs >= 8 ? 'text-red-400' : subRs >= 6 ? 'text-orange-400' : subRs >= 4 ? 'text-yellow-400' : 'text-green-400';
                          return (
                            <div
                              key={si}
                              role="button"
                              tabIndex={0}
                              onClick={() => { const url = articleSourceUrl(sub.link); if (url) window.open(url, '_blank', 'noopener,noreferrer'); }}
                              onKeyDown={(e) => { const url = articleSourceUrl(sub.link); if (e.key === 'Enter' && url) window.open(url, '_blank', 'noopener,noreferrer'); }}
                              className="flex items-start gap-3 py-2 px-3 border-l-2 border-cyan-800/40 bg-black/30 rounded-r hover:bg-cyan-950/30 transition-colors group cursor-pointer"
                            >
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 text-[12px]">
                                  <span className="text-white font-bold">{sub.source}</span>
                                  <span className={`${subColor} font-bold`}>LVL: {subRs}/10</span>
                                  {sub.published && <span className="text-[var(--text-muted)] text-[12px]">{formatDossierTime(sub.published)}</span>}
                                </div>
                                <div className="sb-prose text-[12.5px] text-[var(--text-primary)] !leading-snug mt-0.5 group-hover:text-cyan-200 transition-colors">
                                  {sub.title}
                                </div>
                              </div>
                              <span className="text-[15px] leading-none text-cyan-500 group-hover:text-cyan-300 shrink-0 mt-0.5" aria-hidden="true">↗</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                  {/* ── FOOTER (outside the scroller so it is always visible) ── */}
                  <div className="px-5 py-3 flex justify-between items-center border-t border-[var(--border-primary)] shrink-0">
                    {articleSourceUrl(item.link) ? (
                      <button
                        onClick={() => { const url = articleSourceUrl(item.link); if (url) window.open(url, '_blank', 'noopener,noreferrer'); }}
                        className="sb-btn-primary px-4 py-2 rounded-lg text-[12.5px] font-mono font-bold tracking-[0.1em] cursor-pointer"
                      >
                        GO TO ARTICLE ↗
                      </button>
                    ) : <span />}
                    <button
                      onClick={() => onEntityClick?.(null)}
                      className="text-[12px] font-mono tracking-[0.1em] text-[var(--text-secondary)] hover:text-white border border-[var(--border-primary)] hover:border-white/30 px-4 py-2 rounded-lg transition-colors"
                    >
                      CLOSE DOSSIER
                    </button>
                  </div>
              </div>
            </div>,
            document.body,
          );
        })()}

        {/* REGION DOSSIER — location pin on map (full intel shown in right panel) */}
        {selectedEntity?.type === 'region_dossier' && selectedEntity.extra && (
          <Marker
            longitude={selectedEntity.extra.lng}
            latitude={selectedEntity.extra.lat}
            anchor="bottom"
            style={{ zIndex: 10 }}
          >
            <div className="flex flex-col items-center pointer-events-none">
              {/* Pulsing ring */}
              <div className="w-8 h-8 rounded-full border-2 border-emerald-500 animate-ping absolute opacity-30" />
              {/* Pin dot */}
              <div className="w-4 h-4 rounded-full bg-emerald-500 border-2 border-emerald-300 shadow-[0_0_15px_rgba(16,185,129,0.6)]" />
              {/* Label */}
              <div className="mt-2 bg-black/80 border border-emerald-800 rounded px-2 py-1 text-[10px] font-mono text-emerald-400 tracking-widest whitespace-nowrap shadow-[0_0_10px_rgba(16,185,129,0.3)]">
                {regionDossierLoading ? 'COMPILING...' : '▶ INTEL TARGET'}
              </div>
            </div>
          </Marker>
        )}

        {/* SENTINEL-2 IMAGERY — fullscreen overlay modal */}
        {selectedEntity?.type === 'region_dossier' &&
          selectedEntity.extra &&
          regionDossier?.sentinel2 && (
            <RegionDossierPanel
              sentinel2={regionDossier.sentinel2}
              lat={selectedEntity.extra.lat}
              lng={selectedEntity.extra.lng}
              onClose={() => onEntityClick(null)}
              placeName={regionDossier.local?.name || regionDossier.location?.display_name}
              onQueryImagery={onQueryRegionImagery}
            />
          )}

        {/* OPTIC INTERCEPT — fullscreen CCTV camera modal */}
        {selectedEntity?.type === 'cctv' &&
          (() => {
            const props = (selectedEntity.extra || {}) as Record<string, unknown>;
            const rawUrl = String(selectedEntity.media_url || props.media_url || '');
            const mt = String(props.media_type || (
              rawUrl.includes('.mp4') || rawUrl.includes('.webm') ? 'video' :
                rawUrl.includes('.m3u8') || rawUrl.includes('hls') ? 'hls' :
                  rawUrl.includes('.mjpg') || rawUrl.includes('.mjpeg') || rawUrl.includes('mjpg') ? 'mjpeg' : 'image'
            ));
            // Proxy external URLs through backend to bypass CORS
            const url = buildCctvProxyUrl(rawUrl);
            const isVideo = mt === 'video' || mt === 'hls';
            const cameraName = String(selectedEntity.name || props.name || 'UNKNOWN MOUNT').toUpperCase();
            const sourceAgency = String(props.source_agency || 'CCTV').toUpperCase();

            return (
              <CctvFullscreenModal
                url={url}
                rawUrl={rawUrl}
                mediaType={mt}
                isVideo={isVideo}
                cameraName={cameraName}
                sourceAgency={sourceAgency}
                cameraId={String(selectedEntity.id || '')}
                onClose={() => onEntityClick(null)}
                onKeepOpen={() => {
                  openMediaWindow({
                    id: `cctv-${String(selectedEntity.id || rawUrl)}`,
                    kind: 'cctv',
                    title: cameraName,
                    data: { url, rawUrl, mediaType: mt, isVideo, cameraName, sourceAgency, cameraId: String(selectedEntity.id || '') },
                  });
                  onEntityClick(null);
                }}
              />
            );
          })()}

        {/* ── AI Intel Pin Detail popup ── */}
        {openPinDetailId && (
          <AIIntelPinDetail
            pinId={openPinDetailId}
            onClose={() => setOpenPinDetailId(null)}
            onDeleted={() => {
              setOpenPinDetailId(null);
              setAiIntelRefreshTick((t) => t + 1);
              onPinPlaced?.();
            }}
            onUpdated={() => setAiIntelRefreshTick((t) => t + 1)}
          />
        )}

        {/* ── Pin Placement Dialog (offset marker + connecting line) ── */}
        {pendingPin && (
          <Marker
            latitude={pendingPin.lat}
            longitude={pendingPin.lng}
            anchor="center"
            offset={[0, -120]}
            style={{ zIndex: 9990 }}
          >
            <div
              ref={pinDialogRef}
              className="relative"
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                // Prevent global hotkeys (l/r/m/s/k/f/space) from firing while
                // typing in the pin dialog — the maplibre canvas is still in
                // the document and document-level listeners otherwise fire.
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
              }}
              onKeyUp={(e) => {
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
              }}
            >
              {/* Connecting line + dot at actual pin location */}
              <svg
                className="absolute pointer-events-none"
                style={{
                  left: '50%',
                  top: '50%',
                  width: 1,
                  height: 1,
                  overflow: 'visible',
                  zIndex: -1,
                }}
              >
                <line
                  x1={0}
                  y1={0}
                  x2={0}
                  y2={120}
                  stroke="#8b5cf6"
                  strokeWidth="1.5"
                  strokeDasharray="4,3"
                  className="opacity-80"
                />
                <circle cx={0} cy={120} r="4" fill="#8b5cf6" stroke="#0a0a14" strokeWidth="1.5" />
              </svg>

              {/* Arrow triangle pointing down to pin */}
              <div
                style={{
                  position: 'absolute',
                  bottom: '-6px',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  width: 0,
                  height: 0,
                  borderLeft: '6px solid transparent',
                  borderRight: '6px solid transparent',
                  borderTop: '6px solid #8b5cf6',
                }}
              />

              {/* Dialog box */}
              <div
                className="bg-[#0a0a14] border-2 border-violet-500/60 p-3 font-mono"
                style={{ minWidth: 260, maxWidth: 300, transform: 'translateX(-50%)', marginLeft: '50%' }}
              >
                {/* Close button */}
                <button
                  onClick={() => { setPendingPin(null); setPinLabel(''); setPinNotes(''); }}
                  style={{
                    position: 'absolute',
                    top: 4,
                    right: 8,
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    color: '#8b5cf6',
                    fontSize: 16,
                    fontWeight: 'bold',
                    lineHeight: 1,
                    opacity: 0.7,
                    zIndex: 20,
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')}
                  onMouseLeave={(e) => (e.currentTarget.style.opacity = '0.7')}
                >
                  &times;
                </button>

                <div className="text-[12px] text-violet-400 tracking-widest mb-2 font-bold">
                  {pendingPin.entity ? 'PIN TO ENTITY' : 'PIN TO LOCATION'}
                </div>
                {pendingPin.entity && (
                  <div className="text-[10px] text-cyan-400 mb-2 px-2 py-1 bg-cyan-500/10 border border-cyan-500/20">
                    Tracking: {pendingPin.entity.entity_label || pendingPin.entity.entity_id}
                    <span className="text-cyan-600 ml-1">({pendingPin.entity.entity_type})</span>
                  </div>
                )}
                {/* Category selector */}
                <select
                  title="Pin category"
                  aria-label="Pin category"
                  value={pinCategory}
                  onChange={(e) => setPinCategory(e.target.value as PinCategory)}
                  className="w-full px-2 py-1.5 text-[11px] font-mono bg-black/50 border border-violet-500/30 text-white focus:border-violet-500/60 outline-none mb-1.5 border-l-4"
                  style={{ borderLeftColor: PIN_CATEGORY_COLORS[pinCategory] }}
                >
                  {(Object.keys(PIN_CATEGORY_LABELS) as PinCategory[]).map((cat) => (
                    <option key={cat} value={cat} className="bg-[#0a0a14]">
                      {PIN_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
                <PinLayerSelect
                  value={pinLayer}
                  onChange={setPinLayer}
                  className="w-full px-2 py-1.5 text-[11px] font-mono bg-black/50 border border-violet-500/30 text-white focus:border-violet-500/60 outline-none mb-1.5"
                />
                <input
                  ref={pinLabelInputRef}
                  type="text"
                  value={pinLabel}
                  onChange={(e) => setPinLabel(e.target.value)}
                  placeholder="Label..."
                  autoFocus
                  className="w-full px-2 py-1.5 text-[12px] font-mono bg-black/50 border border-violet-500/30 text-white placeholder:text-gray-600 focus:border-violet-500/60 outline-none mb-1.5"
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    e.nativeEvent.stopImmediatePropagation();
                    if (e.key === 'Enter' && pinLabel.trim()) {
                      e.preventDefault();
                      handleSavePin();
                    }
                    if (e.key === 'Escape') {
                      setPendingPin(null); setPinLabel(''); setPinNotes(''); setPinCategory('custom');
                    }
                  }}
                />
                <textarea
                  value={pinNotes}
                  onChange={(e) => setPinNotes(e.target.value)}
                  placeholder="Notes (optional)..."
                  rows={2}
                  className="w-full px-2 py-1 text-[11px] font-mono bg-black/50 border border-violet-500/20 text-gray-300 placeholder:text-gray-600 focus:border-violet-500/40 outline-none resize-none mb-2"
                  onMouseDown={(e) => {
                    // Force-focus the textarea on click — the maplibre canvas
                    // otherwise steals focus back and typing gets swallowed.
                    e.stopPropagation();
                    (e.currentTarget as HTMLTextAreaElement).focus();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    (e.currentTarget as HTMLTextAreaElement).focus();
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    e.nativeEvent.stopImmediatePropagation();
                    if (e.key === 'Escape') {
                      setPendingPin(null); setPinLabel(''); setPinNotes(''); setPinCategory('custom');
                    }
                  }}
                />
                <div className="text-[10px] text-gray-500 mb-2">
                  {pendingPin.lat.toFixed(5)}, {pendingPin.lng.toFixed(5)}
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={!pinLabel.trim() || pinSaving}
                    onClick={handleSavePin}
                    className="flex-1 py-1.5 text-[11px] font-mono tracking-wider bg-violet-600/30 border border-violet-500/50 text-violet-300 hover:bg-violet-600/50 transition-colors disabled:opacity-40"
                  >
                    {pinSaving ? '...' : 'CONFIRM'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setPendingPin(null); setPinLabel(''); setPinNotes(''); }}
                    className="px-3 py-1.5 text-[11px] font-mono tracking-wider border border-gray-600/40 text-gray-400 hover:text-gray-300 transition-colors"
                  >
                    CANCEL
                  </button>
                </div>
              </div>
            </div>
          </Marker>
        )}

        <MeasurementLayers measurePoints={measurePoints} />
        <SantaSeason map={mapForHook?.getMap() ?? null} clicksPassThrough={Boolean(measureMode || sarAoiDropMode || pinPlacementMode)} />
      </Map>
      )}
    </div>
  );
};

import dynamic from 'next/dynamic';

export default dynamic(() => Promise.resolve(MaplibreViewer), {
  ssr: false,
});
