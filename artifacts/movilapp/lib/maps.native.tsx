import React, { forwardRef, useImperativeHandle, useMemo, useState } from 'react';
import {
  Image,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
  StyleSheet,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { getMapTileUrl } from './api-config';

export type Region = {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
};

type Coordinate = { latitude: number; longitude: number };
type MapHandle = {
  animateToRegion: (region: Region, duration?: number) => void;
  animateCamera: (...args: unknown[]) => void;
  animateToCoordinate: (...args: unknown[]) => void;
};
type MapViewProps = {
  style?: StyleProp<ViewStyle>;
  region?: Region;
  initialRegion?: Region;
  children?: React.ReactNode;
  onRegionChangeComplete?: (region: Region) => void;
  showsUserLocation?: boolean;
  showsMyLocationButton?: boolean;
  scrollEnabled?: boolean;
  zoomEnabled?: boolean;
  pitchEnabled?: boolean;
  rotateEnabled?: boolean;
  provider?: string | null;
};

const DEFAULT_REGION: Region = {
  latitude: 4.711,
  longitude: -74.0721,
  latitudeDelta: 0.06,
  longitudeDelta: 0.06,
};
const MAX_MERCATOR_LATITUDE = 85.05112878;
const TILE_SIZE = 256;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function mercatorY(latitude: number) {
  const radians = (clamp(latitude, -MAX_MERCATOR_LATITUDE, MAX_MERCATOR_LATITUDE) * Math.PI) / 180;
  return (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2;
}

function getTiles(region: Region, width: number, height: number) {
  if (width <= 0 || height <= 0) return { zoom: 3, tiles: [] };
  const north = mercatorY(region.latitude + region.latitudeDelta / 2);
  const south = mercatorY(region.latitude - region.latitudeDelta / 2);
  const worldSpanY = Math.max(Math.abs(south - north), 0.000001);
  const zoomByWidth = (width * 360) / (Math.max(region.longitudeDelta, 0.01) * TILE_SIZE);
  const zoomByHeight = height / (worldSpanY * TILE_SIZE);
  const zoom = clamp(Math.round(Math.log2(Math.min(zoomByWidth, zoomByHeight))), 3, 19);
  const worldTiles = 2 ** zoom;
  const centerX = ((region.longitude + 180) / 360) * worldTiles;
  const centerY = mercatorY(region.latitude) * worldTiles;
  const radiusX = Math.ceil(width / TILE_SIZE / 2) + 1;
  const radiusY = Math.ceil(height / TILE_SIZE / 2) + 1;
  const template = getMapTileUrl();
  const tiles = [];

  for (let offsetY = -radiusY; offsetY <= radiusY; offsetY += 1) {
    for (let offsetX = -radiusX; offsetX <= radiusX; offsetX += 1) {
      const x = Math.floor(centerX) + offsetX;
      const y = Math.floor(centerY) + offsetY;
      if (y < 0 || y >= worldTiles) continue;
      const wrappedX = ((x % worldTiles) + worldTiles) % worldTiles;
      tiles.push({
        key: `${zoom}-${wrappedX}-${y}`,
        uri: template
          .replace('{z}', String(zoom))
          .replace('{x}', String(wrappedX))
          .replace('{y}', String(y)),
        left: width / 2 + (x - centerX) * TILE_SIZE,
        top: height / 2 + (y - centerY) * TILE_SIZE,
      });
    }
  }

  return { zoom, tiles };
}

export const PROVIDER_DEFAULT = null;
export const PROVIDER_GOOGLE = 'google';

export const MapView = forwardRef<MapHandle, MapViewProps>(function MapView(
  { style, region, initialRegion, children, onRegionChangeComplete },
  ref,
) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [imperativeRegion, setImperativeRegion] = useState<Region | null>(null);
  const mapRegion = region ?? imperativeRegion ?? initialRegion ?? DEFAULT_REGION;
  const { zoom, tiles } = useMemo(
    () => getTiles(mapRegion, size.width, size.height),
    [mapRegion, size.width, size.height],
  );
  const worldSize = TILE_SIZE * 2 ** zoom;
  const project = (coordinate: Coordinate) => ({
    x: size.width / 2 + ((coordinate.longitude - mapRegion.longitude) / 360) * worldSize,
    y: size.height / 2 + (mercatorY(coordinate.latitude) - mercatorY(mapRegion.latitude)) * worldSize,
  });
  const elements: React.ReactElement[] = [];

  const collectElements = (nodes: React.ReactNode) => {
    React.Children.forEach(nodes, (child) => {
      if (!React.isValidElement(child)) return;
      if (child.type === React.Fragment) {
        collectElements((child as React.ReactElement<{ children?: React.ReactNode }>).props.children);
      } else {
        elements.push(child);
      }
    });
  };
  collectElements(children);

  const markers = elements.filter((element) =>
    Boolean((element.props as { coordinate?: unknown }).coordinate),
  );
  const polylines = elements.filter((element) =>
    Array.isArray((element.props as { coordinates?: unknown }).coordinates),
  );

  useImperativeHandle(ref, () => ({
    animateToRegion: (nextRegion) => {
      setImperativeRegion(nextRegion);
      onRegionChangeComplete?.(nextRegion);
    },
    animateCamera: () => undefined,
    animateToCoordinate: () => undefined,
  }), [onRegionChangeComplete]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((current) =>
      current.width === width && current.height === height ? current : { width, height },
    );
    onRegionChangeComplete?.(mapRegion);
  };

  return (
    <View style={[style, styles.container]} onLayout={handleLayout}>
      {tiles.map((tile) => (
        <Image
          key={tile.key}
          source={{ uri: tile.uri }}
          resizeMode="stretch"
          style={[styles.tile, { left: tile.left, top: tile.top }]}
        />
      ))}
      {size.width > 0 && size.height > 0 && polylines.length > 0 && (
        <Svg
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${size.width} ${size.height}`}
          style={styles.routes}
        >
          {polylines.map((element, index) => {
            const props = element.props as {
              coordinates: Coordinate[];
              strokeColor?: string;
              strokeWidth?: number;
              lineDashPattern?: number[];
            };
            const points = props.coordinates.filter(
              (point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude),
            );
            if (points.length < 2) return null;
            const path = points
              .map((point, pointIndex) => {
                const { x, y } = project(point);
                return `${pointIndex === 0 ? 'M' : 'L'}${x},${y}`;
              })
              .join(' ');
            return (
              <React.Fragment key={`route-${index}`}>
                <Path
                  d={path}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth={(props.strokeWidth ?? 4) + 4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={props.lineDashPattern?.join(' ')}
                />
                <Path
                  d={path}
                  fill="none"
                  stroke={props.strokeColor ?? '#FFB800'}
                  strokeWidth={props.strokeWidth ?? 4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={props.lineDashPattern?.join(' ')}
                />
              </React.Fragment>
            );
          })}
        </Svg>
      )}
      {markers.map((element, index) => {
        const props = element.props as { coordinate: Coordinate; title?: string };
        const { x, y } = project(props.coordinate);
        return (
          <View
            key={`marker-${index}`}
            accessible
            accessibilityLabel={props.title}
            style={[styles.marker, { left: x, top: y }]}
          >
            {element}
          </View>
        );
      })}
      <View pointerEvents="none" style={styles.attribution}>
        <Text style={styles.attributionText}>
          © Esri, HERE, Garmin, USGS, NRCan, METI, NGCC, OpenStreetMap contributors
        </Text>
      </View>
    </View>
  );
});

MapView.displayName = 'MapView';

export const Marker: React.FC<{ children?: React.ReactNode }> = ({ children }) => children ?? null;
export const Polyline: React.FC = () => null;

const styles = StyleSheet.create({
  container: { overflow: 'hidden' },
  tile: { position: 'absolute', width: TILE_SIZE, height: TILE_SIZE },
  routes: { ...StyleSheet.absoluteFill },
  marker: { position: 'absolute', transform: [{ translateX: -10 }, { translateY: -10 }] },
  attribution: {
    position: 'absolute',
    right: 4,
    bottom: '43%',
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.8)',
    maxWidth: '90%',
  },
  attributionText: { color: '#333333', fontSize: 7, textAlign: 'right' },
});
