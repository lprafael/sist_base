"use client";
import React, { useState, useMemo } from 'react';
import { X, Printer, GitBranch, RefreshCw, Loader2, Award, QrCode } from 'lucide-react';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8002';

interface Props {
  torneoId: string;
  torneo?: any;
  partidos: any[];
  onClose: () => void;
  onRefresh?: () => void;
}

function parseStats(raw: any): any {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return raw;
}

function getAtletaNombre(p: any, lado: 'local' | 'visitante'): string {
  if (lado === 'local') {
    return p.jugador_local_nombre || p.local_nombre || p.equipo_local_nombre || p.equipo_local || 'Por definir';
  }
  return p.jugador_visitante_nombre || p.visitante_nombre || p.equipo_visitante_nombre || p.equipo_visitante || 'Por definir';
}

function getDojoNombre(p: any, lado: 'local' | 'visitante'): string {
  if (lado === 'local') {
    return p.club_local_nombre || p.local_escuela || p.equipo_local || '';
  }
  return p.club_visitante_nombre || p.visitante_escuela || p.equipo_visitante || '';
}

function getGanadorLado(p: any): 'local' | 'visitante' | null {
  if (p.estado !== 'finalizado') return null;
  const st = parseStats(p.estadisticas);
  if (st.ganador_lado === 'local' || st.ganador_lado === 'visitante') return st.ganador_lado;
  if (p.ganador_jugador_id) {
    if (String(p.ganador_jugador_id) === String(p.jugador_local_id)) return 'local';
    if (String(p.ganador_jugador_id) === String(p.jugador_visitante_id)) return 'visitante';
  }
  if ((p.goles_local ?? 0) !== (p.goles_visitante ?? 0)) {
    return (p.goles_local ?? 0) > (p.goles_visitante ?? 0) ? 'local' : 'visitante';
  }
  return null;
}

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export default function LlavesPDFWKFModal({ torneoId, torneo, partidos, onClose, onRefresh }: Props) {
  const [selectedDiv, setSelectedDiv] = useState<string>('ALL');
  const [genRepLoading, setGenRepLoading] = useState(false);
  const [repMsg, setRepMsg] = useState<string | null>(null);

  // Agrupar combates por categoría / división
  const divisiones = useMemo(() => {
    const map = new Map<string, { id: string; nombre: string; area: number; matches: any[] }>();
    partidos.forEach((p) => {
      const divId = String(p.division_id || p.categoria_id || p.categoria_nombre || 'general');
      const divNombre =
        [p.categoria_nombre, p.division_nombre].filter(Boolean).join(' — ') ||
        p.categoria_nombre ||
        p.division_nombre ||
        'Categoría General';
      const st = parseStats(p.estadisticas);
      const area = Number(st.area || p.area || 1);
      if (!map.has(divId)) {
        map.set(divId, { id: divId, nombre: divNombre, area, matches: [] });
      }
      map.get(divId)!.matches.push(p);
    });
    return Array.from(map.values()).sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [partidos]);

  const divisionesSeleccionadas = useMemo(() => {
    if (selectedDiv === 'ALL') return divisiones;
    return divisiones.filter((d) => d.id === selectedDiv);
  }, [divisiones, selectedDiv]);

  const handleGenerarRepechaje = async () => {
    setGenRepLoading(true);
    setRepMsg(null);
    try {
      const session = JSON.parse(localStorage.getItem('user_session') || '{}');
      const token = session.access_token || session.token || '';
      const res = await fetch(`${API_URL}/api/karate/torneos/${torneoId}/repechaje`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(selectedDiv !== 'ALL' ? { division_id: selectedDiv } : {}),
      });
      const data = await res.json();
      setRepMsg(data.mensaje || data.detail || 'Repechaje procesado.');
      if (res.ok && onRefresh) onRefresh();
    } catch (e: any) {
      setRepMsg('Error al generar repechaje: ' + e.message);
    } finally {
      setGenRepLoading(false);
    }
  };

  const renderDivisionHTML = (div: { id: string; nombre: string; area: number; matches: any[] }) => {
    const principales: any[] = [];
    const repechajeA: any[] = [];
    const repechajeB: any[] = [];

    div.matches.forEach((m) => {
      const st = parseStats(m.estadisticas);
      const br = st.bracket || {};
      const faseLower = (m.fase_nombre || m.fase || '').toLowerCase();
      if (br.tipo === 'repechaje' || faseLower.includes('repechaje') || faseLower.includes('bronce')) {
        if (br.rama === 'B' || faseLower.includes('bronce b') || faseLower.includes('repechaje b')) {
          repechajeB.push(m);
        } else {
          repechajeA.push(m);
        }
      } else {
        principales.push(m);
      }
    });

    // Agrupar principales por ronda ascendente
    const roundsMap = new Map<number, { label: string; items: any[] }>();
    principales.forEach((m) => {
      const st = parseStats(m.estadisticas);
      const r = Number(st.bracket?.ronda || m.numero_ronda || 1);
      const label = m.fase_nombre || m.ronda || `Ronda ${r}`;
      if (!roundsMap.has(r)) roundsMap.set(r, { label, items: [] });
      roundsMap.get(r)!.items.push(m);
    });

    const rounds = Array.from(roundsMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, val]) => {
        val.items.sort((a, b) => {
          const pa = parseStats(a.estadisticas).bracket?.pos ?? a.jornada ?? 0;
          const pb = parseStats(b.estadisticas).bracket?.pos ?? b.jornada ?? 0;
          return pa - pb;
        });
        return val;
      });

    // Calcular podio automático (1.º, 2.º, 3.º A, 3.º B)
    let oro = '';
    let plata = '';
    let bronceA = '';
    let bronceB = '';

    const finalMatch = principales.find((m) => {
      const fn = (m.fase_nombre || m.ronda || '').toLowerCase();
      return fn.includes('final') && !fn.includes('semi') && !fn.includes('cuarto') && !fn.includes('octavo');
    }) || (rounds.length > 0 ? rounds[rounds.length - 1].items[0] : null);

    if (finalMatch) {
      const g = getGanadorLado(finalMatch);
      if (g) {
        oro = getAtletaNombre(finalMatch, g);
        plata = getAtletaNombre(finalMatch, g === 'local' ? 'visitante' : 'local');
      }
    }

    const pickBronce = (arr: any[]) => {
      const bronceMatch = arr.find((m) => {
        const st = parseStats(m.estadisticas);
        return st.bracket?.es_bronce || (m.fase_nombre || '').toLowerCase().includes('bronce');
      }) || arr[arr.length - 1];
      if (!bronceMatch) return '';
      const g = getGanadorLado(bronceMatch);
      return g ? getAtletaNombre(bronceMatch, g) : '';
    };

    bronceA = pickBronce(repechajeA);
    bronceB = pickBronce(repechajeB);

    if (!bronceA && !bronceB && repechajeA.length === 0 && repechajeB.length === 0) {
      const semis = principales.filter((m) => (m.fase_nombre || m.ronda || '').toLowerCase().includes('semi'));
      semis.forEach((sm, idx) => {
        const g = getGanadorLado(sm);
        if (g) {
          const perdedor = getAtletaNombre(sm, g === 'local' ? 'visitante' : 'local');
          if (idx === 0) bronceA = perdedor;
          else if (idx === 1) bronceB = perdedor;
        }
      });
    }

    const liveUrl = `https://micancha.com.py/torneos/${torneoId}/tatami/${div.area}`;
    const qrImg = `https://api.qrserver.com/v1/create-qr-code/?size=110x110&margin=2&data=${encodeURIComponent(liveUrl)}`;

    const renderMatchCard = (m: any, idx: number) => {
      const g = getGanadorLado(m);
      const locNom = esc(getAtletaNombre(m, 'local'));
      const visNom = esc(getAtletaNombre(m, 'visitante'));
      const locDojo = esc(getDojoNombre(m, 'local'));
      const visDojo = esc(getDojoNombre(m, 'visitante'));
      const locPts = m.estado === 'finalizado' ? (m.goles_local ?? 0) : '';
      const visPts = m.estado === 'finalizado' ? (m.goles_visitante ?? 0) : '';
      return `
        <div class="match-card">
          <div class="match-tag">#${m.jornada || idx + 1} · ${esc(m.fase_nombre || m.ronda || '')}</div>
          <div class="slot aka ${g === 'local' ? 'winner' : ''}">
            <span class="belt-dot dot-aka"></span>
            <span class="name">${locNom}${locDojo ? ` <small>(${locDojo})</small>` : ''}</span>
            <span class="score">${locPts}</span>
          </div>
          <div class="slot ao ${g === 'visitante' ? 'winner' : ''}">
            <span class="belt-dot dot-ao"></span>
            <span class="name">${visNom}${visDojo ? ` <small>(${visDojo})</small>` : ''}</span>
            <span class="score">${visPts}</span>
          </div>
        </div>
      `;
    };

    const repechajeHTML =
      repechajeA.length > 0 || repechajeB.length > 0
        ? `
          <div class="repechaje-wrap">
            <div class="rep-col">
              <div class="rep-title">🥉 Repechaje Rama A — 3.º Puesto (Bronce 1)</div>
              <div class="rep-row">
                ${repechajeA.length > 0 ? repechajeA.map((m, i) => renderMatchCard(m, i)).join('') : '<div class="empty-rep">Sin combates de repechaje</div>'}
              </div>
            </div>
            <div class="rep-col">
              <div class="rep-title">🥉 Repechaje Rama B — 3.º Puesto (Bronce 2)</div>
              <div class="rep-row">
                ${repechajeB.length > 0 ? repechajeB.map((m, i) => renderMatchCard(m, i)).join('') : '<div class="empty-rep">Sin combates de repechaje</div>'}
              </div>
            </div>
          </div>
        `
        : '';

    return `
      <section class="page">
        <div class="top-bar">
          <div class="title-block">
            <div class="org-label">LLAVE OFICIAL WKF · MICANCHA.COM.PY</div>
            <h1>${esc(torneo?.nombre || 'Torneo Oficial de Karate Do')}</h1>
            <div class="cat-pill">
              <span>${esc(div.nombre)}</span>
              <span class="tatami-badge">TATAMI ${div.area}</span>
              <span class="meta-small">${div.matches.length} combates · Emitido: ${new Date().toLocaleDateString('es-PY')}</span>
            </div>
          </div>
          <div class="qr-box">
            <img src="${qrImg}" alt="QR Marcador en Vivo" />
            <div class="qr-caption">Marcador en Vivo<br/>Tatami ${div.area}</div>
          </div>
        </div>

        <div class="bracket-grid">
          ${rounds
            .map(
              (r) => `
              <div class="round-col">
                <div class="round-header">${esc(r.label)}</div>
                <div class="round-matches">
                  ${r.items.map((m, idx) => renderMatchCard(m, idx)).join('')}
                </div>
              </div>
            `
            )
            .join('')}
        </div>

        ${repechajeHTML}

        <div class="bottom-bar">
          <div class="podium-box">
            <div class="podium-title">PODIO OFICIAL WKF (DOBLE 3.º PUESTO)</div>
            <div class="podium-grid">
              <div><strong>1.º ORO:</strong> <span>${esc(oro) || '____________________________'}</span></div>
              <div><strong>2.º PLATA:</strong> <span>${esc(plata) || '____________________________'}</span></div>
              <div><strong>3.º BRONCE A:</strong> <span>${esc(bronceA) || '____________________________'}</span></div>
              <div><strong>3.º BRONCE B:</strong> <span>${esc(bronceB) || '____________________________'}</span></div>
            </div>
          </div>
          <div class="sign-box">
            <div class="sign-line">
              <div class="line"></div>
              <span>Firma Jefe de Tatami ${div.area}</span>
            </div>
            <div class="sign-line">
              <div class="line"></div>
              <span>Firma Director de Arbitraje / Mesa Central</span>
            </div>
          </div>
        </div>
      </section>
    `;
  };

  const handlePrintPDF = () => {
    const w = window.open('', '_blank');
    if (!w) return;

    w.document.write(`
      <!doctype html>
      <html lang="es">
      <head>
        <meta charset="utf-8" />
        <title>Llaves Oficiales WKF — ${esc(torneo?.nombre || 'Torneo')}</title>
        <style>
          @page { size: A4 landscape; margin: 10mm; }
          * { box-sizing: border-box; }
          body { margin: 0; font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; background: #fff; font-size: 10px; }
          .page { page-break-after: always; display: flex; flex-direction: column; min-height: 185mm; justify-content: space-between; }
          .page:last-child { page-break-after: auto; }
          .top-bar { display: flex; justify-content: space-between; align-items: center; border-bottom: 2.5px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; gap: 12px; }
          .org-label { font-size: 9px; font-weight: 800; letter-spacing: 0.12em; color: #dc2626; }
          .title-block h1 { margin: 2px 0 6px; font-size: 17px; font-weight: 900; text-transform: uppercase; }
          .cat-pill { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; font-weight: 800; }
          .tatami-badge { background: #0f172a; color: #fff; padding: 2px 8px; border-radius: 999px; font-size: 10px; }
          .meta-small { font-size: 9px; font-weight: 600; color: #64748b; }
          .qr-box { display: flex; align-items: center; gap: 8px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 4px 8px; background: #f8fafc; }
          .qr-box img { width: 54px; height: 54px; display: block; }
          .qr-caption { font-size: 8.5px; font-weight: 700; color: #334155; line-height: 1.25; }

          .bracket-grid { display: flex; gap: 12px; flex: 1; align-items: stretch; }
          .round-col { flex: 1; display: flex; flex-direction: column; min-width: 0; }
          .round-header { text-align: center; font-weight: 900; font-size: 9.5px; text-transform: uppercase; background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px; margin-bottom: 8px; color: #1e293b; }
          .round-matches { flex: 1; display: flex; flex-direction: column; justify-content: space-around; gap: 8px; }
          .match-card { border: 1px solid #94a3b8; border-radius: 6px; overflow: hidden; background: #fff; }
          .match-tag { background: #f8fafc; border-bottom: 1px solid #e2e8f0; padding: 2px 6px; font-size: 8px; font-weight: 700; color: #64748b; }
          .slot { display: flex; align-items: center; gap: 5px; padding: 4px 6px; font-size: 9.5px; border-bottom: 1px solid #f1f5f9; }
          .slot:last-child { border-bottom: none; }
          .slot.winner { background: #f0fdf4; font-weight: 900; }
          .belt-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
          .dot-aka { background: #dc2626; }
          .dot-ao { background: #2563eb; }
          .slot .name { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .slot .name small { color: #64748b; font-weight: 500; }
          .slot .score { font-weight: 900; min-width: 14px; text-align: right; }

          .repechaje-wrap { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 10px; padding-top: 8px; border-top: 1.5px dashed #cbd5e1; }
          .rep-title { font-size: 9px; font-weight: 900; color: #b45309; text-transform: uppercase; margin-bottom: 5px; }
          .rep-row { display: flex; gap: 8px; flex-wrap: wrap; }
          .rep-row .match-card { flex: 1; min-width: 140px; }
          .empty-rep { font-size: 9px; color: #94a3b8; font-style: italic; }

          .bottom-bar { display: grid; grid-template-columns: 1.4fr 1fr; gap: 14px; margin-top: 12px; padding-top: 8px; border-top: 2px solid #0f172a; align-items: end; }
          .podium-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 7px 10px; }
          .podium-title { font-size: 8.5px; font-weight: 900; letter-spacing: 0.06em; color: #0f172a; margin-bottom: 5px; }
          .podium-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; font-size: 9.5px; }
          .sign-box { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
          .sign-line { text-align: center; font-size: 8.5px; color: #475569; font-weight: 700; }
          .sign-line .line { border-bottom: 1px solid #334155; height: 26px; margin-bottom: 4px; }
          @media print {
            .tatami-badge, .dot-aka, .dot-ao, .slot.winner, .round-header, .podium-box { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          }
        </style>
      </head>
      <body>
        ${divisionesSeleccionadas.map(renderDivisionHTML).join('')}
        <script>
          window.onload = function() { setTimeout(function() { window.print(); }, 450); };
        </script>
      </body>
      </html>
    `);
    w.document.close();
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[170] flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 text-white w-full max-w-3xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-600 flex items-center justify-center">
              <GitBranch size={20} />
            </div>
            <div>
              <h3 className="font-black text-base uppercase tracking-wide">
                Llaves Oficiales WKF en PDF (Árbol + QR + Firmas)
              </h3>
              <p className="text-xs text-slate-400">
                Exporta el árbol imprimible A4 horizontal con código QR al marcador en vivo, doble 3.º puesto y firmas.
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white">
            <X size={20} />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
            <div className="flex-1">
              <label className="block text-xs font-bold uppercase text-slate-400 mb-1.5">
                Categoría / División a Exportar ({divisiones.length} disponibles)
              </label>
              <select
                value={selectedDiv}
                onChange={(e) => setSelectedDiv(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-amber-500"
              >
                <option value="ALL">Todas las categorías ({divisiones.length} llaves)</option>
                {divisiones.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nombre} — Tatami {d.area} ({d.matches.length} combates)
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={handleGenerarRepechaje}
              disabled={genRepLoading}
              className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-black uppercase tracking-wide flex items-center justify-center gap-2 transition"
              title="Generar combates de Repechaje WKF para semifinales ya finalizadas"
            >
              {genRepLoading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
              Generar Repechaje WKF
            </button>
          </div>

          {repMsg && (
            <div className="px-4 py-2.5 rounded-xl bg-indigo-950/70 border border-indigo-500/40 text-xs font-semibold text-indigo-200">
              {repMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="font-black text-amber-400 mb-1 flex items-center gap-1.5">
                <QrCode size={14} /> QR al Marcador en Vivo
              </div>
              <p className="text-slate-400">Cada hoja incluye un código QR que abre el marcador del tatami en el celular.</p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="font-black text-emerald-400 mb-1 flex items-center gap-1.5">
                <Award size={14} /> Podio Doble 3.º WKF
              </div>
              <p className="text-slate-400">Casillas oficiales de 1.º Oro, 2.º Plata, 3.º Bronce A y 3.º Bronce B auto-completables.</p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="font-black text-sky-400 mb-1 flex items-center gap-1.5">
                <Printer size={14} /> Firmas de Mesa
              </div>
              <p className="text-slate-400">Espacio listo para firma del Jefe de Tatami y Director de Arbitraje.</p>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-400">
            Se imprimirán <strong className="text-white">{divisionesSeleccionadas.length}</strong> hoja(s) en formato A4 horizontal.
          </span>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold">
              Cerrar
            </button>
            <button
              onClick={handlePrintPDF}
              disabled={divisionesSeleccionadas.length === 0}
              className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wide flex items-center gap-2 transition disabled:opacity-50"
            >
              <Printer size={15} /> Imprimir / Guardar PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
