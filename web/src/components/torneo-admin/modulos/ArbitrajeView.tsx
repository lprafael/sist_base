"use client";
import React, { useState, useEffect } from 'react';
import { Shield, Plus, Trash2, Loader2, User, QrCode, Clock, Printer, Award, CalendarClock } from 'lucide-react';
import QRTatamisModal from './QRTatamisModal';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8002';

export default function ArbitrajeView({ torneoId }: { torneoId: string }) {
  const [activeTab, setActiveTab] = useState<'arbitros' | 'cronograma'>('arbitros');
  const [arbitros, setArbitros] = useState<any[]>([]);
  const [cronograma, setCronograma] = useState<any>(null);
  const [horaInicio, setHoraInicio] = useState('09:00');
  const [minutosCombate, setMinutosCombate] = useState(4);
  const [loading, setLoading] = useState(true);
  const [loadingCrono, setLoadingCrono] = useState(false);

  // Modal registro árbitro
  const [isCreating, setIsCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showQRModal, setShowQRModal] = useState(false);
  const [formData, setFormData] = useState({
    nombre: '',
    dni: '',
    rol: 'Árbitro Principal',
    licencia: 'Nacional FPK',
    categoria_habilitada: 'Kumite & Kata',
    tatami_asignado: 1,
    telefono: '',
  });

  const getToken = () => {
    try {
      const session = JSON.parse(localStorage.getItem('user_session') || '{}');
      return session.access_token || session.token || '';
    } catch {
      return '';
    }
  };

  const fetchArbitros = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/karate/torneos/${torneoId}/arbitros-wkf`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (res.ok) {
        setArbitros(await res.json());
      } else {
        const res2 = await fetch(`${API_URL}/futbol/torneos/${torneoId}/arbitros`, {
          headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (res2.ok) setArbitros(await res2.json());
      }
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  };

  const fetchCronograma = async (h = horaInicio, m = minutosCombate) => {
    setLoadingCrono(true);
    try {
      const res = await fetch(
        `${API_URL}/api/karate/torneos/${torneoId}/cronograma-tatamis?hora_inicio=${encodeURIComponent(h)}&minutos_combate=${m}`
      );
      if (res.ok) setCronograma(await res.json());
    } catch (e) {
      console.error(e);
    }
    setLoadingCrono(false);
  };

  useEffect(() => {
    fetchArbitros();
  }, [torneoId]);

  useEffect(() => {
    if (activeTab === 'cronograma') {
      fetchCronograma();
    }
  }, [activeTab, torneoId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`${API_URL}/api/karate/torneos/${torneoId}/arbitros-wkf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify(formData),
      });
      if (res.ok) {
        setIsCreating(false);
        setFormData({
          nombre: '',
          dni: '',
          rol: 'Árbitro Principal',
          licencia: 'Nacional FPK',
          categoria_habilitada: 'Kumite & Kata',
          tatami_asignado: 1,
          telefono: '',
        });
        fetchArbitros();
      }
    } catch (e) {
      console.error(e);
    }
    setSaving(false);
  };

  const handleChangeTatami = async (id: string, tatami: number) => {
    try {
      await fetch(`${API_URL}/api/karate/torneos/${torneoId}/arbitros-wkf/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ tatami_asignado: tatami }),
      });
      setArbitros((prev) => prev.map((a) => (a.id === id ? { ...a, tatami_asignado: tatami } : a)));
    } catch (e) {
      console.error(e);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('¿Eliminar este registro del equipo arbitral?')) return;
    try {
      await fetch(`${API_URL}/api/karate/torneos/${torneoId}/arbitros-wkf/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      fetchArbitros();
    } catch (e) {
      console.error(e);
    }
  };

  const handlePrintCronograma = () => {
    if (!cronograma) return;
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`
      <!doctype html>
      <html lang="es">
      <head>
        <meta charset="utf-8" />
        <title>Cronograma Oficial y Orden de Salida por Tatami</title>
        <style>
          @page { size: A4 portrait; margin: 12mm; }
          body { font-family: Arial, sans-serif; color: #0f172a; font-size: 10.5px; }
          h1 { margin: 0 0 4px; font-size: 16px; color: #b91c1c; text-transform: uppercase; }
          .sub { color: #475569; font-size: 10px; margin-bottom: 14px; }
          .tatami-box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; margin-bottom: 14px; page-break-inside: avoid; }
          .tatami-head { display: flex; justify-content: space-between; font-weight: 900; font-size: 12px; border-bottom: 1.5px solid #0f172a; padding-bottom: 4px; margin-bottom: 6px; }
          .arbs { font-size: 9.5px; color: #334155; margin-bottom: 8px; background: #f8fafc; padding: 5px 8px; border-radius: 5px; }
          table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
          th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; }
          th { background: #f1f5f9; text-transform: uppercase; font-size: 8.5px; }
        </style>
      </head>
      <body>
        <h1>Cronograma Oficial y Orden de Salida por Tatami</h1>
        <div class="sub">Inicio: ${cronograma.hora_inicio} · Promedio por combate: ${cronograma.minutos_combate} min · Generado en MiCancha</div>
        ${(cronograma.tatamis || [])
          .map(
            (t: any) => `
          <div class="tatami-box">
            <div class="tatami-head">
              <span>TATAMI ${t.tatami} (${t.total_combates} combates)</span>
              <span>Fin estimado: ${t.hora_fin_estimada}</span>
            </div>
            <div class="arbs">
              <strong>Equipo Arbitral Asignado:</strong>
              ${
                t.arbitros.length > 0
                  ? t.arbitros.map((a: any) => `${a.nombre} (${a.rol} · ${a.licencia})`).join(' | ')
                  : 'Sin árbitros asignados aún'
              }
            </div>
            <table>
              <thead>
                <tr><th>#</th><th>Horario Est.</th><th>Categoría / División</th><th>Combates</th><th>Duración</th></tr>
              </thead>
              <tbody>
                ${t.orden_salida
                  .map(
                    (o: any) => `
                  <tr>
                    <td>${o.orden}</td>
                    <td><strong>${o.hora_inicio} - ${o.hora_fin}</strong></td>
                    <td>${o.division}</td>
                    <td>${o.combates} (${o.finalizados} fin.)</td>
                    <td>${o.duracion_min} min</td>
                  </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`
          )
          .join('')}
        <script>window.onload = function(){ window.print(); };</script>
      </body>
      </html>
    `);
    w.document.close();
  };

  if (loading) {
    return (
      <div className="flex justify-center p-12">
        <Loader2 className="animate-spin text-blue-500" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-2">
        <div>
          <h3 className="text-lg font-black flex items-center gap-2 text-slate-800">
            <Shield size={20} className="text-blue-600" />
            Módulo de Árbitros, Licencias y Tatamis
          </h3>
          <p className="text-xs text-slate-500">
            Gestión de árbitros habilitados por licencia WKF/FPK, asignación por tatami y orden de salida estimado.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setShowQRModal(true)}
            className="bg-emerald-600 text-white px-3.5 py-2 rounded-xl font-bold text-xs hover:bg-emerald-700 transition flex items-center gap-1.5 shadow-sm"
          >
            <QrCode size={16} /> Fichas QR Estaciones
          </button>
          <button
            onClick={() => setIsCreating(true)}
            className="bg-blue-600 text-white px-3.5 py-2 rounded-xl font-bold text-xs hover:bg-blue-700 transition flex items-center gap-1.5 shadow-sm"
          >
            <Plus size={16} /> Registrar Árbitro
          </button>
        </div>
      </div>

      {/* Sub-pestañas */}
      <div className="flex gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setActiveTab('arbitros')}
          className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition ${
            activeTab === 'arbitros' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          <Award size={15} /> Padrón de Árbitros y Licencias ({arbitros.length})
        </button>
        <button
          onClick={() => setActiveTab('cronograma')}
          className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition ${
            activeTab === 'cronograma' ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          <CalendarClock size={15} /> Cronograma y Orden de Salida por Tatami
        </button>
      </div>

      {activeTab === 'arbitros' ? (
        arbitros.length === 0 ? (
          <div className="h-48 flex flex-col items-center justify-center p-12 text-slate-400 bg-slate-50 border border-slate-200 border-dashed rounded-xl">
            <Shield size={44} className="mb-3 opacity-50" />
            <p className="text-sm font-medium">No hay árbitros ni jueces registrados en este torneo.</p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto shadow-sm">
            <table className="w-full text-sm text-left min-w-[700px]">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-xs uppercase">
                <tr>
                  <th className="px-4 py-3 font-bold">Árbitro / Juez</th>
                  <th className="px-4 py-3 font-bold">Rol</th>
                  <th className="px-4 py-3 font-bold">Licencia</th>
                  <th className="px-4 py-3 font-bold">Especialidad</th>
                  <th className="px-4 py-3 font-bold">Tatami Asignado</th>
                  <th className="px-4 py-3 font-bold text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {arbitros.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50 transition">
                    <td className="px-4 py-3 font-bold text-slate-800 flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center text-slate-600 shrink-0">
                        <User size={15} />
                      </div>
                      <div>
                        <div>{a.nombre}</div>
                        {a.dni && <div className="text-[10px] text-slate-400 font-normal">CI: {a.dni}</div>}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded font-bold border border-slate-200">
                        {a.rol}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="bg-amber-50 text-amber-800 px-2 py-0.5 rounded font-bold border border-amber-200">
                        {a.licencia || 'Nacional FPK'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600 font-medium">{a.categoria_habilitada || 'Kumite & Kata'}</td>
                    <td className="px-4 py-3">
                      <select
                        value={a.tatami_asignado || 1}
                        onChange={(e) => handleChangeTatami(a.id, Number(e.target.value))}
                        className="border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold bg-white"
                      >
                        {[1, 2, 3, 4, 5, 6].map((t) => (
                          <option key={t} value={t}>
                            Tatami {t}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => handleDelete(a.id)}
                        className="text-slate-400 hover:text-red-500 transition p-1"
                        title="Eliminar"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <div className="space-y-4">
          {/* Parámetros de cronograma */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Hora de Inicio</label>
                <input
                  type="time"
                  value={horaInicio}
                  onChange={(e) => setHoraInicio(e.target.value)}
                  className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-bold bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Minutos por Combate</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={minutosCombate}
                  onChange={(e) => setMinutosCombate(Number(e.target.value) || 4)}
                  className="w-24 border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-bold bg-white"
                />
              </div>
              <button
                onClick={() => fetchCronograma(horaInicio, minutosCombate)}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Clock size={14} /> Recalcular Horarios
              </button>
            </div>

            <button
              onClick={handlePrintCronograma}
              disabled={!cronograma}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Printer size={14} /> Imprimir Cronograma Oficial
            </button>
          </div>

          {loadingCrono ? (
            <div className="flex justify-center py-10">
              <Loader2 className="animate-spin text-red-500" />
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {(cronograma?.tatamis || []).map((t: any) => (
                <div key={t.tatami} className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                  <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between">
                    <span className="font-black text-sm">TATAMI {t.tatami}</span>
                    <span className="text-xs text-slate-300 font-semibold">
                      {t.total_combates} combates · Fin est. {t.hora_fin_estimada}
                    </span>
                  </div>

                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs">
                    <span className="font-bold text-slate-600">Árbitros: </span>
                    {t.arbitros.length > 0 ? (
                      <span className="text-slate-800">
                        {t.arbitros.map((a: any) => `${a.nombre} (${a.licencia})`).join(' · ')}
                      </span>
                    ) : (
                      <span className="text-slate-400 italic">Sin árbitros asignados</span>
                    )}
                  </div>

                  <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                    {t.orden_salida.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-400">Sin categorías asignadas a este tatami.</div>
                    ) : (
                      t.orden_salida.map((o: any) => (
                        <div key={o.orden} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-50">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              #{o.orden} · {o.division}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {o.combates} combates ({o.finalizados} finalizados) · ~{o.duracion_min} min
                            </div>
                          </div>
                          <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 font-mono font-bold text-[11px] shrink-0">
                            {o.hora_inicio} - {o.hora_fin}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Modal Registro Árbitro */}
      {isCreating && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b border-slate-100 bg-slate-50">
              <h3 className="font-black text-slate-800">Registrar Árbitro / Juez Oficial</h3>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Nombre Completo *</label>
                <input
                  type="text"
                  required
                  value={formData.nombre}
                  onChange={(e) => setFormData({ ...formData, nombre: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  placeholder="Ej: Sensei Jorge Salgado"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">CI / DNI</label>
                  <input
                    type="text"
                    value={formData.dni}
                    onChange={(e) => setFormData({ ...formData, dni: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                    placeholder="Opcional"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Tatami Asignado</label>
                  <select
                    value={formData.tatami_asignado}
                    onChange={(e) => setFormData({ ...formData, tatami_asignado: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    {[1, 2, 3, 4, 5, 6].map((t) => (
                      <option key={t} value={t}>
                        Tatami {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Rol</label>
                  <select
                    value={formData.rol}
                    onChange={(e) => setFormData({ ...formData, rol: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    <option value="Jefe de Tatami">Jefe de Tatami</option>
                    <option value="Árbitro Principal">Árbitro Principal (Shushin)</option>
                    <option value="Juez de Esquina">Juez de Esquina (Fukushin)</option>
                    <option value="Juez VR">Juez Video Review (VR)</option>
                    <option value="Planillero">Mesa / Planillero</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Licencia</label>
                  <select
                    value={formData.licencia}
                    onChange={(e) => setFormData({ ...formData, licencia: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    <option value="WKF Referee A">WKF Referee A</option>
                    <option value="WKF Judge A/B">WKF Judge A/B</option>
                    <option value="PKF Panamericano">PKF Panamericano</option>
                    <option value="CSK Sudamericano">CSK Sudamericano</option>
                    <option value="Nacional FPK">Nacional FPK</option>
                    <option value="Regional">Regional</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Categoría / Especialidad Habilitada</label>
                <select
                  value={formData.categoria_habilitada}
                  onChange={(e) => setFormData({ ...formData, categoria_habilitada: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="Kumite & Kata">Kumite &amp; Kata</option>
                  <option value="Kumite">Solo Kumite</option>
                  <option value="Kata">Solo Kata</option>
                  <option value="Video Review (VR)">Video Review (VR)</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setIsCreating(false)}
                  className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg text-xs font-bold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-xs font-bold"
                >
                  {saving ? 'Guardando...' : 'Registrar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <QRTatamisModal isOpen={showQRModal} onClose={() => setShowQRModal(false)} torneoId={torneoId} />
    </div>
  );
}
