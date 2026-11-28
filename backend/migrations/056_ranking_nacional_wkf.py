"""
Migración 056: Ranking Nacional Federativo WKF / FPK
- torneos.torneos: es_ranqueable, coef_ranking, temporada
- torneos.atletas: identidad única de atleta multi-torneo (C.I. o nombre_normalizado + fecha_nacimiento) + wkf_profile_url
- torneos.tournament_players: atleta_id, wkf_profile_url
- torneos.divisiones: categoria_canonica
- torneos.ranking_puntos: puntos calculados idempotentemente por torneo/división/atleta
"""

import asyncio
from sqlalchemy import text
from database import SessionLocal

DDL_STATEMENTS = [
    "ALTER TABLE torneos.torneos ADD COLUMN IF NOT EXISTS es_ranqueable BOOLEAN DEFAULT FALSE",
    "ALTER TABLE torneos.torneos ADD COLUMN IF NOT EXISTS coef_ranking NUMERIC(5,2) DEFAULT 1.0",
    "ALTER TABLE torneos.torneos ADD COLUMN IF NOT EXISTS temporada INTEGER",
    """
    CREATE TABLE IF NOT EXISTS torneos.atletas (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        documento VARCHAR(60),
        nombre_normalizado VARCHAR(200) NOT NULL,
        nombre_display VARCHAR(200),
        fecha_nacimiento DATE,
        genero VARCHAR(10),
        dojo_actual VARCHAR(200),
        wkf_profile_url TEXT,
        creado_en TIMESTAMP DEFAULT NOW()
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_atletas_documento ON torneos.atletas (documento) WHERE documento IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS idx_atletas_nombre_fnac ON torneos.atletas (nombre_normalizado, fecha_nacimiento)",
    "ALTER TABLE torneos.tournament_players ADD COLUMN IF NOT EXISTS atleta_id UUID REFERENCES torneos.atletas(id) ON DELETE SET NULL",
    "ALTER TABLE torneos.tournament_players ADD COLUMN IF NOT EXISTS wkf_profile_url TEXT",
    "ALTER TABLE torneos.divisiones ADD COLUMN IF NOT EXISTS categoria_canonica VARCHAR(120)",
    """
    CREATE TABLE IF NOT EXISTS torneos.ranking_puntos (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        torneo_id UUID NOT NULL REFERENCES torneos.torneos(id) ON DELETE CASCADE,
        division_id UUID REFERENCES torneos.divisiones(id) ON DELETE CASCADE,
        categoria_canonica VARCHAR(120) NOT NULL,
        atleta_id UUID NOT NULL REFERENCES torneos.atletas(id) ON DELETE CASCADE,
        equipo_id UUID REFERENCES torneos.equipos(id) ON DELETE SET NULL,
        puesto INTEGER NOT NULL,
        puntos_base NUMERIC(8,2) NOT NULL,
        coeficiente NUMERIC(5,2) NOT NULL DEFAULT 1.0,
        puntos NUMERIC(10,2) NOT NULL,
        temporada INTEGER NOT NULL,
        fecha DATE,
        creado_en TIMESTAMP DEFAULT NOW(),
        UNIQUE (torneo_id, division_id, atleta_id)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_ranking_puntos_temp_cat ON torneos.ranking_puntos (temporada, categoria_canonica)",
    "CREATE INDEX IF NOT EXISTS idx_ranking_puntos_atleta ON torneos.ranking_puntos (atleta_id)",
]


async def run_migration():
    async with SessionLocal() as session:
        for stmt in DDL_STATEMENTS:
            await session.execute(text(stmt))
        await session.commit()
    print("OK Migracion 056_ranking_nacional_wkf aplicada correctamente.")


if __name__ == "__main__":
    asyncio.run(run_migration())
