"use client";
import React, { useState, useEffect, useMemo } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import {
  Building, Users, Plus, Trash2, CheckCircle2, Loader2, ArrowLeft,
  CreditCard, Printer, Search, Sparkles
} from 'lucide-react';

const getApiUrl = () => {
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return 'https://api.micancha.com.py';
  }
  return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8002';
};
const API_URL = getApiUrl();

interface AtletaRow {
  selected: boolean;
  ya_inscrito?: boolean;
  nombre: string;
  dni: string;
  fecha_nacimiento: string;
  genero: string;
  modalidad: string;
  division_id: string;
  peso_declarado: string;
}

export default function InscripcionMasivaDojoPage() {
  const params = useParams();
  const torneoId = params?.id as string;

  const [loading, setLoading] = useState(true);
  const [loadingPadron, setLoadingPadron] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [torneoInfo, setTorneoInfo] = useState<any>(null);
  const [divisiones, setDivisiones] = useState<any[]>([]);
  const [dojosDisponibles, setDojosDisponibles] = useState<string[]>([]);

  const [dojoNombre, setDojoNombre] = useState('');
  const [senseiNombre, setSenseiNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [montoUnitario, setMontoUnitario] = useState<number>(100000);
  const [metodoPago, setMetodoPago] = useState('Transferencia Bancaria');
  const [comprobanteRef, setComprobanteRef] = useState('');

  const [atletas, setAtletas] = useState<AtletaRow[]>([]);
  const [searchPadron, setSearchPadron] = useState('');
  const [nuevoAtleta, setNuevoAtleta] = useState({
    nombre: '', dni: '', fecha_nacimiento: '', genero: 'M', modalidad: 'combate', division_id: '', peso_declarado: ''
  });

  const [resultado, setResultado] = useState<any>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!torneoId) return;
    setLoading(true);
    fetch(`${API_URL}/api/karate/torneos/${torneoId}/inscripcion-dojo/padron`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setTorneoInfo(d.torneo);
          setDivisiones(d.divisiones || []);
          setDojosDisponibles(d.dojos_disponibles || []);
          if (d.torneo?.costo_unitario) setMontoUnitario(d.torneo.costo_unitario);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [torneoId]);

  const cargarPadronDojo = async (nombre: string) => {
    setDojoNombre(nombre);
    if (!nombre.trim()) {
      setAtletas([]);
      return;
    }
    setLoadingPadron(true);
    try {
      const res = await fetch(
        `${API_URL}/api/karate/torneos/${torneoId}/inscripcion-dojo/padron?dojo_nombre=${encodeURIComponent(nombre.trim())}`
      );
      if (res.ok) {
        const d = await res.json();
        setAtletas(
          (d.padron || []).map((a: any) => ({
            selected: !a.ya_inscrito,
            ya_inscrito: Boolean(a.ya_inscrito),
            nombre: a.nombre || '',
            dni: a.dni || '',
            fecha_nacimiento: a.fecha_nacimiento || '',
            genero: a.genero || 'M',
            modalidad: a.modalidad || 'combate',
            division_id: '',
            peso_declarado: a.peso_declarado != null ? String(a.peso_declarado) : '',
          }))
        );
      }
    } catch {}
    setLoadingPadron(false);
  };

  const agregarAtletaManual = () => {
    if (!nuevoAtleta.nombre.trim()) return;
    if (!nuevoAtleta.dni.trim() || nuevoAtleta.dni.trim().length < 4) {
      setErrorMsg('La Cédula de Identidad (C.I. / DNI) es obligatoria para unificar el Ranking Nacional.');
      return;
    }
    setErrorMsg(null);
    setAtletas((prev) => [
      { ...nuevoAtleta, selected: true, ya_inscrito: false },
      ...prev,
    ]);
    setNuevoAtleta({
      nombre: '', dni: '', fecha_nacimiento: '', genero: 'M', modalidad: 'combate', division_id: '', peso_declarado: ''
    });
  };

  const seleccionados = useMemo(
    () => atletas.filter((a) => a.selected && !a.ya_inscrito),
    [atletas]
  );

  const montoTotal = seleccionados.length * (montoUnitario || 0);

  const handleSubmit = async () => {
    setErrorMsg(null);
    if (!dojoNombre.trim()) {
      setErrorMsg('Indicá o seleccioná el nombre del Dojo / Escuela.');
      return;
    }
    if (seleccionados.length === 0) {
      setErrorMsg('Seleccioná al menos un atleta nuevo para inscribir.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/api/karate/torneos/${torneoId}/inscripcion-dojo/registrar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dojo_nombre: dojoNombre.trim(),
          sensei_nombre: senseiNombre.trim() || undefined,
          telefono: telefono.trim() || undefined,
          monto_unitario: montoUnitario,
          metodo_pago: metodoPago,
          comprobante_ref: comprobanteRef.trim() || undefined,
          atletas: seleccionados.map((a) => ({
            nombre: a.nombre,
            dni: a.dni || undefined,
            fecha_nacimiento: a.fecha_nacimiento || undefined,
            genero: a.genero,
            modalidad: a.modalidad,
            division_id: a.division_id || undefined,
            peso_declarado: a.peso_declarado ? Number(a.peso_declarado) : undefined,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || 'Error al procesar inscripción.');
      } else {
        setResultado(data);
      }
    } catch (e: any) {
      setErrorMsg('Error de conexión: ' + e.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="animate-spin text-red-600" size={36} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-16">
      {/* Header */}
      <div className="bg-slate-950 text-white px-4 sm:px-8 py-6 border-b border-slate-800">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <Link
              href={`/torneos/${torneoId}`}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-white mb-2"
            >
              <ArrowLeft size={14} /> Volver al torneo
            </Link>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-red-600/20 border border-red-500/40 text-red-300 text-[11px] font-black uppercase">
                Portal Oficial de Dojos
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black mt-1">
              Inscripción Masiva por Dojo — {torneoInfo?.nombre || 'Torneo WKF'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              Reutilizá el padrón histórico de tu escuela sin volver a tipear DNI ni fechas de nacimiento, y consolidá el pago en una sola liquidación.
            </p>
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-8 mt-6 space-y-6">
        {resultado ? (
          <div className="bg-white border-2 border-emerald-500 rounded-2xl p-6 sm:p-8 shadow-lg space-y-5">
            <div className="flex items-center gap-3 text-emerald-700">
              <CheckCircle2 size={32} />
              <div>
                <h2 className="text-xl font-black">¡Inscripción Consolidada Registrada!</h2>
                <p className="text-sm text-slate-600">{resultado.mensaje}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200 text-sm">
              <div><span className="text-xs text-slate-500 block">Dojo / Escuela</span><strong>{resultado.dojo}</strong></div>
              <div><span className="text-xs text-slate-500 block">Atletas Inscritos</span><strong>{resultado.inscritos_count} competidor(es)</strong></div>
              <div><span className="text-xs text-slate-500 block">Total Consolidado ({resultado.metodo_pago})</span><strong className="text-emerald-700 text-base">Gs. {Number(resultado.monto_total_consolidado).toLocaleString('es-PY')}</strong></div>
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                onClick={() => window.print()}
                className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-2"
              >
                <Printer size={15} /> Imprimir Comprobante Consolidado
              </button>
              <button
                onClick={() => { setResultado(null); cargarPadronDojo(dojoNombre); }}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold"
              >
                Inscribir más atletas
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Paso 1: Datos del Dojo y Padrón Histórico */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm space-y-4">
              <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Building className="text-red-600" size={18} /> 1. Seleccionar o Ingresar Dojo / Escuela
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-slate-600 mb-1">Dojo (padrón histórico MiCancha)</label>
                  <div className="flex gap-2">
                    <select
                      value={dojosDisponibles.includes(dojoNombre) ? dojoNombre : ''}
                      onChange={(e) => cargarPadronDojo(e.target.value)}
                      className="flex-1 border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white outline-none focus:border-red-500"
                    >
                      <option value="">-- Elegir Dojo existente --</option>
                      {dojosDisponibles.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                  <input
                    type="text"
                    value={dojoNombre}
                    onChange={(e) => setDojoNombre(e.target.value)}
                    onBlur={() => { if (dojoNombre && atletas.length === 0) cargarPadronDojo(dojoNombre); }}
                    placeholder="O escribir nombre de nuevo Dojo..."
                    className="mt-2 w-full border border-slate-300 rounded-xl px-3 py-2 text-sm outline-none focus:border-red-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Sensei / Delegado</label>
                  <input
                    type="text"
                    value={senseiNombre}
                    onChange={(e) => setSenseiNombre(e.target.value)}
                    placeholder="Nombre del Sensei"
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm outline-none focus:border-red-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">WhatsApp / Teléfono</label>
                  <input
                    type="text"
                    value={telefono}
                    onChange={(e) => setTelefono(e.target.value)}
                    placeholder="0981 000 000"
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm outline-none focus:border-red-500"
                  />
                </div>
              </div>
            </div>

            {/* Paso 2: Agregar nuevo alumno rápido */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm space-y-3">
              <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Sparkles className="text-amber-500" size={18} /> 2. Agregar Atleta Nuevo al Listado
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
                <input
                  type="text"
                  placeholder="Nombre completo *"
                  value={nuevoAtleta.nombre}
                  onChange={(e) => setNuevoAtleta({ ...nuevoAtleta, nombre: e.target.value })}
                  className="lg:col-span-2 border border-slate-300 rounded-xl px-3 py-2 text-xs outline-none focus:border-red-500"
                />
                <input
                  type="text"
                  placeholder="CI / DNI"
                  value={nuevoAtleta.dni}
                  onChange={(e) => setNuevoAtleta({ ...nuevoAtleta, dni: e.target.value })}
                  className="border border-slate-300 rounded-xl px-3 py-2 text-xs outline-none focus:border-red-500"
                />
                <input
                  type="date"
                  value={nuevoAtleta.fecha_nacimiento}
                  onChange={(e) => setNuevoAtleta({ ...nuevoAtleta, fecha_nacimiento: e.target.value })}
                  className="border border-slate-300 rounded-xl px-3 py-2 text-xs outline-none focus:border-red-500"
                />
                <select
                  value={nuevoAtleta.genero}
                  onChange={(e) => setNuevoAtleta({ ...nuevoAtleta, genero: e.target.value })}
                  className="border border-slate-300 rounded-xl px-3 py-2 text-xs bg-white"
                >
                  <option value="M">Masculino</option>
                  <option value="F">Femenino</option>
                </select>
                <select
                  value={nuevoAtleta.modalidad}
                  onChange={(e) => setNuevoAtleta({ ...nuevoAtleta, modalidad: e.target.value })}
                  className="border border-slate-300 rounded-xl px-3 py-2 text-xs bg-white"
                >
                  <option value="combate">Kumite</option>
                  <option value="formas">Kata</option>
                </select>
                <button
                  type="button"
                  onClick={agregarAtletaManual}
                  className="bg-slate-900 hover:bg-slate-800 text-white rounded-xl px-3 py-2 text-xs font-black flex items-center justify-center gap-1"
                >
                  <Plus size={14} /> Agregar
                </button>
              </div>
            </div>

            {/* Paso 3: Padrón seleccionable */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Users className="text-blue-600" size={18} /> 3. Padrón del Dojo ({seleccionados.length} seleccionado/s)
                </h2>
                <div className="relative w-full sm:w-64">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                  <input
                    type="text"
                    placeholder="Filtrar alumno..."
                    value={searchPadron}
                    onChange={(e) => setSearchPadron(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl pl-8 pr-3 py-1.5 text-xs outline-none focus:border-red-500"
                  />
                </div>
              </div>

              {loadingPadron ? (
                <div className="flex justify-center py-8"><Loader2 className="animate-spin text-red-500" /></div>
              ) : atletas.length === 0 ? (
                <div className="text-center py-8 text-slate-400 text-sm bg-slate-50 rounded-xl border border-dashed border-slate-200">
                  Elegí un Dojo existente arriba para cargar automáticamente su padrón histórico, o agregá alumnos nuevos.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs text-left min-w-[740px]">
                    <thead className="bg-slate-100 text-slate-600 uppercase text-[10px]">
                      <tr>
                        <th className="p-2.5 w-10 text-center">Inc.</th>
                        <th className="p-2.5">Atleta</th>
                        <th className="p-2.5">CI / DNI</th>
                        <th className="p-2.5">F. Nac.</th>
                        <th className="p-2.5">Gén.</th>
                        <th className="p-2.5">Modalidad</th>
                        <th className="p-2.5">División (opcional)</th>
                        <th className="p-2.5 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {atletas
                        .map((a, idx) => ({ a, idx }))
                        .filter(({ a }) => !searchPadron || a.nombre.toLowerCase().includes(searchPadron.toLowerCase()))
                        .map(({ a, idx }) => (
                          <tr key={idx} className={a.ya_inscrito ? 'bg-emerald-50/60 opacity-70' : 'hover:bg-slate-50'}>
                            <td className="p-2.5 text-center">
                              <input
                                type="checkbox"
                                disabled={a.ya_inscrito}
                                checked={a.selected && !a.ya_inscrito}
                                onChange={(e) => {
                                  const next = [...atletas];
                                  next[idx] = { ...next[idx], selected: e.target.checked };
                                  setAtletas(next);
                                }}
                                className="w-4 h-4 accent-red-600"
                              />
                            </td>
                            <td className="p-2.5 font-bold text-slate-900">
                              {a.nombre}
                              {a.ya_inscrito && (
                                <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-black">
                                  Ya inscrito
                                </span>
                              )}
                            </td>
                            <td className="p-2.5 text-slate-600">{a.dni || '-'}</td>
                            <td className="p-2.5 text-slate-600">{a.fecha_nacimiento || '-'}</td>
                            <td className="p-2.5 font-bold">{a.genero}</td>
                            <td className="p-2.5">
                              <select
                                disabled={a.ya_inscrito}
                                value={a.modalidad}
                                onChange={(e) => {
                                  const next = [...atletas];
                                  next[idx] = { ...next[idx], modalidad: e.target.value };
                                  setAtletas(next);
                                }}
                                className="border border-slate-200 rounded px-2 py-1 text-xs bg-white"
                              >
                                <option value="combate">Kumite</option>
                                <option value="formas">Kata</option>
                              </select>
                            </td>
                            <td className="p-2.5">
                              <select
                                disabled={a.ya_inscrito}
                                value={a.division_id}
                                onChange={(e) => {
                                  const next = [...atletas];
                                  next[idx] = { ...next[idx], division_id: e.target.value };
                                  setAtletas(next);
                                }}
                                className="border border-slate-200 rounded px-2 py-1 text-xs bg-white max-w-[200px]"
                              >
                                <option value="">Auto-agrupar WKF</option>
                                {divisiones.map((d) => (
                                  <option key={d.id} value={d.id}>{d.nombre}</option>
                                ))}
                              </select>
                            </td>
                            <td className="p-2.5 text-right">
                              {!a.ya_inscrito && (
                                <button
                                  onClick={() => setAtletas((prev) => prev.filter((_, i) => i !== idx))}
                                  className="text-slate-400 hover:text-red-500"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Paso 4: Pago Consolidado */}
            <div className="bg-slate-900 text-white rounded-2xl p-5 sm:p-6 shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="space-y-3 flex-1">
                <h2 className="text-base font-black flex items-center gap-2">
                  <CreditCard className="text-emerald-400" size={18} /> 4. Liquidación Consolidada por Escuela
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-400 mb-1">Arancel por Atleta (Gs.)</label>
                    <input
                      type="number"
                      value={montoUnitario}
                      onChange={(e) => setMontoUnitario(Number(e.target.value) || 0)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Forma de Pago</label>
                    <select
                      value={metodoPago}
                      onChange={(e) => setMetodoPago(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                    >
                      <option value="Transferencia Bancaria">Transferencia Bancaria</option>
                      <option value="Efectivo en Mesa">Efectivo en Mesa</option>
                      <option value="Pendiente de Confirmación">Pendiente de Confirmación</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">N.º Comprobante (opcional)</label>
                    <input
                      type="text"
                      value={comprobanteRef}
                      onChange={(e) => setComprobanteRef(e.target.value)}
                      placeholder="Ej. TRF-004821"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                    />
                  </div>
                </div>
                {errorMsg && <div className="text-xs font-bold text-red-400">{errorMsg}</div>}
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 min-w-[240px] flex flex-col justify-between gap-3">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">Total Consolidado</div>
                  <div className="text-2xl font-black text-emerald-400">
                    Gs. {montoTotal.toLocaleString('es-PY')}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {seleccionados.length} atleta(s) × Gs. {montoUnitario.toLocaleString('es-PY')}
                  </div>
                </div>
                <button
                  onClick={handleSubmit}
                  disabled={submitting || seleccionados.length === 0}
                  className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition"
                >
                  {submitting ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                  Confirmar Inscripción del Dojo
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
