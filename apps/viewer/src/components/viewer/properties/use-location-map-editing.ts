/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Pin placement, place search, reverse projection, and terrain elevation state
 * for `LocationMap`.
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { ProjectedCRS } from '@ifc-lite/parser';
import { useChanged } from '@/hooks/useChanged';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useLatestRef } from '@/hooks/useLatestRef';
import { queryTerrainElevation, reprojectFromLatLon, type LatLon } from '@/lib/geo/reproject';
import { geocodeSearch, type GeocodeResult } from './location-map-geocode';
import { pickedPinElement } from './location-map-ink';
import { loadMaplibre } from './location-map-lifecycle';

/** Position picked on the map, ready to be applied to IfcMapConversion */
export interface PickedPosition {
  easting: number;
  northing: number;
  terrainHeight: number | null;
}

export interface OriginEstimate {
  metres: number | null;
  source: 'Esri World Elevation' | 'Open-Meteo';
}

interface TerrainProvider {
  source: OriginEstimate['source'];
  sample: (point: LatLon, signal: AbortSignal) => Promise<number | null>;
}

interface PinOptions {
  editable: boolean | undefined;
  pickingOrigin: boolean;
  projectedCRS: ProjectedCRS | undefined;
  lengthUnitScale: number;
  onPinChange?: (picked: boolean) => void;
  initialOrigin?: LatLon | null;
  onOriginElevation?: (estimate?: OriginEstimate) => void;
  onApplyPosition: ((position: PickedPosition) => void) | undefined;
}

export interface UseLocationMapEditingParams extends PinOptions {
  mapRef: MutableRefObject<InstanceType<typeof import('maplibre-gl').Map> | null>;
  pickedMarkerRef: MutableRefObject<InstanceType<typeof import('maplibre-gl').Marker> | null>;
}

function mapPosition({ lat, lng }: { lat: number; lng: number }): LatLon {
  // MapLibre can report longitudes from repeated world copies.
  const lon = lng < -180 || lng > 180 ? ((lng + 180) % 360 + 360) % 360 - 180 : lng;
  return { lat, lon };
}

/** Both 2D editors pick the declared origin, never the centre of the geometry. */
export function useLocationPin({
  editable, pickingOrigin, projectedCRS, lengthUnitScale, onApplyPosition, onPinChange,
  clearMarker, terrain: { source, sample }, initialOrigin, onOriginElevation,
}: PinOptions & {
  clearMarker: () => void;
  terrain: TerrainProvider;
}) {
  const [pickedLatLon, setPickedLatLon] = useState<LatLon | null>(null);
  const [pickedElevation, setPickedElevation] = useState<number | null>(null);
  const [elevationLoading, setElevationLoading] = useState(false);
  const [projectedCoords, setProjectedCoords] = useState<{ easting: number; northing: number } | null>(null);
  const [projectionLoading, setProjectionLoading] = useState(false);

  if (useChanged([editable, pickingOrigin])) setPickedLatLon(null);
  if (useChanged([pickedLatLon, projectedCRS, lengthUnitScale])) {
    setProjectedCoords(null);
    setPickedElevation(null);
    setProjectionLoading(!!pickedLatLon && !!projectedCRS);
    setElevationLoading(!!pickedLatLon && !!projectedCRS);
  }

  useEffect(() => {
    onPinChange?.(!!pickedLatLon);
    if (!pickedLatLon) {
      clearMarker();
      onOriginElevation?.();
    }
    const position = pickedLatLon ?? (onOriginElevation ? initialOrigin : null);
    if (!position || !projectedCRS) return;

    const controller = new AbortController();
    const { signal } = controller;

    if (pickedLatLon) void reprojectFromLatLon(pickedLatLon, projectedCRS, lengthUnitScale).then(coords => {
      if (!signal.aborted) {
        setProjectedCoords(coords);
        setProjectionLoading(false);
      }
    }).catch(err => {
      if (signal.aborted) return;
      console.warn('[location-map] could not project the picked position:', err);
      setProjectionLoading(false);
    });

    const publish = (metres: number | null) => {
      if (signal.aborted) return;
      if (pickedLatLon) {
        setPickedElevation(metres);
        setElevationLoading(false);
      } else {
        onOriginElevation?.({ metres, source });
      }
    };
    void sample(position, signal).then(publish).catch(error => {
      if (signal.aborted) return;
      console.warn('[location-map] could not sample terrain:', error);
      publish(null);
    });

    return () => controller.abort();
  }, [pickedLatLon, projectedCRS, lengthUnitScale, onPinChange, clearMarker, sample, source, initialOrigin, onOriginElevation]);

  const handleClearPick = useCallback(() => setPickedLatLon(null), []);
  const handleApply = useCallback(() => {
    if (!editable || !projectedCoords || !onApplyPosition || elevationLoading) return;
    onApplyPosition({
      easting: Math.round(projectedCoords.easting * 1000) / 1000,
      northing: Math.round(projectedCoords.northing * 1000) / 1000,
      terrainHeight: pickedElevation,
    });
    handleClearPick();
  }, [editable, projectedCoords, pickedElevation, onApplyPosition, elevationLoading, handleClearPick]);
  return {
    pickedLatLon, setPickedLatLon, pickedElevation, elevationLoading, projectedCoords,
    projectionLoading, handleApply, handleClearPick,
  };
}

export function useLocationMapEditing({ mapRef, pickedMarkerRef, ...options }: UseLocationMapEditingParams) {
  const { editable, pickingOrigin } = options;
  const editableRef = useLatestRef(editable);
  const pendingPin = useRef<{ position: LatLon; zoomTo: boolean } | null>(null);
  const clearMarker = useCallback(() => {
    pendingPin.current = null;
    pickedMarkerRef.current?.remove();
    pickedMarkerRef.current = null;
  }, [pickedMarkerRef]);
  const pin = useLocationPin({ ...options, clearMarker, terrain: { source: 'Open-Meteo', sample: queryTerrainElevation } });
  const { setPickedLatLon } = pin;

  const [searchOpen, setSearchOpen] = useState(pickingOrigin);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodeResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const debouncedQuery = useDebouncedValue(searchQuery, 400);
  if (useChanged([pickingOrigin, editable])) {
    setSearchOpen(pickingOrigin);
    setSearchQuery('');
    setSearchResults([]);
    setSearchLoading(false);
  }

  if (useChanged([debouncedQuery])) {
    if (debouncedQuery.trim()) {
      setSearchLoading(true);
    } else {
      setSearchResults([]);
      setSearchLoading(false);
    }
  }

  useEffect(() => {
    if (!debouncedQuery.trim()) return;
    let cancelled = false;
    geocodeSearch(debouncedQuery).then(results => {
      if (!cancelled) {
        setSearchResults(results);
        setSearchLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [debouncedQuery]);

  // Place or move the picked marker on the map
  const updatePickedMarker = useCallback((pos: LatLon, maplibregl: typeof import('maplibre-gl')) => {
    if (!mapRef.current) return;
    if (pickedMarkerRef.current) {
      pickedMarkerRef.current.setLngLat([pos.lon, pos.lat]);
    } else {
      const marker = new maplibregl.Marker({ element: pickedPinElement(), draggable: true })
        .setLngLat([pos.lon, pos.lat])
        .addTo(mapRef.current);
      marker.on('dragend', () => {
        const position = mapPosition(marker.getLngLat());
        pendingPin.current = { position, zoomTo: false };
        setPickedLatLon(position);
      });
      pickedMarkerRef.current = marker;
    }
  }, [mapRef, pickedMarkerRef, setPickedLatLon]);

  const handleMapCreated = useCallback((library: typeof import('maplibre-gl')) => {
    const pin = pendingPin.current;
    if (!pin || !mapRef.current) return;
    const { position, zoomTo } = pin;
    updatePickedMarker(position, library);
    if (zoomTo) mapRef.current.flyTo({ center: [position.lon, position.lat], zoom: 16, duration: 1200 });
  }, [mapRef, updatePickedMarker]);

  const placePin = useCallback((position: LatLon, zoomTo: boolean) => {
    const pin = { position, zoomTo };
    pendingPin.current = pin;
    setPickedLatLon(position);
    if (!mapRef.current) return;
    loadMaplibre().then(library => {
      if (pendingPin.current === pin) handleMapCreated(library);
    }).catch(err => console.warn('[location-map] could not update the picked marker:', err));
  }, [handleMapCreated, mapRef, setPickedLatLon]);

  // Handle map click to place pin (reads editable from ref to avoid stale closure)
  const handleMapClick = useCallback((e: { lngLat: { lat: number; lng: number } }) => {
    if (!editableRef.current) return;
    placePin(mapPosition(e.lngLat), false);
  }, [editableRef, placePin]);

  // Handle search result selection
  const handleSearchSelect = useCallback((result: GeocodeResult) => {
    placePin({ lat: result.lat, lon: result.lon }, true);
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults([]);
  }, [placePin]);

  const toggleSearch = useCallback(() => {
    setSearchOpen(open => !open);
    setSearchQuery('');
    setSearchResults([]);
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults([]);
  }, []);

  return {
    ...pin,
    searchOpen,
    searchQuery,
    searchResults,
    searchLoading,
    setSearchQuery,
    setSearchResults,
    toggleSearch,
    closeSearch,
    handleMapClick,
    handleMapCreated,
    handleSearchSelect,
  };
}
