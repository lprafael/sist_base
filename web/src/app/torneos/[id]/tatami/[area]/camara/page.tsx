"use client";
/**
 * /torneos/[id]/tatami/[area]/camara/page.tsx
 * 
 * Estación de Cámara Web Nativa para Tatami (Sin OBS)
 * 
 * Características:
 *  1. Captura cámara web o celular directamente en el navegador (1080p @ 60/30fps).
 *  2. Mantiene un Búfer Circular en memoria RAM de los últimos 45 segundos (MediaRecorder).
 *  3. Se conecta al WebSocket del tatami/combate.
 *  4. Al recibir el evento VR_SOLICITADO del árbitro, empaqueta el clip automáticamente
 *     y lo sube a la API para que el Juez VR lo reproduzca en su tablet en 1 segundo.
 *  5. Incluye botón de "Generar Replay Manual" para pruebas inmediatas.
 */
import React, { useState, useEffect, useRef, useCallback } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { authHeaders } from "@/lib/session";
import {
  Camera,
  Video,
  Wifi,
  WifiOff,
  RotateCw,
  Maximize2,
  Minimize2,
  CheckCircle2,
  AlertCircle,
  Clock,
  Sparkles,
  Layers,
  Settings,
  ChevronRight,
  ShieldCheck
} from "lucide-react";

const getApiUrl = () => {
  if (typeof window !== "undefined" && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
    return "https://api.micancha.com.py";
  }
  return process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";
};
const API_URL = getApiUrl();
const WS_URL  = API_URL.replace(/^http/, "ws");

const BUFFER_MAX_SECONDS = 15; // Últimos 15s en memoria (~2.5 MB para subida en 1-2s)

interface VideoChunk {
  blob: Blob;
  timestamp: number;
}

export default function TatamiCameraStation() {
  const params = useParams();
  const searchParams = useSearchParams();
  const torneoId = params.id as string;
  const area = params.area as string;
  const queryMatchId = searchParams.get("matchId");

  // Estado del combate
  const [matchId, setMatchId] = useState<string>(queryMatchId || "123");
  const [wsConnected, setWsConnected] = useState<boolean>(false);

  // Cámara y video
  const videoRef = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Búfer rodante en memoria
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<VideoChunk[]>([]);
  const headerBlobRef = useRef<Blob | null>(null);
  const [bufferSeconds, setBufferSeconds] = useState<number>(0);
  const [bufferSizeMB, setBufferSizeMB] = useState<string>("0.0");
  const [isRecordingBuffer, setIsRecordingBuffer] = useState<boolean>(false);

  // Estados de carga y eventos VR
  const [subiendoClip, setSubiendoClip] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>("Iniciando cámara...");
  const [ultimoClipEnviado, setUltimoClipEnviado] = useState<string | null>(null);
  const [vrAlerta, setVrAlerta] = useState<{ activo: boolean; color: string; tipo: string } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const uploadingRef = useRef<boolean>(false);
  const lastReviewIdRef = useRef<number | null>(null);

  // Estado sincronizado del cronómetro y marcador para embeber (burn-in) en cada frame del video VR
  const hudRef = useRef<{
    timerMs: number;
    corriendo: boolean;
    lastTick: number;
    akaPts: number;
    aoPts: number;
  }>({
    timerMs: 120_000,
    corriendo: false,
    lastTick: typeof performance !== "undefined" ? performance.now() : 0,
    akaPts: 0,
    aoPts: 0,
  });
  const [hudDisplay, setHudDisplay] = useState<{ tiempo: string; corriendo: boolean; aka: number; ao: number }>({
    tiempo: "02:00.0",
    corriendo: false,
    aka: 0,
    ao: 0,
  });

  // Cargar duración y marcador iniciales del combate desde DB al abrir la cámara
  useEffect(() => {
    if (!torneoId || !matchId || matchId === "123") return;
    fetch(`${API_URL}/cancha/torneos/${torneoId}/partidos`)
      .then((r) => (r.ok ? r.json() : []))
      .then((lista) => {
        if (!Array.isArray(lista)) return;
        const m = lista.find((p: any) => String(p.id) === String(matchId));
        if (!m) return;
        const rawSt = m.estadisticas || {};
        const st = typeof rawSt === "string" ? (() => { try { return JSON.parse(rawSt); } catch { return {}; } })() : rawSt;
        const dur = typeof st?.duracion_combate === "number" ? st.duracion_combate : 120;
        const akaP = st?.local?.puntos ?? m.goles_local ?? 0;
        const aoP = st?.visitante?.puntos ?? m.goles_visitante ?? 0;
        hudRef.current.timerMs = dur * 1000;
        hudRef.current.akaPts = akaP;
        hudRef.current.aoPts = aoP;
        const mStr = String(Math.floor(dur / 60)).padStart(2, "0");
        const sStr = String(dur % 60).padStart(2, "0");
        setHudDisplay({ tiempo: `${mStr}:${sStr}.0`, corriendo: false, aka: akaP, ao: aoP });
      })
      .catch(() => {});
  }, [torneoId, matchId]);

  /* ─── 0. Utilidades de Encabezado Multimedia (WebM y MP4) ─────── */
  const extractInitHeader = useCallback(async (blob: Blob, mime: string): Promise<Blob> => {
    try {
      const buffer = await blob.arrayBuffer();
      const bytes = new Uint8Array(buffer);

      if (mime.includes("mp4")) {
        // En fragmented MP4, buscar primera caja 'moof'
        for (let i = 4; i < bytes.length - 4; i++) {
          if (
            bytes[i] === 0x6d &&
            bytes[i + 1] === 0x6f &&
            bytes[i + 2] === 0x6f &&
            bytes[i + 3] === 0x66
          ) {
            return blob.slice(0, i - 4, mime);
          }
        }
      } else {
        // En WebM, buscar el primer Cluster ID: [0x1F, 0x43, 0xB6, 0x75]
        for (let i = 0; i < bytes.length - 3; i++) {
          if (
            bytes[i] === 0x1f &&
            bytes[i + 1] === 0x43 &&
            bytes[i + 2] === 0xb6 &&
            bytes[i + 3] === 0x75
          ) {
            return blob.slice(0, i, mime);
          }
        }
      }
    } catch (e) {
      console.warn("[Cámara] No se pudo extraer encabezado inicial, usando blob completo:", e);
    }
    return blob;
  }, []);

  /* ─── 1. Detectar cámaras disponibles ─────────────────────────── */
  const listarDispositivos = useCallback(async () => {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const videoDevs = devs.filter((d) => d.kind === "videoinput");
      setDevices(videoDevs);
      if (videoDevs.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(videoDevs[0].deviceId);
      }
    } catch (err) {
      console.warn("No se pudieron listar cámaras:", err);
    }
  }, [selectedDeviceId]);

  /* ─── 2. Iniciar Cámara ───────────────────────────────────────── */
  const startCamera = useCallback(async (devId?: string) => {
    try {
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      setStatusMessage("Solicitando acceso a la cámara...");

      const constraints: MediaStreamConstraints = {
        audio: false,
        video: devId
          ? { deviceId: { exact: devId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : {
              facingMode: facingMode,
              width: { ideal: 1280, min: 640 },
              height: { ideal: 720, min: 480 },
              frameRate: { ideal: 30 }
            }
      };

      const mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
      setStream(mediaStream);
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
      }
      setCameraActive(true);
      setStatusMessage("Cámara activa. Iniciando búfer circular...");
      await listarDispositivos();
    } catch (err: any) {
      console.error("Error al iniciar cámara:", err);
      setStatusMessage(`Error cámara: ${err.message || "Permiso denegado"}`);
      setCameraActive(false);
    }
  }, [facingMode, stream, listarDispositivos]);

  useEffect(() => {
    startCamera();
    return () => {
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, []);

  /* ─── 3. Iniciar Búfer Circular (MediaRecorder) ─────────────────── */
  useEffect(() => {
    if (!stream || !cameraActive) return;

    let drawInterval: ReturnType<typeof setInterval> | null = null;
    let recordStream: MediaStream = stream;
    let usingCanvas = false;

    try {
      // Compositor Canvas 30fps: graba el video con el cronómetro oficial WKF (décimas) y marcador embebidos en cada frame
      const canvas = document.createElement("canvas");
      const trackSettings = stream.getVideoTracks()[0]?.getSettings?.();
      const rawW = trackSettings?.width || videoRef.current?.videoWidth || 1280;
      const rawH = trackSettings?.height || videoRef.current?.videoHeight || 720;
      const initScale = Math.min(1, 1280 / rawW, 720 / rawH);
      // Dimensiones fijas y pares (nunca redimensionar canvas durante MediaRecorder activo)
      canvas.width = Math.max(2, Math.floor((rawW * initScale) / 2) * 2);
      canvas.height = Math.max(2, Math.floor((rawH * initScale) / 2) * 2);
      const ctx = canvas.getContext("2d");

      if (ctx && typeof canvas.captureStream === "function") {
        let uiCounter = 0;
        const drawFrame = () => {
          const vid = videoRef.current;
          const nowPerf = performance.now();
          const h = hudRef.current;
          if (h.corriendo) {
            const dt = Math.max(0, nowPerf - h.lastTick);
            h.timerMs = Math.max(0, h.timerMs - dt);
            if (h.timerMs <= 0) h.corriendo = false;
          }
          h.lastTick = nowPerf;

          if (vid && vid.readyState >= 2) {
            ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
          } else {
            ctx.fillStyle = "#000000";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }

          // Formatear cronómetro con décimas (MM:SS.d)
          const totalTenths = Math.ceil(h.timerMs / 100);
          const mins = Math.floor(totalTenths / 600);
          const secs = Math.floor((totalTenths % 600) / 10);
          const tenths = totalTenths % 10;
          const timeStr = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;

          // Dibujar HUD oficial WKF en esquina superior izquierda
          const pad = Math.max(12, Math.round(canvas.width * 0.015));
          const boxH = Math.max(44, Math.round(canvas.height * 0.08));
          const boxW = Math.round(boxH * 6.8);
          const fontSizeTime = Math.round(boxH * 0.56);
          const fontSizeMeta = Math.round(boxH * 0.30);

          ctx.save();
          ctx.fillStyle = "rgba(8, 13, 28, 0.85)";
          ctx.strokeStyle = h.timerMs <= 0 ? "#ef4444" : h.timerMs <= 15000 ? "#f59e0b" : "rgba(255,255,255,0.25)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") {
            ctx.roundRect(pad, pad, boxW, boxH, 10);
          } else {
            ctx.rect(pad, pad, boxW, boxH);
          }
          ctx.fill();
          ctx.stroke();

          // Punto de estado (verde corriendo / ámbar pausa / rojo tiempo cumplido)
          const dotR = Math.max(5, Math.round(boxH * 0.12));
          ctx.beginPath();
          ctx.arc(pad + dotR * 2.2, pad + boxH / 2, dotR, 0, Math.PI * 2);
          ctx.fillStyle = h.timerMs <= 0 ? "#ef4444" : h.corriendo ? "#22c55e" : "#f59e0b";
          ctx.fill();

          // Cronómetro principal con décimas
          ctx.font = `900 ${fontSizeTime}px ui-monospace, SFMono-Regular, Menlo, monospace`;
          ctx.textBaseline = "middle";
          ctx.fillStyle = h.timerMs <= 0 ? "#f87171" : h.timerMs <= 15000 ? "#fbbf24" : "#ffffff";
          ctx.fillText(timeStr, pad + dotR * 4.2, pad + boxH / 2 + 1);

          // Separador vertical
          const sepX = pad + Math.round(boxW * 0.50);
          ctx.strokeStyle = "rgba(255,255,255,0.2)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(sepX, pad + 8);
          ctx.lineTo(sepX, pad + boxH - 8);
          ctx.stroke();

          // Marcador AKA - AO y estado
          ctx.font = `900 ${fontSizeMeta}px system-ui, sans-serif`;
          ctx.fillStyle = "#f87171";
          ctx.fillText(`AKA ${h.akaPts}`, sepX + 12, pad + boxH * 0.34);
          ctx.fillStyle = "#94a3b8";
          ctx.fillText("·", sepX + Math.round(boxW * 0.19), pad + boxH * 0.34);
          ctx.fillStyle = "#60a5fa";
          ctx.fillText(`AO ${h.aoPts}`, sepX + Math.round(boxW * 0.23), pad + boxH * 0.34);

          ctx.font = `700 ${Math.round(fontSizeMeta * 0.85)}px system-ui, sans-serif`;
          ctx.fillStyle = h.timerMs <= 0 ? "#fca5a5" : h.corriendo ? "#86efac" : "#cbd5e1";
          const statusTxt = h.timerMs <= 0 ? "FIN TIEMPO" : h.corriendo ? `T${area} · EN CURSO` : `T${area} · YAME`;
          ctx.fillText(statusTxt, sepX + 12, pad + boxH * 0.72);
          ctx.restore();

          // Actualizar badge visual en pantalla del celular cada ~200ms
          uiCounter++;
          if (uiCounter % 6 === 0) {
            setHudDisplay({ tiempo: timeStr, corriendo: h.corriendo, aka: h.akaPts, ao: h.aoPts });
          }
        };

        drawFrame();
        drawInterval = setInterval(drawFrame, 33);
        recordStream = canvas.captureStream(30);
        usingCanvas = true;
      }

      // Detectar el mejor MIME type SOLO VIDEO (canvas.captureStream no tiene pista de audio; pedir ",opus" rompe MediaRecorder en Chrome/Android)
      const mimeTypes = usingCanvas
        ? ["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm", "video/mp4"]
        : ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm", "video/mp4"];
      let selectedMime = "";
      for (const m of mimeTypes) {
        if (MediaRecorder.isTypeSupported(m)) {
          selectedMime = m;
          break;
        }
      }

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(recordStream, {
          mimeType: selectedMime || undefined,
          videoBitsPerSecond: 1_500_000 // 1.5 Mbps HD 720p (~2.5 MB por clip de 15s)
        });
      } catch (canvasRecErr) {
        // Fallback automático al stream directo de cámara si el dispositivo no soporta MediaRecorder sobre canvas
        console.warn("Fallback a stream directo de cámara:", canvasRecErr);
        if (drawInterval) {
          clearInterval(drawInterval);
          drawInterval = null;
        }
        recorder = new MediaRecorder(stream, {
          videoBitsPerSecond: 1_500_000
        });
      }

      chunksRef.current = [];
      headerBlobRef.current = null;

      recorder.ondataavailable = async (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          const now = Date.now();

          // Si es el primer fragmento, capturar y congelar el encabezado maestro del contenedor
          if (!headerBlobRef.current) {
            const h = await extractInitHeader(event.data, recorder.mimeType || selectedMime);
            headerBlobRef.current = h;
          }

          chunksRef.current.push({
            blob: event.data,
            timestamp: now
          });

          // Poda del búfer: conservar solo los últimos BUFFER_MAX_SECONDS
          const cutoff = now - BUFFER_MAX_SECONDS * 1000;
          chunksRef.current = chunksRef.current.filter((c) => c.timestamp >= cutoff);

          // Actualizar métricas visuales
          const totalBytes = chunksRef.current.reduce((acc, c) => acc + c.blob.size, 0);
          setBufferSizeMB((totalBytes / (1024 * 1024)).toFixed(1));

          if (chunksRef.current.length > 0) {
            const spanSecs = Math.round(
              (now - chunksRef.current[0].timestamp) / 1000
            );
            setBufferSeconds(Math.min(spanSecs, BUFFER_MAX_SECONDS));
          }
        }
      };

      recorder.start(1000); // Genera 1 chunk por segundo
      mediaRecorderRef.current = recorder;
      setIsRecordingBuffer(true);
      setStatusMessage(`Búfer rodante activo (últimos ${BUFFER_MAX_SECONDS}s en memoria)`);
    } catch (err) {
      console.error("Error al iniciar MediaRecorder:", err);
      setStatusMessage("Error al crear grabador de repeticiones");
    }

    return () => {
      if (drawInterval) clearInterval(drawInterval);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
    };
  }, [stream, cameraActive, extractInitHeader, area]);

  /* ─── 4. Generar y Subir Clip de Video ─────────────────────────── */
  const ensamblarYSubirClip = useCallback(
    async (reviewId?: number, tipoReclamo?: string, colorCompetidor?: string) => {
      if (uploadingRef.current) return;
      if (reviewId && lastReviewIdRef.current === reviewId) return;
      if (chunksRef.current.length === 0) {
        setStatusMessage("⚠️ Búfer vacío: aún no hay cuadros grabados");
        return;
      }

      uploadingRef.current = true;
      if (reviewId) lastReviewIdRef.current = reviewId;
      setSubiendoClip(true);
      setStatusMessage("⚡ Extrayendo últimos segundos del búfer rodante...");

      try {
        const mimeType = mediaRecorderRef.current?.mimeType || "video/webm";
        let replayBlob: Blob;

        // Validar si el primer chunk de la lista ya contiene el encabezado
        const rawBody = new Blob(chunksRef.current.map((c) => c.blob), { type: mimeType });

        if (headerBlobRef.current) {
          // Alinear el inicio de los datos al primer límite de Cluster (WebM) o moof (MP4)
          let cleanBody = rawBody;
          try {
            const sampleSlice = rawBody.slice(0, Math.min(2 * 1024 * 1024, rawBody.size));
            const sampleBuffer = await sampleSlice.arrayBuffer();
            const bytes = new Uint8Array(sampleBuffer);

            let firstDelimIdx = -1;
            if (mimeType.includes("mp4")) {
              for (let i = 4; i < bytes.length - 4; i++) {
                if (
                  bytes[i] === 0x6d &&
                  bytes[i + 1] === 0x6f &&
                  bytes[i + 2] === 0x6f &&
                  bytes[i + 3] === 0x66
                ) {
                  firstDelimIdx = i - 4;
                  break;
                }
              }
            } else {
              for (let i = 0; i < bytes.length - 3; i++) {
                if (
                  bytes[i] === 0x1f &&
                  bytes[i + 1] === 0x43 &&
                  bytes[i + 2] === 0xb6 &&
                  bytes[i + 3] === 0x75
                ) {
                  firstDelimIdx = i;
                  break;
                }
              }
            }

            // Si el cuerpo arranca a mitad de paquete (después de 45s de buffer), alinear
            if (firstDelimIdx > 0) {
              cleanBody = rawBody.slice(firstDelimIdx, rawBody.size, mimeType);
            }
          } catch (e) {
            console.warn("[Cámara] Error al alinear límites de fragmento:", e);
          }

          // Unir el encabezado del contenedor con los clusters limpios
          replayBlob = new Blob([headerBlobRef.current, cleanBody], { type: mimeType });
        } else {
          replayBlob = rawBody;
        }

        const ext = mimeType.includes("mp4") ? ".mp4" : ".webm";
        const filename = `clip_tatami_${area}_${matchId}_${Date.now()}${ext}`;

        const formData = new FormData();
        formData.append("file", replayBlob, filename);

        const urlUpload = `${API_URL}/api/vr/combates/${matchId}/subir-clip${
          reviewId ? `?review_id=${reviewId}` : ""
        }`;

        setStatusMessage("📤 Enviando clip al Juez VR por red local...");
        const res = await fetch(urlUpload, {
          method: "POST",
          headers: authHeaders(),
          body: formData
        });

        const data = await res.json();
        if (res.ok && data.ok) {
          setUltimoClipEnviado(data.clip_url);
          setStatusMessage(
            `✅ Replay enviado al Juez VR (${chunksRef.current.length}s de video)`
          );
        } else {
          setStatusMessage(`⚠️ Error en subida: ${data.detail || "Fallo del servidor"}`);
        }
      } catch (err: any) {
        console.error("Error al subir clip de video:", err);
        setStatusMessage(`❌ Error de conexión al subir clip: ${err.message}`);
      } finally {
        uploadingRef.current = false;
        setSubiendoClip(false);
      }
    },
    [matchId, area]
  );

  /* ─── 5. Conexión WebSocket para Replay Automático ─────────────── */
  useEffect(() => {
    if (!matchId) return;

    let ws: WebSocket | null = null;
    let disposed = false;
    let retryTimer: any = null;
    const connectWS = () => {
      if (disposed) return;
      const sock = new WebSocket(`${WS_URL}/api/vr/ws/${matchId}`);
      ws = sock;
      wsRef.current = sock;

      sock.onopen = () => {
        if (disposed) { try { sock.close(); } catch {} return; }
        setWsConnected(true);
        // Pedir sincronización inmediata del cronómetro y marcador a la Mesa de Control
        try { sock.send(JSON.stringify({ event: "REQUEST_SYNC" })); } catch {}
      };

      sock.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          const h = hudRef.current;

          // Sincronización de cronómetro y puntaje para el burn-in en video VR
          if (msg.event === "TIMER_START" || msg.event === "TIMER_RESUME") {
            if (typeof msg.tiempo === "number") h.timerMs = msg.tiempo * 1000;
            h.corriendo = true;
            h.lastTick = performance.now();
          } else if (msg.event === "TIMER_PAUSE") {
            if (typeof msg.tiempo === "number") h.timerMs = msg.tiempo * 1000;
            h.corriendo = false;
            h.lastTick = performance.now();
          } else if (msg.event === "TIMER_RESET" || msg.event === "TIMER_SYNC") {
            if (typeof msg.tiempo === "number") {
              // Evitar saltos bruscos de décimas si ya estamos corriendo en el mismo segundo
              const targetMs = msg.tiempo * 1000;
              if (!h.corriendo || !msg.corriendo || Math.abs(h.timerMs - targetMs) > 1200) {
                h.timerMs = targetMs;
              }
            }
            if (typeof msg.corriendo === "boolean") h.corriendo = msg.corriendo;
            if (typeof msg.aka === "number") h.akaPts = msg.aka;
            if (typeof msg.ao === "number") h.aoPts = msg.ao;
            h.lastTick = performance.now();
          } else if (msg.event === "SCORE_UPDATE" && msg.state) {
            if (typeof msg.state.local?.puntos === "number") h.akaPts = msg.state.local.puntos;
            if (typeof msg.state.visitante?.puntos === "number") h.aoPts = msg.state.visitante.puntos;
            if (typeof msg.tiempo === "number") h.timerMs = msg.tiempo * 1000;
            if (typeof msg.corriendo === "boolean") h.corriendo = msg.corriendo;
            h.lastTick = performance.now();
          }

          // ALERTA DE VIDEO REVIEW SOLICITADO POR EL ÁRBITRO
          if (msg.event === "VR_SOLICITADO") {
            h.corriendo = false;
            if (typeof msg.tiempo_cronometro === "string" && /^\d{1,2}:\d{2}$/.test(msg.tiempo_cronometro)) {
              const [mm, ss] = msg.tiempo_cronometro.split(":").map(Number);
              h.timerMs = (mm * 60 + ss) * 1000;
            }
            h.lastTick = performance.now();
            setVrAlerta({
              activo: true,
              color: msg.competidor_color,
              tipo: msg.tipo_solicitud
            });

            // DISPARO 100% AUTOMÁTICO: corta y sube el búfer al momento
            ensamblarYSubirClip(msg.review_id, msg.tipo_solicitud, msg.competidor_color);
          }

          if (msg.event === "VR_RESUELTO") {
            setVrAlerta(null);
          }
        } catch {}
      };

      sock.onclose = () => {
        setWsConnected(false);
        if (!disposed) retryTimer = setTimeout(connectWS, 3000);
      };
    };

    connectWS();
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      const s = ws;
      if (s) {
        if (s.readyState === WebSocket.CONNECTING) {
          s.onopen = () => { try { s.close(); } catch {} };
        } else {
          try { s.close(); } catch {}
        }
      }
    };
  }, [matchId, ensamblarYSubirClip]);

  /* ─── 6. Cambiar cámara (Frontal/Trasera) ───────────────────────── */
  const toggleFacingMode = () => {
    setFacingMode((prev) => (prev === "environment" ? "user" : "environment"));
    setTimeout(() => startCamera(), 100);
  };

  /* ─── 7. Modo Pantalla Completa ───────────────────────────────── */
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  return (
    <div className="relative w-screen h-screen bg-black text-white font-sans overflow-hidden select-none flex flex-col justify-between">
      {/* ─── Video Live Preview ─────────────────────────────────── */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="absolute inset-0 w-full h-full object-cover z-0"
      />

      {/* ─── Overlay Sutil de Enfoque Marcial ────────────────────── */}
      <div className="absolute inset-0 pointer-events-none z-10 border-[3px] border-white/10 m-3 rounded-2xl flex items-center justify-center">
        {/* Marcador central de encuadre */}
        <div className="w-16 h-16 border-2 border-white/20 rounded-full flex items-center justify-center">
          <div className="w-2 h-2 bg-red-500 rounded-full animate-ping" />
        </div>
      </div>

      {/* ─── HEADER SUPERIOR ─────────────────────────────────────── */}
      <div className="relative z-20 flex items-center justify-between p-4 bg-gradient-to-b from-black/80 via-black/40 to-transparent backdrop-blur-sm">
        {/* Identificador de Tatami */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-600/90 border border-red-500/50 flex items-center justify-center shadow-lg shadow-red-950/50">
            <Video className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-black uppercase tracking-widest text-red-400">
                Cámara Oficial
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 border border-white/20 font-mono font-bold">
                TATAMI {area}
              </span>
            </div>
            <div className="text-sm font-black tracking-tight text-white flex items-center gap-2">
              <span>Match:</span>
              <input
                type="text"
                value={matchId}
                onChange={(e) => setMatchId(e.target.value)}
                className="w-24 bg-white/10 border border-white/20 rounded px-2 py-0.5 text-xs font-mono font-bold text-amber-300 focus:outline-none focus:border-amber-400"
                title="ID del combate activo"
              />
            </div>
          </div>
        </div>

        {/* Indicadores de Estado */}
        <div className="flex items-center gap-2 flex-wrap justify-end">
          {/* Cronómetro Sincronizado (embebido en el video VR) */}
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-mono font-black ${
              hudDisplay.corriendo
                ? "bg-emerald-950/85 border-emerald-500/60 text-emerald-200"
                : "bg-slate-900/85 border-amber-500/40 text-amber-200"
            }`}
            title="Cronómetro oficial embebido en cada frame del Video Review"
          >
            <span className={`w-2 h-2 rounded-full ${hudDisplay.corriendo ? "bg-emerald-400 animate-pulse" : "bg-amber-400"}`} />
            <span className="text-sm tracking-tight text-white">{hudDisplay.tiempo}</span>
            <span className="text-[10px] font-sans font-bold text-slate-300 border-l border-white/20 pl-2">
              <span className="text-red-400">{hudDisplay.aka}</span>
              {" - "}
              <span className="text-blue-400">{hudDisplay.ao}</span>
            </span>
          </div>

          {/* WebSocket */}
          <div
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-black ${
              wsConnected
                ? "bg-emerald-950/80 border-emerald-500/50 text-emerald-300"
                : "bg-red-950/80 border-red-500/50 text-red-300"
            }`}
          >
            {wsConnected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{wsConnected ? "ONLINE" : "OFFLINE"}</span>
          </div>

          {/* Búfer en RAM */}
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/80 border border-slate-700/60 text-xs font-mono">
            <Clock className="w-3.5 h-3.5 text-blue-400" />
            <span className="font-bold text-blue-300">{bufferSeconds}s</span>
            <span className="text-slate-400 text-[10px]">({bufferSizeMB}MB)</span>
          </div>

          {/* Fullscreen */}
          <button
            onClick={toggleFullscreen}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 transition"
            title="Pantalla completa"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* ─── BANNER DE ALERTA VR EN PROCESO ───────────────────────── */}
      {vrAlerta && (
        <div className="relative z-30 mx-4 bg-gradient-to-r from-amber-500 via-red-600 to-amber-500 p-0.5 rounded-2xl shadow-2xl animate-pulse">
          <div className="bg-slate-950/95 rounded-2xl px-6 py-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-4 h-4 rounded-full bg-red-500 animate-ping" />
              <div>
                <div className="text-xs font-black tracking-widest text-amber-400 uppercase">
                  🎥 VIDEO REVIEW SOLICITADO · ESQUINA {vrAlerta.color?.toUpperCase()}
                </div>
                <div className="text-sm font-bold text-white">
                  Reclamo: {vrAlerta.tipo.replace("_", "-")} — Generando y enviando replay...
                </div>
              </div>
            </div>
            {subiendoClip && (
              <span className="text-xs font-black uppercase text-amber-300 animate-spin">
                ⏳ Subiendo...
              </span>
            )}
          </div>
        </div>
      )}

      {/* ─── FOOTER INFERIOR CON CONTROLES Y FEEDBACK ────────────── */}
      <div className="relative z-20 p-4 bg-gradient-to-t from-black/90 via-black/50 to-transparent backdrop-blur-sm flex flex-col gap-3">
        {/* Barra de Estado Informativo */}
        <div className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-300">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-medium truncate">{statusMessage}</span>
          </div>
          {ultimoClipEnviado && (
            <span className="text-[10px] text-emerald-400 font-mono font-bold hidden sm:inline">
              ✓ Último Replay Transferido
            </span>
          )}
        </div>

        {/* Botones de Acción */}
        <div className="flex items-center justify-between gap-3">
          {/* Selector de cámara si hay más de una */}
          <div className="flex items-center gap-2">
            {devices.length > 1 && (
              <select
                value={selectedDeviceId}
                onChange={(e) => {
                  setSelectedDeviceId(e.target.value);
                  startCamera(e.target.value);
                }}
                className="bg-slate-900 border border-slate-700 text-white text-xs rounded-xl px-3 py-2.5 focus:outline-none focus:border-red-500"
              >
                {devices.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Cámara ${i + 1}`}
                  </option>
                ))}
              </select>
            )}

            {/* Alternar Frontal / Trasera (Móvil) */}
            <button
              onClick={toggleFacingMode}
              className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold transition active:scale-95"
              title="Girar cámara"
            >
              <RotateCw className="w-4 h-4 text-slate-300" />
              <span className="hidden sm:inline">Girar</span>
            </button>
          </div>

          {/* BOTÓN DE DISPARO MANUAL (Para Pruebas Inmediatas) */}
          <button
            onClick={() => ensamblarYSubirClip()}
            disabled={subiendoClip}
            className={`flex items-center gap-2 px-6 py-3 rounded-xl font-black text-xs uppercase tracking-wider transition shadow-xl ${
              subiendoClip
                ? "bg-slate-800 text-slate-500 cursor-not-allowed"
                : "bg-gradient-to-r from-red-600 via-amber-500 to-red-600 text-white hover:opacity-95 active:scale-95 shadow-red-900/40"
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>{subiendoClip ? "Enviando Replay..." : "⚡ Disparar Replay Ahora (Prueba)"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
