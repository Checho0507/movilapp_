import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  FlatList, ActivityIndicator, Platform, Alert, KeyboardAvoidingView,
  Modal, ScrollView, Linking,
} from 'react-native';
import { Image } from 'react-native';
import { MapView, Marker, Polyline } from '@/lib/maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Location from 'expo-location';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  useGetTrip, useListTripMessages, useCreateMessage, useUpdateTripStatus, useUpdateDriverLocation,
} from '@workspace/api-client-react';
import { useAuth } from '@/context/AuthContext';
import { useSocket } from '@/context/SocketContext';
import colors from '@/constants/colors';

import { getApiUrl } from '@/lib/api-config';
import { fetchDrivingRouteDetails } from '@/lib/routing';

const BASE_URL = getApiUrl();
const STATUS_LABELS: Record<string, string> = {
  pending: 'Buscando conductor...',
  accepted: 'Conductor asignado — en camino',
  driver_arriving: 'Conductor llegando',
  in_progress: 'Viaje en curso',
  completed: 'Viaje completado ✓',
  cancelled: 'Viaje cancelado',
};

const STATUS_COLORS: Record<string, string> = {
  pending: '#FFB800', accepted: '#3B82F6',
  driver_arriving: '#6366F1', in_progress: '#10B981',
  completed: colors.light.primary, cancelled: '#FF4757',
};

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  nequi: 'Transferencia (Nequi)',
  daviplata: 'Transferencia (Daviplata)',
  breve: 'Transferencia (Bre-B)',
  pse: 'PSE',
  tarjeta: 'Tarjeta',
};

const QUALITY_PHRASES = [
  'Desde MovilApp te deseamos un trayecto tranquilo y cómodo.',
  'Tu seguridad y bienestar están siempre en primer lugar con MovilApp.',
  'Cada viaje con MovilApp busca que llegues con calma y confianza.',
  'MovilApp combina comodidad, rapidez y atención cercana en cada ruta.',
  'Con MovilApp, cada viaje se siente más seguro, claro y agradable.',
  'En MovilApp valoramos ser puntuales, humanos y responsables con cada usuario.',
  'Gracias por elegir MovilApp para movernos con tranquilidad.',
  'MovilApp te brinda una experiencia ordenada, moderna y confiable.',
  'Tu viaje con MovilApp está pensado para sentirse sencillo y seguro.',
  'La calidad del servicio en MovilApp se nota en cada detalle del recorrido.',
  'MovilApp te acompaña con confianza, orden y atención personalizada.',
  'Viajando con MovilApp disfrutas de precisión, comodidad y buen trato.',
  'Cada ruta en MovilApp está diseñada para ofrecerte comodidad total.',
  'En MovilApp cuidamos la experiencia para que viajes con tranquilidad.',
  'La confianza de nuestros usuarios es la base de MovilApp.',
  'Con MovilApp, cada minuto del viaje se siente más seguro y claro.',
  'MovilApp ofrece una experiencia urbana más humana y confiable.',
  'Disfruta de un servicio pensado para darte comodidad sin complicaciones.',
  'MovilApp prioriza la confianza, la puntualidad y la calidad humana.',
  'Tu tranquilidad es una prioridad en cada viaje de MovilApp.',
  'Desde MovilApp queremos que cada destino se sienta una experiencia positiva.',
  'MovilApp te conecta con movilidad segura, responsable y agradable.',
  'La calidad del servicio en MovilApp se refleja en cada detalle.',
  'Con MovilApp viajas con más calma, orden y confianza.',
  'Cada viaje con MovilApp está pensado para cuidarte en todo momento.',
  'MovilApp te ofrece una experiencia moderna, clara y de confianza.',
  'La tranquilidad de viajar bien es parte de la propuesta de MovilApp.',
  'Viajamos con criterio, respeto y buena atención en MovilApp.',
  'MovilApp se preocupa por cada detalle para que viajes mejor.',
  'Con MovilApp, la movilidad se siente más profesional y humana.',
  'MovilApp te lleva con una experiencia ordenada y segura.',
  'En cada viaje de MovilApp buscamos ofrecerte comodidad y confianza.',
  'MovilApp ofrece serenidad, limpieza y atención en cada recorrido.',
  'Tu viaje tiene más valor cuando se hace con MovilApp.',
  'MovilApp combina tecnología con un trato cercano y profesional.',
  'Nuestras rutas están pensadas para darte mejor experiencia y seguridad.',
  'Con MovilApp el recorrido se siente más claro, cómodo y eficiente.',
  'MovilApp pone la calidad de servicio en cada punto de tu viaje.',
  'Confiamos en hacer cada recorrido más humano, seguro y agradable.',
  'MovilApp busca que cada trayecto te haga sentir cuidado y confianza.',
  'Cada detalle importa en MovilApp para que viajes mejor.',
  'La experiencia MovilApp se distingue por su serenidad y buen servicio.',
  'Tu bienestar es el centro de cada viaje de MovilApp.',
  'MovilApp ofrece movilidad con responsabilidad, orden y atención.',
  'Cada ruta con MovilApp se vive con confianza y comodidad.',
  'La calidad en MovilApp va más allá de llegar, se siente en el camino.',
  'En MovilApp cada viaje está pensado para dejarte tranquilo.',
  'Con MovilApp hay más seguridad, más claridad y mejor servicio.',
  'MovilApp te ayuda a moverte con tranquilidad y respuesta rápida.',
  'Cada viaje de MovilApp busca darte una experiencia de alto nivel.',
  'Tu comodidad es una prioridad constante en MovilApp.',
  'En MovilApp cuidamos la experiencia para que llegue a tu destino bien.',
  'MovilApp convierte cada desplazamiento en una experiencia más agradable.',
  'Las rutas de MovilApp te llevan con orden, seriedad y atención.',
  'Con MovilApp te sientes cuidado desde el inicio hasta el final.',
  'La confianza de viajar con MovilApp se nota desde que llega el taxi.',
  'MovilApp prioriza un servicio limpio, seguro y humano.',
  'Disfruta de movilidad con más tranquilidad y menos complicaciones.',
  'En MovilApp cada viaje se hace con responsabilidad y cordialidad.',
  'MovilApp te ofrece un servicio pensado para llevarte con calma.',
  'MovilApp aporta confianza, orden y una experiencia moderna.',
  'Cada viaje con MovilApp está orientado a tu bienestar.',
  'MovilApp se destaca por su seriedad, calidad y комфорт.',
  'Con MovilApp, cada trayecto es más claro, más seguro y agradable.',
  'MovilApp hace que moverte sea una experiencia más confiable.',
  'La clave de MovilApp es una atención cercana y un servicio responsable.',
  'Tu viaje en MovilApp está pensado para sentirse sencillo y seguro.',
  'MovilApp ofrece calidad real, no promesas vacías.',
  'Cada ruta en MovilApp se hace con criterio, cordialidad y cuidado.',
  'Tu tranquilidad es el motor de cada servicio MovilApp.',
  'Con MovilApp te acompañamos con profesionalismo y comodidad.',
  'MovilApp busca que cada viaje se sienta mejor que el anterior.',
  'La experiencia MovilApp combina seguridad, calidad y buena atención.',
  'Con MovilApp viajas con confianza y sin complicaciones.',
  'MovilApp te ofrece un servicio más humano y más seguro.',
  'Cada detalle del servicio MovilApp está diseñado para cuidarte.',
  'MovilApp combina excelencia operativa con una sensación de tranquilidad.',
  'Viajar con MovilApp es una decisión con más confianza y comodidad.',
  'MovilApp premia la atención real y la experiencia cuidada.',
  'La calidad de servicio en MovilApp se siente desde el primer instante.',
  'Para MovilApp cada usuario merece un viaje seguro y agradable.',
  'Con MovilApp te mueves con más seguridad y más tranquilidad.',
  'Tu destino merece la mejor experiencia, y MovilApp lo sabe.',
  'MovilApp te ofrece confianza, orden y una gran atención humana.',
  'Cada viaje con MovilApp está preparado para cuidarte en todo momento.',
  'MovilApp hace que la movilidad se sienta más clara, segura y profesional.',
  'Con MovilApp cada recorrido se vive con más tranquilidad y valor.',
  'MovilApp se destaca por entregar una experiencia más cuidadosa y confiable.',
  'La tranquilidad de viajar bien empieza con MovilApp.',
  'MovilApp te acompaña con calidad, respeto y buen servicio.',
  'Cada usuario merece viajar bien; en MovilApp lo hacemos posible.',
  'MovilApp te ofrece una experiencia moderna, segura y amable.',
  'La comodidad de MovilApp se siente en cada minuto de tu viaje.',
  'Con MovilApp te transportas con más confianza y tranquilidad.',
  'MovilApp te da una experiencia premium sin complicarte la vida.',
  'Cada recorrido con MovilApp está pensado para acompañarte bien.',
  'En MovilApp cuidamos cada detalle para que te sientas en buenas manos.',
  'La calidad humana y la seguridad son la esencia de MovilApp.',
  'MovilApp representa una movilidad más responsable, clara y agradable.',
  'Con MovilApp cada viaje fluye con más seguridad y confort.',
  'La experiencia MovilApp se hace sentir en la confianza que transmite.',
  'MovilApp conversa con tu tranquilidad: servicio responsable y cómodo.',
  'Viajar con MovilApp es elegir experiencia, seguridad y respeto.',
  'MovilApp hace que llegar sea parte de una buena experiencia.',
  'Cada viaje con MovilApp honra la confianza de quien nos elige.',
  'Con MovilApp, la calidad del servicio está siempre presente.',
  'MovilApp se diferencia por cuidar cada experiencia con criterio y humanidad.',
  'Te deseamos un muy buen viaje con la confianza de MovilApp.',
  'En MovilApp cada detalle está orientado a poner tu bienestar primero.',
  'MovilApp te ofrece más tranquilidad, mejor trato y mejor servicio.',
  'La comodidad llega con un servicio serio y humano: MovilApp.',
  'Con MovilApp cada desplazamiento se siente más seguro y fácil.',
  'Gracias por confiar en MovilApp para moverte con tranquilidad.',
  'MovilApp te abre la puerta a una movilidad mejor pensada.',
];

const getRandomQualityPhrase = () => QUALITY_PHRASES[Math.floor(Math.random() * QUALITY_PHRASES.length)];

// Generates 3 codes: correct + 2 random distractors, shuffled
function generateVerifyCodes(correct: string): string[] {
  const codes = new Set([correct]);
  while (codes.size < 3) {
    codes.add(String(Math.floor(Math.random() * 100)).padStart(2, '0'));
  }
  return [...codes].sort(() => Math.random() - 0.5);
}

export default function TripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const tripId = parseInt(id ?? '0');
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { socket, joinTrip, leaveTrip } = useSocket();
  const isDriver = user?.role === 'driver';

  const mapRef = useRef<React.ElementRef<typeof MapView>>(null);
  const flatRef = useRef<FlatList>(null);

  // Server data — hooks take id:number directly (not an object)
  const {
    data: tripData,
    isError: tripLoadFailed,
    isLoading: isTripLoading,
    isFetching: isTripRefreshing,
    refetch: refetchTrip,
  } = useGetTrip(tripId, {
    query: {
      queryKey: [`/api/trips/${tripId}`],
      enabled: Number.isSafeInteger(tripId) && tripId > 0,
    },
  });
  const updateStatus = useUpdateTripStatus();
  const sendMsg = useCreateMessage();
  const pushLocation = useUpdateDriverLocation();

  // Local state
  const [trip, setTrip] = useState<any>(null);
  const liveTripRef = useRef<any>(null);
  liveTripRef.current = trip;
  const [messages, setMessages] = useState<any[]>([]);
  const [showChat, setShowChat] = useState(false);
  const [msgText, setMsgText] = useState('');
  const [msgAttachments, setMsgAttachments] = useState<{ name: string; mimeType: string; size: number; data: string }[]>([]);
  const [unread, setUnread] = useState(0);
  const [routeCoords, setRouteCoords] = useState<{ latitude: number; longitude: number }[]>([]);
  const [driverRouteCoords, setDriverRouteCoords] = useState<{ latitude: number; longitude: number }[]>([]);
  const [routeEtaSeconds, setRouteEtaSeconds] = useState<number | null>(null);
  const passedStopsCount = useRef(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [showQualityState, setShowQualityState] = useState(false);
  const [qualityPhrase, setQualityPhrase] = useState(getRandomQualityPhrase());

  const canChat = Boolean(
    trip?.driverId &&
      (trip.status === 'accepted' || trip.status === 'driver_arriving' || trip.status === 'in_progress') &&
      (trip.passengerId === user?.id || trip.driverId === user?.id),
  );

  const { data: serverMessages = [] } = useListTripMessages(tripId, {
    query: { queryKey: ['tripMessages', tripId], enabled: canChat },
  });

  // Verification flow (driver only)
  const [showVerify, setShowVerify] = useState(false);
  const [verifyCodes, setVerifyCodes] = useState<string[]>([]);
  const [verifyError, setVerifyError] = useState(false);

  // Rating flow (passenger only)
  const [showRating, setShowRating] = useState(false);
  const [ratingStars, setRatingStars] = useState(0);
  const [ratingSubmitted, setRatingSubmitted] = useState(false);

  // Price report flow (passenger, after rating)
  const [showPriceReport, setShowPriceReport] = useState(false);
  const [priceInput, setPriceInput] = useState('');
  const [priceSubmitting, setPriceSubmitting] = useState(false);

  // Sync from server
  useEffect(() => { if (tripData) setTrip(tripData); }, [tripData]);
  useEffect(() => { if (serverMessages.length) setMessages(serverMessages); }, [serverMessages]);

  // Join socket room
  useEffect(() => {
    joinTrip(tripId);
    return () => leaveTrip(tripId);
  }, [tripId]);

  useEffect(() => {
    passedStopsCount.current = 0;
  }, [tripId]);

  // Driver: watch GPS, update local state AND push to server so passenger sees movement
  useEffect(() => {
    if (!isDriver) return;
    let sub: Location.LocationSubscription | null = null;
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return;
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 5_000, distanceInterval: 15 },
        async (pos) => {
          const { latitude, longitude } = pos.coords;
          // Update local map immediately
          setTrip((prev: any) => {
            if (!prev) return prev;
            const driver = prev.driver
              ? { ...prev.driver, currentLat: latitude, currentLng: longitude }
              : prev.driver;
            return { ...prev, driver };
          });
          // Push to server → server emits driver:location to trip room → passenger map updates
          try {
            await pushLocation.mutateAsync({ data: { lat: latitude, lng: longitude } });
          } catch { /* ignore */ }
        },
      );
    })();
    return () => { sub?.remove(); };
  }, [isDriver]);

  // 4-minute countdown when driver accepted
  useEffect(() => {
    if (trip?.status !== 'accepted' || !trip?.driverAcceptedAt) { setCountdown(null); return; }
    const accepted = new Date(trip.driverAcceptedAt).getTime();
    const LIMIT = 4 * 60 * 1000;
    const update = () => setCountdown(Math.max(0, Math.floor((LIMIT - (Date.now() - accepted)) / 1000)));
    update();
    const iv = setInterval(update, 1000);
    return () => clearInterval(iv);
  }, [trip?.status, trip?.driverAcceptedAt]);

  // Show the recommended passenger route through every stop; drivers navigate with Waze.
  useEffect(() => {
    if (!trip) return;
    const origin = { lat: Number(trip.originLat), lng: Number(trip.originLng) };
    const stops = Array.isArray(trip.stops) ? trip.stops : [];
    const destination = trip.destinationPending || trip.destinationLat == null || trip.destinationLng == null
      ? null
      : { lat: Number(trip.destinationLat), lng: Number(trip.destinationLng) };
    const waypoints = [
      origin,
      ...stops.map((stop: any) => ({ lat: Number(stop.lat), lng: Number(stop.lng) })),
      ...(destination && (origin.lat !== destination.lat || origin.lng !== destination.lng) ? [destination] : []),
    ];
    if (isDriver || waypoints.length < 2 || waypoints.some(point => !Number.isFinite(point.lat) || !Number.isFinite(point.lng))) {
      setRouteCoords([]);
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    setRouteCoords([]);
    fetchDrivingRouteDetails(waypoints, controller.signal)
      .then(route => setRouteCoords(route.coordinates))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Could not load trip route:', error);
          setRouteCoords([]);
        }
      })
      .finally(() => clearTimeout(timeout));

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [
    isDriver,
    trip?.id,
    trip?.originLat,
    trip?.originLng,
    trip?.destinationLat,
    trip?.destinationLng,
    trip?.destinationPending,
    trip?.stops,
  ]);

  // Recalculate the current leg on an interval while reading the latest socket location.
  useEffect(() => {
    if (isDriver || !trip || !['accepted', 'driver_arriving', 'in_progress'].includes(trip.status)) {
      setDriverRouteCoords([]);
      setRouteEtaSeconds(null);
      return;
    }

    let activeController: AbortController | null = null;
    const updateRoute = () => {
      const currentTrip = liveTripRef.current;
      if (!currentTrip) return;
      const currentLat = currentTrip.driver?.currentLat;
      const currentLng = currentTrip.driver?.currentLng;
      if (currentLat == null || currentLng == null) {
        setDriverRouteCoords([]);
        setRouteEtaSeconds(null);
        return;
      }
      const current = {
        lat: Number(currentLat),
        lng: Number(currentLng),
      };
      if (
        !Number.isFinite(current.lat) || current.lat < -90 || current.lat > 90 ||
        !Number.isFinite(current.lng) || current.lng < -180 || current.lng > 180
      ) {
        setDriverRouteCoords([]);
        setRouteEtaSeconds(null);
        return;
      }

      const stops = Array.isArray(currentTrip.stops) ? currentTrip.stops : [];
      const isApproachingPickup = currentTrip.status === 'accepted' || currentTrip.status === 'driver_arriving';
      const destination = currentTrip.destinationPending || currentTrip.destinationLat == null || currentTrip.destinationLng == null
        ? null
        : { lat: Number(currentTrip.destinationLat), lng: Number(currentTrip.destinationLng) };
      if (!isApproachingPickup) {
        while (passedStopsCount.current < stops.length) {
          const nextStop = stops[passedStopsCount.current];
          const latDistance = (Number(nextStop.lat) - current.lat) * 111.32;
          const lngDistance = (Number(nextStop.lng) - current.lng) * 111.32 * Math.cos(current.lat * Math.PI / 180);
          if (Math.hypot(latDistance, lngDistance) > 0.12) break;
          passedStopsCount.current += 1;
        }
      }

      const waypoints = isApproachingPickup
        ? [current, { lat: Number(currentTrip.originLat), lng: Number(currentTrip.originLng) }]
        : [
            current,
            ...stops.slice(passedStopsCount.current).map((stop: any) => ({ lat: Number(stop.lat), lng: Number(stop.lng) })),
            ...(destination ? [destination] : []),
          ];
      if (
        waypoints.length < 2 ||
        waypoints.some(point => !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) ||
        waypoints.every(point => point.lat === waypoints[0].lat && point.lng === waypoints[0].lng)
      ) {
        setDriverRouteCoords([]);
        setRouteEtaSeconds(null);
        return;
      }

      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      const timeout = setTimeout(() => controller.abort(), 10_000);
      fetchDrivingRouteDetails(waypoints, controller.signal)
        .then(route => {
          setDriverRouteCoords(route.coordinates);
          setRouteEtaSeconds(route.durationSeconds);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            console.warn('Could not update live driver route:', error);
            setDriverRouteCoords([]);
            setRouteEtaSeconds(null);
          }
        })
        .finally(() => clearTimeout(timeout));
    };

    updateRoute();
    const interval = setInterval(updateRoute, 12_000);
    return () => {
      clearInterval(interval);
      activeController?.abort();
    };
  }, [isDriver, trip?.id, trip?.status]);

  // Show rating when trip completes (passenger)
  useEffect(() => {
    if (!isDriver && trip?.status === 'completed' && !ratingSubmitted) setShowRating(true);
  }, [trip?.status]);

  // If the trip's origin and destination are identical, skip the price-report modal entirely
  useEffect(() => {
    if (!showPriceReport) return;
    const sameOriginDest = (trip?.originLat != null && trip?.destinationLat != null) &&
      (Number(trip.originLat) === Number(trip.destinationLat) && Number(trip.originLng) === Number(trip.destinationLng));
    if (sameOriginDest) {
      setShowPriceReport(false);
      router.back();
    }
  }, [showPriceReport, trip?.originLat, trip?.destinationLat, trip?.originLng, trip?.destinationLng]);

  // Socket events
  useEffect(() => {
    if (!socket) return;
    const onUpdate = (updated: any) => setTrip(updated);
    const onMsg = (msg: any) => {
      setMessages(prev => [...prev, msg]);
      if (!showChat) setUnread(n => n + 1);
      setTimeout(() => flatRef.current?.scrollToEnd({ animated: true }), 80);
    };
    const onDriverLoc = ({ lat, lng }: { lat: number; lng: number }) =>
      setTrip((prev: any) => {
        if (!prev) return prev;
        const driver = prev.driver ? { ...prev.driver, currentLat: lat, currentLng: lng } : prev.driver;
        return { ...prev, driver };
      });

    ['accepted', 'driver_arriving', 'in_progress', 'completed', 'cancelled'].forEach(s =>
      socket.on(`trip:${s}`, onUpdate),
    );
    socket.on('message:new', onMsg);
    socket.on('driver:location', onDriverLoc);
    return () => {
      ['accepted', 'driver_arriving', 'in_progress', 'completed', 'cancelled'].forEach(s =>
        socket.off(`trip:${s}`, onUpdate),
      );
      socket.off('message:new', onMsg);
      socket.off('driver:location', onDriverLoc);
    };
  }, [socket, showChat]);

  useEffect(() => {
    if (!canChat && showChat) {
      setShowChat(false);
      setUnread(0);
    }
  }, [canChat, showChat]);

  // ─── Waze navigation ─────────────────────────────────────────────────────

  const openWaze = useCallback((lat: number, lng: number) => {
    const wazeApp = `waze://?ll=${lat},${lng}&navigate=yes`;
    const wazeWeb = `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
    Linking.canOpenURL(wazeApp)
      .then(supported => Linking.openURL(supported ? wazeApp : wazeWeb))
      .catch(() => Linking.openURL(wazeWeb));
  }, []);

  // ─── Actions ─────────────────────────────────────────────────────────────

  const handleStatusUpdate = async (nextStatus: string) => {
    try {
      const updated = await updateStatus.mutateAsync({ id: tripId, data: { status: nextStatus as any } });
      setTrip(updated);
    } catch (err: any) {
      Alert.alert('Error', err?.data?.error ?? 'No se pudo actualizar el estado.');
    }
  };

  const openVerify = () => {
    if (!trip?.passengerCode) return;
    setVerifyCodes(generateVerifyCodes(trip.passengerCode));
    setVerifyError(false);
    setShowVerify(true);
  };

  const handleVerifyCode = (code: string) => {
    if (code !== trip?.passengerCode) { setVerifyError(true); return; }
    setShowVerify(false);
    setShowQualityState(true);
    setQualityPhrase(getRandomQualityPhrase());
    handleStatusUpdate('in_progress');
  };

  const handleSendMessage = async () => {
    const content = msgText.trim();
    if (!content && !msgAttachments.length) return;
    setMsgText('');
    try {
      await sendMsg.mutateAsync({ id: tripId, data: { content, attachments: msgAttachments } });
      setMsgAttachments([]);
    } catch { /* ignore */ }
  };

  const submitRating = async () => {
    if (ratingStars === 0) return;
    try {
      const token = await AsyncStorage.getItem('auth_token');
      await fetch(`${BASE_URL}/trips/${tripId}/rating`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: token ? 'Bearer ' + token : '', },
        body: JSON.stringify({ score: ratingStars }),
      });
      setRatingSubmitted(true);
      setShowRating(false);
      setShowPriceReport(true);
    } catch { setShowRating(false); setShowPriceReport(true); }
  };

  const submitPrice = async () => {
    const price = parseFloat(priceInput.replace(/\D/g, ''));
    if (!isNaN(price) && price > 0) {
      setPriceSubmitting(true);
      try {
        const token = await AsyncStorage.getItem('auth_token');
        await fetch(`${BASE_URL}/trips/${tripId}/actual-price`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: token ? 'Bearer ' + token : '', },
          body: JSON.stringify({ price }),
        });
      } catch { /* ignore */ }
      setPriceSubmitting(false);
    }
    setShowPriceReport(false);
    router.back();
  };

  const skipPrice = () => { setShowPriceReport(false); router.back(); };

  // ─── Render ───────────────────────────────────────────────────────────────

  if (!trip && tripLoadFailed) {
    return (
      <View style={styles.loading}>
        <Feather name="alert-circle" size={36} color={colors.light.destructive} />
        <Text style={styles.loadErrorTitle}>No se pudo cargar el viaje</Text>
        <Text style={styles.loadErrorText}>
          Comprueba tu conexión o vuelve al inicio e inténtalo de nuevo.
        </Text>
        <TouchableOpacity
          style={styles.loadRetryButton}
          disabled={isTripRefreshing}
          onPress={() => { void refetchTrip(); }}
        >
          {isTripRefreshing
            ? <ActivityIndicator color={colors.light.primaryForeground} />
            : <Text style={styles.loadRetryText}>Reintentar</Text>}
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.loadHomeButton}
          onPress={() => router.replace('/(tabs)')}
        >
          <Text style={styles.loadHomeText}>Volver al inicio</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!trip && isTripLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={colors.light.primary} />
        <Text style={styles.loadingText}>Cargando viaje...</Text>
      </View>
    );
  }

  if (!trip) {
    return (
      <View style={styles.loading}>
        <Text style={styles.loadErrorTitle}>No encontramos este viaje</Text>
        <TouchableOpacity
          style={styles.loadHomeButton}
          onPress={() => router.replace('/(tabs)')}
        >
          <Text style={styles.loadHomeText}>Volver al inicio</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const driverLat = trip.driver?.currentLat;
  const driverLng = trip.driver?.currentLng;
  const hasDriverLocation = driverLat != null && driverLng != null &&
    Number.isFinite(Number(driverLat)) && Number(driverLat) >= -90 && Number(driverLat) <= 90 &&
    Number.isFinite(Number(driverLng)) && Number(driverLng) >= -180 && Number(driverLng) <= 180;

  const sameOriginDest = (trip.originLat != null && trip.destinationLat != null) &&
    (Number(trip.originLat) === Number(trip.destinationLat) && Number(trip.originLng) === Number(trip.destinationLng));
  const hasDestination = trip.destinationLat != null && trip.destinationLng != null && !sameOriginDest;
  const showDestination = isDriver
    ? !trip.destinationPending && !sameOriginDest && Boolean(trip.destinationAddress && trip.destinationAddress !== trip.originAddress)
    : trip.destinationPending || sameOriginDest || Boolean(trip.destinationAddress && trip.destinationAddress !== trip.originAddress);
  const tripStops: Array<{ lat: number; lng: number; address: string }> = Array.isArray(trip.stops) ? trip.stops : [];
  const mapPoints = [
    { lat: Number(trip.originLat), lng: Number(trip.originLng) },
    ...tripStops.map(stop => ({ lat: Number(stop.lat), lng: Number(stop.lng) })),
    ...(hasDestination ? [{ lat: Number(trip.destinationLat), lng: Number(trip.destinationLng) }] : []),
    ...(hasDriverLocation ? [{ lat: Number(driverLat), lng: Number(driverLng) }] : []),
  ];
  const latitudes = mapPoints.map(point => point.lat);
  const longitudes = mapPoints.map(point => point.lng);
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const minLng = Math.min(...longitudes);
  const maxLng = Math.max(...longitudes);
  const mapRegion = {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max((maxLat - minLat) * 1.8, 0.02),
    longitudeDelta: Math.max((maxLng - minLng) * 1.8, 0.02),
  };

  const isDone = trip.status === 'completed' || trip.status === 'cancelled';

  const countdownStr = countdown !== null
    ? `${Math.floor(countdown / 60)}:${String(countdown % 60).padStart(2, '0')}`
    : null;

  // Driver action button logic
  const driverAction: { label: string; next?: string; action?: () => void } | null = isDriver
    ? trip.status === 'pending' ? { label: 'Aceptar carrera', next: 'accepted' }
    : trip.status === 'accepted' ? { label: 'Estoy llegando', next: 'driver_arriving' }
    : trip.status === 'driver_arriving' ? { label: 'Verificar pasajero', action: openVerify }
    : trip.status === 'in_progress' ? { label: 'Completar viaje', next: 'completed' }
    : null
    : null;

  return (
    <View style={styles.root}>
      {/* Passenger map; drivers navigate with Waze from the action buttons below. */}
      {!isDriver && <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={mapRegion}
        region={mapRegion}
      >
        <Marker coordinate={{ latitude: trip.originLat, longitude: trip.originLng }} title="Origen">
          <View style={styles.originPin}><View style={styles.markerPinCenter} /></View>
        </Marker>
        {hasDestination && (
          <Marker coordinate={{ latitude: trip.destinationLat, longitude: trip.destinationLng }} title="Destino">
            <View style={styles.destinationPin}><View style={styles.markerPinCenter} /></View>
          </Marker>
        )}
        {tripStops.map((stop, index) => (
          <Marker
            key={`trip-stop-${index}`}
            coordinate={{ latitude: stop.lat, longitude: stop.lng }}
            title={`Parada ${index + 1}: ${stop.address}`}
          >
            <View style={styles.stopPin}>
              <Text style={styles.stopPinText}>{index + 1}</Text>
            </View>
          </Marker>
        ))}
        {trip.driver && hasDriverLocation && (
          <Marker coordinate={{ latitude: Number(driverLat), longitude: Number(driverLng) }} title={trip.driver.name}>
            <View style={styles.taxiMarker}>
              <Text style={styles.taxiEmoji}>🚕</Text>
            </View>
          </Marker>
        )}
        {/* Recommended route through the selected stops and destination */}
        {routeCoords.length > 1 && (
          <Polyline coordinates={routeCoords} strokeColor="#2563EB" strokeWidth={4} />
        )}
        {driverRouteCoords.length > 1 && ['accepted', 'driver_arriving', 'in_progress'].includes(trip.status) && (
          <Polyline coordinates={driverRouteCoords} strokeColor={colors.light.primary} strokeWidth={5} />
        )}
        {routeCoords.length < 2 && tripStops.length === 0 && hasDestination && (
          <Polyline
            coordinates={[
              { latitude: trip.originLat, longitude: trip.originLng },
              { latitude: trip.destinationLat, longitude: trip.destinationLng },
            ]}
            strokeColor="#94A3B8"
            strokeWidth={3}
            lineDashPattern={[8, 5]}
          />
        )}
      </MapView>}

      {/* Status header */}
      <View style={[styles.header, { top: insets.top + (Platform.OS === 'web' ? 67 : 0) }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Feather name="arrow-left" size={20} color={colors.light.foreground} />
        </TouchableOpacity>

        <View style={styles.statusBadge}>
          <View style={[styles.statusDot, { backgroundColor: STATUS_COLORS[trip.status] }]} />
          <Text style={styles.statusText}>{STATUS_LABELS[trip.status] ?? trip.status}</Text>
        </View>

        {canChat ? (
          <TouchableOpacity
            style={[styles.chatBtn, unread > 0 && styles.chatBtnActive]}
            onPress={() => { setShowChat(v => !v); setUnread(0); }}
          >
            <Feather name="message-circle" size={20} color={showChat ? colors.light.primary : colors.light.foreground} />
            {unread > 0 && <View style={styles.badge}><Text style={styles.badgeText}>{unread}</Text></View>}
          </TouchableOpacity>
        ) : <View style={styles.chatBtnPlaceholder} />}
      </View>

      {/* Countdown pill */}
      {countdownStr && (
        <View style={[styles.countdownPill, { top: insets.top + (Platform.OS === 'web' ? 120 : 80) }]}>
          <Feather name="clock" size={14} color={countdown! < 60 ? colors.light.destructive : colors.light.accent} />
          <Text style={[styles.countdownText, countdown! < 60 && { color: colors.light.destructive }]}>
            {countdown! <= 0 ? 'Tiempo agotado' : `El conductor llega en ${countdownStr}`}
          </Text>
        </View>
      )}

      {/* Bottom panel */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={insets.top + (Platform.OS === 'web' ? 67 : 60)}
        style={[styles.panel, { paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 16) }]}
      >
        {showChat ? (
          /* ── Chat ── */
          <>
            <View style={styles.chatHeader}>
              <Text style={styles.chatTitle}>Chat del viaje</Text>
              <TouchableOpacity onPress={() => setShowChat(false)}>
                <Feather name="chevron-down" size={20} color={colors.light.mutedForeground} />
              </TouchableOpacity>
            </View>
            <FlatList
              ref={flatRef}
              data={messages}
              keyExtractor={item => String(item.id)}
              style={styles.msgList}
              contentContainerStyle={{ padding: 10, gap: 8 }}
              onContentSizeChange={() => flatRef.current?.scrollToEnd({ animated: false })}
              renderItem={({ item }) => {
                const mine = item.senderId === user?.id;
                return (
                  <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleOther]}>
                    {!mine && <Text style={styles.senderName}>{item.senderName}</Text>}
                    {item.content ? <Text style={styles.bubbleText}>{item.content}</Text> : null}
                    {item.attachments?.map((file: any) => file.mimeType.startsWith('image/')
                      ? <Image key={file.url} source={{ uri: `${BASE_URL}${file.url}` }} style={styles.chatAttachmentImage} />
                      : <Text key={file.url} style={styles.chatAttachmentName}>{file.name}</Text>)}
                  </View>
                );
              }}
              ListEmptyComponent={<Text style={styles.emptyChat}>Sin mensajes aún</Text>}
            />
            <View style={styles.inputRow}>
              <TouchableOpacity style={styles.chatAttachBtn} onPress={async () => {
                const result = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf', 'text/plain', 'application/zip'], multiple: true, copyToCacheDirectory: true });
                if (result.canceled) return;
                try {
                  const next = await Promise.all(result.assets.slice(0, 5).map(async file => ({
                    name: file.name, mimeType: file.mimeType ?? 'application/octet-stream', size: file.size ?? 0,
                    data: `data:${file.mimeType ?? 'application/octet-stream'};base64,${await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 })}`,
                  })));
                  if (next.some(file => file.size > 8 * 1024 * 1024)) throw new Error('Archivo demasiado grande');
                  setMsgAttachments(next);
                } catch (error) { Alert.alert('Adjunto no válido', error instanceof Error ? error.message : 'No se pudo leer el archivo'); }
              }}>
                <Feather name="paperclip" size={18} color={colors.light.foreground} />
              </TouchableOpacity>
              <TextInput
                style={styles.chatInput}
                value={msgText}
                onChangeText={setMsgText}
                placeholder="Escribe un mensaje..."
                placeholderTextColor={colors.light.mutedForeground}
                returnKeyType="send"
                onSubmitEditing={handleSendMessage}
              />
              <TouchableOpacity style={[styles.sendBtn, !msgText.trim() && !msgAttachments.length && { opacity: 0.4 }]} onPress={handleSendMessage} disabled={!msgText.trim() && !msgAttachments.length}>
                <Feather name="send" size={18} color={colors.light.primaryForeground} />
              </TouchableOpacity>
            </View>
          </>
        ) : (
          /* ── Trip info ── */
          <>
            {/* Price + route */}
            <View style={styles.tripInfo}>
              <View style={styles.priceRow}>
                {trip.finalPrice != null || trip.estimatedPrice != null ? (
                  <>
                    <Text style={styles.priceValue}>${Number(trip.finalPrice ?? trip.estimatedPrice).toLocaleString('es-CO')}</Text>
                    {trip.finalPrice == null && <Text style={styles.priceEstLabel}> estimado</Text>}
                  </>
                ) : <Text style={styles.priceEstLabel}>Sin tarifa</Text>}
                <Text style={styles.payMethod}>· {PAYMENT_LABELS[trip.paymentMethod] ?? trip.paymentMethod}</Text>
              </View>
              <View style={styles.routeBlock}>
                <View style={styles.routeRow}><Feather name="circle" size={9} color={colors.light.primary} /><Text style={styles.routeText} numberOfLines={1}>{trip.originAddress}</Text></View>
                {tripStops.map((stop, index) => (
                  <View key={`route-stop-${index}`} style={styles.routeRow}>
                    <View style={styles.stopNumberBadge}><Text style={styles.stopNumberText}>{index + 1}</Text></View>
                    <Text style={styles.routeText} numberOfLines={1}>{stop.address}</Text>
                  </View>
                ))}
                {showDestination && (
                  <View style={styles.routeRow}>
                    <Feather name="map-pin" size={9} color={colors.light.destructive} />
                    <Text style={styles.routeText} numberOfLines={1}>
                      {sameOriginDest || trip.destinationPending ? 'Destino sin especificar' : trip.destinationAddress}
                    </Text>
                  </View>
                )}
                </View>
              {routeEtaSeconds != null && (
                <View style={styles.etaRow}>
                  <Feather name="clock" size={14} color={colors.light.primary} />
                  <Text style={styles.etaText}>
                    {trip.status === 'in_progress' ? 'Tiempo estimado restante' : 'El taxi llega en'}{' '}
                    {routeEtaSeconds < 60 ? 'menos de 1 min' : `${Math.ceil(routeEtaSeconds / 60)} min aprox.`}
                  </Text>
                </View>
              )}

              {/* Passenger code (for passenger, shown while driver hasn't started trip) */}
              {!isDriver && ['accepted', 'driver_arriving'].includes(trip.status) && (
                <View style={styles.codeCard}>
                  <View>
                    <Text style={styles.codeLabel}>Tu código de identificación</Text>
                    <Text style={styles.codeHint}>Muéstraselo al conductor si te lo pide</Text>
                  </View>
                  <Text style={styles.codeValue}>{trip.passengerCode}</Text>
                </View>
              )}

              {/* Driver info */}
              {trip.driver && (
                <View style={styles.driverRow}>
                  <View style={styles.driverAvatar}>
                    <Text style={styles.driverAvatarText}>{trip.driver.name?.[0]}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.driverName}>{trip.driver.name}</Text>
                    <Text style={styles.driverRating}>★ {Number(trip.driver.rating).toFixed(1)} · Taxi</Text>
                  </View>
                </View>
              )}
            </View>

            {/* Action buttons */}
            {!isDone && (
              <View style={styles.actions}>
                {isDriver && driverAction && (
                  <TouchableOpacity
                    style={styles.actionPrimary}
                    onPress={driverAction.action ?? (() => handleStatusUpdate(driverAction.next!))}
                    disabled={updateStatus.isPending}
                    activeOpacity={0.85}
                  >
                    {updateStatus.isPending
                      ? <ActivityIndicator color={colors.light.primaryForeground} />
                      : <Text style={styles.actionPrimaryText}>{driverAction.label}</Text>
                    }
                  </TouchableOpacity>
                )}

                {/* Waze navigation for driver */}
                {isDriver && (trip.status === 'accepted' || trip.status === 'driver_arriving') && (
                  <TouchableOpacity
                    style={styles.wazeBtn}
                    onPress={() => openWaze(Number(trip.originLat), Number(trip.originLng))}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.wazeIcon}>🗺️</Text>
                    <Text style={styles.wazeBtnText}>Navegar al origen con Waze</Text>
                  </TouchableOpacity>
                )}
                {isDriver && trip.status === 'in_progress' && (
                  <TouchableOpacity
                    style={styles.wazeBtn}
                    onPress={() => openWaze(Number(trip.destinationLat), Number(trip.destinationLng))}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.wazeIcon}>🗺️</Text>
                    <Text style={styles.wazeBtnText}>Navegar al destino con Waze</Text>
                  </TouchableOpacity>
                )}

                {!isDriver && trip.status === 'pending' && (
                  <TouchableOpacity
                    style={styles.actionCancel}
                    onPress={() => Alert.alert('Cancelar', '¿Cancelar la solicitud?', [
                      { text: 'No', style: 'cancel' },
                      { text: 'Sí, cancelar', style: 'destructive', onPress: () => handleStatusUpdate('cancelled') },
                    ])}
                  >
                    <Text style={styles.actionCancelText}>Cancelar solicitud</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {isDone && (
              <TouchableOpacity style={styles.actionPrimary} onPress={() => router.back()}>
                <Text style={styles.actionPrimaryText}>Volver al inicio</Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </KeyboardAvoidingView>

      {showQualityState && !isDriver && (
        <View style={styles.qualityOverlay}>
          <View style={styles.qualityCard}>
            <View style={styles.qualityBrand}>
              <View style={styles.qualityLogoWrap}>
                <Text style={styles.qualityLogoText}>M</Text>
              </View>
              <Text style={styles.qualityBrandText}>MovilApp</Text>
            </View>
            <Text style={styles.qualityPhrase}>{qualityPhrase}</Text>
            <TouchableOpacity style={styles.qualityDismiss} onPress={() => setShowQualityState(false)}>
              <Text style={styles.qualityDismissText}>Continuar</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* ── Verify code modal (driver) ── */}
      <Modal visible={showVerify} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Verificar pasajero</Text>
            <Text style={styles.modalSubtitle}>
              ¿Cuál es el código del pasajero?{'\n'}(últimos 2 dígitos de su celular)
            </Text>
            {verifyError && (
              <View style={styles.verifyErrorBadge}>
                <Feather name="alert-circle" size={14} color={colors.light.destructive} />
                <Text style={styles.verifyErrorText}>Código incorrecto, intenta de nuevo</Text>
              </View>
            )}
            <View style={styles.codesRow}>
              {verifyCodes.map(code => (
                <TouchableOpacity
                  key={code}
                  style={[styles.codeOption, verifyError && styles.codeOptionError]}
                  onPress={() => handleVerifyCode(code)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.codeOptionText}>{code}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity onPress={() => setShowVerify(false)} style={styles.modalCancelBtn}>
              <Text style={styles.modalCancelText}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Rating modal (passenger) ── */}
      <Modal visible={showRating} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>¿Cómo fue tu viaje?</Text>
            <Text style={styles.modalSubtitle}>Califica el servicio de tu conductor</Text>
            <View style={styles.starsRow}>
              {[1, 2, 3, 4, 5].map(s => (
                <TouchableOpacity key={s} onPress={() => setRatingStars(s)} activeOpacity={0.7}>
                  <Text style={[styles.star, s <= ratingStars && styles.starActive]}>★</Text>
                </TouchableOpacity>
              ))}
            </View>
            {ratingStars > 0 && (
              <Text style={styles.ratingLabel}>
                {ratingStars === 1 ? 'Muy malo' : ratingStars === 2 ? 'Malo' : ratingStars === 3 ? 'Regular' : ratingStars === 4 ? 'Bueno' : 'Excelente'}
              </Text>
            )}
            <TouchableOpacity
              style={[styles.actionPrimary, ratingStars === 0 && { opacity: 0.4 }]}
              onPress={submitRating}
              disabled={ratingStars === 0}
            >
              <Text style={styles.actionPrimaryText}>Enviar calificación</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => { setShowRating(false); setShowPriceReport(true); }} style={styles.modalCancelBtn}>
              <Text style={styles.modalCancelText}>Omitir</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Price report modal (passenger, optional) ── */}
      <Modal visible={showPriceReport} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>¿Cuánto pagaste?</Text>
            <Text style={styles.modalSubtitle}>
              Reportar el precio real ayuda al sistema a calcular tarifas más precisas
              y evitar cobros inflados. Es completamente opcional.
            </Text>
            <TextInput
              style={styles.priceReportInput}
              value={priceInput}
              onChangeText={t => setPriceInput(t.replace(/\D/g, ''))}
              placeholder="Ej: 12500"
              placeholderTextColor={colors.light.mutedForeground}
              keyboardType="numeric"
            />
            <Text style={styles.priceReportNote}>Precio en pesos colombianos (COP)</Text>
            <TouchableOpacity
              style={[styles.actionPrimary, (!priceInput || priceSubmitting) && { opacity: 0.4 }]}
              onPress={submitPrice}
              disabled={!priceInput || priceSubmitting}
            >
              {priceSubmitting
                ? <ActivityIndicator color={colors.light.primaryForeground} />
                : <Text style={styles.actionPrimaryText}>Reportar precio</Text>
              }
            </TouchableOpacity>
            <TouchableOpacity onPress={skipPrice} style={styles.modalCancelBtn}>
              <Text style={styles.modalCancelText}>Omitir por ahora</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.light.background },
  qualityOverlay: {
    position: 'absolute', inset: 0, zIndex: 40,
    backgroundColor: 'rgba(26, 22, 18, 0.38)', justifyContent: 'center', alignItems: 'center',
    paddingHorizontal: 22,
  },
  qualityCard: {
    width: '100%', maxWidth: 420,
    backgroundColor: '#fff8dd', borderRadius: 26, borderWidth: 1, borderColor: '#f2d76d',
    padding: 22, alignItems: 'center',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 20, shadowOffset: { width: 0, height: 12 },
  },
  qualityBrand: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
  qualityLogoWrap: {
    width: 42, height: 42, borderRadius: 14,
    backgroundColor: colors.light.primary, justifyContent: 'center', alignItems: 'center', overflow: 'hidden',
  },
  qualityLogoText: {
    color: '#fff', fontSize: 22, fontWeight: '800', fontFamily: 'Inter_800ExtraBold',
  },
  qualityBrandText: {
    color: '#2d2418', fontSize: 28, fontWeight: '800', letterSpacing: 0.5, fontFamily: 'Inter_800ExtraBold',
  },
  qualityPhrase: {
    color: '#2d2418', textAlign: 'center', fontSize: 18, lineHeight: 28,
    fontFamily: 'Inter_600SemiBold', marginBottom: 18,
  },
  qualityDismiss: {
    backgroundColor: colors.light.primary, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10,
  },
  qualityDismissText: {
    color: colors.light.primaryForeground, fontSize: 14, fontWeight: '700', fontFamily: 'Inter_700Bold',
  },
  loading: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.light.background, gap: 12 },
  loadingText: { color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular' },
  loadErrorTitle: { color: colors.light.foreground, fontSize: 18, fontFamily: 'Inter_700Bold', textAlign: 'center' },
  loadErrorText: { color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', textAlign: 'center', maxWidth: 300 },
  loadRetryButton: {
    minWidth: 160, minHeight: 48, borderRadius: 14, paddingHorizontal: 20,
    backgroundColor: colors.light.primary, alignItems: 'center', justifyContent: 'center',
  },
  loadRetryText: { color: colors.light.primaryForeground, fontFamily: 'Inter_700Bold' },
  loadHomeButton: { minHeight: 44, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  loadHomeText: { color: colors.light.mutedForeground, fontFamily: 'Inter_600SemiBold' },
  originPin: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#16A36A', borderWidth: 3, borderColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#0F172A', shadowOpacity: 0.25, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  destinationPin: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#E5484D', borderWidth: 3, borderColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#0F172A', shadowOpacity: 0.25, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  markerPinCenter: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#fff' },
  stopPin: { width: 27, height: 27, borderRadius: 14, backgroundColor: '#FFB800', borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#0F172A', shadowOpacity: 0.24, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  stopPinText: { color: colors.light.primaryForeground, fontSize: 12, fontFamily: 'Inter_700Bold' },
  taxiMarker: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#fff', borderWidth: 2, borderColor: colors.light.primary, alignItems: 'center', justifyContent: 'center', shadowColor: '#0F172A', shadowOpacity: 0.28, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 5 },
  taxiEmoji: { fontSize: 19 },
  // Header
  header: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  backBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: colors.light.card + 'F0', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: colors.light.border,
  },
  statusBadge: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.light.card + 'F0', borderRadius: 20,
    paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: colors.light.border,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontSize: 12, fontWeight: '600', color: colors.light.foreground, fontFamily: 'Inter_600SemiBold', flexShrink: 1 },
  chatBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: colors.light.card + 'F0', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: colors.light.border,
  },
  chatBtnPlaceholder: { width: 40, height: 40 },
  chatBtnActive: { borderColor: colors.light.primary },
  badge: {
    position: 'absolute', top: -4, right: -4, width: 16, height: 16,
    backgroundColor: colors.light.destructive, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { fontSize: 10, fontWeight: '700', color: '#fff', fontFamily: 'Inter_700Bold' },
  // Countdown
  countdownPill: {
    position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.light.card + 'F4', borderRadius: 16,
    paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: colors.light.border,
  },
  countdownText: { fontSize: 13, fontWeight: '600', color: colors.light.accent, fontFamily: 'Inter_600SemiBold', flex: 1 },
  // Panel
  panel: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    backgroundColor: colors.light.card + 'F8',
    borderTopWidth: 1, borderTopColor: colors.light.border,
    paddingHorizontal: 16, paddingTop: 14, maxHeight: '55%',
  },
  tripInfo: { gap: 10, marginBottom: 12 },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  priceValue: { fontSize: 22, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold' },
  priceEstLabel: { fontSize: 13, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular' },
  payMethod: { fontSize: 13, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', marginLeft: 4 },
  routeBlock: { gap: 6 },
  routeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  routeText: { flex: 1, fontSize: 13, color: colors.light.foreground, fontFamily: 'Inter_400Regular' },
  stopNumberBadge: { width: 16, height: 16, borderRadius: 8, backgroundColor: colors.light.primary, alignItems: 'center', justifyContent: 'center' },
  stopNumberText: { color: colors.light.primaryForeground, fontSize: 10, fontFamily: 'Inter_700Bold' },
  etaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  etaText: { flex: 1, fontSize: 12, color: colors.light.primary, fontFamily: 'Inter_600SemiBold' },
  // Passenger code card
  codeCard: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colors.light.primary + '18', borderRadius: colors.radius,
    borderWidth: 1, borderColor: colors.light.primary + '50', paddingHorizontal: 14, paddingVertical: 10,
  },
  codeLabel: { fontSize: 13, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold' },
  codeHint: { fontSize: 11, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', marginTop: 2 },
  codeValue: { fontSize: 36, fontWeight: '900', color: colors.light.primary, fontFamily: 'Inter_700Bold', letterSpacing: 4 },
  // Driver row
  driverRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  driverAvatar: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: colors.light.primary, alignItems: 'center', justifyContent: 'center',
  },
  driverAvatarText: { fontSize: 16, fontWeight: '700', color: colors.light.primaryForeground, fontFamily: 'Inter_700Bold' },
  driverName: { fontSize: 14, fontWeight: '600', color: colors.light.foreground, fontFamily: 'Inter_600SemiBold' },
  driverRating: { fontSize: 12, color: colors.light.accent, fontFamily: 'Inter_400Regular' },
  // Actions
  actions: { gap: 8 },
  actionPrimary: {
    backgroundColor: colors.light.primary, borderRadius: colors.radius,
    paddingVertical: 14, alignItems: 'center',
  },
  actionPrimaryText: { fontSize: 15, fontWeight: '700', color: colors.light.primaryForeground, fontFamily: 'Inter_700Bold' },
  actionCancel: {
    borderWidth: 1, borderColor: colors.light.destructive + '60',
    borderRadius: colors.radius, paddingVertical: 12, alignItems: 'center',
    backgroundColor: colors.light.destructive + '12',
  },
  actionCancelText: { fontSize: 14, fontWeight: '600', color: colors.light.destructive, fontFamily: 'Inter_600SemiBold' },
  // Chat
  chatHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.light.border },
  chatTitle: { fontSize: 15, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold' },
  msgList: { maxHeight: 180 },
  emptyChat: { textAlign: 'center', color: colors.light.mutedForeground, padding: 16, fontFamily: 'Inter_400Regular' },
  bubble: { maxWidth: '78%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, gap: 2 },
  bubbleMine: { alignSelf: 'flex-end', backgroundColor: colors.light.primary },
  bubbleOther: { alignSelf: 'flex-start', backgroundColor: colors.light.secondary },
  senderName: { fontSize: 10, fontWeight: '600', color: colors.light.mutedForeground, fontFamily: 'Inter_600SemiBold' },
  bubbleText: { fontSize: 14, color: colors.light.foreground, fontFamily: 'Inter_400Regular' },
  inputRow: { flexDirection: 'row', gap: 10, paddingTop: 10, alignItems: 'center' },
  chatInput: {
    flex: 1, backgroundColor: colors.light.input, borderRadius: 20,
    borderWidth: 1, borderColor: colors.light.border,
    paddingHorizontal: 14, paddingVertical: 10,
    color: colors.light.foreground, fontSize: 14, fontFamily: 'Inter_400Regular',
  },
  sendBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: colors.light.primary, alignItems: 'center', justifyContent: 'center',
  },
  chatAttachBtn: {
    width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: colors.light.border,
  },
  chatAttachmentImage: { width: 180, height: 120, borderRadius: 10, marginTop: 4 },
  chatAttachmentName: { fontSize: 13, textDecorationLine: 'underline', marginTop: 4 },
  // Modals
  modalOverlay: {
    flex: 1, backgroundColor: '#00000090',
    alignItems: 'center', justifyContent: 'center', padding: 20,
  },
  modalCard: {
    backgroundColor: colors.light.card, borderRadius: colors.radius + 4,
    padding: 24, width: '100%', gap: 14,
    borderWidth: 1, borderColor: colors.light.border,
  },
  modalTitle: { fontSize: 20, fontWeight: '700', color: colors.light.foreground, fontFamily: 'Inter_700Bold', textAlign: 'center' },
  modalSubtitle: { fontSize: 14, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 20 },
  // Verify
  verifyErrorBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.light.destructive + '18', borderRadius: 8,
    paddingHorizontal: 12, paddingVertical: 8,
  },
  verifyErrorText: { fontSize: 13, color: colors.light.destructive, fontFamily: 'Inter_400Regular' },
  codesRow: { flexDirection: 'row', gap: 12, justifyContent: 'center' },
  codeOption: {
    flex: 1, height: 70, borderRadius: colors.radius,
    backgroundColor: colors.light.secondary, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: colors.light.border,
  },
  codeOptionError: { borderColor: colors.light.destructive + '60' },
  codeOptionText: { fontSize: 28, fontWeight: '900', color: colors.light.foreground, fontFamily: 'Inter_700Bold' },
  modalCancelBtn: { alignItems: 'center', paddingVertical: 4 },
  modalCancelText: { fontSize: 14, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular' },
  // Stars
  starsRow: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  star: { fontSize: 44, color: colors.light.border },
  starActive: { color: '#FFB800' },
  ratingLabel: { textAlign: 'center', fontSize: 14, color: colors.light.foreground, fontFamily: 'Inter_600SemiBold' },
  // Waze button
  wazeBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1.5, borderColor: '#00BBEE',
    borderRadius: colors.radius, paddingVertical: 12,
    backgroundColor: '#00BBEE18',
  },
  wazeIcon: { fontSize: 18 },
  wazeBtnText: { fontSize: 14, fontWeight: '600', color: '#00BBEE', fontFamily: 'Inter_600SemiBold' },
  // Price report
  priceReportInput: {
    backgroundColor: colors.light.input, borderRadius: colors.radius,
    borderWidth: 1, borderColor: colors.light.border,
    paddingHorizontal: 16, paddingVertical: 14,
    fontSize: 22, fontWeight: '700', color: colors.light.foreground,
    fontFamily: 'Inter_700Bold', textAlign: 'center',
  },
  priceReportNote: { fontSize: 12, color: colors.light.mutedForeground, fontFamily: 'Inter_400Regular', textAlign: 'center' },
});
