"use client";

import React, { useState } from "react";
import { 
  Trophy, Calendar, MapPin, Users, ChevronLeft, Share2, 
  BarChart3, Image as ImageIcon, LogIn, ArrowRight, X, Phone, Mail, FileText
} from "lucide-react";
import Link from "next/link";
import dynamic from 'next/dynamic';
import PatrocinadoresCarousel from '@/components/PatrocinadoresCarousel';
import YouTubeEmbed, { StreamChannel } from '@/components/YouTubeEmbed';

const LocationPickerMap = dynamic(() => 
  import('@/components/LocationPickerMap'), 
  { ssr: false, loading: () => <div className="h-64 w-full bg-slate-100 flex items-center justify-center text-slate-400">Cargando mapa...</div> }
);

export default function PublicTournamentView({ tournament }: { tournament: any }) {
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isRulesModalOpen, setIsRulesModalOpen] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatMessage, setChatMessage] = useState("");
  const [equipos, setEquipos] = useState<any[]>([]);

  const [isInscriptionModalOpen, setIsInscriptionModalOpen] = useState(false);
  const [inscrEquipoNombre, setInscrEquipoNombre] = useState('');
  const [inscrDelegadoNombre, setInscrDelegadoNombre] = useState('');
  const [inscrDelegadoEmail, setInscrDelegadoEmail] = useState('');
  const [inscrDelegadoTelefono, setInscrDelegadoTelefono] = useState('');
  const [isSubmittingInsc, setIsSubmittingInsc] = useState(false);
  
  React.useEffect(() => {
    if (tournament?.id) {
      fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8002'}/cancha/torneos/${tournament.id}/equipos`)
        .then(res => res.json())
        .then(data => {
          if (Array.isArray(data)) {
            setEquipos(data);
          }
        })
        .catch(err => console.error(err));
    }
  }, [tournament?.id]);

  const equiposConfirmados = equipos.filter(eq => eq.inscripcion_confirmada);

  const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/torneos/${tournament?.id}` : '';
  const colorSidebar = tournament?.configuracion?.color_sidebar || '#0c112b';
  
  const formatDate = (dateStr: string) => {
    if (!dateStr) return 'Por definir';
    try {
      return String(dateStr).split('T')[0].split('-').reverse().join('/');
    } catch(e) {
      return 'Fecha inválida';
    }
  };

  const contacto = tournament?.configuracion?.contacto || {};
  const reglas = Array.isArray(tournament?.reglas) ? tournament.reglas : [];
  const premios = Array.isArray(tournament?.premios) ? tournament.premios : [];

  const streamingConfig = tournament?.configuracion?.streaming;
  const hasStreaming = streamingConfig?.activo !== false && (
    Boolean(streamingConfig?.url_principal) || 
    (Array.isArray(streamingConfig?.canales) && streamingConfig.canales.some((c: any) => c.url))
  );

  const streamChannels: StreamChannel[] = React.useMemo(() => {
    if (!hasStreaming) return [];
    const list: StreamChannel[] = [];
    if (streamingConfig?.url_principal) {
      list.push({
        id: 'principal',
        nombre: streamingConfig.titulo_principal || 'Transmisión Oficial',
        url: streamingConfig.url_principal,
        estado: streamingConfig.estado_principal || 'en_vivo',
        descripcion: streamingConfig.descripcion_principal || ''
      });
    }
    if (Array.isArray(streamingConfig?.canales)) {
      streamingConfig.canales.forEach((ch: any, idx: number) => {
        if (ch.url) {
          list.push({
            id: ch.id || `ch-${idx}`,
            nombre: ch.nombre || `Tatami / Cancha ${idx + 1}`,
            url: ch.url,
            estado: ch.estado || 'en_vivo',
            descripcion: ch.descripcion || ''
          });
        }
      });
    }
    return list;
  }, [streamingConfig, hasStreaming]);

  const sendMessage = () => {
    if (!chatMessage.trim()) return;
    const phone = contacto?.telefono1 || contacto?.telefono2;
    if (phone) {
      const cleanPhone = phone.replace(/\D/g, '');
      const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(chatMessage)}`;
      window.open(url, '_blank');
    } else if (contacto?.email) {
      const url = `mailto:${contacto.email}?subject=Consulta sobre torneo ${tournament?.nombre}&body=${encodeURIComponent(chatMessage)}`;
      window.open(url, '_blank');
    } else {
      alert("No hay información de contacto disponible para este torneo.");
    }
    setChatMessage("");
    setIsChatOpen(false);
  };

  return (
    <>
      <main className="flex-1 min-w-0 flex flex-col lg:h-screen lg:overflow-y-auto relative w-full">
        {/* Top Header */}
        <header className="bg-white px-4 sm:px-6 lg:px-8 py-3 sm:py-4 flex flex-wrap gap-2.5 justify-between items-center shadow-sm z-10 lg:sticky lg:top-0">
          <Link href="/buscar" className="flex items-center gap-1.5 text-slate-500 hover:text-slate-800 text-xs sm:text-sm font-bold transition">
            <ChevronLeft size={16} /> <span className="hidden sm:inline">Regresar a explorar campeonatos</span><span className="sm:hidden">Explorar</span>
          </Link>
          <div className="flex flex-wrap gap-2 sm:gap-3">
            <Link 
              href={`/torneos/${tournament?.id}/tv-live`}
              target="_blank"
              className="flex items-center gap-1.5 sm:gap-2 text-red-500 font-bold bg-red-50 px-3 sm:px-4 py-1.5 sm:py-2 rounded border border-red-200 hover:bg-red-100 transition text-xs sm:text-sm"
            >
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
              Ver EN VIVO
            </Link>
            <button onClick={() => setIsShareModalOpen(true)} className="flex items-center gap-1.5 sm:gap-2 text-blue-600 font-bold bg-blue-50 px-3 sm:px-4 py-1.5 sm:py-2 rounded border border-blue-200 hover:bg-blue-100 transition text-xs sm:text-sm">
              <Share2 size={15} /> <span className="hidden xs:inline">Compartir</span>
            </button>
            <button onClick={() => setIsInscriptionModalOpen(true)} className="flex items-center gap-1.5 sm:gap-2 text-white font-bold bg-green-600 px-4 sm:px-6 py-1.5 sm:py-2 rounded shadow hover:bg-green-700 transition text-xs sm:text-sm">
              Inscribirse
            </button>
          </div>
        </header>

        {tournament?.opcion_publicidad && tournament.opcion_publicidad !== 'ninguno' && tournament.posicion_banner === 'cabecera' && (
           <div className="w-full bg-white border-b border-slate-200">
             <PatrocinadoresCarousel patrocinadores={tournament.patrocinadores || []} posicion="cabecera" />
           </div>
        )}

        <div className="px-4 sm:px-6 lg:px-8 py-4 sm:py-6 bg-slate-50/50">
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#111827] mb-1.5 tracking-tight leading-tight">{tournament?.nombre || 'Acá va el Título...'}</h1>
          {(tournament?.subtitulo || !tournament?.nombre) && (
            <p className="text-sm sm:text-base lg:text-lg text-slate-700 font-medium">{tournament?.subtitulo || 'Acá va el subtítulo...'}</p>
          )}
        </div>

        {/* Hero Banner */}
        <div className="relative min-h-[210px] sm:min-h-[250px] bg-slate-800 shrink-0 border-b border-slate-200 flex flex-col justify-end overflow-hidden">
          {tournament?.imagen_banner ? (
            <img src={tournament.imagen_banner} alt="Banner" className="absolute inset-0 w-full h-full object-cover opacity-50" />
          ) : (
            <div className="absolute inset-0 w-full h-full bg-gradient-to-r from-slate-900 to-indigo-900 opacity-90" />
          )}
          
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/30 to-transparent" />
          
          <div className="relative z-10 p-4 sm:p-6 lg:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="flex flex-wrap gap-2.5 sm:gap-4 text-white text-sm">
               <div className="flex flex-col bg-black/50 px-3.5 sm:px-5 py-2 rounded backdrop-blur-md border border-white/10 shadow-lg">
                 <span className="text-white/60 uppercase text-[10px] font-bold tracking-widest mb-0.5">INICIO</span>
                 <span className="font-bold text-sm sm:text-base">{formatDate(tournament?.fecha_inicio)}</span>
               </div>
               <div className="flex flex-col bg-black/50 px-3.5 sm:px-5 py-2 rounded backdrop-blur-md border border-white/10 shadow-lg">
                 <span className="text-white/60 uppercase text-[10px] font-bold tracking-widest mb-0.5">FIN</span>
                 <span className="font-bold text-sm sm:text-base">{formatDate(tournament?.fecha_fin)}</span>
               </div>
               <div className="flex flex-col bg-black/50 px-3.5 sm:px-5 py-2 rounded backdrop-blur-md border border-white/10 shadow-lg">
                 <span className="text-white/60 uppercase text-[10px] font-bold tracking-widest mb-0.5">ORGANIZADOR</span>
                 <span className="font-bold text-sm sm:text-base">{tournament?.organizador_nombre || tournament?.complejo_nombre || 'No definido'}</span>
               </div>
            </div>
            <button onClick={() => setIsRulesModalOpen(true)} className="self-start sm:self-auto bg-white/15 hover:bg-white/25 backdrop-blur-md text-white px-4 sm:px-6 py-2.5 sm:py-3 flex items-center gap-2 font-bold rounded-lg transition border border-white/20 text-xs sm:text-sm shadow-lg shrink-0">
              <FileText size={16} /> REGLAS DEL TORNEO
            </button>
          </div>
        </div>

        {/* Transmisión en Vivo y Videos (Si está configurada) */}
        {hasStreaming && streamChannels.length > 0 && (
          <div className="px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 max-w-[1400px] w-full">
            <YouTubeEmbed
              channels={streamChannels}
              titulo={tournament?.nombre}
              subtitulo="Transmisión oficial del campeonato"
              className="shadow-2xl"
            />
          </div>
        )}

        {/* Content Grids */}
        <div className="p-4 sm:p-6 lg:p-8 grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-8 max-w-[1400px] w-full pb-24 sm:pb-32">
          
          {/* About Section */}
          <div className="bg-white rounded-2xl p-5 sm:p-8 shadow-sm border border-slate-200 h-fit">
            
            {tournament?.opcion_publicidad && tournament.opcion_publicidad !== 'ninguno' && tournament.posicion_banner === 'lateral' && (
              <PatrocinadoresCarousel patrocinadores={tournament.patrocinadores || []} posicion="lateral" />
            )}

            <h3 className="text-xl font-bold text-slate-800 mb-6 flex items-center gap-3 border-b border-slate-100 pb-5">
              <span className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-serif italic text-xl">i</span>
              Acerca de
            </h3>

            <div className="mb-8 p-6 bg-slate-50 rounded-xl border border-slate-100">
              <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                {tournament?.descripcion || 'Acá va la Descripción....'}
              </p>
            </div>
            
            <div className="space-y-6">
              <h4 className="font-bold text-slate-400 text-xs uppercase tracking-widest">Contactos</h4>
              
              <div className="grid grid-cols-1 gap-5">
                <div className="flex items-center gap-4 text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-100 hover:border-slate-300 transition">
                  <div className="w-12 h-12 rounded-full bg-white shadow-sm flex items-center justify-center text-slate-400 shrink-0">
                    <Phone size={20} />
                  </div>
                  <div>
                    <div className="font-bold text-slate-800 text-lg">{contacto?.telefono1 || 'No definido'}</div>
                    <div className="text-xs text-slate-500 uppercase font-bold tracking-wider">WhatsApp / Llamadas</div>
                  </div>
                </div>
                
                <div className="flex items-center gap-4 text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-100 hover:border-slate-300 transition">
                  <div className="w-12 h-12 rounded-full bg-white shadow-sm flex items-center justify-center text-slate-400 shrink-0">
                    <Phone size={20} />
                  </div>
                  <div>
                    <div className="font-bold text-slate-800 text-lg">{contacto?.telefono2 || 'No definido'}</div>
                    <div className="text-xs text-slate-500 uppercase font-bold tracking-wider">Llamadas</div>
                  </div>
                </div>
                
                <div className="flex items-center gap-4 text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-100 hover:border-slate-300 transition">
                  <div className="w-12 h-12 rounded-full bg-white shadow-sm flex items-center justify-center text-slate-400 shrink-0">
                    <Mail size={20} />
                  </div>
                  <div className="overflow-hidden">
                    <div className="font-bold text-slate-800 text-lg truncate">{contacto?.email || 'No definido'}</div>
                    <div className="text-xs text-slate-500 uppercase font-bold tracking-wider">Email</div>
                  </div>
                </div>
              </div>
            </div>
            
            <div className="mt-10 pt-8 border-t border-slate-100">
               <h4 className="font-bold text-slate-400 text-xs uppercase tracking-widest mb-4">Ubicación</h4>
               <p className="text-slate-700 font-bold flex items-center gap-3 bg-slate-50 p-4 rounded-xl border border-slate-100 mb-4">
                 <span className="w-10 h-10 rounded-full bg-white shadow-sm flex items-center justify-center text-red-400 shrink-0">
                   <MapPin size={20} />
                 </span>
                 {tournament?.configuracion?.ubicacion_texto || tournament?.complejo_nombre || 'Ubicación no especificada'}
               </p>
               
               {tournament?.configuracion?.ubicacion_lat && (
                 <div className="w-full h-[300px] border border-slate-200 rounded-xl overflow-hidden z-0">
                   <LocationPickerMap 
                     defaultLocation={{ lat: tournament.configuracion.ubicacion_lat, lng: tournament.configuracion.ubicacion_lng }}
                     readOnly={true}
                   />
                 </div>
               )}
            </div>
          </div>

          {/* Awards Section */}
          <div className="bg-white rounded-2xl p-8 shadow-sm border border-slate-200 h-fit">
            <h3 className="text-xl font-bold text-slate-800 mb-6 flex items-center gap-3 border-b border-slate-100 pb-5">
              <span className="w-10 h-10 rounded-xl bg-yellow-50 text-yellow-500 flex items-center justify-center"><Trophy size={20}/></span>
              Premios
            </h3>
            
            <div className="space-y-4">
               {premios.length > 0 ? (
                 premios.map((premio: any, idx: number) => {
                   let iconColor = "text-yellow-500";
                   let bgColor = "bg-yellow-50";
                   let borderColor = "border-yellow-100";
                   let rankText = "1º Puesto";
                   
                   if (premio.puesto === 2) { 
                     iconColor = "text-slate-400"; bgColor = "bg-slate-100"; borderColor = "border-slate-200"; rankText = "2º Puesto"; 
                   } else if (premio.puesto === 3) { 
                     iconColor = "text-amber-600"; bgColor = "bg-amber-50"; borderColor = "border-amber-100"; rankText = "3º Puesto"; 
                   } else if (premio.puesto === 'otros') { 
                     iconColor = "text-blue-500"; bgColor = "bg-blue-50"; borderColor = "border-blue-100"; rankText = "Otros Premios"; 
                   }
                   
                   return (
                     <div key={idx} className={`flex items-center gap-5 p-5 rounded-xl border ${borderColor} hover:shadow-md transition-shadow`}>
                        <div className={`w-14 h-14 rounded-full ${bgColor} ${iconColor} flex items-center justify-center shrink-0`}>
                          <Trophy size={24} />
                        </div>
                        <div>
                          <div className="font-bold text-slate-800 text-lg mb-1">{rankText}</div>
                          <div className="text-sm text-slate-600 font-medium leading-relaxed">{premio.desc}</div>
                        </div>
                     </div>
                   );
                 })
               ) : (
                 <div className="p-10 border border-dashed border-slate-300 rounded-xl flex flex-col items-center justify-center text-center">
                   <Trophy size={48} className="text-slate-300 mb-4" />
                   <p className="text-slate-500 font-medium">No hay premios definidos aún.</p>
                 </div>
               )}
            </div>
          </div>
          
        </div>

        {/* Equipos Confirmados Grid */}
        <div className="px-8 pb-32 max-w-[1400px] w-full">
          <div className="bg-white rounded-2xl p-8 shadow-sm border border-slate-200">
            <h3 className="text-xl font-bold text-slate-800 mb-6 flex items-center gap-3 border-b border-slate-100 pb-5">
              <span className="w-10 h-10 rounded-xl bg-green-50 text-green-600 flex items-center justify-center"><Users size={20}/></span>
              Equipos Confirmados
            </h3>
            
            {equiposConfirmados.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-6">
                {equiposConfirmados.map((eq: any) => (
                  <div key={eq.id} className="flex flex-col items-center justify-center text-center group cursor-default">
                    <div className="w-20 h-20 bg-slate-50 border-2 border-slate-200 rounded-full flex items-center justify-center overflow-hidden shadow-sm group-hover:border-blue-400 group-hover:shadow-md transition-all duration-300 mb-3 relative">
                      {eq.logo_url ? (
                        <img src={eq.logo_url} alt={eq.nombre} className="w-full h-full object-cover" />
                      ) : (
                        <div className="text-slate-400">
                          <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
                            <path d="M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94A5.01 5.01 0 0011 15.9V19H7v2h10v-2h-4v-3.1a5.01 5.01 0 003.61-2.96C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2z"/>
                          </svg>
                        </div>
                      )}
                    </div>
                    <span className="font-bold text-slate-700 text-sm line-clamp-2 px-2">{eq.nombre}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-10 border border-dashed border-slate-300 rounded-xl flex flex-col items-center justify-center text-center">
                <Users size={48} className="text-slate-300 mb-4" />
                <p className="text-slate-500 font-medium">Aún no hay equipos confirmados inscritos.</p>
              </div>
            )}
          </div>
        </div>
        
        {/* Floating Chat Button and Modal */}
        {tournament?.opcion_chat !== false && (
          <div className="fixed bottom-6 right-6 z-50">
          {!isChatOpen ? (
            <button 
              onClick={() => setIsChatOpen(true)}
              className="w-14 h-14 rounded-full flex items-center justify-center text-white shadow-xl hover:scale-105 transition-all"
              style={{backgroundColor: colorSidebar}}
            >
              <Mail size={24} />
            </button>
          ) : (
            <div className="bg-white rounded-2xl shadow-2xl w-80 sm:w-96 flex flex-col overflow-hidden border border-gray-100 h-96">
              <div 
                className="p-4 text-white flex justify-between items-center"
                style={{backgroundColor: colorSidebar}}
              >
                <div>
                  <h3 className="font-bold">Consultas</h3>
                  <p className="text-xs opacity-80">Mensaje a la organización</p>
                </div>
                <button onClick={() => setIsChatOpen(false)} className="text-white hover:opacity-75">
                  <X size={20} />
                </button>
              </div>
              
              <div className="flex-1 p-6 bg-slate-50 flex flex-col items-center justify-center text-center overflow-y-auto">
                <div className="w-12 h-12 rounded-full bg-white shadow-sm flex items-center justify-center mb-3">
                  <Mail className="text-slate-300" size={24} />
                </div>
                <p className="text-slate-400 text-sm font-medium">Envía un mensaje o consulta directamente a la organización del torneo.</p>
              </div>
              
              <div className="p-3 border-t border-slate-200 bg-white flex items-center gap-2">
                <input 
                  type="text" 
                  placeholder="Escribe aquí..." 
                  className="flex-1 outline-none text-sm px-3 py-2 bg-slate-100 rounded-lg border border-transparent focus:border-slate-300 transition" 
                  value={chatMessage}
                  onChange={(e) => setChatMessage(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
                />
                <button 
                  onClick={sendMessage}
                  className="w-10 h-10 rounded-lg text-white flex items-center justify-center transition shrink-0" 
                  style={{backgroundColor: colorSidebar}}
                >
                  <ArrowRight size={18} />
                </button>
              </div>
            </div>
          )}
        </div>
        )}
      </main>

      {/* Share Modal */}
      {isShareModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in duration-200">
          <div className="bg-[#f7f5f9] rounded-[2rem] w-full max-w-sm relative overflow-hidden shadow-2xl scale-100">
            <button onClick={() => setIsShareModalOpen(false)} className="absolute top-6 right-6 text-slate-400 hover:text-slate-800 transition">
              <X size={24} />
            </button>
            <div className="p-8 text-center pt-8">
              <h3 className="text-2xl font-bold text-slate-800 mb-8 text-left">Compartir</h3>
              
              <div className="bg-white p-6 rounded-3xl mx-auto w-64 h-64 flex items-center justify-center shadow-sm border border-slate-100 mb-8">
                 <img src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(shareUrl)}&margin=0`} alt="QR Code" className="w-full h-full" />
              </div>
              
              <div 
                className="mt-4 border border-slate-300 rounded-2xl bg-transparent p-4 flex items-center justify-between cursor-pointer hover:bg-slate-200/50 transition active:scale-95"
                onClick={() => {
                  navigator.clipboard.writeText(shareUrl);
                  alert("¡Enlace copiado al portapapeles!");
                }}
              >
                <span className="text-sm text-slate-600 truncate mr-2 border-b border-slate-400 font-medium pb-0.5">{shareUrl}</span>
                <span className="text-slate-600">
                   <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rules Modal */}
      {isRulesModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in zoom-in-95 duration-200">
          <div className="bg-white rounded-2xl w-full max-w-3xl relative shadow-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="p-8 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="text-2xl font-bold text-slate-800 flex items-center gap-3"><FileText size={28} className="text-blue-600" /> Reglas del Campeonato</h3>
              <button onClick={() => setIsRulesModalOpen(false)} className="text-slate-400 hover:text-slate-800 bg-white p-2 rounded-full shadow-sm">
                <X size={24} />
              </button>
            </div>
            <div className="p-8 overflow-y-auto flex-1 bg-white">
              {reglas.length > 0 ? (
                reglas.length === 1 && reglas[0].includes('<') ? (
                  <div className="text-slate-700 prose max-w-none" dangerouslySetInnerHTML={{ __html: reglas[0] }} />
                ) : (
                  <ul className="space-y-6">
                    {reglas.map((r: string, i: number) => (
                      <li key={i} className="flex gap-4 text-slate-700 leading-relaxed items-start">
                        <span className="w-8 h-8 rounded-full bg-blue-50 text-blue-600 font-bold flex items-center justify-center shrink-0 border border-blue-100 shadow-sm">{i+1}</span>
                        <span className="mt-1 text-[15px] font-medium">{r}</span>
                      </li>
                    ))}
                  </ul>
                )
              ) : (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mb-4">
                    <FileText size={32} className="text-slate-300" />
                  </div>
                  <p className="text-slate-500 font-medium text-lg">Las reglas de este torneo no han sido publicadas aún.</p>
                </div>
              )}
            </div>
            <div className="p-6 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button onClick={() => setIsRulesModalOpen(false)} className="bg-blue-600 text-white font-bold px-8 py-3 rounded-xl hover:bg-blue-700 transition shadow-sm">Entendido</button>
            </div>
          </div>
        </div>
      )}

      {/* Inscription Modal */}
      {isInscriptionModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in zoom-in-95 duration-200">
          <div className="bg-white rounded-2xl w-full max-w-lg relative shadow-2xl flex flex-col overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="text-xl font-bold text-slate-800">Solicitar Inscripción</h3>
              <button onClick={() => setIsInscriptionModalOpen(false)} className="text-slate-400 hover:text-slate-800 bg-white p-2 rounded-full shadow-sm">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={async (e) => {
              e.preventDefault();
              setIsSubmittingInsc(true);
              try {
                const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8002'}/cancha/torneos/${tournament?.id}/equipos`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    nombre: inscrEquipoNombre,
                    capitan_nombre: inscrDelegadoNombre,
                    capitan_email: inscrDelegadoEmail,
                    capitan_telefono: inscrDelegadoTelefono,
                  })
                });
                if (res.ok) {
                  alert("Solicitud de inscripción enviada con éxito. El organizador se pondrá en contacto.");
                  setIsInscriptionModalOpen(false);
                  setInscrEquipoNombre('');
                  setInscrDelegadoNombre('');
                  setInscrDelegadoEmail('');
                  setInscrDelegadoTelefono('');
                } else {
                  alert("Error al solicitar inscripción.");
                }
              } catch(err) {
                console.error(err);
                alert("Error de conexión");
              }
              setIsSubmittingInsc(false);
            }} className="p-8 space-y-4">
              <div className="space-y-1">
                <label className="text-sm font-bold text-slate-700">Nombre del equipo *</label>
                <input required type="text" value={inscrEquipoNombre} onChange={e => setInscrEquipoNombre(e.target.value)} className="w-full border border-slate-300 p-3 rounded-lg focus:outline-none focus:border-blue-500" placeholder="Ej: Los Pumas FC" />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-bold text-slate-700">Nombre del Delegado *</label>
                <input required type="text" value={inscrDelegadoNombre} onChange={e => setInscrDelegadoNombre(e.target.value)} className="w-full border border-slate-300 p-3 rounded-lg focus:outline-none focus:border-blue-500" placeholder="Ej: Juan Pérez" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-sm font-bold text-slate-700">Teléfono *</label>
                  <input required type="tel" value={inscrDelegadoTelefono} onChange={e => setInscrDelegadoTelefono(e.target.value)} className="w-full border border-slate-300 p-3 rounded-lg focus:outline-none focus:border-blue-500" placeholder="Ej: 0981 123 456" />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-bold text-slate-700">Email</label>
                  <input type="email" value={inscrDelegadoEmail} onChange={e => setInscrDelegadoEmail(e.target.value)} className="w-full border border-slate-300 p-3 rounded-lg focus:outline-none focus:border-blue-500" placeholder="Ej: correo@gmail.com" />
                </div>
              </div>
              <div className="pt-4 border-t border-slate-100 flex justify-end gap-3 mt-6">
                <button type="button" onClick={() => setIsInscriptionModalOpen(false)} className="px-5 py-2.5 text-slate-600 font-medium hover:bg-slate-100 rounded-lg transition">Cancelar</button>
                <button type="submit" disabled={isSubmittingInsc} className="px-6 py-2.5 bg-green-600 text-white font-bold rounded-lg shadow-sm hover:bg-green-700 transition disabled:opacity-50">
                  {isSubmittingInsc ? 'Enviando...' : 'Solicitar Inscripción'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {tournament?.opcion_publicidad && tournament.opcion_publicidad !== 'ninguno' && tournament.posicion_banner === 'inferior_flotante' && (
        <PatrocinadoresCarousel patrocinadores={tournament.patrocinadores || []} posicion="inferior_flotante" />
      )}
    </>
  );
}
