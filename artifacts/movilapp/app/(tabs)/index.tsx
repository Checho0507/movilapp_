import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator,
  Platform, Alert, Animated, Vibration, Image, TextInput, ScrollView, Keyboard,
  KeyboardAvoidingView,
} from 'react-native';
import { MapView, Marker, Polyline } from '@/lib/maps';
import type { Region } from '@/lib/maps';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import Svg, { Path, Rect, Circle } from 'react-native-svg';
import { router } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Speech from 'expo-speech';
import { useCreateTrip, useUpdateDriverStatus, useUpdateDriverLocation, useUpdateTripStatus } from '@workspace/api-client-react';
import type { TripInput } from '@workspace/api-client-react';
import { useAuth } from '@/context/AuthContext';
import { useSocket } from '@/context/SocketContext';
import colors from '@/constants/colors';
import { getApiUrl } from '@/lib/api-config';
import { fetchDrivingRouteDetails, type RoutePoint } from '@/lib/routing';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';

const BOGOTA: Region = { latitude: 4.711, longitude: -74.0721, latitudeDelta: 0.06, longitudeDelta: 0.06 };
const DRIVER_ACCEPT_RADIUS_KM = 1;
const SELECTION_MAP_DELTA = 0.0025;
const MAP_MARKER_VERTICAL_OFFSET = 2.2;
const PAYMENT_OPTIONS = [
  { key: 'cash', label: 'Efectivo' },
  { key: 'transfer', label: 'Transferencia' },
] as const;

const TRANSFER_OPTIONS = [
  { key: 'nequi', label: 'Nequi' },
  { key: 'daviplata', label: 'Daviplata' },
  { key: 'breve', label: 'Breve' },
] as const;

type PaymentKey = 'cash' | 'transfer';
type TransferKey = typeof TRANSFER_OPTIONS[number]['key'];

function PaymentIcon({ type }: { type: 'cash' | 'transfer' | 'nequi' | 'daviplata' | 'breve' }) {
  const yellow = '#F6C949';
  const yellowSoft = '#F0B400';
  const dark = '#1E1B18';

  if (type === 'cash') {
    return (
      <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
        <Rect x="3.5" y="6" width="17" height="12" rx="2.5" fill={yellow} />
        <Path d="M7 10.5H15.5C16.88 10.5 18 9.38 18 8V7.5H9.5C8.12 7.5 7 8.62 7 10V10.5Z" fill={yellowSoft} opacity={0.8} />
        <Path d="M8 14.5H16.5M8 17.5H14" stroke={dark} strokeWidth="1.6" strokeLinecap="round" />
        <Circle cx="17.5" cy="10" r="1.8" fill={dark} />
      </Svg>
    );
  }

  if (type === 'transfer') {
    return (
      <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
        <Rect x="4" y="5" width="12" height="14" rx="2.8" fill={yellow} />
        <Rect x="8" y="3.5" width="12" height="14" rx="2.8" fill={yellowSoft} opacity={0.95} />
        <Path d="M9 10.5L7.5 9L9 7.5M15 13.5L16.5 15L15 16.5" stroke={dark} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M7.5 9H13.5C15.16 9 16.5 10.34 16.5 12V13M16.5 15H10.5C8.84 15 7.5 13.66 7.5 12V11" stroke={dark} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    );
  }

  const accent = type === 'nequi' ? '#F7D449' : type === 'daviplata' ? '#F0B400' : '#F8E27F';
  return (
    <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="8" fill={yellow} />
      <Path d="M8.5 8.5H15.5V10.3H12.5V15.5H10.7V10.3H8.5V8.5Z" fill={dark} />
      <Circle cx="16.2" cy="7.5" r="2.2" fill={accent} opacity={0.65} />
    </Svg>
  );
}

function getPaymentInfo(method?: string) {
  if (method === 'cash') return { kind: 'cash' as const, label: 'Efectivo' };
  const transferMatch = TRANSFER_OPTIONS.find(opt => opt.key === method);
  if (transferMatch) return { kind: method as 'nequi' | 'daviplata' | 'breve', label: `Transferencia (${transferMatch.label})` };
  return { kind: 'cash' as const, label: 'Efectivo' };
}

type Step = 'idle' | 'selectOrigin' | 'selectDest' | 'selectStop' | 'confirm' | 'searching' | 'no_drivers';
type Pin = { lat: number; lng: number; address: string };

type SearchResult = { lat: number; lng: number; address: string };

function regionWithMarkerAboveCenter(
  latitude: number,
  longitude: number,
  latitudeDelta: number,
  longitudeDelta = latitudeDelta,
  verticalOffset = MAP_MARKER_VERTICAL_OFFSET,
): Region {
  return {
    latitude: latitude - latitudeDelta * verticalOffset,
    longitude,
    latitudeDelta,
    longitudeDelta,
  };
}

const NOMINATIM = 'https://nominatim.openstreetmap.org';
const NOMINATIM_TIMEOUT_MS = 6000;
const UA = { 'User-Agent': 'MovilApp/1.0' };
const geocodeCache = new Map<string, SearchResult[]>();

// Expand common Colombian address abbreviations so the geocoder understands them
function normalizeAddress(raw: string): string {
  let s = ' ' + raw.trim() + ' ';
  const subs: [RegExp, string][] = [
    [/\s(cra|cr|kra|kr|k|carr|car|carrea)\.?\s+(?=[\s\d#])/gi, ' Carrera '],
    [/\s(cll|cl|cle|c)\.?\s+(?=[\s\d#])/gi, ' Calle '],
    [/\s(av|avda)\.?\s+(?=[\s\d#])/gi, ' Avenida '],
    [/\s(dg|diag)\.?\s+(?=[\s\d#])/gi, ' Diagonal '],
    [/\s(tv|transv|trans)\.?\s+(?=[\s\d#])/gi, ' Transversal '],
    [/\s(no|nro|num)\.?\s+(?=[\s\d#])/gi, ' # '],
  ];
  for (const [re, rep] of subs) s = s.replace(re, rep);
  s = s.replace(/(\d+)\s+([a-z])(?=\s*(?:bis\b)?\s*#)/gi, '$1$2');
  s = s.replace(/#\s*(\d+)\s+([a-z])\s*(?:[-–]\s*)?(\d+)/gi, '# $1$2-$3');
  s = s.replace(/(Carrera|Calle|Avenida|Diagonal|Transversal)\s+(\d+[a-zA-Z]{0,2})\s+(\d+)\s+(\d+)/gi, '$1 $2 # $3-$4');
  s = s.replace(/#\s*(\d+[a-zA-Z]?)\s*[-–]?\s*(\d+)/g, '# $1-$2');
  s = s.replace(/#\s*(\d+[a-zA-Z]?)\s+(\d+)/g, '# $1-$2');
  return s.replace(/\s+/g, ' ').trim();
}

// Parse "Carrera 44 # 11A-09" → main street + implied cross street (Calle 11A)
// Handle both the standard form and the common shorthand that omits the dash: "#11A09".
function parseColombianAddress(normalized: string): { main: string; cross: string; plate: string } | null {
  const patterns = [
    /(Carrera|Calle|Avenida|Diagonal|Transversal)\s+(\d+[a-zA-Z]{0,2})\s*(bis)?\s*#\s*(\d+[a-zA-Z]{0,2})\s*-\s*(\d+)/i,
    /(Carrera|Calle|Avenida|Diagonal|Transversal)\s+(\d+[a-zA-Z]{0,2})\s*(bis)?\s*#\s*(\d+[a-zA-Z]{0,2})(\d+)/i,
  ];

  for (const pattern of patterns) {
    const m = normalized.match(pattern);
    if (!m) continue;
    const [, type, num, bis, crossNum, house] = m;
    const t = type.toLowerCase();
    // In Colombian nomenclature, Carreras cross Calles and vice versa.
    const crossType = (t === 'carrera' || t === 'transversal') ? 'Calle' : 'Carrera';
    const mainName = bis ? `${type} ${num} Bis` : `${type} ${num}`;
    return {
      main: mainName,
      cross: `${crossType} ${crossNum}`,
      plate: `${mainName} # ${crossNum}-${house}`,
    };
  }

  return null;
}

async function nominatimSearch(params: string, limit = 6, signal?: AbortSignal): Promise<any[]> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();

  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  const timer = setTimeout(() => controller.abort(), NOMINATIM_TIMEOUT_MS);

  try {
    const res = await fetch(
      `${NOMINATIM}/search?format=json&limit=${limit}&countrycodes=co&accept-language=es&${params}`,
      { headers: UA, signal: controller.signal },
    );
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
    clearTimeout(timer);
  }
}

function normalizeCityName(city: string | null): string | null {
  if (!city) return null;
  const cleaned = city
    .replace(/^(perímetro\s+urbano|perimetro\s+urbano|urbano\s+|area\s+urbana\s+)/gi, '')
    .replace(/^\s*[-,\s]+|[-,\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned || null;
}

function normalizeNeighborhoodName(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^(barrio|vereda|urbanización|urbanizacion|sector|asentamiento|corregimiento)\s+/i, '')
    .replace(/^(perímetro\s+urbano|perimetro\s+urbano|urbano\s+)/i, '')
    .replace(/^\s*[-,\s]+|[-,\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned || null;
}

function pickNeighborhoodFromDisplayName(displayName: string | null): string | null {
  const parts = (displayName ?? '').split(',').map(part => part.trim()).filter(Boolean);
  const generic = /^(colombia|departamento|municipio|localidad|ciudad|comuna|upz|rap|caldas|antioquia|bogotá|bogota|manizales|medellín|medellin|cundinamarca|perímetro urbano|perimetro urbano|zona)$/i;

  for (const part of parts) {
    const cleaned = normalizeNeighborhoodName(part);
    if (!cleaned || generic.test(cleaned)) continue;
    if (/^(calle|carrera|avenida|av|kra|cra|cll|tv|transversal|diagonal|#)/i.test(cleaned)) continue;
    if (/\d/.test(cleaned)) continue;
    return cleaned;
  }

  return null;
}

function formatExactPlateAddress(raw: string, city: string | null, displayName?: string | null): string {
  const safeNeighborhood = pickNeighborhoodFromDisplayName(displayName ?? null);
  const normalized = normalizeAddress(raw);
  const preserveHyphen =
    /#\s*\d+[a-zA-Z]?\s*[-–]\s*\d+/i.test(raw) ||
    /#\s*\d+\s+\d+/i.test(raw) ||
    /\b\d+\s+\d+\s+\d+\b/.test(raw) ||
    /\b\d+\s+\d+\s*-\s*\d+\b/.test(raw);
  const formatted = normalized
    .replace(/\s*#\s*/g, ' #')
    .replace(/#\s*(\d+)([a-zA-Z]?)(?:[-–])?(\d+)/gi, (_, first: string, letter: string, last: string) => {
      const suffix = (letter || '').toLowerCase();
      return preserveHyphen ? `#${first}${suffix}-${last}` : `#${first}${suffix}${last}`;
    })
    .replace(/(\d+)([a-zA-Z])(?=\s|$|#)/g, (_, num: string, letter: string) => `${num}${letter.toLowerCase()}`)
    .replace(/\s+/g, ' ')
    .trim();

  const exact = safeNeighborhood ? `${formatted}, ${safeNeighborhood}` : formatted;
  return exact.replace(/\s+,/g, ',').trim();
}

function formatAddressWithNeighborhood(displayName: string, fallback?: string): string {
  const parts = (displayName ?? '')
    .split(',')
    .map(part => part.trim())
    .filter(Boolean);

  if (parts.length === 0) return fallback ?? '';

  const neighborhood = pickNeighborhoodFromDisplayName(displayName) || parts.find((part) => /^(barrio|vereda|urbanización|urbanizacion|sector|asentamiento|corregimiento)\b/i.test(part));
  const meaningful = parts.filter((part) => !/^(comuna|localidad|municipio|distrito|departamento|upz|rap|colombia|perímetro urbano|perimetro urbano|ciudad|bogotá|bogota|medellín|medellin)$/i.test(part));

  const base = meaningful.slice(0, 4).join(', ').trim();
  if (neighborhood && !base.toLowerCase().includes(neighborhood.toLowerCase())) {
    return `${base}, ${normalizeNeighborhoodName(neighborhood) || neighborhood}`.trim();
  }

  return base || fallback || parts.slice(0, 4).join(', ');
}

function toResult(r: any): SearchResult {
  const displayName = (r.display_name as string) ?? '';
  return {
    lat: parseFloat(r.lat),
    lng: parseFloat(r.lon),
    address: formatAddressWithNeighborhood(displayName, displayName.split(',').slice(0, 4).join(',').trim()),
  };
}

// Does the query already mention a city/municipality name (rough check: any word of the
// detected city appears), or contain a comma-separated locality?
function queryMentionsCity(query: string, city: string | null): boolean {
  if (/,/.test(query)) return true;
  if (!city) return false;
  return query.toLowerCase().includes(city.toLowerCase());
}

// Search addresses anywhere in Colombia. Automatically scopes to the user's GPS-detected
// city when the query doesn't mention one, and resolves Colombian plates
// ("Carrera 44 # 11A-09") to the street intersection so the pin lands in the right barrio.
async function searchAddress(
  query: string,
  near: { lat: number; lng: number } | null,
  city: string | null,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  if (signal?.aborted) return [];

  const normalized = normalizeAddress(query);
  const cacheKey = `${normalized}|${near ? `${near.lat.toFixed(4)}:${near.lng.toFixed(4)}` : 'global'}|${city ?? ''}`;
  const cached = geocodeCache.get(cacheKey);
  if (cached) return cached;

  if (normalized.length < 3) {
    geocodeCache.set(cacheKey, []);
    return [];
  }

  const parsed = parseColombianAddress(normalized);
  const useCity = !queryMentionsCity(normalized, city) ? city : null;
  const fullQuery = useCity ? `${normalized}, ${useCity}` : normalized;
  const exactDisplay = parsed ? formatExactPlateAddress(normalized, useCity || city || null, null) : null;

  let viewbox = '';
  if (near) {
    // Keep autocomplete candidates close to the detected city instead of
    // allowing a similarly named street elsewhere in the country.
    const d = 0.15;
    viewbox = `&viewbox=${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`;
  }

  let direct = await nominatimSearch(`q=${encodeURIComponent(fullQuery)}${viewbox}`, 5, signal);
  if (signal?.aborted) return [];

  if (direct.length === 0 && viewbox) {
    direct = await nominatimSearch(`q=${encodeURIComponent(normalized)}${viewbox}&bounded=1`, 5, signal);
    if (signal?.aborted) return [];
  }

  if (direct.length === 0 && useCity) {
    direct = await nominatimSearch(`q=${encodeURIComponent(normalized)}${viewbox}`, 5, signal);
    if (signal?.aborted) return [];
  }

  // Nominatim may reject a narrow viewbox for Colombian plate formats. Retry
  // globally before reporting no matches.
  if (direct.length === 0 && viewbox) {
    direct = await nominatimSearch(
      `q=${encodeURIComponent(fullQuery)}`,
      8,
      signal,
    );
    if (signal?.aborted) return [];
  }

  if (direct.length > 0) {
    const exact = direct.filter((r: any) =>
      r.type === 'house' ||
      r.class === 'building' ||
      r.addresstype === 'house' ||
      Boolean(r.address?.house_number && r.address?.road),
    );
    const isExactPlateQuery = /#\s*\d+[a-zA-Z]?(?:\s*-\s*\d+)?/i.test(normalized);
    const results = (isExactPlateQuery && exact.length > 0 ? exact : direct).map(toResult);
    if (near) results.sort((a, b) => haversine(near.lat, near.lng, a.lat, a.lng) - haversine(near.lat, near.lng, b.lat, b.lng));
    if (parsed && isExactPlateQuery && exactDisplay) {
      // Never replace a house/building result with a street intersection.
      // The intersection can be hundreds of metres away from the actual
      // address and was the source of incorrect barrio/pin combinations.
      results.forEach((result) => {
        result.address = formatExactPlateAddress(normalized, useCity || city || null, result.address);
      });
    }
    geocodeCache.set(cacheKey, results);
    return results;
  }

  const isStreetLikeQuery = /\b(calle|carrera|av|avda|avenida|transversal|diagonal|kr|cra|cll|tv)\b|\d/.test(normalized.toLowerCase());
  const isExactPlateQuery = /#\s*\d+[a-zA-Z]?(?:\s*-\s*\d+)?/i.test(normalized);
  if (parsed && isStreetLikeQuery && normalized.length >= 6) {
    const typedCity = /,/.test(query) ? query.split(',').pop()!.trim() : null;
    const cityParam = typedCity || city || '';

    if (cityParam) {
      const streetQuery = `street=${encodeURIComponent(parsed.main)}&city=${encodeURIComponent(cityParam)}`;
      const streetResults = await nominatimSearch(streetQuery, 6, signal);
      if (signal?.aborted) return [];
      if (streetResults.length > 0) {
        const results = streetResults.map(toResult).slice(0, 4);
        if (parsed) {
          results.forEach((result) => {
            const displayName = result.address || '';
            result.address = formatAddressWithNeighborhood(displayName, normalized);
          });
        }
        geocodeCache.set(cacheKey, results);
        return results;
      }
    }
  }

  geocodeCache.set(cacheKey, []);
  return [];
}

// Reverse geocode the GPS point to the closest available street address and city.
async function reverseGeocodeFull(lat: number, lng: number): Promise<{ address: string; city: string | null }> {
  let nativeAddress: { address: string; city: string | null } | null = null;
  try {
    const [result] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
    if (result) {
      const city = normalizeCityName(result.city ?? result.subregion ?? result.region ?? null);
      const road = result.street ?? null;
      const streetNumber = result.streetNumber ?? null;
      const nearby = [result.name, result.district, result.subregion, result.city]
        .filter(Boolean)
        .join(', ');
      if (road && streetNumber) {
        return {
          address: formatExactPlateAddress(`${road} # ${streetNumber.replace(/^#\s*/, '')}`, city, nearby),
          city,
        };
      }
      if (road) {
        nativeAddress = {
          address: formatAddressWithNeighborhood(nearby, [road, city].filter(Boolean).join(', ')),
          city,
        };
      }
    }
  } catch (error) {
    console.warn('Native reverse geocoding is unavailable:', error);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NOMINATIM_TIMEOUT_MS);
  try {
    const res = await fetch(
      `${NOMINATIM}/reverse?lat=${lat}&lon=${lng}&format=json&addressdetails=1&zoom=18&accept-language=es`,
      { headers: UA, signal: controller.signal },
    );
    if (!res.ok) throw new Error(`Reverse geocoding failed (${res.status})`);
    const data = await res.json();
    const a = data.address ?? {};
    const displayName = (data.display_name as string) ?? '';
    const city = normalizeCityName(
      a.city ?? a.town ?? a.municipality ?? a.village ?? null,
    );
    const road = a.road ?? a.pedestrian ?? a.residential ?? a.footway ?? null;
    const houseNumber = a.house_number as string | undefined;

    if (!displayName && !road) throw new Error('No address found for the current location');
    const address = road && houseNumber
      ? formatExactPlateAddress(`${road} # ${houseNumber}`, city, displayName)
      : formatAddressWithNeighborhood(displayName, [road, city].filter(Boolean).join(', '));
    if (road && houseNumber) return { address, city };
    return nativeAddress ?? { address, city };
  } catch (error) {
    if (nativeAddress) return nativeAddress;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function numberToWords(value: number): string {
  const ones = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'];
  const teens = ['diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve'];
  const tens = ['', '', 'veinte', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];

  if (value < 10) return ones[value];
  if (value < 20) return teens[value - 10];
  if (value < 100) {
    const ten = Math.floor(value / 10);
    const rest = value % 10;
    const head = tens[ten];
    return rest === 0 ? head : `${head} y ${ones[rest]}`;
  }
  if (value < 1000) {
    const hundreds = Math.floor(value / 100);
    const rest = value % 100;
    const prefix = hundreds === 1 ? 'cien' : `${ones[hundreds]}cientos`;
    return rest === 0 ? prefix : `${prefix} ${numberToWords(rest)}`;
  }
  return String(value);
}

function toSpeechAddress(address: string): string {
  const raw = (address || 'Ubicación de origen').replace(/\s+/g, ' ').trim();
  if (!raw || raw.toLowerCase() === 'ubicación de origen') return 'ubicación cercana';

  let text = raw
    .replace(/\b(cra|carrea|carrera)\b/gi, 'carrera')
    .replace(/\b(av|avenida)\b/gi, 'avenida')
    .replace(/\b(cll|calle)\b/gi, 'calle')
    .replace(/\b(tv|transversal)\b/gi, 'transversal')
    .replace(/\b(dg|diagonal)\b/gi, 'diagonal')
    .replace(/\s*#\s*/gi, ' número ')
    .replace(/\s+/g, ' ')
    .trim();

  text = text.replace(/(\d+)([a-zA-Z])(?=\s|$|,)/g, (_, num: string, letter: string) => {
    const parsed = Number(num);
    return `${numberToWords(parsed)} ${letter.toUpperCase()}`;
  });

  text = text.replace(/número\s+(\d+)([a-zA-Z])\s*(\d+)/gi, (_, n1: string, letter: string, n2: string) => {
    const first = numberToWords(Number(n1));
    const second = numberToWords(Number(n2));
    return `número ${first} ${letter.toUpperCase()} ${second}`;
  });

  text = text.replace(/número\s+(\d+)/gi, (_, num: string) => `número ${numberToWords(Number(num))}`);
  text = text.replace(/\b(\d+)\b/g, (_, num: string) => numberToWords(Number(num)));
  text = text.replace(/\s*,\s*/g, ', ');

  return text.replace(/\s+/g, ' ').trim();
}

// ─── Passenger Home ───────────────────────────────────────────────────────
function PassengerHome() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { socket, joinTrip, leaveTrip } = useSocket();
  const mapRef = useRef<React.ElementRef<typeof MapView>>(null);
  const geocodeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pulseAnim = useRef(new Animated.Value(1)).current;

  const [step, setStep] = useState<Step>('idle');
  const [region, setRegion] = useState<Region>(BOGOTA);
  const [origin, setOrigin] = useState<Pin | null>(null);
  const [dest, setDest] = useState<Pin | null>(null);
  const [stops, setStops] = useState<Pin[]>([]);
  const [estimatedPrice, setEstimatedPrice] = useState(0);
  const [passengerOffer, setPassengerOffer] = useState('');
  const [distanceKm, setDistanceKm] = useState(0);
  const [activeTripId, setActiveTripId] = useState<number | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentKey>('cash');
  const [transferMethod, setTransferMethod] = useState<TransferKey>('nequi');

  const effectivePaymentMethod = paymentMethod === 'transfer' ? transferMethod : paymentMethod;

  // Address search state
  const [userLoc, setUserLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [userCity, setUserCity] = useState<string | null>(null);
  const [locationUnavailable, setLocationUnavailable] = useState(false);
  const [routeCoords, setRouteCoords] = useState<RoutePoint[]>([]);
  const [routeDurationSeconds, setRouteDurationSeconds] = useState<number | null>(null);
  const [routeDistanceMeters, setRouteDistanceMeters] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [pending, setPending] = useState<Pin | null>(null); // candidate awaiting confirmation
  const [choosingCurrentOrigin, setChoosingCurrentOrigin] = useState(false);
  const [isResolvingCurrentOrigin, setIsResolvingCurrentOrigin] = useState(false);
  const [currentOriginError, setCurrentOriginError] = useState<string | null>(null);
  const searchReqId = useRef(0);
  const searchControllerRef = useRef<AbortController | null>(null);
  const selectSessionId = useRef(0);

  const createTrip = useCreateTrip();

  // Pulsing animation for searching state
  useEffect(() => {
    if (step !== 'searching') return;
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.15, duration: 800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
      ]),
    );
    pulse.start();
    return () => pulse.stop();
  }, [step]);

  // Get initial location
  useEffect(() => {
    let active = true;
    (async () => {
      let latitude: number;
      let longitude: number;
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          if (active) setLocationUnavailable(true);
          return;
        }
        const position = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        latitude = position.coords.latitude;
        longitude = position.coords.longitude;
      } catch (error) {
        console.warn('Passenger location is unavailable:', error);
        if (active) setLocationUnavailable(true);
        return;
      }

      if (!active) return;
      const locationZoomDelta = 0.0025;
      // The map extends behind the bottom sheet, so bias its center toward the visible area.
      const initialRegion: Region = {
        latitude: latitude - locationZoomDelta * 1.6,
        longitude,
        latitudeDelta: locationZoomDelta,
        longitudeDelta: locationZoomDelta,
      };
      setLocationUnavailable(false);
      setUserLoc({ lat: latitude, lng: longitude });
      setRegion(initialRegion);
      mapRef.current?.animateToRegion(initialRegion, 600);

      try {
        const { city } = await reverseGeocodeFull(latitude, longitude);
        if (active && city) setUserCity(city);
      } catch (error) {
        console.warn('Could not detect passenger city from location:', error);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Debounced address search while typing (guarded against stale responses)
  useEffect(() => {
    if (step !== 'selectOrigin' && step !== 'selectDest' && step !== 'selectStop') return;
    if (pending) return; // a candidate was chosen; don't re-search until the user edits the text
    const trimmed = query.trim();
    if (trimmed.length < 2) { setResults([]); setIsSearching(false); return; }

    const reqId = ++searchReqId.current;
    const controller = new AbortController();
    if (searchControllerRef.current) searchControllerRef.current.abort();
    searchControllerRef.current = controller;
    if (geocodeTimer.current) clearTimeout(geocodeTimer.current);

    geocodeTimer.current = setTimeout(async () => {
      setIsSearching(true);
      const found = await searchAddress(trimmed, userLoc, userCity, controller.signal);
      if (controller.signal.aborted || reqId !== searchReqId.current) return;
      setResults(found);
      setIsSearching(false);
    }, 100);

    return () => {
      searchReqId.current++;
      if (searchControllerRef.current) searchControllerRef.current.abort();
      if (geocodeTimer.current) clearTimeout(geocodeTimer.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, step, pending, userLoc, userCity]);

  const pickResult = (r: SearchResult) => {
    Keyboard.dismiss();
    setPending({ lat: r.lat, lng: r.lng, address: r.address });
    setResults([]);
    setQuery(r.address);
    const reg = regionWithMarkerAboveCenter(r.lat, r.lng, SELECTION_MAP_DELTA);
    setRegion(reg);
    mapRef.current?.animateToRegion(reg, 500);
  };

  const handleRegionChange = useCallback((r: Region) => {
    setRegion(r);
  }, []);

  useEffect(() => {
    if (
      step !== 'confirm' ||
      !origin ||
      ((!dest || (origin.lat === dest.lat && origin.lng === dest.lng)) && stops.length === 0)
    ) {
      setRouteCoords([]);
      setRouteDurationSeconds(null);
      setRouteDistanceMeters(null);
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    setRouteCoords([]);
    const sameOriginDest = !dest || (origin.lat === dest.lat && origin.lng === dest.lng);
    const waypoints = [
      { lat: origin.lat, lng: origin.lng },
      ...stops.map(({ lat, lng }) => ({ lat, lng })),
      ...(!sameOriginDest && dest ? [{ lat: dest.lat, lng: dest.lng }] : []),
    ];
    fetchDrivingRouteDetails(waypoints, controller.signal)
      .then((route) => {
        setRouteCoords(route.coordinates);
        setRouteDurationSeconds(route.durationSeconds);
        setRouteDistanceMeters(route.distanceMeters);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Could not load route preview:', error);
          setRouteCoords([]);
          setRouteDurationSeconds(null);
          setRouteDistanceMeters(null);
        }
      })
      .finally(() => clearTimeout(timeout));

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [step, origin, dest, stops]);

  // Estimate fare across each leg so stops affect both distance and the recommended minimum.
  useEffect(() => {
    if (!origin) return;
    const hasDestination = !!dest && (origin.lat !== dest.lat || origin.lng !== dest.lng);
    const waypoints = [
      origin,
      ...stops,
      ...(hasDestination ? [dest] : []),
    ];
    const km = waypoints.slice(1).reduce((total, point, index) => {
      const previous = waypoints[index];
      return total + haversine(previous.lat, previous.lng, point.lat, point.lng);
    }, 0);
    setDistanceKm(km);
    const stopSurcharge = stops.length <= 1 ? 0 : stops.length * 2000;
    setEstimatedPrice(hasDestination
      ? Math.max(5500, Math.ceil((4500 + km * 1800) * 0.8 / 1000) * 1000) + stopSurcharge
      : 0);
    setPassengerOffer('');
  }, [origin, dest, stops]);

  // Listen for trip events while searching
  useEffect(() => {
    if (step !== 'searching' || !activeTripId || !socket) return;

    const onStatusUpdated = (data: any) => {
      if (data.id !== activeTripId) return;
      if (data.status === 'accepted') {
        leaveTrip(activeTripId);
        setActiveTripId(null);
        setStep('idle');
        router.push(`/trip/${data.id}`);
      } else if (data.status === 'cancelled') {
        leaveTrip(activeTripId);
        setActiveTripId(null);
        setStep('no_drivers');
      }
    };

    socket.on('trip_status_updated', onStatusUpdated);
    return () => {
      socket.off('trip_status_updated', onStatusUpdated);
    };
  }, [step, activeTripId, socket]);

  const startSelectOrigin = async () => {
    const sessionId = ++selectSessionId.current;
    setQuery('');
    setResults([]);
    setPending(null);
    setChoosingCurrentOrigin(true);
    setIsResolvingCurrentOrigin(true);
    setCurrentOriginError(null);
    setStep('selectOrigin');
    if (userLoc) {
      const locationRegion = regionWithMarkerAboveCenter(userLoc.lat, userLoc.lng, SELECTION_MAP_DELTA);
      setRegion(locationRegion);
      mapRef.current?.animateToRegion(locationRegion, 500);
    }

    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') throw new Error('Location permission was not granted');
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      if (sessionId !== selectSessionId.current) return;

      const { latitude, longitude } = position.coords;
      setUserLoc({ lat: latitude, lng: longitude });
      const locationRegion = regionWithMarkerAboveCenter(latitude, longitude, SELECTION_MAP_DELTA);
      setRegion(locationRegion);
      mapRef.current?.animateToRegion(locationRegion, 500);

      const { address } = await reverseGeocodeFull(latitude, longitude);
      if (sessionId !== selectSessionId.current) return;
      setPending({ lat: latitude, lng: longitude, address });
      setIsResolvingCurrentOrigin(false);
    } catch (error) {
      if (sessionId !== selectSessionId.current) return;
      console.warn('Could not resolve the current pickup location:', error);
      setCurrentOriginError('No pudimos detectar la dirección de tu ubicación actual. Puedes seleccionar otro punto o cancelar.');
      setIsResolvingCurrentOrigin(false);
    }
  };

  const confirmOrigin = () => {
    if (!pending) return;
    const originRegion = regionWithMarkerAboveCenter(pending.lat, pending.lng, SELECTION_MAP_DELTA);
    setOrigin(pending);
    setStops([]);
    setRegion(originRegion);
    mapRef.current?.animateToRegion(originRegion, 500);
    setPending(null);
    setQuery('');
    setResults([]);
    setChoosingCurrentOrigin(false);
    setCurrentOriginError(null);
    setStep('selectDest');
  };

  const confirmDest = () => {
    if (!pending) return;
    if (origin) {
      const fittedRegion = regionWithMarkerAboveCenter(
        (origin.lat + pending.lat) / 2,
        (origin.lng + pending.lng) / 2,
        Math.max(Math.abs(origin.lat - pending.lat) * 4, 0.08),
        Math.max(Math.abs(origin.lng - pending.lng) * 4, 0.08),
        0.78,
      );
      setRegion(fittedRegion);
      mapRef.current?.animateToRegion(fittedRegion, 500);
    }
    setDest(pending);
    setPending(null);
    setQuery('');
    setResults([]);
    setStep('confirm');
  };

  const startSelectStop = () => {
    if (stops.length >= 5) return;
    setQuery('');
    setResults([]);
    setPending(null);
    setStep('selectStop');
  };

  const confirmStop = () => {
    if (!pending || stops.length >= 5) return;
    const updatedStops = [...stops, pending];
    if (origin) {
      const routePoints = [origin, ...updatedStops, ...(hasFixedDestination && dest ? [dest] : [])];
      const latitudes = routePoints.map(point => point.lat);
      const longitudes = routePoints.map(point => point.lng);
      const latitudeDelta = Math.max((Math.max(...latitudes) - Math.min(...latitudes)) * 3, 0.15);
      const longitudeDelta = Math.max((Math.max(...longitudes) - Math.min(...longitudes)) * 3, 0.15);
      const routeRegion = regionWithMarkerAboveCenter(
        (Math.min(...latitudes) + Math.max(...latitudes)) / 2,
        (Math.min(...longitudes) + Math.max(...longitudes)) / 2,
        latitudeDelta,
        longitudeDelta,
        0.92,
      );
      setRegion(routeRegion);
      mapRef.current?.animateToRegion(routeRegion, 500);
    }
    setStops(updatedStops);
    setPending(null);
    setQuery('');
    setResults([]);
    setStep('confirm');
  };

  const skipDestination = () => {
    if (!origin) return;
    // Preserve a valid destination object so the UI can detect that the destination is intentionally omitted
    // and drivers see "Destino sin especificar" instead of a null/invalid destination.
    setDest({
      lat: origin.lat,
      lng: origin.lng,
      address: origin.address?.trim() || 'Ubicación de origen',
    });
    setPending(null);
    setQuery('');
    setResults([]);
    setStep('confirm');
  };

  const requestTaxi = async () => {
    if (!origin) return;
    setStep('searching');

    const tripPayload: TripInput = {
      originLat: origin.lat,
      originLng: origin.lng,
      originAddress: origin.address?.trim() || 'Ubicación de origen',
      vehicleType: 'taxi',
      paymentMethod: effectivePaymentMethod,
      stops: stops.map(({ lat, lng, address }) => ({ lat, lng, address })),
    };

    try {
      const normalizedOriginAddress = origin.address?.trim() || 'Ubicación de origen';
      const normalizedDestinationAddress = typeof dest?.address === 'string' ? dest.address.trim() : '';
      const sameAsOrigin = !!dest && Number.isFinite(dest.lat) && Number.isFinite(dest.lng)
        && Number(dest.lat) === Number(origin.lat)
        && Number(dest.lng) === Number(origin.lng);
      const hasDestination = !!dest && Number.isFinite(dest.lat) && Number.isFinite(dest.lng)
        && normalizedDestinationAddress.length > 0
        && !sameAsOrigin;
      const fallbackDestinationAddress = normalizedDestinationAddress || normalizedOriginAddress || 'Ubicación de origen';

      tripPayload.originAddress = normalizedOriginAddress;

      if (hasDestination) {
        tripPayload.destinationLat = Number(dest!.lat);
        tripPayload.destinationLng = Number(dest!.lng);
        tripPayload.destinationAddress = normalizedDestinationAddress;
        tripPayload.passengerOffer = passengerOffer.trim() ? Number(passengerOffer) : undefined;
        tripPayload.destinationPending = false;
      } else {
        // When the destination is intentionally omitted or equal to the origin,
        // we keep the same origin values in destination to avoid nulls and let the UI show "Destino sin especificar".
        tripPayload.destinationLat = Number(origin.lat);
        tripPayload.destinationLng = Number(origin.lng);
        tripPayload.destinationAddress = fallbackDestinationAddress;
        tripPayload.destinationPending = true;
      }

      const trip = await createTrip.mutateAsync({ data: tripPayload });
      setActiveTripId(trip.id);
      joinTrip(trip.id);
    } catch (err: any) {
      console.error('createTrip error:', err);
      setStep('confirm');
      const fallbackMsg = err?.data?.error ?? err?.message ?? (typeof err === 'string' ? err : 'No se pudo solicitar el taxi.');
      Alert.alert('Error', fallbackMsg);
    }
  };

  const cancelSearch = async () => {
    if (activeTripId) {
      try {
        const token = await AsyncStorage.getItem('auth_token');
        const base = getApiUrl();
        await fetch(`${base}/trips/${activeTripId}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: token ? 'Bearer ' + token : '', },
          body: JSON.stringify({ status: 'cancelled' }),
        });
        leaveTrip(activeTripId);
      } catch { /* ignore */ }
    }
    setActiveTripId(null);
    setStep('idle');
  };

  const resetSelection = () => {
    selectSessionId.current++; // discard any in-flight GPS/geocode result
    setOrigin(null);
    setDest(null);
    setStops([]);
    setPending(null);
    setQuery('');
    setResults([]);
    setChoosingCurrentOrigin(false);
    setIsResolvingCurrentOrigin(false);
    setCurrentOriginError(null);
    setStep('idle');
  };

  const isSelectingMode = step === 'selectOrigin' || step === 'selectDest' || step === 'selectStop';
  const pinColor = step === 'selectOrigin' ? colors.light.primary : colors.light.destructive;
  const hasFixedDestination = Boolean(
    origin && dest && (origin.lat !== dest.lat || origin.lng !== dest.lng),
  );

  return (
    <View style={styles.root}>
      {/* Map */}
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        region={region}
        onRegionChangeComplete={handleRegionChange}
        showsUserLocation
        showsMyLocationButton={false}
        scrollEnabled={false}
        zoomEnabled
        pitchEnabled={false}
        rotateEnabled={false}
      >
        {step === 'confirm' && origin && routeCoords.length > 1 && (
          <Polyline
            coordinates={routeCoords}
            strokeColor={colors.light.primary}
            strokeWidth={4}
          />
        )}
        {step === 'confirm' && origin && routeCoords.length < 2 &&
            (stops.length > 0 || hasFixedDestination) && (
            <Polyline
              coordinates={[
                { latitude: origin.lat, longitude: origin.lng },
                ...stops.map(stop => ({ latitude: stop.lat, longitude: stop.lng })),
                  ...(hasFixedDestination && dest
                  ? [{ latitude: dest.lat, longitude: dest.lng }]
                  : []),
              ]}
              strokeColor={colors.light.mutedForeground}
              strokeWidth={2}
              lineDashPattern={[8, 5]}
            />
          )}
        {userLoc && (
          <Marker coordinate={{ latitude: userLoc.lat, longitude: userLoc.lng }} title="Tu ubicación">
            <View style={styles.userLocationMarker}>
              <View style={styles.userLocationCenter} />
            </View>
          </Marker>
        )}
        {origin && step !== 'selectOrigin' && (
          <Marker coordinate={{ latitude: origin.lat, longitude: origin.lng }} title="Origen">
            <View style={styles.originMarker}><View style={styles.markerCenter} /></View>
          </Marker>
        )}
        {dest && step === 'confirm' && hasFixedDestination && (
          <Marker coordinate={{ latitude: dest.lat, longitude: dest.lng }} title="Destino">
            <View style={styles.destinationMarker}><View style={styles.markerCenter} /></View>
          </Marker>
        )}
        {step === 'confirm' && stops.map((stop, index) => (
          <Marker
            key={`stop-${index}`}
            coordinate={{ latitude: stop.lat, longitude: stop.lng }}
            title={`Parada ${index + 1}: ${stop.address}`}
          >
            <View style={styles.stopMarker}>
              <Text style={styles.stopMarkerText}>{index + 1}</Text>
            </View>
          </Marker>
        ))}
        {pending && isSelectingMode && (
          <Marker coordinate={{ latitude: pending.lat, longitude: pending.lng }} title={step === 'selectOrigin' ? 'Punto de partida' : step === 'selectStop' ? 'Parada' : 'Destino'}>
            <View style={[styles.originMarker, { backgroundColor: pinColor }]}>
              <View style={styles.markerCenter} />
            </View>
          </Marker>
        )}
      </MapView>

      {/* Top label (selection modes) */}
      {isSelectingMode && (
        <View style={[styles.topLabel, { top: insets.top + (Platform.OS === 'web' ? 67 : 16) }]}>
          <Text style={styles.topLabelText}>
            {step === 'selectOrigin'
              ? choosingCurrentOrigin
                ? '📍 ¿Pedir taxi desde tu ubicación actual?'
                : '📍 Elige otro punto de partida'
              : step === 'selectStop'
                ? `📍 Elige la parada ${stops.length + 1} de máximo 5`
                : '🎯 Escribe la dirección de tu destino'}
          </Text>
        </View>
      )}

      {/* Searching overlay */}
      {step === 'searching' && (
        <View style={styles.searchingOverlay}>
          <Animated.View style={[styles.searchingCircle, { transform: [{ scale: pulseAnim }] }]}>
            <Feather name="navigation" size={40} color={colors.light.primaryForeground} />
          </Animated.View>
          <Text style={styles.searchingTitle}>Buscando el taxi más cercano...</Text>
          <Text style={styles.searchingSubtitle}>Notificando conductores a menos de 1 km</Text>
          <TouchableOpacity style={styles.cancelSearchBtn} onPress={cancelSearch}>
            <Text style={styles.cancelSearchText}>Cancelar búsqueda</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* No drivers overlay */}
      {step === 'no_drivers' && (
        <View style={styles.searchingOverlay}>
          <View style={styles.noDriversCircle}>
            <Feather name="alert-circle" size={44} color={colors.light.destructive} />
          </View>
          <Text style={styles.noDriversTitle}>No hay conductores disponibles</Text>
          <Text style={styles.noDriversSubtitle}>
            No encontramos ningún taxi cerca en este momento.{'\n'}Intenta de nuevo en unos minutos.
          </Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => { setStep('confirm'); }}
            activeOpacity={0.85}
          >
            <Feather name="refresh-cw" size={16} color={colors.light.primaryForeground} />
            <Text style={styles.retryBtnText}>Volver a intentar</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.cancelSearchBtn} onPress={() => setStep('idle')}>
            <Text style={styles.cancelSearchText}>Cancelar</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Bottom sheet — idle */}
      {step === 'idle' && (
        <View style={[styles.sheet, { paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 100) }]}>
          <Text style={styles.sheetTitle}>Hola, {user?.name?.split(' ')[0]}</Text>
          {locationUnavailable && (
            <View style={styles.locationNotice}>
              <Feather name="map-pin" size={15} color={colors.light.primary} />
              <Text style={styles.locationNoticeText}>
                No pudimos obtener tu ubicación. Busca manualmente el punto de partida para continuar.
              </Text>
            </View>
          )}

          <View style={styles.summaryCard}>
            <View style={styles.summaryHeader}>
              <View>
                <Text style={styles.summaryLabel}>Servicio activo</Text>
                <Text style={styles.summaryTitle}>Tu viaje empieza aquí</Text>
              </View>
              <View style={styles.summaryBadge}>
                <Text style={styles.summaryBadgeText}>24/7</Text>
              </View>
            </View>

            <View style={styles.summaryRow}>
              <View style={styles.summaryItem}>
                <Feather name="clock" size={14} color={colors.light.primary} />
                <Text style={styles.summaryItemText}>Rápido</Text>
              </View>
              <View style={styles.summaryItem}>
                <Feather name="shield" size={14} color={colors.light.primary} />
                <Text style={styles.summaryItemText}>Seguro</Text>
              </View>
              <View style={styles.summaryItem}>
                <Feather name="credit-card" size={14} color={colors.light.primary} />
                <Text style={styles.summaryItemText}>Paga fácil</Text>
              </View>
            </View>
          </View>

          <TouchableOpacity style={styles.primaryBtn} onPress={startSelectOrigin} activeOpacity={0.85}>
            <Feather name="navigation" size={18} color={colors.light.primaryForeground} />
            <Text style={styles.primaryBtnText}>Pedir taxi</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Bottom sheet — address search (origin / destination) */}
      {isSelectingMode && (
        <KeyboardAwareScrollViewCompat
          maxExtraScroll={220}
          keyboardVerticalOffset={insets.top + (Platform.OS === 'web' ? 67 : 60)}
          style={styles.sheetKeyboardWrap}
          contentContainerStyle={[{ flexGrow: 1 }]} 
          pointerEvents="box-none"
        >
        <View style={[styles.sheet, styles.sheetStatic, { paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 100) }]}>
          {step !== 'selectOrigin' && (
            <View style={[styles.addressRow, { marginBottom: 6 }]}>
              <Feather name="circle" size={10} color={colors.light.primary} />
              <Text style={[styles.addressText, { color: colors.light.mutedForeground, fontSize: 13 }]} numberOfLines={1}>
                {origin?.address}
              </Text>
            </View>
          )}

          {step === 'selectOrigin' && choosingCurrentOrigin ? (
            <>
              {isResolvingCurrentOrigin && (
                <View style={styles.pendingBox}>
                  <ActivityIndicator color={colors.light.primary} />
                  <Text style={styles.pendingAddress}>Detectando tu ubicación y su dirección más cercana…</Text>
                </View>
              )}
              {currentOriginError && (
                <View style={styles.locationNotice}>
                  <Feather name="alert-circle" size={15} color={colors.light.destructive} />
                  <Text style={styles.locationNoticeText}>{currentOriginError}</Text>
                </View>
              )}
              {pending && !isResolvingCurrentOrigin && (
                <View style={styles.pendingBox}>
                  <Text style={styles.pendingLabel}>Ubicación actual · dirección aproximada</Text>
                  <Text style={styles.pendingAddress} numberOfLines={3}>{pending.address}</Text>
                  <Text style={styles.pendingHint}>Revisa el pin del mapa. Si no estás aquí, puedes elegir otro punto.</Text>
                </View>
              )}
              <TouchableOpacity
                style={[styles.primaryBtn, (!pending || isResolvingCurrentOrigin) && styles.btnDisabled]}
                onPress={confirmOrigin}
                disabled={!pending || isResolvingCurrentOrigin}
                activeOpacity={0.85}
              >
                {isResolvingCurrentOrigin
                  ? <ActivityIndicator color={colors.light.primaryForeground} />
                  : <Feather name="check" size={18} color={colors.light.primaryForeground} />}
                <Text style={styles.primaryBtnText}>Sí, es mi punto de partida</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.skipBtn}
                onPress={() => {
                  setChoosingCurrentOrigin(false);
                  setCurrentOriginError(null);
                  setPending(null);
                  setQuery('');
                  setResults([]);
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.skipBtnText}>No, seleccionar otro punto de partida</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.secondaryBtn} onPress={resetSelection}>
                <Text style={styles.secondaryBtnText}>Cancelar</Text>
              </TouchableOpacity>
            </>
          ) : (
          <>
          <View style={styles.searchRow}>
            <Feather
              name={step === 'selectOrigin' ? 'circle' : step === 'selectStop' ? 'plus-circle' : 'map-pin'}
              size={14}
              color={pinColor}
            />
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={(t) => { setQuery(t); setPending(null); }}
              placeholder={
                step === 'selectOrigin'
                  ? 'Ej: Calle 45 # 20-15, Medellín'
                  : step === 'selectStop'
                    ? '¿Dónde quieres hacer la parada?'
                    : '¿A dónde vas? Ej: Cra 7 # 32-10'
              }
              placeholderTextColor={colors.light.mutedForeground}
              autoCorrect={false}
            />
            {isSearching && <ActivityIndicator size="small" color={colors.light.primary} />}
            {!isSearching && query.length > 0 && (
              <TouchableOpacity onPress={() => { setQuery(''); setResults([]); setPending(null); }}>
                <Feather name="x" size={16} color={colors.light.mutedForeground} />
              </TouchableOpacity>
            )}
          </View>

          {/* Search results */}
          {results.length > 0 && (
            <ScrollView style={styles.resultsList} keyboardShouldPersistTaps="handled">
              {results.map((r, i) => (
                <TouchableOpacity key={i} style={styles.resultRow} onPress={() => pickResult(r)} activeOpacity={0.7}>
                  <Feather name="map-pin" size={14} color={colors.light.mutedForeground} />
                  <Text style={styles.resultText} numberOfLines={2}>{r.address}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}
          {results.length === 0 && !isSearching && !pending && query.trim().length >= 3 && (
            <Text style={styles.noResultsText}>No encontramos esa dirección. Intenta agregar la ciudad, ej: "Calle 10 # 5-20, Cali"</Text>
          )}

          {/* Confirmation */}
          {pending && (
            <View style={styles.pendingBox}>
              <Text style={styles.pendingLabel}>Verifica el pin en el mapa</Text>
              <Text style={styles.pendingAddress} numberOfLines={2}>{pending.address}</Text>
              <Text style={styles.pendingHint}>Si el punto no coincide exactamente, busca otra opción antes de continuar.</Text>
            </View>
          )}
          <TouchableOpacity
            style={[
              styles.primaryBtn,
              step !== 'selectOrigin' && { backgroundColor: colors.light.destructive },
              !pending && styles.btnDisabled,
            ]}
            onPress={step === 'selectOrigin' ? confirmOrigin : step === 'selectStop' ? confirmStop : confirmDest}
            disabled={!pending}
            activeOpacity={0.85}
          >
            <Feather name="check" size={18} color={colors.light.primaryForeground} />
            <Text style={styles.primaryBtnText}>
              {step === 'selectOrigin'
                ? 'Sí, es mi punto de partida'
                : step === 'selectStop'
                  ? `Sí, agregar parada ${stops.length + 1}`
                  : 'Sí, es mi destino'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={step === 'selectOrigin'
              ? resetSelection
              : step === 'selectStop'
                ? () => { setStep('confirm'); setPending(null); setQuery(''); setResults([]); }
                : () => { setStep('selectOrigin'); setPending(origin); setQuery(origin?.address ?? ''); setResults([]); }}
          >
            <Text style={styles.secondaryBtnText}>
              {step === 'selectOrigin' ? 'Cancelar' : step === 'selectStop' ? '← Volver a la ruta' : '← Cambiar origen'}
            </Text>
          </TouchableOpacity>

          {/* Allow skipping destination when selecting destination */}
          {step === 'selectDest' && (
            <TouchableOpacity
              style={[styles.skipBtn, { marginTop: 8 }]}
              onPress={skipDestination}
              activeOpacity={0.85}
            >
              <Text style={styles.skipBtnText}>Omitir destino (lo diré después)</Text>
            </TouchableOpacity>
          )}
          </>
          )}
        </View>
        </KeyboardAwareScrollViewCompat>
      )}

      {/* Bottom sheet — confirm */}
      {step === 'confirm' && origin && dest && (
        <KeyboardAwareScrollViewCompat
          maxExtraScroll={160}
          keyboardVerticalOffset={insets.top + (Platform.OS === 'web' ? 67 : 60)}
          style={styles.sheetKeyboardWrap}
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end' }}
          pointerEvents="box-none"
        >
        <View style={[styles.sheet, styles.sheetStatic, { paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 100) }]}>
          <View style={styles.routeSummary}>
            <View style={styles.routeRow}>
              <Feather name="circle" size={10} color={colors.light.primary} />
              <Text style={styles.routeText} numberOfLines={2}>{origin.address}</Text>
            </View>
            {stops.map((stop, index) => (
              <View key={`stop-route-${index}`}>
                <View style={styles.routeConnector} />
                <View style={styles.routeRow}>
                  <View style={styles.stopNumberBadge}>
                    <Text style={styles.stopNumberText}>{index + 1}</Text>
                  </View>
                  <Text style={styles.routeText} numberOfLines={2}>{stop.address}</Text>
                  <TouchableOpacity
                    accessibilityLabel={`Quitar parada ${index + 1}`}
                    onPress={() => setStops(current => current.filter((_, stopIndex) => stopIndex !== index))}
                    hitSlop={8}
                  >
                    <Feather name="x-circle" size={17} color={colors.light.mutedForeground} />
                  </TouchableOpacity>
                </View>
              </View>
            ))}
            <View style={styles.routeConnector} />
            <View style={styles.routeRow}>
              <Feather
                name={hasFixedDestination ? 'map-pin' : 'help-circle'}
                size={10}
                color={hasFixedDestination ? colors.light.destructive : colors.light.mutedForeground}
              />
              <Text style={styles.routeText} numberOfLines={2}>
                {hasFixedDestination ? dest.address : 'Destino por confirmar · taxímetro'}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.addStopButton}
            onPress={startSelectStop}
            disabled={stops.length >= 5}
            activeOpacity={0.75}
          >
            <Feather name="plus" size={15} color={stops.length >= 5 ? colors.light.mutedForeground : colors.light.primary} />
            <Text style={[styles.addStopText, stops.length >= 5 && { color: colors.light.mutedForeground }]}>
              {stops.length >= 5 ? 'Máximo 5 paradas' : 'Añadir parada'}
            </Text>
          </TouchableOpacity>
          {routeDurationSeconds != null && (
            <Text style={styles.routeEstimate}>
              Ruta recomendada · {routeDistanceMeters == null ? '' : `${(routeDistanceMeters / 1000).toFixed(1)} km · `}
              {routeDurationSeconds < 60 ? 'menos de 1 min' : `${Math.ceil(routeDurationSeconds / 60)} min aprox.`}
            </Text>
          )}

          {hasFixedDestination ? <View style={styles.priceRow}>
            <View>
              <Text style={styles.priceLabel}>Precio estimado</Text>
              <Text style={styles.priceNote}>
                Tarifa sugerida · puede variar{stops.length > 0 ? ` · ${stops.length} parada${stops.length === 1 ? '' : 's'}: +$${(stops.length <= 1 ? 0 : stops.length * 2000).toLocaleString('es-CO')}` : ''}
              </Text>
            </View>
            <Text style={styles.priceValue}>${estimatedPrice.toLocaleString('es-CO')}</Text>
          </View> : <Text style={styles.priceNote}>Sin destino: la tarifa se definirá cuando indiques el destino.</Text>}
          {hasFixedDestination ? <>
            <Text style={styles.distanceNote}>{distanceKm.toFixed(1)} km · Taxi</Text>
            <Text style={styles.offerHint}>
              Acepta la tarifa sugerida o aumenta tu oferta en múltiplos de $500. No puedes ofrecer menos.
            </Text>
            <TextInput
              style={styles.offerInput}
              keyboardType="numeric"
              value={passengerOffer}
              onChangeText={(text) => setPassengerOffer(text.replace(/[^\d]/g, ''))}
              placeholder={`Oferta opcional · mínimo $${estimatedPrice.toLocaleString('es-CO')}`}
              placeholderTextColor={colors.light.mutedForeground}
            />
          </> : null}

          {/* Payment method selector */}
          <View style={styles.paySection}>
            <Text style={styles.payLabel}>¿Cómo vas a pagar?</Text>
            <View style={styles.payRow}>
              {PAYMENT_OPTIONS.map(opt => (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.payChip, paymentMethod === opt.key && styles.payChipActive]}
                  onPress={() => {
                    setPaymentMethod(opt.key as PaymentKey);
                    if (opt.key === 'transfer') setTransferMethod('nequi');
                  }}
                  activeOpacity={0.75}
                >
                  <View style={styles.payChipIcon}><PaymentIcon type={opt.key === 'transfer' ? 'transfer' : 'cash'} /></View>
                  <Text style={[styles.payChipText, paymentMethod === opt.key && styles.payChipTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {paymentMethod === 'transfer' && (
              <View style={[styles.payRow, { marginTop: 8 }]}>
                {TRANSFER_OPTIONS.map(opt => (
                  <TouchableOpacity
                    key={opt.key}
                    style={[styles.payChip, transferMethod === opt.key && styles.payChipActive]}
                    onPress={() => setTransferMethod(opt.key as TransferKey)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.payChipIcon}><PaymentIcon type={opt.key as 'nequi' | 'daviplata' | 'breve'} /></View>
                    <Text style={[styles.payChipText, transferMethod === opt.key && styles.payChipTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>

          <TouchableOpacity style={styles.primaryBtn} onPress={requestTaxi} disabled={createTrip.isPending} activeOpacity={0.85}>
            {createTrip.isPending
              ? <ActivityIndicator color={colors.light.primaryForeground} />
              : <><Feather name="navigation" size={18} color={colors.light.primaryForeground} /><Text style={styles.primaryBtnText}>{hasFixedDestination ? 'Solicitar taxi' : 'Solicitar taxi sin destino'}</Text></>
            }
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => {
              // go back to destination selection so user can change destination
              setStep('selectDest');
              setPending(dest);
              setQuery(dest?.address ?? '');
            }}
          >
            <Text style={styles.secondaryBtnText}>Cambiar ruta</Text>
        </TouchableOpacity>
        </View>
        </KeyboardAwareScrollViewCompat>
      )}

      {/* Bottom sheet — confirm (origin set, destination omitted) */}
      {step === 'confirm' && origin && !dest && (
        <KeyboardAwareScrollViewCompat
          maxExtraScroll={160}
          keyboardVerticalOffset={insets.top + (Platform.OS === 'web' ? 67 : 60)}
          style={styles.sheetKeyboardWrap}
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end' }}
          pointerEvents="box-none"
        >
        <View style={[styles.sheet, styles.sheetStatic, { paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 100) }]}>
          <View style={styles.routeSummary}>
            <View style={styles.routeRow}>
              <Feather name="circle" size={10} color={colors.light.primary} />
              <Text style={styles.routeText} numberOfLines={2}>{origin.address}</Text>
            </View>
            {stops.map((stop, index) => (
              <View key={`meter-stop-${index}`}>
                <View style={styles.routeConnector} />
                <View style={styles.routeRow}>
                  <View style={styles.stopNumberBadge}><Text style={styles.stopNumberText}>{index + 1}</Text></View>
                  <Text style={styles.routeText} numberOfLines={2}>{stop.address}</Text>
                  <TouchableOpacity
                    accessibilityLabel={`Quitar parada ${index + 1}`}
                    onPress={() => setStops(current => current.filter((_, stopIndex) => stopIndex !== index))}
                    hitSlop={8}
                  >
                    <Feather name="x-circle" size={17} color={colors.light.mutedForeground} />
                  </TouchableOpacity>
                </View>
              </View>
            ))}
            <View style={styles.routeConnector} />
            <View style={styles.routeRow}>
              <Feather name="map-pin" size={10} color={colors.light.destructive} />
              <Text style={styles.routeText} numberOfLines={1}>Destino por confirmar</Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.addStopButton}
            onPress={startSelectStop}
            disabled={stops.length >= 5}
            activeOpacity={0.75}
          >
            <Feather name="plus" size={15} color={stops.length >= 5 ? colors.light.mutedForeground : colors.light.primary} />
            <Text style={[styles.addStopText, stops.length >= 5 && { color: colors.light.mutedForeground }]}>
              {stops.length >= 5 ? 'Máximo 5 paradas' : 'Añadir parada'}
            </Text>
          </TouchableOpacity>
          {routeDurationSeconds != null && (
            <Text style={styles.routeEstimate}>
              Ruta recomendada hasta las paradas · {routeDistanceMeters == null ? '' : `${(routeDistanceMeters / 1000).toFixed(1)} km · `}
              {routeDurationSeconds < 60 ? 'menos de 1 min' : `${Math.ceil(routeDurationSeconds / 60)} min aprox.`}
            </Text>
          )}

          <View style={styles.noDestinationCard}>
            <Feather name="info" size={17} color={colors.light.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.noDestinationTitle}>Viaje sin destino</Text>
              <Text style={styles.noDestinationText}>
                El conductor acordará contigo la tarifa cuando le indiques a dónde vas.
              </Text>
            </View>
          </View>

          {/* Payment method selector (still allow choosing) */}
          <View style={styles.paySection}>
            <Text style={styles.payLabel}>¿Cómo vas a pagar?</Text>
            <View style={styles.payRow}>
              {PAYMENT_OPTIONS.map(opt => (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.payChip, paymentMethod === opt.key && styles.payChipActive]}
                  onPress={() => {
                    setPaymentMethod(opt.key as PaymentKey);
                    if (opt.key === 'transfer') setTransferMethod('nequi');
                  }}
                  activeOpacity={0.75}
                >
                  <View style={styles.payChipIcon}><PaymentIcon type={opt.key === 'transfer' ? 'transfer' : 'cash'} /></View>
                  <Text style={[styles.payChipText, paymentMethod === opt.key && styles.payChipTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {paymentMethod === 'transfer' && (
              <View style={[styles.payRow, { marginTop: 8 }]}>
                {TRANSFER_OPTIONS.map(opt => (
                  <TouchableOpacity
                    key={opt.key}
                    style={[styles.payChip, transferMethod === opt.key && styles.payChipActive]}
                    onPress={() => setTransferMethod(opt.key as TransferKey)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.payChipIcon}><PaymentIcon type={opt.key as 'nequi' | 'daviplata' | 'breve'} /></View>
                    <Text style={[styles.payChipText, transferMethod === opt.key && styles.payChipTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>

          <TouchableOpacity style={styles.primaryBtn} onPress={requestTaxi} disabled={createTrip.isPending} activeOpacity={0.85}>
            {createTrip.isPending
              ? <ActivityIndicator color={colors.light.primaryForeground} />
              : <><Feather name="navigation" size={18} color={colors.light.primaryForeground} /><Text style={styles.primaryBtnText}>Solicitar taxi sin destino</Text></>
            }
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => {
              // go back to destination selection when destination was omitted
              setStep('selectDest');
              setPending(null);
              setQuery('');
            }}
          >
            <Text style={styles.secondaryBtnText}>Cambiar ruta</Text>
          </TouchableOpacity>
        </View>
        </KeyboardAwareScrollViewCompat>
      )}
    </View>
  );
}

// ─── Driver Home ──────────────────────────────────────────────────────────
function DriverHome() {
  const insets = useSafeAreaInsets();
  const { user, updateUser } = useAuth();
  const { socket } = useSocket();
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locationError, setLocationError] = useState(false);
  const [locationLoading, setLocationLoading] = useState(true);
  // Always start offline — drivers must manually connect each session
  const [isOnline, setIsOnline] = useState(false);
  const [requests, setRequests] = useState<any[]>([]);
  const [acceptingId, setAcceptingId] = useState<number | null>(null);
  const [panicPending, setPanicPending] = useState(false);

  useEffect(() => {
    const interval = setInterval(() => {
      setRequests(prev => prev.filter(req => {
        const deadline = Number(req.expiresAt ?? Date.now());
        return deadline > Date.now() + 250;
      }));
    }, 1000);
    return () => clearInterval(interval);
  }, []);
  const panicAnim = useRef(new Animated.Value(1)).current;
  const updateStatus = useUpdateDriverStatus();
  const updateLocation = useUpdateDriverLocation();
  const acceptTrip = useUpdateTripStatus();

  const announceTripRequest = useCallback((trip: any) => {
    try {
      const originAddress = (trip?.originAddress || 'Ubicación de origen')
        .replace(/\s+/g, ' ')
        .replace(/,\s*$/, '')
        .trim();
      const originLabel = toSpeechAddress(originAddress);

      const paymentMethodLabel = (() => {
        const method = (trip?.paymentMethod || 'cash').toString().toLowerCase();
        if (method === 'cash') return 'Efectivo';
        if (method === 'nequi') return 'Nequi';
        if (method === 'daviplata') return 'Daviplata';
        if (method === 'breve') return 'Breve';
        return method || 'Efectivo';
      })();

      const message = `Solicitan taxi desde la dirección ${originLabel}. Pago: ${paymentMethodLabel}`;
      Speech.stop();
      Speech.speak(message, {
        language: 'es-ES',
        rate: 1.15,
        pitch: 1.0,
      });
    } catch {
      // Ignore TTS failures in unsupported environments.
    }
  }, []);

  // On mount, force the server state to offline so previous sessions don't linger
  useEffect(() => {
    updateStatus.mutate({ data: { isOnline: false } });
    updateUser({ isOnline: false });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    (async () => {
      try {
        setLocationLoading(true);
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          setLocationError(true);
          return;
        }
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocationError(false);
        if (isOnline) {
          sub = await Location.watchPositionAsync(
            { accuracy: Location.Accuracy.High, timeInterval: 8_000, distanceInterval: 30 },
            async (p) => {
              setLocation({ lat: p.coords.latitude, lng: p.coords.longitude });
              try { await updateLocation.mutateAsync({ data: { lat: p.coords.latitude, lng: p.coords.longitude } }); } catch { }
            },
          );
        }
      } catch {
        setLocationError(true);
      } finally {
        setLocationLoading(false);
      }
    })();
    return () => { sub?.remove(); };
  }, [isOnline]);

  // Listen for trip requests
  useEffect(() => {
    if (!socket || !isOnline) return;
    const handler = (trip: any) => {
      setRequests(prev => {
        const next = [...prev];
        const index = next.findIndex(r => r.id === trip.id);
        const enriched = { ...trip, expiresAt: Date.now() + 10_000 };
        if (index >= 0) {
          next[index] = enriched;
        } else {
          next.unshift(enriched);
        }
        return next.slice(0, 4);
      });
      announceTripRequest(trip);
    };
    const onStatusUpdated = (trip: any) => {
      if (!trip || trip.status === 'pending') return;
      setRequests(prev => prev.filter(r => r.id !== trip.id));
    };
    socket.on('trip:new_request', handler);
    socket.on('trip_status_updated', onStatusUpdated);
    return () => {
      socket.off('trip:new_request', handler);
      socket.off('trip_status_updated', onStatusUpdated);
    };
  }, [socket, isOnline, announceTripRequest]);

  // Listen for forced-offline event when subscription expires mid-session
  useEffect(() => {
    if (!socket) return;
    const handler = (data: { message: string }) => {
      setIsOnline(false);
      updateUser({ isOnline: false });
      setRequests([]);
      Alert.alert(
        '⚠️ Suscripción vencida',
        data.message ?? 'Tu suscripción ha vencido. Has sido desconectado automáticamente.',
        [
          { text: 'Ver suscripción', onPress: () => router.push('/(tabs)/profile') },
          { text: 'Entendido' },
        ],
      );
    };
    socket.on('driver:subscription_expired', handler);
    return () => { socket.off('driver:subscription_expired', handler); };
  }, [socket]);

  // Listen for panic alerts from OTHER drivers
  useEffect(() => {
    if (!socket) return;
    const handler = (data: {
      driverId: number; driverName: string;
      lat: number | null; lng: number | null;
      message?: string; timestamp: string;
    }) => {
      Vibration.vibrate([0, 300, 200, 300]);
      const locStr = data.lat && data.lng
        ? `${data.lat.toFixed(5)}, ${data.lng.toFixed(5)}`
        : 'ubicación no disponible';
      Alert.alert(
        '🚨 ALERTA DE PÁNICO',
        `El conductor ${data.driverName} activó el botón de pánico.\n\nUbicación: ${locStr}${data.message ? `\n\n"${data.message}"` : ''}`,
        [{ text: 'Entendido', style: 'destructive' }],
      );
    };
    socket.on('driver:panic_alert', handler);
    return () => { socket.off('driver:panic_alert', handler); };
  }, [socket]);

  // Pulse animation for panic button
  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(panicAnim, { toValue: 1.08, duration: 900, useNativeDriver: true }),
        Animated.timing(panicAnim, { toValue: 1, duration: 900, useNativeDriver: true }),
      ]),
    );
    pulse.start();
    return () => pulse.stop();
  }, []);

  const handleAccept = async (req: any) => {
    setAcceptingId(req.id);
    try {
      await acceptTrip.mutateAsync({ id: req.id, data: { status: 'accepted' as any } });
    } catch (e: any) {
      Alert.alert('Error', e?.data?.error ?? 'No se pudo aceptar la carrera.');
      setAcceptingId(null);
      return;
    }
    setRequests(p => p.filter(r => r.id !== req.id));
    setAcceptingId(null);
    router.push(`/trip/${req.id}`);
  };

  const handleCounterOffer = (req: any) => {
    const minimum = Number(req.passengerOffer ?? req.minimumFare) + 500;
    const submitCounterOffer = async (value: string) => {
      const amount = Number(value);
      if (!Number.isFinite(amount)) return;
      try {
        const token = await AsyncStorage.getItem('auth_token');
        const response = await fetch(`${getApiUrl()}/trips/${req.id}/counteroffer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: token ? `Bearer ${token}` : '' },
          body: JSON.stringify({ amount }),
        });
        if (!response.ok) throw new Error((await response.json()).error ?? 'Contraoferta inválida');
        Alert.alert('Contraoferta enviada', 'El pasajero recibirá tu propuesta.');
      } catch (error: any) { Alert.alert('Error', error?.message ?? 'No se pudo enviar la contraoferta.'); }
    };

    if (Platform.OS === 'ios') {
      Alert.prompt(
        'Contraoferta',
        `Ingresa una tarifa mayor (mínimo $${minimum.toLocaleString('es-CO')})`,
        submitCounterOffer,
        'plain-text',
      );
      return;
    }

    Alert.alert(
      'Contraoferta',
      `Selecciona una tarifa mayor a $${(minimum - 500).toLocaleString('es-CO')}`,
      [
        { text: `$${minimum.toLocaleString('es-CO')}`, onPress: () => submitCounterOffer(String(minimum)) },
        { text: `$${(minimum + 500).toLocaleString('es-CO')}`, onPress: () => submitCounterOffer(String(minimum + 500)) },
        { text: `$${(minimum + 1000).toLocaleString('es-CO')}`, onPress: () => submitCounterOffer(String(minimum + 1000)) },
        { text: 'Cancelar', style: 'cancel' },
      ],
    );
  };

  const toggleOnline = async () => {
    const next = !isOnline;
    if (next && (!location || locationError)) {
      Alert.alert(
        'Ubicación necesaria',
        'Activa el permiso de ubicación para conectarte y recibir solicitudes cercanas.',
        [{ text: 'Entendido' }],
      );
      return;
    }
    try {
      await updateStatus.mutateAsync({ data: { isOnline: next } });
      setIsOnline(next);
      updateUser({ isOnline: next });
      if (!next) setRequests([]);
    } catch (e: any) {
      const err = e?.data ?? e;
      const httpStatus = e?.response?.status ?? e?.status;
      if (err?.code === 'SUBSCRIPTION_REQUIRED' || httpStatus === 403) {
        Alert.alert(
          '⚠️ Suscripción requerida',
          err?.error ?? 'Tu suscripción ha vencido. Contacta al administrador para renovar tu plan.',
          [
            { text: 'Entendido', style: 'cancel' },
            { text: 'Ver suscripción', onPress: () => router.push('/(tabs)/profile') },
          ],
        );
      } else {
        Alert.alert('Error', err?.error ?? 'Error al cambiar estado');
      }
    }
  };

  const triggerPanic = () => {
    Alert.alert(
      '🚨 Botón de Pánico',
      '¿Confirmas que necesitas ayuda urgente? Se alertará a administradores y conductores cercanos con tu ubicación.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'SÍ, NECESITO AYUDA',
          style: 'destructive',
          onPress: async () => {
            setPanicPending(true);
            Vibration.vibrate([0, 200, 100, 200, 100, 400]);
            try {
              const token = await AsyncStorage.getItem('auth_token');
              const base = getApiUrl();
              const res = await fetch(`${base}/drivers/panic`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: token ? 'Bearer ' + token : '', },
                body: JSON.stringify({ message: 'Necesito ayuda urgente' }),
              });
              const json = await res.json();
              if (!res.ok) throw new Error(json?.error ?? 'Error');
              Alert.alert(
                '✅ Alerta enviada',
                `Se notificó a ${json.notifiedDrivers} conductor(es) y al equipo de administración.`,
                [{ text: 'OK' }],
              );
            } catch (e: any) {
              Alert.alert('Error', e?.message ?? 'No se pudo enviar la alerta.');
            } finally {
              setPanicPending(false);
            }
          },
        },
      ],
    );
  };

  return (
    <View style={styles.root}>
      <View style={styles.brandWrap}>
        <Image
          source={require('@/assets/images/logo.png')}
          style={styles.brandLogo}
          resizeMode="contain"
        />
        <Text style={styles.brandName}>MovilApp</Text>
        <Text style={styles.brandTagline}>Tu servicio de taxi confiable</Text>
      </View>

      <View style={[styles.topLabel, { top: insets.top + (Platform.OS === 'web' ? 67 : 16) }]}>
        <View style={styles.driverTopRow}>
          <View style={{ flex: 1 }}>
            {isOnline ? (
              <>
                <Text style={styles.topLabelText}>🟢 En línea</Text>
                <Text style={styles.topLabelSubText}>Recibiendo solicitudes</Text>
              </>
            ) : (
              <Text style={styles.topLabelText}>⚫ Fuera de línea</Text>
            )}
          </View>
          <TouchableOpacity
            style={[styles.toggleBtn, isOnline ? styles.toggleBtnOn : styles.toggleBtnOff]}
            onPress={toggleOnline}
            disabled={updateStatus.isPending || locationLoading}
          >
            {updateStatus.isPending
              ? <ActivityIndicator size="small" color={colors.light.primaryForeground} />
              : <Text style={styles.toggleBtnText}>{locationLoading ? 'Ubicando...' : isOnline ? 'Desconectar' : 'Conectar'}</Text>
            }
          </TouchableOpacity>
        </View>
      </View>

      {requests.length > 0 && (
        <View style={[styles.requestsWrap, { bottom: insets.bottom + (Platform.OS === 'web' ? 34 : 100) }]}>
          {requests.map(req => (
            <View key={req.id} style={styles.requestCard}>
              <View style={styles.requestTop}>
                <Feather name="bell" size={14} color={colors.light.accent} />
                <Text style={styles.requestTitle}>Nueva solicitud de taxi</Text>
                <View style={styles.countdownPill}>
                  <Feather name="clock" size={12} color={colors.light.accent} />
                  <Text style={styles.countdownText}>{Math.max(0, Math.ceil((Number(req.expiresAt ?? Date.now()) - Date.now()) / 1000))}s</Text>
                </View>
                <TouchableOpacity onPress={() => setRequests(p => p.filter(r => r.id !== req.id))}>
                  <Feather name="x" size={14} color={colors.light.mutedForeground} />
                </TouchableOpacity>
              </View>
              <View style={{ gap: 4 }}>
                <View style={styles.reqRow}><Feather name="circle" size={9} color={colors.light.primary} /><Text style={styles.reqText} numberOfLines={1}>{req.originAddress}</Text></View>
                {Array.isArray(req.stops) && req.stops.length > 0 && (
                  <View style={styles.reqRow}>
                    <Feather name="map-pin" size={9} color={colors.light.primary} />
                    <Text style={styles.reqText} numberOfLines={2}>
                      {req.stops.map((stop: Pin, index: number) => `Parada ${index + 1}: ${stop.address}`).join(' · ')}
                    </Text>
                  </View>
                )}
                {req.destinationAddress && req.destinationAddress !== req.originAddress && (
                  <View style={styles.reqRow}><Feather name="map-pin" size={9} color={colors.light.destructive} /><Text style={styles.reqText} numberOfLines={1}>{req.destinationAddress}</Text></View>
                )}
              </View>
              <View style={styles.requestMeta}>
                {req.estimatedPrice != null ? (
                  <View>
                    <Text style={styles.reqPrice}>${Number(req.passengerOffer ?? req.estimatedPrice).toLocaleString('es-CO')}</Text>
                    <Text style={styles.reqPriceLabel}>{req.passengerOffer != null ? 'Oferta del pasajero' : 'Tarifa sugerida'}</Text>
                  </View>
                ) : <Text style={styles.reqPrice}>Sin tarifa</Text>}
                {req.distanceKm != null && <Text style={styles.reqDist}>{Number(req.distanceKm).toFixed(1)} km</Text>}
                <View style={styles.reqPayBadge}>
                  <View style={styles.reqPayIcon}><PaymentIcon type={getPaymentInfo(req.paymentMethod).kind} /></View>
                  <Text style={styles.reqPayText}>
                    {getPaymentInfo(req.paymentMethod).label}
                  </Text>
                </View>
              </View>
              {req.passengerOffer != null && (
                <TouchableOpacity style={styles.counterBtn} onPress={() => handleCounterOffer(req)}>
                  <Text style={styles.counterText}>Enviar una tarifa mayor</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[styles.acceptBtn, acceptingId === req.id && { opacity: 0.6 }]}
                onPress={() => handleAccept(req)}
                disabled={acceptingId !== null}
                activeOpacity={0.85}
              >
                {acceptingId === req.id
                  ? <ActivityIndicator size="small" color={colors.light.primaryForeground} />
                  : <Text style={styles.acceptText}>Aceptar carrera</Text>
                }
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}

      {!isOnline && (
        <View style={[styles.offlineCard, { bottom: insets.bottom + (Platform.OS === 'web' ? 34 : 100) }]}>
          <Feather name={locationError ? 'map-pin' : 'power'} size={16} color={locationError ? colors.light.destructive : colors.light.primary} />
          <Text style={styles.offlineText}>
            {locationError ? 'Activa la ubicación para poder conectarte' : 'Conéctate para recibir solicitudes de taxi'}
          </Text>
        </View>
      )}

      {isOnline && requests.length === 0 && (
        <View style={[styles.onlineEmptyCard, { bottom: insets.bottom + (Platform.OS === 'web' ? 34 : 100) }]}>
          <Feather name="radio" size={16} color={colors.light.primary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.onlineEmptyTitle}>Buscando solicitudes</Text>
            <Text style={styles.onlineEmptyText}>Te avisaremos cuando haya un viaje cerca.</Text>
          </View>
        </View>
      )}

      {/* ── Panic Button ── always visible for drivers ── */}
      <Animated.View
        style={[
          styles.panicBtnWrap,
          { bottom: insets.bottom + (Platform.OS === 'web' ? 100 : 148) },
          { transform: [{ scale: panicAnim }] },
        ]}
      >
        <TouchableOpacity
          style={[styles.panicBtn, panicPending && { opacity: 0.7 }]}
          onPress={triggerPanic}
          disabled={panicPending}
          activeOpacity={0.8}
        >
          {panicPending
            ? <ActivityIndicator color="#fff" size="small" />
            : <Feather name="alert-triangle" size={22} color="#fff" />
          }
          <Text style={styles.panicBtnText}>PÁNICO</Text>
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
}

export default function HomeScreen() {
  const { user } = useAuth();
  if (!user) return null;
  return user.role === 'driver' ? <DriverHome /> : <PassengerHome />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.light.background },
  brandWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 32 },
  brandLogo: { width: 140, height: 140 },
  brandName: { fontSize: 30, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold' },
  brandTagline: { fontSize: 14, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular' },
  topLabel: {
    position: 'absolute', left: 16, right: 16,
    backgroundColor: colors.light.card + 'F4', borderRadius: colors.radius,
    borderWidth: 1, borderColor: colors.light.border,
    paddingHorizontal: 16, paddingVertical: 12,
  },
  driverTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  toggleBtn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16 },
  toggleBtnOn: { backgroundColor: colors.light.destructive + 'CC' },
  toggleBtnOff: { backgroundColor: colors.light.primary },
  toggleBtnText: { fontSize: 12, fontWeight: '700', color: '#fff', fontFamily: 'Inter_700Bold' },
  topLabelSubText: { fontSize: 12, color: colors.light.mutedForeground, marginTop: 2, fontFamily: 'Inter_600SemiBold' },
  topLabelText: { fontSize: 13, fontWeight: '600', color: colors.light.foreground, fontFamily: 'Inter_600SemiBold' },
  // Searching overlay
  searchingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.light.background + 'F0',
    alignItems: 'center', justifyContent: 'center', gap: 16,
  },
  searchingCircle: {
    width: 100, height: 100, borderRadius: 50,
    backgroundColor: colors.light.primary, alignItems: 'center', justifyContent: 'center',
    shadowColor: colors.light.primary, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.6, shadowRadius: 20, elevation: 10,
  },
  searchingTitle: { fontSize: 20, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold', textAlign: 'center' },
  searchingSubtitle: { fontSize: 14, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', textAlign: 'center' },
  cancelSearchBtn: {
    marginTop: 8, paddingHorizontal: 28, paddingVertical: 12,
    borderRadius: 24, borderWidth: 1, borderColor: colors.light.destructive + '80',
    backgroundColor: colors.light.destructive + '18',
  },
  cancelSearchText: { fontSize: 14, fontWeight: '600', color: colors.light.destructive, fontFamily: 'Inter_600SemiBold' },
  // No drivers state
  noDriversCircle: {
    width: 100, height: 100, borderRadius: 50,
    backgroundColor: colors.light.destructive + '18',
    borderWidth: 2, borderColor: colors.light.destructive + '50',
    alignItems: 'center', justifyContent: 'center',
  },
  noDriversTitle: { fontSize: 20, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold', textAlign: 'center' },
  noDriversSubtitle: { fontSize: 14, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 22 },
  retryBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    marginTop: 12, paddingHorizontal: 32, paddingVertical: 14,
    borderRadius: 24, backgroundColor: colors.light.primary,
  },
  retryBtnText: { fontSize: 15, fontWeight: '700', color: colors.light.primaryForeground, fontFamily: 'Inter_700Bold' },
  // Bottom sheet
  sheetKeyboardWrap: {
    position: 'absolute', left: 0, right: 0, top: 0, bottom: 0,
    justifyContent: 'flex-end',
  },
  sheetStatic: { position: 'relative', bottom: undefined, left: undefined, right: undefined },
  sheet: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    backgroundColor: colors.light.card + 'F8',
    borderTopWidth: 1, borderTopColor: colors.light.border,
    paddingHorizontal: 20, paddingTop: 18, gap: 12,
  },
  sheetTitle: { fontSize: 18, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold', marginBottom: 4 },
  locationNotice: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.light.primary + '12', borderWidth: 1,
    borderColor: colors.light.primary + '45', borderRadius: 10,
    padding: 10, marginBottom: 10,
  },
  locationNoticeText: { flex: 1, fontSize: 12, color: colors.light.foreground, fontFamily: 'Inter_400Regular', lineHeight: 17 },
  summaryCard: {
    backgroundColor: colors.light.secondary, borderRadius: colors.radius, borderWidth: 1, borderColor: colors.light.border,
    padding: 14, gap: 12,
  },
  summaryHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  summaryLabel: { fontSize: 11, color: colors.light.mutedForeground, fontFamily: 'Inter_600SemiBold', letterSpacing: 0.5, textTransform: 'uppercase' },
  summaryTitle: { fontSize: 16, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold', marginTop: 2 },
  summaryBadge: {
    backgroundColor: colors.light.primary + '20', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4,
    borderWidth: 1, borderColor: colors.light.primary + '40',
  },
  summaryBadgeText: { fontSize: 11, color: colors.light.primary, fontFamily: 'Inter_700Bold' },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  summaryItem: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: colors.light.card, borderRadius: 10, paddingVertical: 9, borderWidth: 1, borderColor: colors.light.border,
  },
  summaryItemText: { fontSize: 12, color: colors.light.foreground, fontFamily: 'Inter_600SemiBold' },
  addressRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  skipBtn: {
    backgroundColor: colors.light.primary, borderRadius: colors.radius, paddingVertical: 12,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.light.primary + '60',
  },
  skipBtnText: { color: colors.light.primaryForeground, fontWeight: '700', fontSize: 14 },
  searchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: colors.light.muted, borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: Platform.OS === 'web' ? 12 : 4,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1, fontSize: 15, color: colors.light.foreground,
    fontFamily: 'Inter_400Regular', paddingVertical: Platform.OS === 'web' ? 0 : 10,
  },
  resultsList: { maxHeight: 190, marginBottom: 8 },
  resultRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 11, paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.light.border,
  },
  resultText: { flex: 1, fontSize: 14, color: colors.light.foreground, fontFamily: 'Inter_400Regular', lineHeight: 19 },
  noResultsText: {
    fontSize: 13, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular',
    marginBottom: 10, lineHeight: 18,
  },
  pendingBox: {
    backgroundColor: colors.light.muted, borderRadius: 12,
    padding: 12, marginBottom: 12,
  },
  pendingLabel: { fontSize: 12, color: colors.light.mutedForeground, fontFamily: 'Inter_600SemiBold', marginBottom: 4 },
  pendingAddress: { fontSize: 14, color: colors.light.foreground, fontFamily: 'Inter_500Medium', lineHeight: 19 },
  pendingHint: { fontSize: 12, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', lineHeight: 17, marginTop: 5 },
  btnDisabled: { opacity: 0.45 },
  addressText: { flex: 1, fontSize: 15, color: colors.light.foreground, fontFamily: 'Inter_400Regular', lineHeight: 22 },
  routeSummary: { gap: 8 },
  routeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  routeText: { flex: 1, fontSize: 14, color: colors.light.foreground, fontFamily: 'Inter_400Regular', lineHeight: 20 },
  routeConnector: { width: 1, height: 12, backgroundColor: colors.light.border, marginLeft: 5 },
  stopNumberBadge: { width: 16, height: 16, borderRadius: 8, backgroundColor: colors.light.primary, alignItems: 'center', justifyContent: 'center' },
  stopNumberText: { color: colors.light.primaryForeground, fontSize: 10, fontFamily: 'Inter_700Bold' },
  addStopButton: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', paddingVertical: 3 },
  addStopText: { fontSize: 12, color: colors.light.primary, fontFamily: 'Inter_600SemiBold' },
  routeEstimate: { fontSize: 12, color: colors.light.mutedForeground, fontFamily: 'Inter_600SemiBold' },
  priceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  priceLabel: { fontSize: 14, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular' },
  priceNote: { fontSize: 11, color: '#FFB800', fontFamily: 'Inter_400Regular', marginTop: 2 },
  offerInput: { borderWidth: 1, borderColor: colors.light.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, marginTop: 8, color: colors.light.foreground, fontFamily: 'Inter_400Regular' },
  priceValue: { fontSize: 26, fontWeight: '700', color: colors.light.primary, fontFamily: 'Inter_700Bold' },
  distanceNote: { fontSize: 12, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular' },
  offerHint: { fontSize: 12, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', lineHeight: 17, marginTop: 8 },
  noDestinationCard: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10,
    backgroundColor: colors.light.primary + '12', borderRadius: 12,
    borderWidth: 1, borderColor: colors.light.primary + '45', padding: 12,
  },
  noDestinationTitle: { fontSize: 14, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold' },
  noDestinationText: { fontSize: 12, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', lineHeight: 17, marginTop: 3 },
  primaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: colors.light.primary, borderRadius: colors.radius, paddingVertical: 15,
  },
  primaryBtnText: { fontSize: 16, fontWeight: '700', color: colors.light.primaryForeground, fontFamily: 'Inter_700Bold' },
  secondaryBtn: { alignItems: 'center', paddingVertical: 10 },
  secondaryBtnText: { fontSize: 14, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular' },
  // Driver requests
  requestsWrap: { position: 'absolute', left: 16, right: 16, gap: 10 },
  requestCard: {
    backgroundColor: colors.light.card + 'F8', borderRadius: colors.radius,
    borderWidth: 1, borderColor: colors.light.border, padding: 14, gap: 10,
  },
  counterBtn: { alignItems: 'center', paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.light.primary },
  counterText: { color: colors.light.primary, fontFamily: 'Inter_700Bold', fontSize: 13 },
  requestTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  requestTitle: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold' },
  countdownPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: colors.light.secondary, borderRadius: 999,
    borderWidth: 1, borderColor: colors.light.border,
    paddingHorizontal: 8, paddingVertical: 4,
  },
  countdownText: { fontSize: 11, fontWeight: '700', color: colors.light.accent, fontFamily: 'Inter_700Bold' },
  reqRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  reqText: { flex: 1, fontSize: 13, color: colors.light.foreground, fontFamily: 'Inter_400Regular' },
  requestMeta: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  reqPrice: { fontSize: 20, fontWeight: '700', color: colors.light.primary, fontFamily: 'Inter_700Bold' },
  reqPriceLabel: { fontSize: 11, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', marginTop: 1 },
  reqDist: { fontSize: 13, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular' },
  reqPayBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.light.secondary, borderRadius: 12,
    paddingHorizontal: 8, paddingVertical: 3,
    borderWidth: 1, borderColor: colors.light.border,
  },
  reqPayIcon: { width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  reqPayText: { fontSize: 12, color: colors.light.foreground, fontFamily: 'Inter_600SemiBold' },
  // Payment method selector in confirm sheet
  paySection: { gap: 8 },
  payLabel: { fontSize: 13, fontWeight: '600', color: colors.light.mutedForeground, fontFamily: 'Inter_600SemiBold' },
  payRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  payChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20,
    backgroundColor: colors.light.secondary, borderWidth: 1, borderColor: colors.light.border,
  },
  payChipActive: { backgroundColor: colors.light.primary, borderColor: colors.light.primary },
  payChipIcon: { width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  payChipText: { fontSize: 13, fontWeight: '600', color: colors.light.mutedForeground, fontFamily: 'Inter_600SemiBold' },
  payChipTextActive: { color: colors.light.primaryForeground },
  acceptBtn: { backgroundColor: colors.light.primary, borderRadius: colors.radius - 2, paddingVertical: 12, alignItems: 'center' },
  acceptText: { fontSize: 15, fontWeight: '700', color: colors.light.primaryForeground, fontFamily: 'Inter_700Bold' },
  offlineCard: {
    position: 'absolute', left: 16, right: 16,
    backgroundColor: colors.light.card + 'F0', borderRadius: colors.radius,
    borderWidth: 1, borderColor: colors.light.border, paddingVertical: 14, paddingHorizontal: 14, alignItems: 'center', flexDirection: 'row', gap: 10,
  },
  offlineText: { fontSize: 14, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular' },
  onlineEmptyCard: {
    position: 'absolute', left: 16, right: 16,
    backgroundColor: colors.light.card + 'F0', borderRadius: colors.radius,
    borderWidth: 1, borderColor: colors.light.primary + '55', padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  onlineEmptyTitle: { fontSize: 14, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold' },
  onlineEmptyText: { fontSize: 12, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', marginTop: 2 },
  originMarker: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#16A36A', borderWidth: 3, borderColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#0F172A', shadowOpacity: 0.25, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  destinationMarker: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#E5484D', borderWidth: 3, borderColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#0F172A', shadowOpacity: 0.25, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  markerCenter: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#fff' },
  stopMarker: { width: 27, height: 27, borderRadius: 14, backgroundColor: '#FFB800', borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#0F172A', shadowOpacity: 0.24, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  stopMarkerText: { color: colors.light.primaryForeground, fontSize: 12, fontFamily: 'Inter_700Bold' },
  userLocationMarker: { width: 23, height: 23, borderRadius: 12, backgroundColor: 'rgba(37,99,235,0.2)', alignItems: 'center', justifyContent: 'center' },
  userLocationCenter: { width: 11, height: 11, borderRadius: 6, backgroundColor: '#2563EB', borderWidth: 2, borderColor: '#fff' },
  // Panic button
  panicBtnWrap: {
    position: 'absolute',
    right: 20,
  },
  panicBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#DC2626',
    borderRadius: 28,
    paddingVertical: 14,
    paddingHorizontal: 22,
    shadowColor: '#DC2626',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.7,
    shadowRadius: 16,
    elevation: 12,
  },
  panicBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#fff',
    letterSpacing: 1.5,
    fontFamily: 'Inter_700Bold',
  },
});
