"use client";

import { useState, useEffect } from "react";
import { 
  Trophy
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import SidebarTorneo from '@/components/torneo-admin/SidebarTorneo';
import PublicTournamentView from '@/components/torneo-admin/PublicTournamentView';
import MultimediaView from '@/components/torneo-admin/modulos/MultimediaView';
import StreamingView from '@/components/torneo-admin/modulos/StreamingView';

import AjedrezController from '@/components/torneo-admin/modulos/AjedrezController';
import ClasificacionView from '@/components/torneo-admin/modulos/ClasificacionView';
import TorneoReconocimientosView from '@/components/torneo-admin/modulos/TorneoReconocimientosView';
import RankingFederativoWKFView from '@/components/torneo-admin/modulos/RankingFederativoWKFView';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8002';

export default function TournamentDetailPage() {
  const params = useParams();
  const id = params?.id;
  const router = useRouter();

  const [tournament, setTournament] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    if (!id || id === "demo" || id === "ficticio") {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const tRes = await fetch(`${API_URL}/cancha/torneos/${id}`);
      if (tRes.ok) {
        const found = await tRes.json();
        setTournament(found);
      } else {
        throw new Error("Tournament not found");
      }
    } catch (e) {
      console.error("Error loading tournament details", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [id]);

  const [activeTab, setActiveTab] = useState("inicio");

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Trophy className="w-16 h-16 text-blue-500 animate-bounce mb-4" />
      </div>
    );
  }

  if (!tournament) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center">
        <Trophy className="w-16 h-16 text-slate-400 mb-4" />
        <h2 className="text-2xl font-bold text-slate-800 mb-2">Torneo no encontrado</h2>
        <Link href="/buscar" className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-8 py-4 rounded transition-colors mt-4">
          Volver a Buscar
        </Link>
      </div>
    );
  }

  const renderContent = () => {
    switch (activeTab) {
      case 'inicio':
        return <PublicTournamentView tournament={tournament} />;
      case 'clasificacion':
        return (
          <main className="flex-1 min-w-0 overflow-y-auto p-3 sm:p-6 md:p-8 relative">
            <h2 className="text-xl sm:text-2xl font-black text-slate-800 mb-4 sm:mb-6 uppercase">Partidos y Clasificación</h2>
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-3 sm:p-6 min-h-[60vh]">
              {tournament?.deporte === 'Ajedrez' || (tournament?.deporte || '').toLowerCase().includes('ajedrez') ? (
                <AjedrezController torneoId={id as string} torneo={tournament} isPublic={true} />
              ) : (
                <ClasificacionView torneoId={id as string} torneo={tournament} isPublic={true} />
              )}
            </div>
          </main>
        );
      case 'streaming':
        return (
          <main className="flex-1 min-w-0 overflow-y-auto p-3 sm:p-6 md:p-8 relative">
            <StreamingView torneoId={id as string} torneo={tournament} isPublicView={true} />
          </main>
        );
      case 'rankings':
        return (
          <main className="flex-1 min-w-0 overflow-y-auto p-3 sm:p-6 md:p-8 relative">
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-6 md:p-8 min-h-[60vh]">
              <RankingFederativoWKFView
                torneoId={id as string}
                organizadorId={tournament?.organizador_id}
                torneoNombre={tournament?.nombre}
              />
            </div>
          </main>
        );
      case 'multimedia':
        // Require importing MultimediaView at the top
        return (
          <main className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6 md:p-8 relative">
            <h2 className="text-xl sm:text-2xl font-black text-slate-800 mb-4 sm:mb-6 uppercase">Galería Multimedia</h2>
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-8 min-h-[60vh]">
               <MultimediaView torneoId={id as string} isPublicView={true} torneo={tournament} />
            </div>
          </main>
        );
      case 'reconocimientos':
        return (
          <main className="flex-1 min-w-0 overflow-y-auto p-3 sm:p-6 md:p-8 relative">
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-3 sm:p-6 min-h-[60vh]">
              <TorneoReconocimientosView 
                torneoId={id as string} 
                torneo={tournament} 
                isOrganizer={false} 
                isPublicView={true} 
              />
            </div>
          </main>
        );
      default:
        return <PublicTournamentView tournament={tournament} />;
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-100 font-sans overflow-x-hidden">
      {/* Left Sidebar via Unified Component */}
      <SidebarTorneo 
        torneo={tournament} 
        activeTab={activeTab} 
        setActiveTab={setActiveTab} 
        isOrganizer={false}
        isPublicView={true}
      />

      {renderContent()}
    </div>
  );
}
