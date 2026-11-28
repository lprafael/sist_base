"use client";
import React, { useState, useEffect } from 'react';
import { Trophy, Medal, Search, Printer, Loader2, Building, Users, Award } from 'lucide-react';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8002';

export default function RankingFederativoWKFView({
  torneoId,
  organizadorId,
  torneoNombre,
}: {
  torneoId?: string;
  organizadorId?: string;
  torneoNombre?: string;
}) {
  const [temporada, setTemporada] = useState<string>(String(new Date().getFullYear()));
  const [categoria, setCategoria] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [vista, setVista] = useState<'atletas' | 'dojos'>('atletas');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    const fetchRanking = async () => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (temporada !== '0') qs.set('temporada', temporada);
        if (organizadorId) qs.set('organizador_id', organizadorId);
        else if (torneoId) qs.set('torneo_id', torneoId);
        if (categoria !== 'ALL') qs.set('categoria', categoria);

        const res = await fetch(`${API_URL}/api/karate/torneos/ranking-federativo?${qs.toString()}`);
        if (res.ok) {
          setData(await res.json());
        }
      } catch (e) {
        console.error('Error cargando ranking federativo:', e);
      } finally {
        setLoading(false);
      }
    };
    fetchRanking();
  }, [temporada, organizadorId, torneoId, categoria]);

  const atletas = (data?.ranking_atletas || []).filter((a: any) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return a.nombre.toLowerCase().includes(q) || a.dojo.toLowerCase().includes(q) || (a.dni || '').includes(q);
  });

  const dojos = (data?.ranking_dojos || []).filter((d: any) => {
    if (!search.trim()) return true;
    return d.dojo.toLowerCase().includes(search.toLowerCase());
  });

  const handlePrint = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    const rowsHtml =
      vista === 'atletas'
        ? atletas
            .map(
              (a: any, i: number) => `
            <tr>
              <td><strong>#${i + 1}</strong></td>
              <td><strong>${a.nombre}</strong></td>
              <td>${a.dojo}</td>
              <td>${a.torneos_disputados}</td>
              <td>${a.oro}</td>
              <td>${a.plata}</td>
              <td>${a.bronce}</td>
              <td>${a.victorias}</td>
              <td><strong>${a.puntos} pts</strong></td>
            </tr>`
            )
            .join('')
        : dojos
            .map(
              (d: any, i: number) => `
            <tr>
              <td><strong>#${i + 1}</strong></td>
              <td><strong>${d.dojo}</strong></td>
              <td>${d.atletas_activos}</td>
              <td>${d.torneos_disputados}</td>
              <td>${d.oro}</td>
              <td>${d.plata}</td>
              <td>${d.bronce}</td>
              <td><strong>${d.puntos} pts</strong></td>
            </tr>`
            )
            .join('');

    w.document.write(`
      <!doctype html>
      <html lang="es">
      <head>
        <meta charset="utf-8" />
        <title>Ranking Federativo Oficial WKF — Temporada ${temporada === '0' ? 'Histórico' : temporada}</title>
        <style>
          @page { size: A4 portrait; margin: 14mm; }
          body { font-family: Arial, sans-serif; color: #0f172a; font-size: 11px; }
          h1 { margin: 0 0 4px; font-size: 17px; color: #b91c1c; text-transform: uppercase; }
          p { margin: 0 0 12px; color: #475569; font-size: 10px; }
          table { width: 100%; border-collapse: collapse; }
          th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
          th { background: #0f172a; color: #fff; font-size: 9.5px; text-transform: uppercase; }
        </style>
      </head>
      <body>
        <h1>Ranking Federativo Oficial WKF — ${vista === 'atletas' ? 'Atletas (Selección Nacional)' : 'Dojos / Escuelas'}</h1>
        <p>Temporada: ${temporada === '0' ? 'Histórico Completo' : temporada} · Escala: 1.º Oro = 100 pts · 2.º Plata = 70 pts · 3.º Bronce = 50 pts · +10 pts por combate ganado · ${torneoNombre || 'Circuito Oficial MiCancha'}</p>
        <table>
          <thead>
            <tr>
              <th>Pos</th>
              <th>${vista === 'atletas' ? 'Atleta' : 'Dojo / Escuela'}</th>
              <th>${vista === 'atletas' ? 'Dojo' : 'Atletas'}</th>
              <th>Torneos</th>
              <th>🥇 Oro</th>
              <th>🥈 Plata</th>
              <th>🥉 Bronce</th>
              ${vista === 'atletas' ? '<th>Victorias</th>' : ''}
              <th>Puntos WKF</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <script>window.onload = function(){ window.print(); };</script>
      </body>
      </html>
    `);
    w.document.close();
  };

  return (
    <div className="space-y-5">
      {/* Encabezado */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-black uppercase tracking-wider mb-1">
            <Award size={12} /> Circuito Oficial Multi-Torneo
          </div>
          <h3 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <Trophy className="text-amber-500" size={22} /> Ranking Federativo Anual WKF
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Puntaje oficial acumulado: <strong>1.º = 100 pts</strong> · <strong>2.º = 70 pts</strong> · <strong>3.º = 50 pts</strong> · <strong>+10 pts por victoria</strong>.
          </p>
        </div>

        <button
          onClick={handlePrint}
          className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-2 self-start md:self-auto shadow-sm transition"
        >
          <Printer size={15} /> Exportar Ranking PDF
        </button>
      </div>

      {/* Filtros y Switch */}
      <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="flex gap-2">
          <button
            onClick={() => setVista('atletas')}
            className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition ${
              vista === 'atletas' ? 'bg-red-600 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Users size={15} /> Ranking Individual ({atletas.length})
          </button>
          <button
            onClick={() => setVista('dojos')}
            className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition ${
              vista === 'dojos' ? 'bg-slate-900 text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Building size={15} /> Ranking Dojos ({dojos.length})
          </button>
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          <select
            value={temporada}
            onChange={(e) => setTemporada(e.target.value)}
            className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:border-red-500"
          >
            <option value="2026">Temporada 2026</option>
            <option value="2025">Temporada 2025</option>
            <option value="0">Histórico Completo</option>
          </select>

          <select
            value={categoria}
            onChange={(e) => setCategoria(e.target.value)}
            className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:border-red-500 max-w-[240px]"
          >
            <option value="ALL">Todas las categorías</option>
            {(data?.categorias || []).map((c: string) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <div className="relative flex-1 sm:flex-initial">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
            <input
              type="text"
              placeholder="Buscar atleta o dojo..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full sm:w-52 bg-white border border-slate-300 rounded-xl pl-8 pr-3 py-2 text-xs outline-none focus:border-red-500"
            />
          </div>
        </div>
      </div>

      {/* Torneos computados */}
      {data?.torneos?.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
          <span className="font-bold text-slate-700">Torneos computados ({data.torneos.length}):</span>
          {data.torneos.map((t: any) => (
            <span key={t.id} className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 font-semibold text-slate-700">
              {t.nombre}
            </span>
          ))}
        </div>
      )}

      {/* Tabla */}
      {loading ? (
        <div className="flex justify-center py-14"><Loader2 className="animate-spin text-red-500" size={32} /></div>
      ) : vista === 'atletas' ? (
        atletas.length === 0 ? (
          <div className="p-10 text-center text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
            <Medal size={36} className="mx-auto mb-2 opacity-40" />
            <p className="text-sm font-medium">Aún no hay combates finalizados computados para esta temporada/filtro.</p>
          </div>
        ) : (
          <div className="overflow-x-auto bg-white border border-slate-200 rounded-2xl shadow-sm">
            <table className="w-full text-xs sm:text-sm text-left min-w-[640px]">
              <thead className="bg-slate-900 text-white text-[11px] uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3">Pos</th>
                  <th className="px-4 py-3">Atleta</th>
                  <th className="px-4 py-3">Dojo / Escuela</th>
                  <th className="px-3 py-3 text-center">Torneos</th>
                  <th className="px-3 py-3 text-center">🥇</th>
                  <th className="px-3 py-3 text-center">🥈</th>
                  <th className="px-3 py-3 text-center">🥉</th>
                  <th className="px-3 py-3 text-center">Vict.</th>
                  <th className="px-4 py-3 text-right">Puntos WKF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {atletas.map((a: any, idx: number) => (
                  <tr key={`${a.nombre}-${idx}`} className="hover:bg-slate-50 transition">
                    <td className="px-4 py-3 font-black">
                      <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-xs ${
                        idx === 0 ? 'bg-amber-400 text-slate-950' : idx === 1 ? 'bg-slate-300 text-slate-900' : idx === 2 ? 'bg-orange-300 text-slate-950' : 'bg-slate-100 text-slate-600'
                      }`}>
                        {idx + 1}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">{a.nombre}</div>
                      {a.categorias?.length > 0 && (
                        <div className="text-[10px] text-slate-400 truncate max-w-[240px]">{a.categorias.join(' · ')}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600 font-medium">{a.dojo}</td>
                    <td className="px-3 py-3 text-center font-bold text-slate-600">{a.torneos_disputados}</td>
                    <td className="px-3 py-3 text-center font-black text-amber-600">{a.oro}</td>
                    <td className="px-3 py-3 text-center font-black text-slate-500">{a.plata}</td>
                    <td className="px-3 py-3 text-center font-black text-orange-600">{a.bronce}</td>
                    <td className="px-3 py-3 text-center font-bold text-emerald-600">{a.victorias}</td>
                    <td className="px-4 py-3 text-right">
                      <span className="px-2.5 py-1 rounded-full bg-red-50 text-red-700 font-black text-xs border border-red-200">
                        {a.puntos} pts
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : dojos.length === 0 ? (
        <div className="p-10 text-center text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
          <Building size={36} className="mx-auto mb-2 opacity-40" />
          <p className="text-sm font-medium">Aún no hay dojos computados para esta temporada.</p>
        </div>
      ) : (
        <div className="overflow-x-auto bg-white border border-slate-200 rounded-2xl shadow-sm">
          <table className="w-full text-xs sm:text-sm text-left min-w-[600px]">
            <thead className="bg-slate-900 text-white text-[11px] uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Pos</th>
                <th className="px-4 py-3">Dojo / Academia</th>
                <th className="px-3 py-3 text-center">Atletas</th>
                <th className="px-3 py-3 text-center">Torneos</th>
                <th className="px-3 py-3 text-center">🥇</th>
                <th className="px-3 py-3 text-center">🥈</th>
                <th className="px-3 py-3 text-center">🥉</th>
                <th className="px-4 py-3 text-right">Puntos WKF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dojos.map((d: any, idx: number) => (
                <tr key={d.dojo} className="hover:bg-slate-50 transition">
                  <td className="px-4 py-3 font-black">#{idx + 1}</td>
                  <td className="px-4 py-3 font-bold text-slate-900">{d.dojo}</td>
                  <td className="px-3 py-3 text-center font-semibold text-slate-600">{d.atletas_activos}</td>
                  <td className="px-3 py-3 text-center font-semibold text-slate-600">{d.torneos_disputados}</td>
                  <td className="px-3 py-3 text-center font-black text-amber-600">{d.oro}</td>
                  <td className="px-3 py-3 text-center font-black text-slate-500">{d.plata}</td>
                  <td className="px-3 py-3 text-center font-black text-orange-600">{d.bronce}</td>
                  <td className="px-4 py-3 text-right">
                    <span className="px-2.5 py-1 rounded-full bg-slate-900 text-white font-black text-xs">
                      {d.puntos} pts
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
