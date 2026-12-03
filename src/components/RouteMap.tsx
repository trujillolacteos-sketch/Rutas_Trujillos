import React, { useEffect, useState, useRef, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, Circle, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet-routing-machine';
import { PlannedVisit } from '../types';
import { Navigation } from 'lucide-react';

// Decodificador ligero de polilíneas OSRM (precisión 5) - 100% funcional sin conexión
function decodePolyline(encoded: string): [number, number][] {
  if (!encoded) return [];
  const points: [number, number][] = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;

  while (index < len) {
    let b: number;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
}

// Fix for default marker icons in Leaflet with React
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

// Custom icons
const createIcon = (color: string) => {
  return new L.Icon({
    iconUrl: `https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-${color}.png`,
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34],
    shadowSize: [41, 41]
  });
};

const blueIcon = createIcon('blue');
const greenIcon = createIcon('green');
const redIcon = createIcon('red');
const greyIcon = createIcon('grey');
const goldIcon = createIcon('gold'); // Current location

function getDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3; // metres
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Determina el nivel de zoom dinámico del visor según velocidad y distancia al destino:
 * - Alta velocidad (> 80 km/h en autopista/carretera): se abre el visor (zoom 14.0) para tener visión panorámica y anticipar curvas/cruces.
 * - Vía rápida / libramiento (60 a 80 km/h): zoom 15.0.
 * - Avenida principal (40 a 60 km/h): zoom 16.0.
 * - Calle urbana / colonia (20 a 40 km/h): zoom 17.0.
 * - Baja velocidad (8 a 20 km/h): zoom 17.5.
 * - Muy despacio (< 8 km/h) o detenido frente a clientes: zoom 18.5 (acercamiento máximo para que los clientes amontonados se separen claramente, se distinga el destino y la ruta).
 * - Prioridad por proximidad al destino: si está a menos de 80m, zoom 18.5; si está a menos de 180m, zoom 18.0.
 */
export function calculateAdaptiveZoom(
  speedKmh: number,
  distanceToDestinationMeters?: number | null
): number {
  if (distanceToDestinationMeters !== null && distanceToDestinationMeters !== undefined && distanceToDestinationMeters > 0) {
    if (distanceToDestinationMeters <= 80) return 18.5;
    if (distanceToDestinationMeters <= 180) return 18.0;
  }

  if (speedKmh > 80) {
    return 14.0;
  } else if (speedKmh > 60) {
    return 15.0;
  } else if (speedKmh > 40) {
    return 16.0;
  } else if (speedKmh > 20) {
    return 17.0;
  } else if (speedKmh > 8) {
    return 17.5;
  } else {
    return 18.5;
  }
}

// Component to handle dynamic map centering & speed-adaptive zoom
function MapUpdater({ 
  center, 
  targetZoom,
  isUserInteracting,
  setIsUserInteracting 
}: { 
  center: [number, number] | null;
  targetZoom: number;
  isUserInteracting: boolean;
  setIsUserInteracting: (val: boolean) => void;
}) {
  const map = useMap();
  const isFirstRef = useRef(true);
  const lastTargetZoomRef = useRef(targetZoom);
  const userInteractedTimeoutRef = useRef<any>(null);
  const isProgrammaticMoveRef = useRef(false);

  // Detectar interacción manual del usuario (arrastre, pellizco o botones +/- de zoom)
  // Otorga 15 segundos completos para explorar libremente y reinicia el reloj en cada movimiento manual
  useEffect(() => {
    const scheduleResume = () => {
      if (isProgrammaticMoveRef.current) return;
      setIsUserInteracting(true);
      if (userInteractedTimeoutRef.current) {
        clearTimeout(userInteractedTimeoutRef.current);
      }
      // Reanuda el seguimiento automático tras 15 segundos sin interacción manual
      userInteractedTimeoutRef.current = setTimeout(() => {
        setIsUserInteracting(false);
      }, 15000);
    };

    const handleMoveEnd = () => {
      if (isProgrammaticMoveRef.current) {
        isProgrammaticMoveRef.current = false;
      }
    };

    map.on('dragstart', scheduleResume);
    map.on('drag', scheduleResume);
    map.on('dragend', scheduleResume);
    map.on('zoomstart', scheduleResume);
    map.on('zoomend', scheduleResume);
    map.on('moveend', handleMoveEnd);

    return () => {
      map.off('dragstart', scheduleResume);
      map.off('drag', scheduleResume);
      map.off('dragend', scheduleResume);
      map.off('zoomstart', scheduleResume);
      map.off('zoomend', scheduleResume);
      map.off('moveend', handleMoveEnd);
      if (userInteractedTimeoutRef.current) {
        clearTimeout(userInteractedTimeoutRef.current);
      }
    };
  }, [map, setIsUserInteracting]);

  // Actualizar posición y zoom adaptativo dinámicamente
  useEffect(() => {
    if (!center) return;

    if (isFirstRef.current) {
      isProgrammaticMoveRef.current = true;
      map.setView(center, targetZoom);
      lastTargetZoomRef.current = targetZoom;
      isFirstRef.current = false;
      setTimeout(() => { isProgrammaticMoveRef.current = false; }, 350);
      return;
    }

    // Si el usuario está explorando el mapa manualmente, respetar su vista durante 15 s
    if (isUserInteracting) return;

    const currentZoom = map.getZoom();
    const zoomDiff = Math.abs(currentZoom - targetZoom);

    // Si el cambio de zoom es perceptible (>= 0.4 niveles), usar flyTo suave
    if (zoomDiff >= 0.4) {
      isProgrammaticMoveRef.current = true;
      map.flyTo(center, targetZoom, {
        animate: true,
        duration: 1.2,
        easeLinearity: 0.25,
      });
      lastTargetZoomRef.current = targetZoom;
      setTimeout(() => { isProgrammaticMoveRef.current = false; }, 1400);
    } else {
      // Si el zoom no ha cambiado significativamente, desplazar suavemente
      isProgrammaticMoveRef.current = true;
      map.panTo(center, { animate: true, duration: 0.8 });
      setTimeout(() => { isProgrammaticMoveRef.current = false; }, 950);
    }
  }, [center, targetZoom, isUserInteracting, map]);

  return null;
}

// Función para seleccionar la mejor voz masculina en español
function getMaleSpanishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const esVoices = voices.filter(v => v.lang.startsWith('es'));
  if (esVoices.length === 0) return null;

  // Buscar nombres de voces masculinas comunes en español (Google, Microsoft, Apple, Android)
  const maleKeywords = ['jorge', 'raul', 'raúl', 'pablo', 'diego', 'carlos', 'miguel', 'david', 'male', 'hombre', 'enrique', 'alvaro', 'álvaro', 'alonso', 'manuel', 'antonio'];
  const maleVoice = esVoices.find(v => {
    const nameLow = v.name.toLowerCase();
    return maleKeywords.some(k => nameLow.includes(k));
  });

  if (maleVoice) return maleVoice;

  // Priorizar español México
  const esMx = esVoices.find(v => v.lang.includes('MX'));
  return esMx || esVoices[0];
}

// Convertir instrucciones a un tono coloquial y natural de copiloto repartidor con anticipación temprana
function formatColloquialInstruction(rawText: string, distanceMeters: number, stage: 'lejana' | 'media' | 'inmediata'): string {
  let text = rawText.trim();

  // Limpiar cardinales y formalismos excesivos
  text = text.replace(/(Ve|Vaya|Dirígete|Diríjase|Continúa) (hacia el|al) (norte|sur|este|oeste|noreste|noroeste|sureste|suroeste)( por)?/gi, 'Sigue derecho');
  text = text.replace(/(norte|sur|este|oeste|noreste|noroeste|sureste|suroeste)/gi, '');
  text = text.replace(/gire a la (derecha|izquierda)/gi, 'vuelta a la $1');
  text = text.replace(/gira a la (derecha|izquierda)/gi, 'vuelta a la $1');
  text = text.replace(/doble a la (derecha|izquierda)/gi, 'vuelta a la $1');
  text = text.replace(/en la rotonda tome la/gi, 'en la glorieta toma la');

  const roundDist = Math.max(50, Math.round(distanceMeters / 50) * 50);

  if (stage === 'lejana') {
    if (/vuelta a la derecha/i.test(text)) {
      const rest = text.replace(/.*?vuelta a la derecha( en| por)?/i, '').trim();
      return `Ojo, en ${roundDist} metros nos abrimos para dar vuelta a la derecha${rest ? ' en ' + rest : ''}.`;
    }
    if (/vuelta a la izquierda/i.test(text)) {
      const rest = text.replace(/.*?vuelta a la izquierda( en| por)?/i, '').trim();
      return `Ojo, en ${roundDist} metros nos abrimos para dar vuelta a la izquierda${rest ? ' en ' + rest : ''}.`;
    }
    if (/glorieta|rotonda/i.test(text)) {
      return `En ${roundDist} metros entramos a la glorieta.`;
    }
    return `Sigue derecho por ${roundDist} metros.`;
  } else if (stage === 'media') {
    if (/vuelta a la derecha/i.test(text)) {
      const rest = text.replace(/.*?vuelta a la derecha( en| por)?/i, '').trim();
      return `En la esquina vuelta a la derecha${rest ? ' en ' + rest : ''}.`;
    }
    if (/vuelta a la izquierda/i.test(text)) {
      const rest = text.replace(/.*?vuelta a la izquierda( en| por)?/i, '').trim();
      return `En la esquina vuelta a la izquierda${rest ? ' en ' + rest : ''}.`;
    }
    if (/glorieta|rotonda/i.test(text)) {
      return `Entrando a la glorieta.`;
    }
    return `Sigue derecho.`;
  } else {
    // Inmediata (< 45 m)
    if (/vuelta a la derecha/i.test(text)) {
      return `Aquí a la derecha.`;
    }
    if (/vuelta a la izquierda/i.test(text)) {
      return `Aquí a la izquierda.`;
    }
    if (/glorieta|rotonda/i.test(text)) {
      return `Toma la salida aquí.`;
    }
    return text;
  }
}

// Component to handle turn-by-turn routing
function RoutingMachine({ start, end, isMuted, voiceVolume }: { start: [number, number] | null, end: [number, number] | null, isMuted?: boolean, voiceVolume?: number }) {
  const map = useMap();
  const routingControlRef = React.useRef<any>(null);
  const lastInstructionRef = React.useRef<string | null>(null);
  const lastRoutedStartRef = React.useRef<[number, number] | null>(null);
  const lastRoutedEndRef = React.useRef<[number, number] | null>(null);

  useEffect(() => {
    if (!start || !end) return;

    if (!routingControlRef.current) {
      lastRoutedStartRef.current = start;
      lastRoutedEndRef.current = end;
      // @ts-ignore
      routingControlRef.current = L.Routing.control({
        waypoints: [
          L.latLng(start[0], start[1]),
          L.latLng(end[0], end[1])
        ],
        show: false,
        collapsible: false,
        // @ts-ignore
        language: 'es',
        routeWhileDragging: false,
        addWaypoints: false,
        fitSelectedRoutes: false,
        showAlternatives: false,
        lineOptions: {
          styles: [{ color: '#3b82f6', weight: 5, opacity: 0.8 }],
          extendToWaypoints: true,
          missingRouteTolerance: 0
        },
        createMarker: () => null // Hide default markers since we have our own
      }).addTo(map);

      routingControlRef.current.on('routesfound', function(e: any) {
        const routes = e.routes;
        if (routes && routes.length > 0) {
          const instructions = routes[0].instructions;
          if (instructions && instructions.length > 0) {
            const currentInstruction = instructions[0];
            const dist = currentInstruction.distance;
            const instructionText = currentInstruction.text;
            
            // Distancia total restante al punto final (cliente)
            const remainingDistToEnd = getDistance(start[0], start[1], end[0], end[1]);

            let stage = '';
            let textToSpeak = '';

            // 1. Llegada inmediata al cliente (< 35 metros)
            if (remainingDistToEnd < 35) {
              stage = 'llegada';
              textToSpeak = 'Listo, llegamos con el cliente.';
            } else if (dist <= 45) {
              // 2. Giro o maniobra inmediata (< 45 metros)
              stage = 'inmediata';
              textToSpeak = formatColloquialInstruction(instructionText, dist, 'inmediata');
            } else if (dist > 70 && dist <= 200) {
              // 3. Anticipación de esquina (70 a 200 metros)
              stage = 'media';
              textToSpeak = formatColloquialInstruction(instructionText, dist, 'media');
            } else if (dist > 250 && dist <= 600) {
              // 4. Anticipación lejana con tiempo de sobra (250 a 600 metros)
              stage = 'lejana';
              textToSpeak = formatColloquialInstruction(instructionText, dist, 'lejana');
            }
            
            const stageKey = instructionText + '|' + stage;
            
            if (textToSpeak && stageKey !== lastInstructionRef.current) {
              lastInstructionRef.current = stageKey;
              
              if ('speechSynthesis' in window && !isMuted) {
                window.speechSynthesis.cancel();
                const utterance = new SpeechSynthesisUtterance(textToSpeak);
                
                // Asignar voz masculina en español
                const maleVoice = getMaleSpanishVoice();
                if (maleVoice) utterance.voice = maleVoice;
                utterance.lang = maleVoice?.lang || 'es-MX';
                utterance.pitch = 0.88; // Tono más grave / masculino
                utterance.rate = 1.05;  // Ritmo natural y dinámico de copiloto
                utterance.volume = voiceVolume !== undefined ? voiceVolume : 1.0;
                
                window.speechSynthesis.speak(utterance);
              }
            }
          }
        }
      });
    } else {
      const dist = lastRoutedStartRef.current ? getDistance(start[0], start[1], lastRoutedStartRef.current[0], lastRoutedStartRef.current[1]) : 1000;
      const endChanged = !lastRoutedEndRef.current || lastRoutedEndRef.current[0] !== end[0] || lastRoutedEndRef.current[1] !== end[1];
      
      // Optimización de datos y recursos:
      // - Si cambió el cliente destino, recalcular de inmediato.
      // - Si es el mismo destino, SOLO recalcular cuando el vehículo realmente se desplazó > 35 m y pasaron >= 12 s (nunca recalculando estando detenido).
      const now = Date.now();
      const timeSinceLast = (window as any)._lastRoutedTime ? now - (window as any)._lastRoutedTime : 15000;
      if (endChanged || (dist > 35 && timeSinceLast > 12000)) {
        (window as any)._lastRoutedTime = now;
        lastRoutedStartRef.current = start;
        lastRoutedEndRef.current = end;
        routingControlRef.current.setWaypoints([
          L.latLng(start[0], start[1]),
          L.latLng(end[0], end[1])
        ]);
      }
    }
  }, [map, start?.[0], start?.[1], end?.[0], end?.[1]]);

  useEffect(() => {
    return () => {
      if (routingControlRef.current) {
        try {
          const control = routingControlRef.current;
          routingControlRef.current = null;
          
          if (map && (control as any)._map) {
             control.setWaypoints([]);
             map.removeControl(control);
          }
        } catch (e) {
          console.warn("Leaflet routing cleanup error:", e);
        }
      }
    };
  }, [map]);

  return null;
}

interface RouteMapProps {
  visits: PlannedVisit[];
  activeVisit?: PlannedVisit;
  userLocation: [number, number] | null;
  isMuted?: boolean;
  voiceVolume?: number;
  userSpeed?: number | null;
  routeGeometries?: Record<string, string>;
  routeMetrics?: Record<string, {
    realDistanceKm: number;
    realDurationMin: number;
    linearDistanceKm: number;
    source: 'osrm' | 'haversine';
    stopsCount: number;
  }>;
  selectedDay?: string;
}

export default function RouteMap({ 
  visits, 
  activeVisit, 
  userLocation, 
  isMuted, 
  voiceVolume,
  userSpeed,
  routeGeometries,
  routeMetrics,
  selectedDay
}: RouteMapProps) {
  const [center, setCenter] = useState<[number, number]>([20.659698, -103.349609]); // Default Guadalajara
  const [isUserInteracting, setIsUserInteracting] = useState(false);
  const [internalSpeed, setInternalSpeed] = useState<number>(0);
  const lastLocationRef = useRef<{ lat: number; lng: number; time: number } | null>(null);

  // Estimación interna de velocidad como respaldo en caso de que userSpeed sea nulo
  useEffect(() => {
    if (!userLocation) return;
    const now = Date.now();
    if (lastLocationRef.current) {
      const dt = (now - lastLocationRef.current.time) / 1000;
      if (dt > 0.4 && dt < 45) {
        const d = getDistance(lastLocationRef.current.lat, lastLocationRef.current.lng, userLocation[0], userLocation[1]);
        if (d >= 2) {
          const spd = (d / dt) * 3.6;
          setInternalSpeed(spd);
        } else {
          setInternalSpeed(0);
        }
      }
    }
    lastLocationRef.current = { lat: userLocation[0], lng: userLocation[1], time: now };
  }, [userLocation]);

  const effectiveSpeed = userSpeed !== undefined && userSpeed !== null ? userSpeed : internalSpeed;

  // Distancia restante al destino activo
  const distanceToDestination = (activeVisit && activeVisit.lat !== 0 && activeVisit.lng !== 0 && userLocation)
    ? getDistance(userLocation[0], userLocation[1], activeVisit.lat, activeVisit.lng)
    : null;

  // Nivel de zoom calculado adaptativamente (abre en velocidad alta, acerca en velocidad baja)
  const targetZoom = calculateAdaptiveZoom(effectiveSpeed, distanceToDestination);

  useEffect(() => {
    if (activeVisit && activeVisit.lat !== 0 && activeVisit.lng !== 0) {
      setCenter([activeVisit.lat, activeVisit.lng]);
    } else if (visits.length > 0 && visits[0].lat !== 0) {
      setCenter([visits[0].lat, visits[0].lng]);
    }
  }, [activeVisit, visits]);

  // Group visits by routeId to draw separate polylines (and resolve day per route)
  const groupedVisits: Record<string, { routeId: number; day: string; coords: [number, number][] }> = {};
  visits.forEach(v => {
    if (v.lat !== 0 && v.lng !== 0) {
      const dayKey = selectedDay || v.day || '';
      const groupKey = `${v.routeId}_${dayKey}`;
      if (!groupedVisits[groupKey]) {
        groupedVisits[groupKey] = { routeId: v.routeId, day: dayKey, coords: [] };
      }
      groupedVisits[groupKey].coords.push([v.lat, v.lng]);
    }
  });

  // Decodificar geometrías viales reales cacheadas (100% offline-friendly)
  const decodedRoadPaths = useMemo(() => {
    const out: Record<string, [number, number][]> = {};
    if (!routeGeometries) return out;
    Object.keys(groupedVisits).forEach((gk) => {
      const encoded = routeGeometries[gk];
      if (encoded) {
        const pts = decodePolyline(encoded);
        if (pts.length > 1) out[gk] = pts;
      }
    });
    return out;
  }, [routeGeometries, visits, selectedDay]);

  // Resumen agregado de kilómetros reales y tiempo estimado para las rutas visibles
  const visibleRoadSummary = useMemo(() => {
    if (!routeMetrics) return null;
    let totalKm = 0;
    let totalMin = 0;
    let matched = 0;
    let isOsrm = false;
    Object.keys(groupedVisits).forEach((gk) => {
      const m = routeMetrics[gk];
      if (m) {
        totalKm += m.realDistanceKm || 0;
        totalMin += m.realDurationMin || 0;
        matched++;
        if (m.source === 'osrm') isOsrm = true;
      }
    });
    if (matched === 0) return null;
    const hrs = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    return {
      km: totalKm.toFixed(1),
      timeStr: hrs > 0 ? `${hrs}h ${mins}m` : `${mins} min`,
      isOsrm
    };
  }, [routeMetrics, visits, selectedDay]);

  const polylineColors = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#e11d48', '#0891b2'];

  return (
    <div className="relative w-full h-full">
      <MapContainer 
        center={center} 
        zoom={14} 
        zoomSnap={0.5}
        zoomDelta={0.5}
        className="w-full h-full z-0"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
        />
        
        <MapUpdater 
          center={userLocation || center} 
          targetZoom={targetZoom}
          isUserInteracting={isUserInteracting}
          setIsUserInteracting={setIsUserInteracting}
        />

        {/* Polylines: siempre sobre vías reales habilitadas (respaldo offline silencioso si no hay geometría cacheada) */}
        {Object.entries(groupedVisits).map(([groupKey, group], index) => {
          const color = polylineColors[index % polylineColors.length];
          const roadCoords = decodedRoadPaths[groupKey];
          if (roadCoords && roadCoords.length > 1) {
            return (
              <React.Fragment key={`road-${groupKey}`}>
                <Polyline
                  positions={roadCoords}
                  color="#ffffff"
                  weight={7}
                  opacity={0.75}
                />
                <Polyline
                  positions={roadCoords}
                  color={color}
                  weight={4}
                  opacity={0.9}
                />
              </React.Fragment>
            );
          }
          return (
            <Polyline 
              key={`route-${groupKey}`}
              positions={group.coords} 
              color={color} 
              weight={2.5} 
              opacity={0.65} 
              dashArray="5, 8" 
            />
          );
        })}

        {/* Individual turn-by-turn route to the active visit */}
        {activeVisit && activeVisit.lat !== 0 && activeVisit.lng !== 0 && userLocation && (
          <RoutingMachine start={userLocation} end={[activeVisit.lat, activeVisit.lng]} isMuted={isMuted} voiceVolume={voiceVolume} />
        )}

        {/* Geofence estricto de 20 metros para llegada con el cliente */}
        {activeVisit && activeVisit.lat !== 0 && activeVisit.lng !== 0 && (
          <Circle 
            center={[activeVisit.lat, activeVisit.lng]} 
            radius={20}
            pathOptions={{ color: '#10b981', fillColor: '#10b981', fillOpacity: 0.22, weight: 2 }}
          />
        )}

        {/* Markers for visits */}
        {visits.map((visit, index) => {
          if (visit.lat === 0 || visit.lng === 0) return null;
          
          let icon = greyIcon;
          const isActive = visit.id === activeVisit?.id;
          if (visit.status === 'PENDIENTE') {
            icon = isActive ? blueIcon : redIcon;
          } else if (visit.status === 'SURTIDO' || visit.status === 'VISITADO') {
            icon = greenIcon;
          }

          return (
            <Marker 
              key={visit.id} 
              position={[visit.lat, visit.lng]} 
              icon={icon}
              zIndexOffset={isActive ? 1000 : 1}
            >
              <Popup>
                <div className="font-bold">{index + 1}. {visit.clientName}</div>
                <div className="text-xs text-gray-500">{visit.status}</div>
                {isActive && (
                  <div className="text-xs font-bold text-blue-600 mt-1">🎯 Destino Actual</div>
                )}
              </Popup>
            </Marker>
          );
        })}

        {/* User Location Marker */}
        {userLocation && (
          <Marker position={userLocation} icon={goldIcon} zIndexOffset={1200}>
            <Popup>
              <div className="font-bold text-center">
                🚗 Tu Vehículo
                <div className="text-xs text-slate-500 font-normal mt-0.5">
                  Velocidad: {Math.round(effectiveSpeed)} km/h
                </div>
              </div>
            </Popup>
          </Marker>
        )}
      </MapContainer>

      {/* Pill flotante discreto con distancia y tiempo real por vías habilitadas */}
      {visibleRoadSummary && (
        <div className="absolute top-3 left-14 z-[999] pointer-events-none flex items-center gap-1.5">
          <div className="bg-white/95 backdrop-blur-md text-slate-800 px-3 py-1.5 rounded-2xl shadow-lg border border-slate-200/80 flex items-center gap-2 text-xs font-bold">
            <span className={`w-2 h-2 rounded-full ${visibleRoadSummary.isOsrm ? 'bg-emerald-500' : 'bg-amber-400'}`}></span>
            <span>{visibleRoadSummary.km} km</span>
            <span className="text-slate-300">•</span>
            <span className="text-slate-600">{visibleRoadSummary.timeStr}</span>
          </div>
        </div>
      )}

      {/* Indicador visual flotante de velocidad y modo de zoom adaptativo */}
      {userLocation && (
        <div className="absolute top-3 right-3 z-[999] pointer-events-none flex flex-col items-end gap-1">
          <div className="bg-slate-900/90 backdrop-blur-md text-white px-3 py-1.5 rounded-2xl shadow-xl border border-slate-700/60 flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${effectiveSpeed > 10 ? 'bg-emerald-400 animate-pulse' : 'bg-blue-400'}`}></span>
            <span className="text-xs font-mono font-bold tracking-tight">
              {Math.round(effectiveSpeed)} <span className="text-[10px] text-slate-300">km/h</span>
            </span>
            <span className="text-[10px] text-slate-300 font-medium border-l border-slate-700 pl-2">
              {effectiveSpeed > 75 
                ? '🔭 Carretera (Abierto)' 
                : effectiveSpeed > 40 
                ? '🚗 Vía Rápida' 
                : effectiveSpeed > 15 
                ? '🏘️ Urbano' 
                : '🔍 Detalle Clientes'}
            </span>
          </div>
        </div>
      )}

      {/* Botón flotante para recentrar cuando el usuario arrastra el mapa manualmente */}
      {isUserInteracting && userLocation && (
        <button
          onClick={() => setIsUserInteracting(false)}
          className="absolute bottom-6 right-4 z-[999] bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 rounded-full shadow-2xl flex items-center gap-2 text-xs font-bold transition-all transform active:scale-95 animate-in fade-in"
          title="Recentrar en vehículo y reanudar zoom automático"
        >
          <Navigation className="w-4 h-4 fill-white" />
          <span>Recentrar en Vehículo</span>
        </button>
      )}
    </div>
  );
}
