"use client";
/**
 * /torneos/[id]/vr-station/page.tsx
 * 
 * Panel del Juez de Video Review — Interfaz táctil para tablet/monitor secundario.
 * El Juez VR usa esta pantalla para:
 *   1. Recibir alertas de solicitud de Video Review por WebSocket
 *   2. Reproducir el clip de video con controles frame-a-frame
 *   3. Emitir veredicto: ACEPTADO (+ puntos), RECHAZADO o MIENAI
 * 
 * Timer de 30 segundos de deliberación reglamentaria.
 */
import React, { useState, useEffect, useRef, useCallback } from "react";
import { useParams } from "next/navigation";
import { authHeaders } from "@/lib/session";

const getApiUrl = () => {
  if (typeof window !== "undefined" && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
    return "https://api.micancha.com.py";
  }
  return process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";
};
const API_URL = getApiUrl();
const WS_URL  = API_URL.replace(/^http/, "ws");

function sanitizeClipUrl(rawUrl: string | null): string | null {
  if (!rawUrl) return null;
  try {
    if (rawUrl.includes("/clips/")) {
      const path = rawUrl.substring(rawUrl.indexOf("/clips/"));
      if (typeof window !== "undefined" && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
        return `https://api.micancha.com.py${path}`;
      } else {
        return `http://localhost:8001${path}`;
      }
    }
  } catch (e) {
    console.warn("Error sanitizing clip URL:", e);
  }
  return rawUrl;
}

/* ─── Types ─────────────────────────────────────────────────────── */
interface VRRequest {
  reviewId: number;
  color: "Aka" | "Ao" | "Blanco" | "Rojo";
  tipo: string;
  tiempo: string;
  reglamento: "WKF" | "ASAM";
  clipUrl: string | null;
}

type Resultado = "ACEPTADO" | "RECHAZADO" | "MIENAI" | null;

/* ─── Constantes ────────────────────────────────────────────────── */
const DELIBERATION_SECS = 30;

/* ─── Panel del Juez VR ─────────────────────────────────────────── */
export default function VRStation() {
  const params = useParams();
  const torneoId = params.id as string;

  const [matchId, setMatchId] = useState<string>("123");
  const [matchInput, setMatchInput] = useState<string>("123");
  const [connected, setConnected] = useState(false);
  const [partidosTorneo, setPartidosTorneo] = useState<any[]>([]);
  const [selectedTatami, setSelectedTatami] = useState<number>(1);

  const [request, setRequest]   = useState<VRRequest | null>(null);
  const [resultado, setResultado] = useState<Resultado>(null);
  const [puntos, setPuntos]     = useState(0);

  // Pestaña Historial VR
  const [activeView, setActiveView] = useState<"vivo" | "historial">("vivo");
  const [historialVR, setHistorialVR] = useState<any[]>([]);
  const [loadingHistorial, setLoadingHistorial] = useState(false);
  const [filtroHistorial, setFiltroHistorial] = useState<string>("TODOS");
  const [clipHistoricoLabel, setClipHistoricoLabel] = useState<string | null>(null);

  const cargarHistorialVR = useCallback(async () => {
    if (!torneoId) return;
    setLoadingHistorial(true);
    try {
      const r = await fetch(`${API_URL}/api/vr/torneos/${torneoId}/historial`);
      if (r.ok) {
        const d = await r.json();
        setHistorialVR(d.reviews || []);
      }
    } catch {}
    setLoadingHistorial(false);
  }, [torneoId]);

  useEffect(() => {
    cargarHistorialVR();
  }, [cargarHistorialVR]);

  // Timer de deliberación
  const [timerSecs, setTimerSecs] = useState(DELIBERATION_SECS);
  const [timerActive, setTimerActive] = useState(false);

  // Video player
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoBoxRef = useRef<HTMLDivElement>(null);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [clipUrl, setClipUrl] = useState<string | null>(null);

  // Zoom & Selección de Área (VAR)
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 }); // fracción (-0.5..0.5)
  const [selectAreaMode, setSelectAreaMode] = useState<boolean>(false);
  const [dragBox, setDragBox] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const panDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const clampPan = (x: number, y: number, z: number) => {
    const maxOffset = Math.max(0, (z - 1) / (2 * z));
    return {
      x: Math.max(-maxOffset, Math.min(maxOffset, x)),
      y: Math.max(-maxOffset, Math.min(maxOffset, y)),
    };
  };

  const resetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDragBox(null);
    setSelectAreaMode(false);
  }, []);

  const applyZoomLevel = (nextZ: number) => {
    const z = Math.max(1, Math.min(6, nextZ));
    setZoom(z);
    setPan(prev => clampPan(prev.x, prev.y, z));
  };

  const getRelCoords = (clientX: number, clientY: number) => {
    const rect = videoBoxRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    const u = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { u, v, rect };
  };

  const handleVideoPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!clipUrl) return;
    const rel = getRelCoords(e.clientX, e.clientY);
    if (!rel) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (selectAreaMode) {
      setDragBox({ x1: rel.u, y1: rel.v, x2: rel.u, y2: rel.v });
    } else if (zoom > 1) {
      panDragRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y };
    }
  };

  const handleVideoPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (selectAreaMode && dragBox) {
      const rel = getRelCoords(e.clientX, e.clientY);
      if (rel) setDragBox(prev => prev ? { ...prev, x2: rel.u, y2: rel.v } : null);
      return;
    }
    if (panDragRef.current && videoBoxRef.current) {
      const rect = videoBoxRef.current.getBoundingClientRect();
      const dx = (e.clientX - panDragRef.current.startX) / (rect.width * zoom);
      const dy = (e.clientY - panDragRef.current.startY) / (rect.height * zoom);
      setPan(clampPan(panDragRef.current.origX + dx, panDragRef.current.origY + dy, zoom));
    }
  };

  const handleVideoPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (selectAreaMode && dragBox) {
      const dw = Math.abs(dragBox.x2 - dragBox.x1);
      const dh = Math.abs(dragBox.y2 - dragBox.y1);
      if (dw > 0.03 && dh > 0.03) {
        const uc = (dragBox.x1 + dragBox.x2) / 2;
        const vc = (dragBox.y1 + dragBox.y2) / 2;
        const u0c = 0.5 + (uc - 0.5) / zoom - pan.x;
        const v0c = 0.5 + (vc - 0.5) / zoom - pan.y;
        const nextZ = Math.max(1.5, Math.min(6, zoom / Math.max(dw, dh)));
        setZoom(nextZ);
        setPan(clampPan(0.5 - u0c, 0.5 - v0c, nextZ));
      }
      setDragBox(null);
      setSelectAreaMode(false);
    }
    panDragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
  };

  const handleVideoDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!clipUrl || selectAreaMode) return;
    if (zoom > 1.05) {
      resetZoom();
      return;
    }
    const rel = getRelCoords(e.clientX, e.clientY);
    if (!rel) return;
    const nextZ = 3;
    setZoom(nextZ);
    setPan(clampPan(0.5 - rel.u, 0.5 - rel.v, nextZ));
  };

  const handleVideoWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!clipUrl) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.5 : -0.5;
    applyZoomLevel(zoom + delta);
  };

  // WebSocket
  const wsRef = useRef<WebSocket | null>(null);

  // Estado de tarjetas de los competidores
  const [vrCards, setVrCards] = useState<Record<string, string>>({});

  /* ─── Timer de deliberación ─────────────────────────────────── */
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (timerActive && timerSecs > 0) {
      interval = setInterval(() => setTimerSecs(t => t - 1), 1000);
    } else if (timerSecs === 0) {
      setTimerActive(false);
    }
    return () => clearInterval(interval);
  }, [timerActive, timerSecs]);

  /* ─── Conectar WebSocket ────────────────────────────────────── */
  const connectWS = useCallback((mid: string) => {
    // Cierre limpio del socket anterior (sin reconectarlo ni dejar handshakes abortados)
    const prev = wsRef.current;
    if (prev) {
      prev.onclose = null;
      prev.onmessage = null;
      if (prev.readyState === WebSocket.CONNECTING) {
        prev.onopen = () => { try { prev.close(); } catch {} };
      } else {
        try { prev.close(); } catch {}
      }
    }
    const ws = new WebSocket(`${WS_URL}/api/vr/ws/${mid}`);
    wsRef.current = ws;

    ws.onopen = () => {
      if (wsRef.current !== ws) { try { ws.close(); } catch {} return; }
      setConnected(true);
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        handleWSEvent(msg);
      } catch {}
    };

    ws.onclose = () => {
      setConnected(false);
      setTimeout(() => { if (wsRef.current === ws) connectWS(mid); }, 3000);
    };
  }, []);

  const handleWSEvent = useCallback((msg: any) => {
    switch (msg.event) {
      case "VR_SOLICITADO":
        setRequest({
          reviewId: msg.review_id,
          color: msg.competidor_color,
          tipo: msg.tipo_solicitud,
          tiempo: msg.tiempo_cronometro,
          reglamento: msg.reglamento || "WKF",
          clipUrl: null,
        });
        setResultado(null);
        setPuntos(msg.tipo_solicitud === "YUKO" ? 1 :
                  msg.tipo_solicitud === "WAZA_ARI" ? 2 :
                  msg.tipo_solicitud === "IPPON" ? 3 : 0);
        setTimerSecs(DELIBERATION_SECS);
        setTimerActive(true);
        break;
      case "CLIP_DISPONIBLE":
        const cleanUrl = sanitizeClipUrl(msg.clip_url);
        console.log("[VR Station] Clip recibido:", msg.clip_url, "-> Limpio:", cleanUrl);
        setClipUrl(cleanUrl);
        setRequest(prev => prev ? { ...prev, clipUrl: cleanUrl } : {
          reviewId: msg.review_id || 0,
          color: "Aka",
          tipo: "REPLAY DISPARADO",
          tiempo: "--:--",
          reglamento: "WKF",
          clipUrl: cleanUrl,
        });
        break;
      case "SCORE_UPDATE":
        // La mesa WKF envía la tarjeta en local/visitante.video_review; ASAM en vr_card_*
        setVrCards({
          aka:    msg.state?.vr_card_aka    || msg.state?.local?.video_review     || "ACTIVE",
          ao:     msg.state?.vr_card_ao     || msg.state?.visitante?.video_review || "ACTIVE",
          blanco: msg.state?.vr_card_blanco || "ACTIVE",
          rojo:   msg.state?.vr_card_rojo   || "ACTIVE",
        });
        break;
      case "VR_RESUELTO":
        if (msg.resultado) {
          setRequest(null);
          setTimerActive(false);
          setTimerSecs(DELIBERATION_SECS);
        }
        break;
    }
  }, []);

  // Auto-conectar y cargar partidos del torneo al montar el componente
  useEffect(() => {
    let isMounted = true;
    const fetchMatches = async () => {
      try {
        const res = await fetch(`${API_URL}/cancha/torneos/${torneoId}/partidos`);
        if (res.ok) {
          const list = await res.json();
          if (isMounted && Array.isArray(list) && list.length > 0) {
            setPartidosTorneo(list);
            const urlParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
            const qMatchId = urlParams?.get("matchId");
            const qTatami = urlParams?.get("tatami");

            let targetMatch = null;
            if (qMatchId) {
              targetMatch = list.find((p: any) => String(p.id) === String(qMatchId));
            } else if (qTatami) {
              targetMatch = list.find((p: any) => String(p.area) === String(qTatami) && p.estado === 'en_curso') || list.find((p: any) => String(p.area) === String(qTatami));
            }
            if (!targetMatch) {
              targetMatch = list.find((p: any) => p.estado === 'en_curso') || list[0];
            }
            if (targetMatch) {
              const mid = String(targetMatch.id);
              setMatchId(mid);
              setMatchInput(mid);
              if (targetMatch.area) setSelectedTatami(Number(targetMatch.area));
              connectWS(mid);
              return;
            }
          }
        }
      } catch (err) {
        console.warn("Error loading matches for VR Station:", err);
      }

      const urlParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
      const initialId = urlParams?.get("matchId") || "123";
      setMatchId(initialId);
      setMatchInput(initialId);
      connectWS(initialId);
    };

    fetchMatches();
    return () => {
      isMounted = false;
      const w = wsRef.current;
      wsRef.current = null;
      if (w) {
        w.onclose = null;
        if (w.readyState === WebSocket.CONNECTING) {
          w.onopen = () => { try { w.close(); } catch {} };
        } else {
          try { w.close(); } catch {}
        }
      }
    };
  }, [torneoId, connectWS]);

  const handleConnect = () => {
    const id = matchInput.trim();
    if (!id) return;
    setMatchId(id);
    connectWS(id);
  };

  /* ─── Controles de video ────────────────────────────────────── */
  const jumpBack6s = () => {
    if (videoRef.current) {
      videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 6);
    }
  };

  const stepFrame = (dir: 1 | -1) => {
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.currentTime += dir * (1 / 30);
    }
  };

  const setRate = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  };

  /* ─── Enviar veredicto ──────────────────────────────────────── */
  const enviarVeredicto = async (res: "ACEPTADO" | "RECHAZADO" | "MIENAI", ptsOverride?: number, tecnicaOverride?: string) => {
    if (!matchId) return;
    const pts = ptsOverride !== undefined ? ptsOverride : puntos;

    try {
      const r = await fetch(`${API_URL}/api/vr/combates/${matchId}/resolver`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          review_id: request?.reviewId || undefined,
          resultado: res,
          puntos_otorgados: res === "ACEPTADO" ? pts : 0,
          tecnica: tecnicaOverride || undefined,
          clip_url: clipUrl,
        }),
      });
      const data = await r.json();
      if (r.ok && data.ok) {
        setResultado(res);
        setRequest(null);
        setTimerActive(false);
        setTimerSecs(DELIBERATION_SECS);
        cargarHistorialVR();
      } else if (r.status === 401 || r.status === 403) {
        alert("Para emitir veredictos, iniciá sesión en esta tablet con la cuenta del organizador (micancha.com.py/torneos/login) y recargá la página.");
      } else {
        alert(`Aviso del sistema: ${data.detail || "No se pudo registrar la resolución"}`);
      }
    } catch (e: any) {
      console.error("Error al enviar veredicto:", e);
      alert("Error de conexión al enviar veredicto al servidor central.");
    }
  };

  /* ─── Colores ─────────────────────────────────────────────── */
  const reqColor = request?.color === "Aka" || request?.color === "Blanco"
    ? "#ef4444" : "#3b82f6";
  const timerColor = timerSecs <= 5 ? "#ef4444" : timerSecs <= 10 ? "#f59e0b" : "#34d399";

  /* ─── Render ─────────────────────────────────────────────── */
  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&family=Roboto+Mono:wght@700;900&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { background: #030711; min-height: 100vh; }
        button { cursor: pointer; font-family: 'Inter', sans-serif; }
        @keyframes blink { 0%,100%{opacity:1} 50%{opacity:0.3} }
        @keyframes slideIn { from{transform:translateY(-20px);opacity:0} to{transform:translateY(0);opacity:1} }
      `}</style>

      <div style={{
        minHeight: "100vh",
        background: "linear-gradient(135deg, #030711 0%, #0a0f1e 100%)",
        padding: "20px",
        fontFamily: "'Inter', sans-serif",
        color: "#e2e8f0",
      }}>

        {/* ─── Header ────────────────────────────────────────── */}
        <div style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 24,
          padding: "14px 20px",
          background: "rgba(255,255,255,0.04)",
          borderRadius: 16,
          border: "1px solid rgba(255,255,255,0.08)",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ fontSize: 22 }}>🎥</div>
            <div>
              <div style={{ fontWeight: 900, fontSize: 16, letterSpacing: "0.05em" }}>
                PANEL — JUEZ VIDEO REVIEW
              </div>
              <div style={{ fontSize: 11, color: "#64748b", fontWeight: 600, letterSpacing: "0.1em" }}>
                WKF · ASAM
              </div>
            </div>
          </div>

          {/* Selector rápido de Tatami */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {[1, 2, 3].map(tNum => {
              const activeMatchForTatami = partidosTorneo.find((p: any) => String(p.area) === String(tNum) && p.estado === 'en_curso') || partidosTorneo.find((p: any) => String(p.area) === String(tNum));
              const isSelected = selectedTatami === tNum || (activeMatchForTatami && String(activeMatchForTatami.id) === matchId);
              return (
                <button
                  key={tNum}
                  onClick={() => {
                    setSelectedTatami(tNum);
                    if (activeMatchForTatami) {
                      const mid = String(activeMatchForTatami.id);
                      setMatchId(mid);
                      setMatchInput(mid);
                      connectWS(mid);
                    }
                  }}
                  style={{
                    padding: "6px 14px",
                    borderRadius: 10,
                    fontWeight: 800,
                    fontSize: 12,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    background: isSelected ? "linear-gradient(135deg, #f59e0b, #d97706)" : "rgba(255,255,255,0.06)",
                    color: isSelected ? "#000" : "#cbd5e1",
                    border: isSelected ? "1px solid #fcd34d" : "1px solid rgba(255,255,255,0.12)",
                    transition: "all 0.2s ease"
                  }}
                >
                  <span>🥋 Tatami {tNum}</span>
                  {activeMatchForTatami && (
                    <span style={{ fontSize: 10, opacity: isSelected ? 0.9 : 0.6, fontWeight: 600 }}>
                      {activeMatchForTatami.jugador_local_nombre ? `${activeMatchForTatami.jugador_local_nombre.split(' ')[0]} vs ${activeMatchForTatami.jugador_visitante_nombre ? activeMatchForTatami.jugador_visitante_nombre.split(' ')[0] : 'AO'}` : ''}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              onClick={() => setActiveView("vivo")}
              style={{
                padding: "6px 12px",
                borderRadius: 10,
                fontWeight: 800,
                fontSize: 12,
                background: activeView === "vivo" ? "#2563eb" : "rgba(255,255,255,0.06)",
                color: "#fff",
                border: activeView === "vivo" ? "1px solid #60a5fa" : "1px solid rgba(255,255,255,0.12)",
              }}
            >
              🎥 En Vivo
            </button>
            <button
              onClick={() => { setActiveView("historial"); cargarHistorialVR(); }}
              style={{
                padding: "6px 12px",
                borderRadius: 10,
                fontWeight: 800,
                fontSize: 12,
                background: activeView === "historial" ? "#d97706" : "rgba(255,255,255,0.06)",
                color: activeView === "historial" ? "#000" : "#e2e8f0",
                border: activeView === "historial" ? "1px solid #fcd34d" : "1px solid rgba(255,255,255,0.12)",
              }}
            >
              📜 Historial VR ({historialVR.length})
            </button>
            <div style={{
              width: 8, height: 8, borderRadius: "50%",
              background: connected ? "#34d399" : "#6b7280",
              boxShadow: connected ? "0 0 8px #34d39966" : "none",
            }} />
            <span style={{ fontSize: 12, color: connected ? "#34d399" : "#6b7280", fontWeight: 700 }}>
              {connected ? `Conectado · Tatami ${selectedTatami}` : "Sin conexión"}
            </span>
          </div>
        </div>

        {/* ─── PESTAÑA HISTORIAL DE VR ──────────────────────── */}
        {activeView === "historial" && (
          <div style={{
            background: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: 16,
            padding: 20,
            marginBottom: 24,
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 16 }}>
              <div>
                <div style={{ fontWeight: 900, fontSize: 16 }}>📜 Historial de Video Review del Torneo</div>
                <div style={{ fontSize: 12, color: "#94a3b8" }}>
                  Registro permanente en base de datos · Los clips de video están disponibles para replay durante 5 días.
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {[
                  { id: "TODOS", label: "Todos" },
                  { id: "MATCH", label: "Combate Actual" },
                  { id: "T1", label: "Tatami 1" },
                  { id: "T2", label: "Tatami 2" },
                  { id: "T3", label: "Tatami 3" },
                ].map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setFiltroHistorial(f.id)}
                    style={{
                      padding: "5px 11px",
                      borderRadius: 8,
                      fontSize: 11,
                      fontWeight: 800,
                      background: filtroHistorial === f.id ? "#f59e0b" : "rgba(255,255,255,0.07)",
                      color: filtroHistorial === f.id ? "#000" : "#cbd5e1",
                      border: "1px solid rgba(255,255,255,0.12)",
                    }}
                  >
                    {f.label}
                  </button>
                ))}
                <button
                  onClick={cargarHistorialVR}
                  style={{
                    padding: "5px 11px",
                    borderRadius: 8,
                    fontSize: 11,
                    fontWeight: 800,
                    background: "rgba(59,130,246,0.2)",
                    color: "#93c5fd",
                    border: "1px solid rgba(59,130,246,0.4)",
                  }}
                >
                  ↻ Actualizar
                </button>
              </div>
            </div>

            {loadingHistorial ? (
              <div style={{ textAlign: "center", padding: 32, color: "#94a3b8" }}>Cargando historial de VR...</div>
            ) : (
              (() => {
                const lista = historialVR.filter((item) => {
                  if (filtroHistorial === "MATCH") return String(item.partido_id) === String(matchId);
                  if (filtroHistorial === "T1") return item.area === 1;
                  if (filtroHistorial === "T2") return item.area === 2;
                  if (filtroHistorial === "T3") return item.area === 3;
                  return true;
                });
                if (lista.length === 0) {
                  return <div style={{ textAlign: "center", padding: 32, color: "#64748b", fontSize: 13 }}>No hay registros de Video Review para este filtro.</div>;
                }
                return (
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, minWidth: 720 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.12)", color: "#94a3b8", textAlign: "left", fontSize: 11, textTransform: "uppercase" }}>
                          <th style={{ padding: "8px 10px" }}>Hora / Tatami</th>
                          <th style={{ padding: "8px 10px" }}>Combate</th>
                          <th style={{ padding: "8px 10px" }}>Esquina</th>
                          <th style={{ padding: "8px 10px" }}>Reclamo</th>
                          <th style={{ padding: "8px 10px" }}>Tiempo</th>
                          <th style={{ padding: "8px 10px" }}>Veredicto</th>
                          <th style={{ padding: "8px 10px", textAlign: "right" }}>Replay</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lista.map((item) => {
                          const esAka = (item.competidor_color || "").toLowerCase() === "aka";
                          const resColor =
                            item.resultado === "ACEPTADO" ? "#34d399" :
                            item.resultado === "RECHAZADO" ? "#f87171" :
                            item.resultado === "MIENAI" ? "#fbbf24" : "#94a3b8";
                          return (
                            <tr key={item.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                              <td style={{ padding: "10px" }}>
                                <div style={{ fontWeight: 800, color: "#f8fafc" }}>Tatami {item.area}</div>
                                <div style={{ fontSize: 10, color: "#64748b" }}>
                                  {item.created_at ? new Date(item.created_at).toLocaleTimeString("es-PY", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "-"}
                                </div>
                              </td>
                              <td style={{ padding: "10px" }}>
                                <div style={{ fontWeight: 700 }}>{item.aka_nombre} vs {item.ao_nombre}</div>
                                <div style={{ fontSize: 10, color: "#64748b" }}>{item.fase || "Combate"}</div>
                              </td>
                              <td style={{ padding: "10px" }}>
                                <span style={{
                                  padding: "2px 8px", borderRadius: 999, fontWeight: 800, fontSize: 11,
                                  background: esAka ? "rgba(239,68,68,0.2)" : "rgba(59,130,246,0.2)",
                                  color: esAka ? "#fca5a5" : "#93c5fd",
                                }}>
                                  {(item.competidor_color || "").toUpperCase()}
                                </span>
                              </td>
                              <td style={{ padding: "10px", fontWeight: 700 }}>{item.tipo_solicitud}</td>
                              <td style={{ padding: "10px", fontFamily: "'Roboto Mono', monospace", fontWeight: 800, color: "#fbbf24" }}>
                                {item.tiempo_cronometro || "--:--"}
                              </td>
                              <td style={{ padding: "10px", fontWeight: 900, color: resColor }}>
                                {item.resultado || "EN REVISIÓN"}
                                {item.resultado === "ACEPTADO" && item.puntos_otorgados > 0 ? ` (+${item.puntos_otorgados} pts)` : ""}
                              </td>
                              <td style={{ padding: "10px", textAlign: "right" }}>
                                {item.clip_url ? (
                                  <button
                                    onClick={() => {
                                      setClipUrl(sanitizeClipUrl(item.clip_url));
                                      setClipHistoricoLabel(`Replay Histórico #${item.id} · T${item.area} · ${item.aka_nombre} vs ${item.ao_nombre} (${item.tiempo_cronometro || "--:--"})`);
                                      resetZoom();
                                      setActiveView("vivo");
                                    }}
                                    style={{
                                      padding: "5px 10px",
                                      borderRadius: 8,
                                      fontSize: 11,
                                      fontWeight: 800,
                                      background: "rgba(16,185,129,0.2)",
                                      color: "#6ee7b7",
                                      border: "1px solid rgba(16,185,129,0.4)",
                                    }}
                                  >
                                    ▶ Ver Clip (VAR)
                                  </button>
                                ) : (
                                  <span style={{ fontSize: 11, color: "#64748b" }}>Sin clip</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              })()
            )}
          </div>
        )}

        {activeView === "vivo" && clipHistoricoLabel && (
          <div style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            background: "rgba(245,158,11,0.12)", border: "1px solid rgba(245,158,11,0.4)",
            borderRadius: 12, padding: "10px 14px", marginBottom: 14, fontSize: 12, fontWeight: 800, color: "#fde68a",
          }}>
            <span>📼 {clipHistoricoLabel}</span>
            <button
              onClick={() => { setClipHistoricoLabel(null); setClipUrl(null); }}
              style={{ background: "rgba(255,255,255,0.1)", color: "#fff", border: "none", borderRadius: 8, padding: "4px 10px", fontSize: 11, fontWeight: 700 }}
            >
              Cerrar replay histórico
            </button>
          </div>
        )}

        {/* ─── Conectar a match ──────────────────────────────── */}
        {!connected && (
          <div style={{
            background: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.08)",
            borderRadius: 16,
            padding: "24px",
            marginBottom: 20,
          }}>
            <div style={{ fontWeight: 700, marginBottom: 12, fontSize: 14, color: "#94a3b8" }}>
              Ingresar ID del combate para monitorear
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <input
                type="text"
                placeholder="Ej: 123"
                value={matchInput}
                onChange={e => setMatchInput(e.target.value)}
                onKeyDown={e => e.key === "Enter" && handleConnect()}
                style={{
                  flex: 1,
                  background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,255,255,0.12)",
                  borderRadius: 10,
                  padding: "10px 16px",
                  color: "#e2e8f0",
                  fontSize: 16,
                  fontFamily: "'Roboto Mono', monospace",
                  fontWeight: 700,
                  outline: "none",
                }}
              />
              <button
                onClick={handleConnect}
                style={{
                  padding: "10px 24px",
                  background: "linear-gradient(135deg, #3b82f6, #1d4ed8)",
                  border: "none",
                  borderRadius: 10,
                  color: "#fff",
                  fontWeight: 800,
                  fontSize: 14,
                }}
              >
                Conectar
              </button>
            </div>
          </div>
        )}

        {/* ─── Alerta VR activa ──────────────────────────────── */}
        {request && (
          <div style={{
            background: `linear-gradient(135deg, ${reqColor}18, ${reqColor}08)`,
            border: `2px solid ${reqColor}66`,
            borderRadius: 20,
            padding: "20px 24px",
            marginBottom: 20,
            animation: "slideIn 0.3s ease-out",
          }}>
            <div style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 12,
            }}>
              <div style={{
                fontWeight: 900, fontSize: 18, color: reqColor,
                letterSpacing: "0.06em", textTransform: "uppercase",
              }}>
                🎥 VIDEO REVIEW · {request.color?.toUpperCase()}
              </div>

              {/* Timer de 30s */}
              <div style={{
                fontSize: 28, fontWeight: 900,
                color: timerColor,
                fontFamily: "'Roboto Mono', monospace",
                animation: timerSecs <= 5 ? "blink 0.5s infinite" : "none",
              }}>
                {timerSecs}s
              </div>
            </div>

            <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 4 }}>
              <div style={{ fontSize: 13, color: "#94a3b8" }}>
                <span style={{ color: "#64748b" }}>Reclamo: </span>
                <span style={{ fontWeight: 700, color: "#e2e8f0" }}>
                  {request.tipo.replace("_", "-")}
                </span>
              </div>
              <div style={{ fontSize: 13, color: "#94a3b8" }}>
                <span style={{ color: "#64748b" }}>Tiempo: </span>
                <span style={{ fontWeight: 700, color: "#e2e8f0" }}>{request.tiempo}</span>
              </div>
              <div style={{ fontSize: 13, color: "#94a3b8" }}>
                <span style={{ color: "#64748b" }}>Reglamento: </span>
                <span style={{ fontWeight: 700, color: reqColor }}>{request.reglamento}</span>
              </div>
            </div>
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 20 }}>

          {/* ─── Reproductor de video ──────────────────────── */}
          <div style={{
            background: "rgba(255,255,255,0.03)",
            border: "1px solid rgba(255,255,255,0.08)",
            borderRadius: 20,
            overflow: "hidden",
          }}>
            {/* Video con Zoom y Selección de Área */}
            <div
              ref={videoBoxRef}
              onPointerDown={handleVideoPointerDown}
              onPointerMove={handleVideoPointerMove}
              onPointerUp={handleVideoPointerUp}
              onDoubleClick={handleVideoDoubleClick}
              onWheel={handleVideoWheel}
              style={{
                background: "#000",
                aspectRatio: "16/9",
                position: "relative",
                overflow: "hidden",
                touchAction: selectAreaMode || zoom > 1 ? "none" : "auto",
                cursor: selectAreaMode ? "crosshair" : zoom > 1 ? "grab" : "zoom-in",
                userSelect: "none",
              }}
            >
              <video
                key={clipUrl || "empty"}
                ref={videoRef}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                  display: clipUrl ? "block" : "none",
                  transform: `scale(${zoom}) translate(${pan.x * 100}%, ${pan.y * 100}%)`,
                  transformOrigin: "center center",
                  transition: panDragRef.current || dragBox ? "none" : "transform 0.15s ease-out",
                  pointerEvents: "none",
                }}
                controls={false}
                src={clipUrl || undefined}
                playsInline
                preload="auto"
                onLoadedData={() => {
                  console.log("[VR Station] Video cargado con éxito:", clipUrl);
                  resetZoom();
                  if (videoRef.current) {
                    videoRef.current.currentTime = 0;
                    videoRef.current.play().catch(e => console.warn("Autoplay bloqueado (presione ▶ para reproducir):", e));
                  }
                }}
                onError={(e) => {
                  console.warn("[VR Station] Error cargando fuente de video:", clipUrl, e);
                }}
              />

              {/* Rectángulo de selección de área */}
              {dragBox && (
                <div
                  style={{
                    position: "absolute",
                    left: `${Math.min(dragBox.x1, dragBox.x2) * 100}%`,
                    top: `${Math.min(dragBox.y1, dragBox.y2) * 100}%`,
                    width: `${Math.abs(dragBox.x2 - dragBox.x1) * 100}%`,
                    height: `${Math.abs(dragBox.y2 - dragBox.y1) * 100}%`,
                    border: "2px dashed #fbbf24",
                    background: "rgba(251, 191, 36, 0.18)",
                    pointerEvents: "none",
                    zIndex: 10,
                  }}
                />
              )}

              {/* Indicador de modo / zoom activo */}
              {clipUrl && (selectAreaMode || zoom > 1) && (
                <div style={{
                  position: "absolute", top: 10, left: 10, zIndex: 12,
                  background: selectAreaMode ? "rgba(217,119,6,0.9)" : "rgba(15,23,42,0.8)",
                  border: "1px solid rgba(255,255,255,0.2)",
                  color: "#fff", fontSize: 11, fontWeight: 800,
                  padding: "4px 10px", borderRadius: 8, pointerEvents: "none",
                }}>
                  {selectAreaMode
                    ? "🔲 Arrastrá sobre el video para agrandar esa zona"
                    : `🔍 Zoom ${zoom.toFixed(1)}× · Arrastrá para mover · Doble clic para restablecer`}
                </div>
              )}
              {!clipUrl && (
                <div style={{
                  position: "absolute", inset: 0,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  flexDirection: "column", gap: 10, color: "#334155",
                }}>
                  <div style={{ fontSize: 48 }}>🎥</div>
                  <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: "0.06em" }}>
                    ESPERANDO CLIP DE REPETICIÓN...
                  </div>
                  <div style={{ fontSize: 11, color: "#475569" }}>
                    El video se cargará automáticamente cuando se solicite Video Review
                  </div>
                </div>
              )}
            </div>

            {/* Controles de reproducción */}
            <div style={{ padding: "16px 20px" }}>
              {/* Velocidad + Zoom & Área */}
              <div style={{ display: "flex", gap: 8, marginBottom: 12, alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }}>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <span style={{ fontSize: 11, color: "#64748b", fontWeight: 700, marginRight: 2 }}>
                    VEL:
                  </span>
                  {[0.25, 0.5, 1.0].map(rate => (
                    <button
                      key={rate}
                      onClick={() => setRate(rate)}
                      style={{
                        padding: "5px 12px",
                        borderRadius: 8,
                        border: "none",
                        background: playbackRate === rate
                          ? "linear-gradient(135deg, #3b82f6, #1d4ed8)"
                          : "rgba(255,255,255,0.06)",
                        color: playbackRate === rate ? "#fff" : "#94a3b8",
                        fontWeight: 800,
                        fontSize: 12,
                        letterSpacing: "0.06em",
                      }}
                    >
                      {rate}×
                    </button>
                  ))}
                </div>

                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, color: "#64748b", fontWeight: 700, marginRight: 2 }}>
                    ZOOM:
                  </span>
                  {[1, 2, 3, 4].map(z => (
                    <button
                      key={z}
                      onClick={() => z === 1 ? resetZoom() : applyZoomLevel(z)}
                      disabled={!clipUrl}
                      style={{
                        padding: "5px 10px",
                        borderRadius: 8,
                        border: "none",
                        background: Math.round(zoom) === z && z > 1
                          ? "linear-gradient(135deg, #f59e0b, #d97706)"
                          : zoom === 1 && z === 1
                          ? "rgba(255,255,255,0.14)"
                          : "rgba(255,255,255,0.06)",
                        color: (Math.round(zoom) === z && z > 1) || (zoom === 1 && z === 1) ? "#fff" : "#94a3b8",
                        fontWeight: 800,
                        fontSize: 12,
                        opacity: clipUrl ? 1 : 0.4,
                      }}
                    >
                      {z}×
                    </button>
                  ))}
                  <button
                    onClick={() => setSelectAreaMode(v => !v)}
                    disabled={!clipUrl}
                    title="Dibujá un recuadro sobre el video para hacer zoom en esa zona"
                    style={{
                      padding: "5px 12px",
                      borderRadius: 8,
                      border: selectAreaMode ? "1px solid #fbbf24" : "1px solid rgba(255,255,255,0.12)",
                      background: selectAreaMode ? "rgba(245,158,11,0.28)" : "rgba(255,255,255,0.06)",
                      color: selectAreaMode ? "#fde68a" : "#e2e8f0",
                      fontWeight: 800,
                      fontSize: 12,
                      opacity: clipUrl ? 1 : 0.4,
                    }}
                  >
                    🔲 Área
                  </button>
                  {zoom > 1 && (
                    <button
                      onClick={resetZoom}
                      title="Restablecer zoom (1×)"
                      style={{
                        padding: "5px 10px",
                        borderRadius: 8,
                        border: "1px solid rgba(239,68,68,0.35)",
                        background: "rgba(239,68,68,0.15)",
                        color: "#fca5a5",
                        fontWeight: 800,
                        fontSize: 12,
                      }}
                    >
                      ↺ Reset
                    </button>
                  )}
                </div>
              </div>

              {/* Controles de salto y paso */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 8 }}>
                {/* -6 segundos */}
                <button
                  onClick={jumpBack6s}
                  style={{
                    gridColumn: "span 2",
                    padding: "10px",
                    background: "rgba(239,68,68,0.12)",
                    border: "1px solid rgba(239,68,68,0.3)",
                    borderRadius: 10,
                    color: "#fca5a5",
                    fontWeight: 800,
                    fontSize: 13,
                  }}
                >
                  ⏮ −6s
                </button>

                {/* Play / Pause */}
                <button
                  onClick={() => {
                    if (!clipUrl || !videoRef.current) return;
                    if (videoRef.current.paused) {
                      videoRef.current.play().catch((err) => console.warn("Error reproduciendo:", err));
                    } else {
                      videoRef.current.pause();
                    }
                  }}
                  disabled={!clipUrl}
                  title={!clipUrl ? "Aún no hay repetición disponible. Dispara el replay desde la cámara." : "Reproducir / Pausar"}
                  style={{
                    padding: "10px",
                    background: clipUrl ? "rgba(59,130,246,0.15)" : "rgba(255,255,255,0.03)",
                    border: `1px solid ${clipUrl ? "rgba(59,130,246,0.3)" : "rgba(255,255,255,0.06)"}`,
                    borderRadius: 10,
                    color: clipUrl ? "#93c5fd" : "#475569",
                    fontWeight: 900,
                    fontSize: 16,
                    cursor: clipUrl ? "pointer" : "not-allowed",
                    opacity: clipUrl ? 1 : 0.6,
                  }}
                >
                  ▶/⏸
                </button>

                {/* Frame anterior */}
                <button
                  onClick={() => stepFrame(-1)}
                  style={{
                    padding: "10px",
                    background: "rgba(255,255,255,0.05)",
                    border: "1px solid rgba(255,255,255,0.1)",
                    borderRadius: 10,
                    color: "#94a3b8",
                    fontWeight: 800,
                    fontSize: 12,
                  }}
                >
                  ◀ F
                </button>

                {/* Frame siguiente */}
                <button
                  onClick={() => stepFrame(1)}
                  style={{
                    padding: "10px",
                    background: "rgba(255,255,255,0.05)",
                    border: "1px solid rgba(255,255,255,0.1)",
                    borderRadius: 10,
                    color: "#94a3b8",
                    fontWeight: 800,
                    fontSize: 12,
                  }}
                >
                  F ▶
                </button>
              </div>
            </div>
          </div>

          {/* ─── Panel de veredicto ───────────────────────── */}
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>

            {/* ── ACEPTADO ── */}
            <div style={{
              background: "rgba(16,185,129,0.06)",
              border: "1px solid rgba(16,185,129,0.2)",
              borderRadius: 16,
              padding: "16px",
            }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: "#10b981",
                letterSpacing: "0.12em", marginBottom: 12, textTransform: "uppercase" }}>
                ✓ ACEPTADO — Otorgar Puntos
              </div>

              {request?.reglamento === "ASAM" ? (
                <button
                  onClick={() => enviarVeredicto("ACEPTADO", 1)}
                  disabled={!request}
                  style={{
                    width: "100%", padding: "16px",
                    background: request ? "linear-gradient(135deg, #10b981, #059669)" : "#1e293b",
                    border: "none", borderRadius: 12,
                    color: "#fff", fontWeight: 900, fontSize: 16,
                    opacity: request ? 1 : 0.4,
                  }}
                >
                  +1 PUNTO (ASAM)
                </button>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  {[
                    { label: "+1 YUKO",     pts: 1, tech: "YUKO",     color: "#ef4444" },
                    { label: "+2 WAZA-ARI", pts: 2, tech: "WAZA_ARI", color: "#f59e0b" },
                    { label: "+3 IPPON",    pts: 3, tech: "IPPON",    color: "#10b981" },
                    { label: "SENSHU",      pts: 0, tech: "SENSHU",   color: "#fbbf24" },
                  ].map(({ label, pts, tech, color }) => (
                    <button
                      key={label}
                      onClick={() => {
                        setPuntos(pts);
                        enviarVeredicto("ACEPTADO", pts, tech);
                      }}
                      disabled={!request}
                      style={{
                        gridColumn: label === "SENSHU" ? "span 2" : "span 1",
                        padding: "14px 8px",
                        background: request
                          ? `linear-gradient(135deg, ${color}22, ${color}11)`
                          : "#1e293b",
                        border: `1px solid ${request ? color + "66" : "transparent"}`,
                        borderRadius: 10,
                        color: request ? color : "#334155",
                        fontWeight: 900,
                        fontSize: 14,
                        opacity: request ? 1 : 0.4,
                        letterSpacing: "0.05em",
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* ── RECHAZADO ── */}
            <button
              onClick={() => enviarVeredicto("RECHAZADO")}
              disabled={!request}
              style={{
                padding: "18px",
                background: request
                  ? "linear-gradient(135deg, rgba(239,68,68,0.25), rgba(239,68,68,0.1))"
                  : "#0f172a",
                border: `2px solid ${request ? "#ef444466" : "transparent"}`,
                borderRadius: 16,
                color: request ? "#f87171" : "#334155",
                fontWeight: 900,
                fontSize: 15,
                letterSpacing: "0.08em",
                opacity: request ? 1 : 0.4,
                textAlign: "center",
              }}
            >
              ✗ RECHAZADO
              <div style={{ fontSize: 10, fontWeight: 600, marginTop: 4, opacity: 0.7 }}>
                Coach pierde derecho a VR
              </div>
            </button>

            {/* ── MIENAI ── */}
            <button
              onClick={() => enviarVeredicto("MIENAI")}
              disabled={!request}
              style={{
                padding: "18px",
                background: request
                  ? "rgba(251,191,36,0.08)"
                  : "#0f172a",
                border: `2px solid ${request ? "#fbbf2444" : "transparent"}`,
                borderRadius: 16,
                color: request ? "#fbbf24" : "#334155",
                fontWeight: 900,
                fontSize: 15,
                letterSpacing: "0.08em",
                opacity: request ? 1 : 0.4,
                textAlign: "center",
              }}
            >
              👁 MIENAI
              <div style={{ fontSize: 10, fontWeight: 600, marginTop: 4, opacity: 0.7 }}>
                No visible / Ángulo bloqueado — Coach conserva VR
              </div>
            </button>

            {/* ── VR Cards estado ── */}
            <div style={{
              background: "rgba(255,255,255,0.03)",
              border: "1px solid rgba(255,255,255,0.07)",
              borderRadius: 14,
              padding: "14px 16px",
            }}>
              <div style={{ fontSize: 11, color: "#475569", fontWeight: 700,
                letterSpacing: "0.1em", marginBottom: 10, textTransform: "uppercase" }}>
                Estado Tarjetas VR
              </div>
              {[
                { key: "aka",    label: "AKA (Rojo)",    color: "#ef4444" },
                { key: "ao",     label: "AO (Azul)",     color: "#3b82f6" },
                { key: "blanco", label: "Blanco (ASAM)", color: "#e2e8f0" },
                { key: "rojo",   label: "Rojo (ASAM)",   color: "#f87171" },
              ].map(({ key, label, color }) => {
                const estado = vrCards[key] || "ACTIVE";
                return (
                  <div key={key} style={{
                    display: "flex", justifyContent: "space-between",
                    alignItems: "center", marginBottom: 6,
                  }}>
                    <span style={{ fontSize: 12, color: "#64748b", fontWeight: 600 }}>{label}</span>
                    <span style={{
                      fontSize: 11, fontWeight: 800,
                      color: estado === "ACTIVE" ? "#34d399" : "#f87171",
                      letterSpacing: "0.06em",
                    }}>
                      {estado === "ACTIVE" ? "✓ DISP." : estado === "EN_REVISION" ? "⏳ EN REVISIÓN" : "✗ BLOQ."}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* ── Historial / resultado último ── */}
            {resultado && (
              <div style={{
                background: resultado === "ACEPTADO" ? "rgba(16,185,129,0.12)"
                  : resultado === "RECHAZADO" ? "rgba(239,68,68,0.12)"
                  : "rgba(251,191,36,0.08)",
                border: `1px solid ${resultado === "ACEPTADO" ? "#10b98144"
                  : resultado === "RECHAZADO" ? "#ef444444" : "#fbbf2444"}`,
                borderRadius: 12,
                padding: "12px 16px",
                textAlign: "center",
                fontWeight: 800,
                fontSize: 14,
                color: resultado === "ACEPTADO" ? "#34d399"
                  : resultado === "RECHAZADO" ? "#f87171" : "#fbbf24",
              }}>
                Último veredicto: {resultado}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
