"use client";
import React, { useState } from 'react';
import { Home, Trophy, BarChart2, Image as ImageIcon, Settings, LogOut, ArrowLeft, Users, Tv, Award, Menu, X } from 'lucide-react';
import { useRouter } from 'next/navigation';

export default function SidebarTorneo({ torneo, activeTab, setActiveTab, isOrganizer = false, isPublicView = false }: { torneo: any, activeTab: string, setActiveTab: (tab: string) => void, isOrganizer?: boolean, isPublicView?: boolean }) {
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const colorSidebar = torneo?.configuracion?.color_sidebar || '#0c112b';

  const menu = [
    { id: 'inicio', label: 'Inicio', icon: Trophy },
    { id: 'clasificacion', label: 'Partidos y Clasificación', icon: BarChart2 },
    { id: 'streaming', label: 'Transmisión / Videos', icon: Tv },
    { id: 'rankings', label: 'Rankings y encuestas', icon: Users },
    { id: 'multimedia', label: 'Fotos, videos y noticias', icon: ImageIcon },
    { id: 'reconocimientos', label: 'Menciones y Reconocimientos', icon: Award }
  ];

  if (isOrganizer) {
    menu.push({ id: 'configuracion', label: 'Configuración', icon: Settings });
  }

  const handleSelectTab = (id: string) => {
    setActiveTab(id);
    setMobileOpen(false);
  };

  return (
    <>
      {/* ─── Barra superior móvil y tablet (< lg) ─── */}
      <div
        className="lg:hidden sticky top-0 z-40 text-white shadow-md w-full"
        style={{ backgroundColor: colorSidebar }}
      >
        <div className="flex items-center justify-between px-4 py-3 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {!isPublicView && (
              <button
                onClick={() => router.push('/admin-futbol/campeonatos')}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white shrink-0"
                title="Volver"
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <div className="w-9 h-9 bg-white/20 rounded-full flex items-center justify-center overflow-hidden shrink-0 border border-white/20">
              {torneo?.imagen_portada ? (
                <img src={torneo.imagen_portada} alt="Logo" className="w-full h-full object-cover" />
              ) : (
                <Trophy size={18} className="text-white" />
              )}
            </div>
            <h2 className="text-sm sm:text-base font-bold leading-tight truncate">
              {torneo?.nombre || 'Cargando...'}
            </h2>
          </div>

          <button
            onClick={() => setMobileOpen(v => !v)}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white shrink-0 transition"
            aria-label={mobileOpen ? 'Cerrar menú' : 'Abrir menú'}
          >
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>

        {/* Pestañas horizontales deslizables para cambio rápido en celular/tablet */}
        <div className="flex gap-1.5 overflow-x-auto px-3 pb-2.5 border-t border-white/10 pt-2">
          {menu.map(item => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleSelectTab(item.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition ${
                  isActive
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'bg-white/10 text-white/80 hover:bg-white/20'
                }`}
              >
                <item.icon size={14} /> {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ─── Drawer deslizable móvil/tablet ─── */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            className="relative w-72 max-w-[85vw] text-white flex flex-col min-h-screen z-10 shadow-2xl overflow-y-auto"
            style={{ backgroundColor: colorSidebar }}
          >
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-white/10">
              <span className="text-xs font-black uppercase tracking-widest text-white/60">Menú del Torneo</span>
              <button
                onClick={() => setMobileOpen(false)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 flex flex-col items-center text-center border-b border-white/10">
              <div className="w-20 h-20 bg-white/20 rounded-full flex items-center justify-center mb-3 overflow-hidden shadow-lg border-2 border-white/20">
                {torneo?.imagen_portada ? (
                  <img src={torneo.imagen_portada} alt="Logo" className="w-full h-full object-cover" />
                ) : (
                  <Trophy size={34} className="text-white" />
                )}
              </div>
              <h2 className="text-base font-bold leading-tight">{torneo?.nombre || 'Cargando...'}</h2>
            </div>

            <nav className="flex-1 py-3">
              <ul className="space-y-1">
                {menu.map(item => {
                  const isActive = activeTab === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        onClick={() => handleSelectTab(item.id)}
                        className={`w-full flex items-center gap-3 px-6 py-3.5 font-bold text-sm transition ${
                          isActive
                            ? 'bg-white/15 border-l-4 border-white text-white'
                            : 'text-white/75 hover:bg-white/5 hover:text-white border-l-4 border-transparent'
                        }`}
                      >
                        <item.icon size={18} /> {item.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>

            {isPublicView ? (
              <div className="p-5 mt-auto border-t border-white/10">
                <button onClick={() => router.push('/torneos/login')} className="flex items-center justify-center gap-3 text-white/80 hover:text-white transition font-bold text-sm w-full py-2 bg-white/10 rounded-xl">
                  <LogOut size={18} className="rotate-180" /> Iniciar sesión
                </button>
              </div>
            ) : (
              <div className="p-5 mt-auto border-t border-white/10 flex items-center justify-between">
                <span className="text-xs font-bold text-white/70">Organizador</span>
                <button onClick={() => {
                  localStorage.removeItem('user_session');
                  window.location.href = '/torneos/login';
                }} className="text-white/70 hover:text-red-400 transition" title="Cerrar sesión">
                  <LogOut size={18} />
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* ─── Sidebar clásico de escritorio (lg+) ─── */}
      <aside className="hidden lg:flex w-64 text-white flex-col shrink-0 min-h-screen relative z-10 transition-colors duration-300" style={{ backgroundColor: colorSidebar }}>
        {!isPublicView && (
          <div className="px-6 pt-6">
            <button onClick={() => router.push('/admin-futbol/campeonatos')} className="flex items-center gap-2 text-white/70 hover:text-white transition text-sm font-bold">
              <ArrowLeft size={16} /> Volver
            </button>
          </div>
        )}
        
        <div className="p-8 flex flex-col items-center text-center border-b border-white/10 mt-2">
          <div className="w-24 h-24 bg-white/20 rounded-full flex items-center justify-center mb-4 overflow-hidden shadow-lg border-2 border-white/20">
            {torneo?.imagen_portada ? (
              <img src={torneo.imagen_portada} alt="Logo" className="w-full h-full object-cover" />
            ) : (
              <Trophy size={40} className="text-white" />
            )}
          </div>
          <h2 className="text-xl font-bold leading-tight">{torneo?.nombre || 'Cargando...'}</h2>
        </div>

        <nav className="flex-1 py-4">
          <ul className="space-y-2">
            {menu.map(item => {
              const isActive = activeTab === item.id;
              return (
                <li key={item.id}>
                  <button
                    onClick={() => handleSelectTab(item.id)}
                    className={`w-full flex items-center gap-3 px-8 py-4 font-bold text-sm transition ${
                      isActive
                        ? 'bg-white/10 border-l-4 border-white text-white'
                        : 'text-white/70 hover:bg-white/5 hover:text-white border-l-4 border-transparent'
                    }`}
                  >
                    <item.icon size={18} /> {item.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {isPublicView && (
          <div className="p-6 mt-auto border-t border-white/10">
            <button onClick={() => router.push('/torneos/login')} className="flex items-center justify-center gap-3 text-white/70 hover:text-white transition font-bold text-sm w-full py-2">
              <LogOut size={18} className="rotate-180" /> Iniciar sesión
            </button>
          </div>
        )}

        {!isPublicView && (
          <div className="p-6 mt-auto border-t border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 bg-black/20 rounded-full overflow-hidden flex items-center justify-center">
                <Users size={16} className="text-white/50" />
              </div>
              <div className="text-xs font-bold text-white/70">
                Organizador
              </div>
            </div>
            <button onClick={() => {
              localStorage.removeItem('user_session');
              window.location.href = '/torneos/login';
            }} className="text-white/70 hover:text-red-400 transition" title="Cerrar sesión">
              <LogOut size={18} />
            </button>
          </div>
        )}
      </aside>
    </>
  );
}
