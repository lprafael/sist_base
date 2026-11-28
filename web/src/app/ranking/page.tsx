"use client";
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Trophy, Medal, Search, Building, Users, Award, ExternalLink,
  X, Loader2, ArrowLeft, Calendar, Filter
} from 'lucide-react';

const getApiUrl = () => {
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return 'https://api.micancha.com.py';
  }
  return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8002';
};
const API_URL = getApiUrl();

function labelPuesto(puesto: number): string {
  if (puesto === 1) return '1.º ORO';
  if (puesto === 2) return '2.º PLATA';
  if (puesto === 3) return '3.º BRONCE';
  if (puesto === 5) return '5.º (Cuartos)';
  if (puesto === 9) return '9.º (Octavos)';
  return 'Participación';
}

export default function RankingNacionalPublicPage() {
  const [tab, setTab] = useState<'atletas' | 'dojos'>('atletas');
  const [temporada, setTemporada] = useState<string>(String(new Date().getFullYear()));
  const [modalidad, setModalidad] = useState<string>('ALL');
  const [genero, setGenero] = useState<string>('ALL');
  const [categoria, setCategoria] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');

  const [categorias, setCategorias] = useState<any[]>([]);
  const [ranking, setRanking] = useState<any[]>([]);
  const [dojos, setDojos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedAtleta, setSelectedAtleta] = useState<any>(null);
  const [loadingHistorial, setLoadingHistorial] = useState(false);

  // Cargar categorías disponibles
  useEffect(() => {
    const qs = temporada !== '0' ? `?temporada=${temporada}` : '';
    fetch(`${API_URL}/api/ranking/categorias${qs}`)
      .then((r) => (r.ok ? r.json() : { categorias: [] }))
      .then((d) => setCategorias(d.categorias || []))
      .catch(() => {});
  }, [temporada]);

  // Cargar ranking principal o dojos
  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        if (tab === 'atletas') {
          const qs = new URLSearchParams();
          if (temporada !== '0') qs.set('temporada', temporada);
          if (modalidad !== 'ALL') qs.set('modalidad', modalidad);
          if (genero !== 'ALL') qs.set('genero', genero);
          if (categoria !== 'ALL') qs.set('categoria', categoria);
          if (search.trim()) qs.set('q', search.trim());
          const res = await fetch(`${API_URL}/api/ranking?${qs.toString()}`);
          if (res.ok) {
            const d = await res.json();
            setRanking(d.ranking || []);
          }
        } else {
          const qs = temporada !== '0' ? `?temporada=${temporada}` : '';
          const res = await fetch(`${API_URL}/api/ranking/dojos${qs}`);
          if (res.ok) {
            const d = await res.json();
            setDojos(d.dojos || []);
          }
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    };
    const timer = setTimeout(load, 150);
    return () => clearTimeout(timer);
  }, [tab, temporada, modalidad, genero, categoria, search]);

  const openHistorialAtleta = async (atletaId: string) => {
    setLoadingHistorial(true);
    setSelectedAtleta({ loading: true });
    try {
      const res = await fetch(`${API_URL}/api/ranking/atleta/${atletaId}`);
      if (res.ok) {
        setSelectedAtleta(await res.json());
      } else {
        setSelectedAtleta(null);
      }
    } catch {
      setSelectedAtleta(null);
    } finally {
      setLoadingHistorial(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-16">
      {/* Hero */}
      <header className="bg-gradient-to-br from-slate-950 via-slate-900 to-red-950 text-white px-4 sm:px-8 py-10 border-b border-slate-800">
        <div className="max-w-6xl mx-auto">
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-300 hover:text-white mb-4">
            <ArrowLeft size={14} /> Volver a MiCancha
          </Link>
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[11px] font-black uppercase tracking-wider mb-2">
                <Award size={13} /> Ranking Nacional Oficial · WKF / FPK
              </span>
              <h1 className="text-2xl sm:text-4xl font-black tracking-tight">
                Ranking Nacional de Karate Do
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl">
                Clasificación oficial acumulada por temporada sobre torneos ranqueables homologados. Escala WKF: <strong>1.º = 100</strong> · <strong>2.º = 70</strong> · <strong>3.º = 50</strong> · <strong>5.º = 20</strong> · <strong>9.º = 10</strong> · <strong>Part. = 5</strong> (× coeficiente del torneo).
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setTab('atletas')}
                className={`px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-1.5 transition ${
                  tab === 'atletas' ? 'bg-amber-500 text-slate-950 shadow-lg' : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                <Users size={15} /> Atletas
              </button>
              <button
                onClick={() => setTab('dojos')}
                className={`px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-1.5 transition ${
                  tab === 'dojos' ? 'bg-amber-500 text-slate-950 shadow-lg' : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                <Building size={15} /> Dojos
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-8 mt-6 space-y-5">
        {/* Barra de Filtros */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-black text-slate-500 uppercase">
            <Filter size={14} /> Filtros:
          </div>

          <select
            value={temporada}
            onChange={(e) => { setTemporada(e.target.value); setCategoria('ALL'); }}
            className="border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold bg-white outline-none focus:border-red-500"
          >
            <option value="2026">Temporada 2026</option>
            <option value="2025">Temporada 2025</option>
            <option value="0">Histórico Completo</option>
          </select>

          {tab === 'atletas' && (
            <>
              <select
                value={modalidad}
                onChange={(e) => setModalidad(e.target.value)}
                className="border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold bg-white outline-none focus:border-red-500"
              >
                <option value="ALL">Todas las modalidades</option>
                <option value="KUMITE">Kumite</option>
                <option value="KATA">Kata</option>
              </select>

              <select
                value={genero}
                onChange={(e) => setGenero(e.target.value)}
                className="border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold bg-white outline-none focus:border-red-500"
              >
                <option value="ALL">Ambos géneros</option>
                <option value="F">Femenino (F)</option>
                <option value="M">Masculino (M)</option>
              </select>

              <select
                value={categoria}
                onChange={(e) => setCategoria(e.target.value)}
                className="border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold bg-white outline-none focus:border-red-500 max-w-[260px]"
              >
                <option value="ALL">Todas las categorías canónicas</option>
                {categorias.map((c) => (
                  <option key={c.categoria_canonica} value={c.categoria_canonica}>
                    {c.categoria_canonica} ({c.atletas})
                  </option>
                ))}
              </select>

              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <input
                  type="text"
                  placeholder="Buscar por atleta, dojo o C.I...."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full border border-slate-300 rounded-xl pl-8 pr-3 py-2 text-xs outline-none focus:border-red-500"
                />
              </div>
            </>
          )}
        </div>

        {/* Contenido */}
        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="animate-spin text-red-600" size={36} />
          </div>
        ) : tab === 'atletas' ? (
          ranking.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-slate-500">
              <Trophy size={44} className="mx-auto mb-3 opacity-30" />
              <p className="font-bold text-slate-700 text-base">Todavía no hay torneos ranqueables publicados</p>
              <p className="text-xs mt-1.5 max-w-md mx-auto">
                Cuando la administración federativa (FPK) habilite un torneo como ranqueable y se cierren sus llaves oficiales, las posiciones aparecerán aquí automáticamente.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left min-w-[680px]">
                <thead className="bg-slate-900 text-white text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3.5">Pos</th>
                    <th className="px-4 py-3.5">Atleta</th>
                    <th className="px-4 py-3.5">Dojo Actual</th>
                    <th className="px-3 py-3.5 text-center">Torneos</th>
                    <th className="px-3 py-3.5 text-center">🥇</th>
                    <th className="px-3 py-3.5 text-center">🥈</th>
                    <th className="px-3 py-3.5 text-center">🥉</th>
                    <th className="px-4 py-3.5 text-right">Puntos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ranking.map((r) => (
                    <tr
                      key={r.atleta_id}
                      onClick={() => openHistorialAtleta(r.atleta_id)}
                      className="hover:bg-amber-50/60 cursor-pointer transition"
                      title="Clic para ver historial por torneo"
                    >
                      <td className="px-4 py-3 font-black">
                        <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-xs ${
                          r.posicion === 1 ? 'bg-amber-400 text-slate-950' :
                          r.posicion === 2 ? 'bg-slate-300 text-slate-900' :
                          r.posicion === 3 ? 'bg-orange-300 text-slate-950' :
                          'bg-slate-100 text-slate-600'
                        }`}>
                          {r.posicion}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900 flex items-center gap-2">
                          <span>{r.atleta}</span>
                          {r.wkf_profile_url && (
                            <a
                              href={r.wkf_profile_url}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-black hover:bg-blue-100"
                            >
                              WKF <ExternalLink size={10} />
                            </a>
                          )}
                        </div>
                        {r.categorias?.length > 0 && (
                          <div className="text-[10px] text-slate-400 font-mono truncate max-w-[280px]">
                            {r.categorias.join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 font-medium">{r.dojo}</td>
                      <td className="px-3 py-3 text-center font-bold text-slate-600">{r.torneos_jugados}</td>
                      <td className="px-3 py-3 text-center font-black text-amber-600">{r.oros}</td>
                      <td className="px-3 py-3 text-center font-black text-slate-500">{r.platas}</td>
                      <td className="px-3 py-3 text-center font-black text-orange-600">{r.bronces}</td>
                      <td className="px-4 py-3 text-right">
                        <span className="px-3 py-1 rounded-full bg-red-50 text-red-700 font-black text-xs border border-red-200">
                          {r.puntos} pts
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : dojos.length === 0 ? (
          <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-12 text-center text-slate-500">
            <Building size={44} className="mx-auto mb-3 opacity-30" />
            <p className="font-bold text-slate-700 text-base">Todavía no hay torneos ranqueables publicados</p>
            <p className="text-xs mt-1.5">El ranking acumulado de dojos se habilitará automáticamente con el primer torneo oficial ranqueable de la temporada.</p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-x-auto">
            <table className="w-full text-xs sm:text-sm text-left min-w-[600px]">
              <thead className="bg-slate-900 text-white text-[11px] uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3.5">Pos</th>
                  <th className="px-4 py-3.5">Dojo / Escuela</th>
                  <th className="px-3 py-3.5 text-center">Atletas</th>
                  <th className="px-3 py-3.5 text-center">Torneos</th>
                  <th className="px-3 py-3.5 text-center">🥇</th>
                  <th className="px-3 py-3.5 text-center">🥈</th>
                  <th className="px-3 py-3.5 text-center">🥉</th>
                  <th className="px-4 py-3.5 text-right">Puntos Totales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dojos.map((d) => (
                  <tr key={d.dojo} className="hover:bg-slate-50 transition">
                    <td className="px-4 py-3 font-black">#{d.posicion}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">{d.dojo}</td>
                    <td className="px-3 py-3 text-center font-semibold text-slate-600">{d.atletas}</td>
                    <td className="px-3 py-3 text-center font-semibold text-slate-600">{d.torneos_jugados}</td>
                    <td className="px-3 py-3 text-center font-black text-amber-600">{d.oros}</td>
                    <td className="px-3 py-3 text-center font-black text-slate-500">{d.platas}</td>
                    <td className="px-3 py-3 text-center font-black text-orange-600">{d.bronces}</td>
                    <td className="px-4 py-3 text-right">
                      <span className="px-3 py-1 rounded-full bg-slate-900 text-white font-black text-xs">
                        {d.puntos} pts
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {/* Modal Historial por Torneo del Atleta */}
      {selectedAtleta && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setSelectedAtleta(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[88vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="px-6 py-4 bg-slate-950 text-white flex items-center justify-between">
              <div>
                <h3 className="font-black text-lg flex items-center gap-2">
                  <Medal className="text-amber-400" size={20} />
                  {selectedAtleta.loading ? 'Cargando ficha...' : selectedAtleta.atleta?.nombre}
                </h3>
                {!selectedAtleta.loading && (
                  <p className="text-xs text-slate-400">
                    Dojo actual: <strong className="text-white">{selectedAtleta.atleta?.dojo_actual || 'Independiente'}</strong>
                    {selectedAtleta.atleta?.documento ? ` · C.I. ${selectedAtleta.atleta.documento}` : ''}
                    {' · '}Total acumulado: <strong className="text-amber-400">{selectedAtleta.total_puntos} pts</strong>
                  </p>
                )}
              </div>
              <button onClick={() => setSelectedAtleta(null)} className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white">
                <X size={20} />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              {loadingHistorial || selectedAtleta.loading ? (
                <div className="flex justify-center py-10"><Loader2 className="animate-spin text-red-600" /></div>
              ) : (
                <>
                  {selectedAtleta.atleta?.wkf_profile_url && (
                    <a
                      href={selectedAtleta.atleta.wkf_profile_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black"
                    >
                      Ver Perfil Oficial WKF <ExternalLink size={14} />
                    </a>
                  )}

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-100 text-slate-600 uppercase text-[10px]">
                        <tr>
                          <th className="p-3">Torneo</th>
                          <th className="p-3">Categoría</th>
                          <th className="p-3">Puesto</th>
                          <th className="p-3 text-right">Cálculo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(selectedAtleta.historial || []).map((h: any, i: number) => (
                          <tr key={i}>
                            <td className="p-3">
                              <div className="font-bold text-slate-900">{h.torneo_nombre}</div>
                              <div className="text-[10px] text-slate-400 flex items-center gap-1">
                                <Calendar size={10} /> {h.fecha || h.temporada} {h.dojo_en_torneo ? `· ${h.dojo_en_torneo}` : ''}
                              </div>
                            </td>
                            <td className="p-3 font-mono text-[11px] text-slate-600">{h.categoria_canonica}</td>
                            <td className="p-3 font-black text-slate-800">{labelPuesto(h.puesto)}</td>
                            <td className="p-3 text-right">
                              <div className="font-black text-red-700">{h.puntos} pts</div>
                              <div className="text-[10px] text-slate-400">{h.puntos_base} × {h.coeficiente}x</div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
