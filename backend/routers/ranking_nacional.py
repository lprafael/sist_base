"""
routers/ranking_nacional.py
Ranking Nacional Federativo Oficial WKF / FPK para MiCancha.

- Identidad única de atletas multi-torneo en `torneos.atletas` (por C.I. real o nombre_normalizado + fecha_nacimiento)
- Categorías canónicas normalizadas reutilizando `meta_division()` (ej. KUMITE-F-CADETE--54, KATA-F-SENIOR)
- Tabla de puntos WKF: 1º = 100, 2º = 70, 3º = 50 (doble bronce), 5º = 20, 9º = 10, participación = 5
- Coeficiente por tipo de torneo (Nacional 1.0, Internacional 1.5, Copa/Abierto 0.7, Festival 0.0)
- Solo administradores (FPK / Admin) pueden marcar un torneo como `es_ranqueable` y definir `coef_ranking`
- Cálculo idempotente en `POST /api/karate/torneos/{id}/ranking/calcular` y automático al cerrar Finales
- Endpoints públicos solo lectura:
    GET /api/ranking
    GET /api/ranking/atleta/{atleta_id}
    GET /api/ranking/dojos
    GET /api/ranking/categorias
"""

import json
import re
import unicodedata
import uuid
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_session
from security import get_current_user
from permisos_torneo import verificar_gestor_torneo
from routers.karate_wkf import meta_division, _lado_ganador

router = APIRouter(tags=["Ranking Nacional WKF"])

PUNTOS_BASE_WKF = {
    1: 100.0,
    2: 70.0,
    3: 50.0,
    5: 20.0,
    9: 10.0,
    99: 5.0,  # participación
}

_ranking_schema_ok = False


_DDL_STATEMENTS = [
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


async def _ensure_schema(session: AsyncSession):
    global _ranking_schema_ok
    if _ranking_schema_ok:
        return
    for stmt in _DDL_STATEMENTS:
        await session.execute(text(stmt))
    await session.commit()
    _ranking_schema_ok = True


# ─── Funciones puras (testeables sin DB) ──────────────────────────────────────

def normalizar_nombre(nombre: str) -> str:
    """Quita acentos, pasa a minúsculas y colapsa espacios."""
    s = unicodedata.normalize("NFKD", (nombre or "").strip())
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = re.sub(r"\s+", " ", s).strip().lower()
    return s


def limpiar_documento(doc: Optional[str]) -> Optional[str]:
    """Devuelve C.I. limpia solo si es un documento real (rechaza vacíos y sintéticos P-123456)."""
    if not doc:
        return None
    raw = str(doc).strip().upper()
    if not raw or re.match(r"^P-\d+$", raw):
        return None
    cleaned = re.sub(r"[^0-9A-Z]", "", raw)
    return cleaned if len(cleaned) >= 4 else None


def es_admin_usuario(current_user: Optional[dict]) -> bool:
    """Solo admin / superadmin / fpk puede marcar un torneo como ranqueable."""
    if not current_user or not isinstance(current_user, dict):
        return False
    if current_user.get("is_admin") is True:
        return True
    role = str(current_user.get("role") or current_user.get("rol") or "").strip().lower()
    return role in ("admin", "super", "superadmin", "administrador", "fpk")


def generar_categoria_canonica(meta: dict, fallback_nombre: str = "") -> str:
    """
    Genera una clave canónica normalizada a partir de meta_division(), ej:
    KUMITE-F-CADETE--54, KATA-F-SENIOR, KUMITE-M-SUB14-+55.
    """
    mod = "KATA" if meta.get("modalidad") == "formas" else "KUMITE"
    gen = (meta.get("genero") or "X").upper()

    emin, emax = meta.get("edad_min"), meta.get("edad_max")
    if emin == 12 and emax == 13:
        edad_tag = "SUB14"
    elif emin == 14 and emax == 15:
        edad_tag = "CADETE"
    elif emin == 16 and emax == 17:
        edad_tag = "JUNIOR"
    elif emin == 18 and emax == 20:
        edad_tag = "SUB21"
    elif emin is not None and emin >= 35:
        edad_tag = "MASTER"
    elif emin is not None and emin >= 16 and (emax is None or emax >= 90):
        edad_tag = "SENIOR"
    elif emin is not None and emax is not None:
        edad_tag = f"{emin}A{emax}"
    elif emax is not None:
        edad_tag = f"U{emax}"
    elif emin is not None:
        edad_tag = f"MAS{emin}"
    else:
        edad_tag = "OPEN"

    parts = [mod, gen, edad_tag]

    pmin, pmax = meta.get("peso_min"), meta.get("peso_max")
    if mod != "KATA":
        if pmax is not None:
            val = int(pmax) if float(pmax).is_integer() else pmax
            parts.append(f"-{val}")
        elif pmin is not None:
            val = int(pmin) if float(pmin).is_integer() else pmin
            parts.append(f"+{val}")

    clave = "-".join(parts)
    if clave.endswith("-OPEN") and fallback_nombre:
        slug = re.sub(r"[^A-Z0-9]+", "-", normalizar_nombre(fallback_nombre).upper()).strip("-")
        if slug:
            return slug[:110]
    return clave[:110]


def calcular_puestos_division(
    partidos_div: list[dict],
    jugadores_div: list[dict],
    coeficiente: float = 1.0,
) -> list[dict]:
    """
    Función pura que calcula puestos y puntos WKF de una división a partir de sus combates y atletas.
    Reglas:
      - División con < 2 atletas: no genera puntos (devuelve []).
      - 1º = 100, 2º = 70, 3º = 50 (dos terceros), 5º = 20, 9º = 10, participación = 5.
      - BYE no otorga puntos por avanzar una ronda sin pelear.
      - Descalificado por peso (estado == 'descalificado' o perdió por es_wo == True): 0 puntos (ni participación).
    """
    if len(jugadores_div) < 2 or not partidos_div:
        return []

    descalificados = {
        str(j["id"])
        for j in jugadores_div
        if str(j.get("estado") or "").lower() == "descalificado"
    }
    equipo_por_jugador = {
        str(j["id"]): (str(j["torneo_equipo_id"]) if j.get("torneo_equipo_id") else None)
        for j in jugadores_div
    }

    # Separar llave principal y repechaje
    principales = []
    repechajes = []
    for p in partidos_div:
        st = p.get("estadisticas") or {}
        if isinstance(st, str):
            try:
                st = json.loads(st)
            except Exception:
                st = {}
        br = st.get("bracket") or {}
        fase_l = str(p.get("fase_nombre") or p.get("fase") or "").lower()
        if br.get("tipo") == "repechaje" or "repechaje" in fase_l or "bronce" in fase_l or "3er" in fase_l:
            repechajes.append((p, st, br))
        else:
            principales.append((p, st, br))

    # Detectar max rondas
    rondas_total = 1
    for p, st, br in principales:
        rondas_total = max(rondas_total, int(br.get("rondas") or br.get("ronda") or p.get("numero_ronda") or 1))

    # Si no se cerró la final, igual podemos calcular con los finalizados o esperar; aquí procesamos todos los finalizados
    puesto_por_jugador: dict[str, int] = {}
    jugaron_algun_combate: set[str] = set()
    tiene_repechaje_bronce = any(
        (br.get("es_bronce") or "bronce" in str(p.get("fase_nombre") or "").lower() or "3er" in str(p.get("fase_nombre") or "").lower())
        for p, _, br in repechajes
    )

    def registrar_puesto(jid: Optional[str], puesto: int):
        if not jid:
            return
        j = str(jid)
        if j in descalificados:
            return
        # Conservar el MEJOR puesto alcanzado (menor número)
        if j not in puesto_por_jugador or puesto < puesto_por_jugador[j]:
            puesto_por_jugador[j] = puesto

    # 1. Procesar llave principal
    for p, st, br in principales:
        if p.get("estado") != "finalizado":
            continue
        jl = str(p["jugador_local_id"]) if p.get("jugador_local_id") else None
        jv = str(p["jugador_visitante_id"]) if p.get("jugador_visitante_id") else None
        if not jl or not jv:
            # Combate con bye (no real): no suma puntos ni cuenta como combate peleado
            continue

        lado = _lado_ganador(p)
        if not lado:
            continue
        ganador = jl if lado == "local" else jv
        perdedor = jv if lado == "local" else jl

        if p.get("es_wo"):
            # Walkover (peso excedido o ausencia): el perdedor queda descalificado y no suma ni participación
            descalificados.add(perdedor)
            puesto_por_jugador.pop(perdedor, None)
        else:
            jugaron_algun_combate.add(perdedor)
        jugaron_algun_combate.add(ganador)

        ronda = int(br.get("ronda") or p.get("numero_ronda") or 1)
        rondas = int(br.get("rondas") or rondas_total)
        diff = rondas - ronda  # 0 = Final, 1 = Semifinal, 2 = Cuartos, 3 = Octavos

        if diff == 0:
            registrar_puesto(ganador, 1)
            registrar_puesto(perdedor, 2)
        elif diff == 1:
            if not tiene_repechaje_bronce:
                registrar_puesto(perdedor, 3)
            else:
                registrar_puesto(perdedor, 5)
        elif diff == 2:
            registrar_puesto(perdedor, 5)
        elif diff == 3:
            registrar_puesto(perdedor, 9)
        else:
            registrar_puesto(perdedor, 99)

    # 2. Procesar repechajes oficiales (si existen)
    for p, st, br in repechajes:
        if p.get("estado") != "finalizado":
            continue
        jl = str(p["jugador_local_id"]) if p.get("jugador_local_id") else None
        jv = str(p["jugador_visitante_id"]) if p.get("jugador_visitante_id") else None
        if not jl or not jv:
            continue
        lado = _lado_ganador(p)
        if not lado:
            continue
        ganador = jl if lado == "local" else jv
        perdedor = jv if lado == "local" else jl
        if p.get("es_wo"):
            descalificados.add(perdedor)
            puesto_por_jugador.pop(perdedor, None)
        es_bronce = bool(br.get("es_bronce")) or "bronce" in str(p.get("fase_nombre") or "").lower() or "3er" in str(p.get("fase_nombre") or "").lower()
        if es_bronce:
            registrar_puesto(ganador, 3)
            registrar_puesto(perdedor, 5)

    # 3. Asegurar que cualquier atleta que peleó al menos un combate real y no fue descalificado tenga al menos participación (99)
    for jid in jugaron_algun_combate:
        if jid not in descalificados and jid not in puesto_por_jugador:
            puesto_por_jugador[jid] = 99

    resultados = []
    coef = float(coeficiente or 0.0)
    for jid, puesto in puesto_por_jugador.items():
        if jid in descalificados:
            continue
        pbase = PUNTOS_BASE_WKF.get(puesto, 5.0)
        pts = round(pbase * coef, 2)
        resultados.append({
            "jugador_id": jid,
            "equipo_id": equipo_por_jugador.get(jid),
            "puesto": puesto,
            "puntos_base": pbase,
            "coeficiente": coef,
            "puntos": pts,
        })
    resultados.sort(key=lambda x: (x["puesto"], -x["puntos"]))
    return resultados


# ─── Identidad de Atleta Multi-Torneo ─────────────────────────────────────────

async def vincular_o_crear_atleta(
    session: AsyncSession,
    jugador_row: dict,
    dojo_nombre: Optional[str] = None,
) -> str:
    """
    Resuelve el `atleta_id` global en `torneos.atletas`:
      1. Si `tournament_players.atleta_id` ya existe -> lo actualiza y retorna.
      2. Empareja por C.I. real (`documento`, ignorando P-123456).
      3. Si falta C.I., empareja por `nombre_normalizado` + `fecha_nacimiento`.
      4. Si no existe, crea nuevo registro en `torneos.atletas` y enlaza `tournament_players.atleta_id`.
    """
    existing_aid = jugador_row.get("atleta_id")
    doc_clean = limpiar_documento(jugador_row.get("dni"))
    nom_raw = (jugador_row.get("nombre") or "").strip()
    nom_norm = normalizar_nombre(nom_raw)
    fnac = jugador_row.get("fecha_nacimiento")
    genero = jugador_row.get("genero")
    wkf_url = jugador_row.get("wkf_profile_url")

    atleta_id = str(existing_aid) if existing_aid else None

    if not atleta_id and doc_clean:
        found = (await session.execute(
            text("SELECT id FROM torneos.atletas WHERE documento = :doc LIMIT 1"),
            {"doc": doc_clean},
        )).scalar()
        if found:
            atleta_id = str(found)

    if not atleta_id and nom_norm and fnac:
        found = (await session.execute(
            text("""
                SELECT id FROM torneos.atletas
                WHERE nombre_normalizado = :nom AND fecha_nacimiento = :fnac
                LIMIT 1
            """),
            {"nom": nom_norm, "fnac": fnac},
        )).scalar()
        if found:
            atleta_id = str(found)

    if not atleta_id and nom_norm and not fnac:
        found = (await session.execute(
            text("""
                SELECT id FROM torneos.atletas
                WHERE nombre_normalizado = :nom AND fecha_nacimiento IS NULL
                LIMIT 1
            """),
            {"nom": nom_norm},
        )).scalar()
        if found:
            atleta_id = str(found)

    if atleta_id:
        await session.execute(text("""
            UPDATE torneos.atletas
            SET documento = COALESCE(:doc, documento),
                nombre_display = COALESCE(NULLIF(:nd, ''), nombre_display),
                fecha_nacimiento = COALESCE(:fnac, fecha_nacimiento),
                genero = COALESCE(:gen, genero),
                dojo_actual = COALESCE(NULLIF(:dojo, ''), dojo_actual),
                wkf_profile_url = COALESCE(NULLIF(:wkf, ''), wkf_profile_url)
            WHERE id = CAST(:aid AS UUID)
        """), {
            "doc": doc_clean, "nd": nom_raw, "fnac": fnac, "gen": genero,
            "dojo": dojo_nombre or "", "wkf": wkf_url or "", "aid": atleta_id,
        })
    else:
        atleta_id = str(uuid.uuid4())
        await session.execute(text("""
            INSERT INTO torneos.atletas
                (id, documento, nombre_normalizado, nombre_display, fecha_nacimiento, genero, dojo_actual, wkf_profile_url)
            VALUES
                (CAST(:id AS UUID), :doc, :nn, :nd, :fnac, :gen, :dojo, :wkf)
        """), {
            "id": atleta_id, "doc": doc_clean, "nn": nom_norm, "nd": nom_raw,
            "fnac": fnac, "gen": genero, "dojo": dojo_nombre, "wkf": wkf_url,
        })

    if jugador_row.get("id"):
        await session.execute(text("""
            UPDATE torneos.tournament_players
            SET atleta_id = CAST(:aid AS UUID)
            WHERE id = CAST(:jid AS UUID)
        """), {"aid": atleta_id, "jid": str(jugador_row["id"])})

    return atleta_id


# ─── Configuración Admin-Only de Torneo Ranqueable ────────────────────────────

class RankingConfigUpdate(BaseModel):
    es_ranqueable: bool
    coef_ranking: float = 1.0
    temporada: Optional[int] = None


@router.get("/api/karate/torneos/{torneo_id}/ranking/config")
async def obtener_config_ranking_torneo(
    torneo_id: str,
    session: AsyncSession = Depends(get_session),
):
    await _ensure_schema(session)
    row = (await session.execute(text("""
        SELECT id, nombre, es_ranqueable, coef_ranking,
               COALESCE(temporada, EXTRACT(YEAR FROM COALESCE(fecha_inicio, created_at))::int) AS temporada
        FROM torneos.torneos
        WHERE id = CAST(:tid AS UUID)
    """), {"tid": torneo_id})).mappings().first()
    if not row:
        raise HTTPException(status_code=404, detail="Torneo no encontrado")

    # Estado de finales para habilitar botón «Publicar ranking»
    fin = (await session.execute(text("""
        SELECT
            COUNT(*) AS total_finales,
            COUNT(*) FILTER (WHERE estado = 'finalizado') AS finales_cerradas
        FROM torneos.partidos
        WHERE torneo_id = CAST(:tid AS UUID)
          AND COALESCE(estadisticas->'bracket'->>'tipo', 'principal') = 'principal'
          AND (
            (estadisticas->'bracket'->>'ronda')::int = (estadisticas->'bracket'->>'rondas')::int
            OR LOWER(COALESCE(fase_nombre, fase, '')) = 'final'
          )
    """), {"tid": torneo_id})).mappings().first()

    return {
        "torneo_id": str(row["id"]),
        "es_ranqueable": bool(row["es_ranqueable"]),
        "coef_ranking": float(row["coef_ranking"]) if row["coef_ranking"] is not None else 1.0,
        "temporada": int(row["temporada"]) if row["temporada"] else date.today().year,
        "total_finales": int(fin["total_finales"] or 0),
        "finales_cerradas": int(fin["finales_cerradas"] or 0),
        "todas_finales_cerradas": int(fin["total_finales"] or 0) > 0 and int(fin["finales_cerradas"] or 0) >= int(fin["total_finales"] or 0),
    }


@router.put("/api/karate/torneos/{torneo_id}/ranking/config")
async def actualizar_config_ranking_torneo(
    torneo_id: str,
    payload: RankingConfigUpdate,
    session: AsyncSession = Depends(get_session),
    current_user: dict = Depends(get_current_user),
):
    """SOLO ADMIN / FPK puede marcar un torneo como ranqueable y definir su coeficiente."""
    if not es_admin_usuario(current_user):
        raise HTTPException(
            status_code=403,
            detail="Solo un administrador de la federación (FPK / Admin) puede marcar un torneo como ranqueable o modificar su coeficiente.",
        )
    await _ensure_schema(session)
    coef = max(0.0, min(float(payload.coef_ranking), 5.0))
    await session.execute(text("""
        UPDATE torneos.torneos
        SET es_ranqueable = :ranq,
            coef_ranking = :coef,
            temporada = COALESCE(:temp, temporada)
        WHERE id = CAST(:tid AS UUID)
    """), {
        "ranq": payload.es_ranqueable,
        "coef": coef,
        "temp": payload.temporada,
        "tid": torneo_id,
    })
    await session.commit()
    return {
        "ok": True,
        "es_ranqueable": payload.es_ranqueable,
        "coef_ranking": coef,
        "temporada": payload.temporada,
    }


# ─── Cálculo Idempotente de Puntos de Ranking Nacional ────────────────────────

async def calcular_ranking_torneo_interno(session: AsyncSession, torneo_id: str) -> dict:
    """
    Calcula (de manera idempotente) y persiste `torneos.ranking_puntos` para un torneo ranqueable.
    Se invoca desde POST /api/karate/torneos/{id}/ranking/calcular y automáticamente desde avanzar_llave_karate.
    """
    await _ensure_schema(session)
    t = (await session.execute(text("""
        SELECT id, nombre, es_ranqueable, coef_ranking, fecha_inicio, created_at,
               COALESCE(temporada, EXTRACT(YEAR FROM COALESCE(fecha_inicio, created_at))::int) AS temporada
        FROM torneos.torneos
        WHERE id = CAST(:tid AS UUID)
    """), {"tid": torneo_id})).mappings().first()
    if not t:
        raise HTTPException(status_code=404, detail="Torneo no encontrado")
    if not t["es_ranqueable"]:
        raise HTTPException(
            status_code=400,
            detail="Este torneo no está marcado como ranqueable por un administrador FPK. No genera puntos de ranking nacional.",
        )

    coef = float(t["coef_ranking"]) if t["coef_ranking"] is not None else 1.0
    temporada = int(t["temporada"] or date.today().year)
    fecha_torneo = t["fecha_inicio"] or (t["created_at"].date() if t["created_at"] else date.today())

    # 1. Borrar puntos previos de este torneo (idempotencia total)
    await session.execute(
        text("DELETE FROM torneos.ranking_puntos WHERE torneo_id = CAST(:tid AS UUID)"),
        {"tid": torneo_id},
    )

    if coef <= 0:
        await session.commit()
        return {"ok": True, "torneo_id": torneo_id, "registros_creados": 0, "coeficiente": coef, "mensaje": "Coeficiente 0 (Festival): no suma puntos."}

    # 2. Cargar divisiones + categorías y calcular categoria_canonica
    divs = [dict(r) for r in (await session.execute(text("""
        SELECT d.id AS division_id, d.nombre AS division_nombre, d.categoria_canonica,
               c.id AS categoria_id, c.nombre, c.descripcion, c.genero, c.edad_min, c.edad_max,
               c.peso_min, c.peso_max, c.modalidad
        FROM torneos.divisiones d
        JOIN torneos.categorias c ON c.id = d.categoria_id
        WHERE c.torneo_id = CAST(:tid AS UUID)
    """), {"tid": torneo_id})).mappings().all()]

    div_canonica: dict[str, str] = {}
    for d in divs:
        did = str(d["division_id"])
        meta = meta_division(d, {"nombre": d["division_nombre"]})
        canon = d["categoria_canonica"] or generar_categoria_canonica(meta, f"{d['nombre']} {d['division_nombre']}")
        div_canonica[did] = canon
        if not d["categoria_canonica"]:
            await session.execute(
                text("UPDATE torneos.divisiones SET categoria_canonica = :cc WHERE id = CAST(:did AS UUID)"),
                {"cc": canon, "did": did},
            )

    # 3. Cargar jugadores y partidos del torneo
    jugadores = [dict(r) for r in (await session.execute(text("""
        SELECT j.id, j.nombre, j.dni, j.fecha_nacimiento, j.genero, j.estado,
               j.division_id, j.torneo_equipo_id, j.atleta_id, j.wkf_profile_url,
               e.nombre AS dojo_nombre
        FROM torneos.tournament_players j
        JOIN torneos.equipos e ON e.id = j.torneo_equipo_id
        WHERE e.torneo_id = CAST(:tid AS UUID)
    """), {"tid": torneo_id})).mappings().all()]
    jug_by_id = {str(j["id"]): j for j in jugadores}

    partidos = [dict(r) for r in (await session.execute(text("""
        SELECT id, division_id, fase, fase_nombre, numero_ronda, estado, es_wo,
               goles_local, goles_visitante, estadisticas,
               jugador_local_id, jugador_visitante_id, equipo_local_id, equipo_visitante_id,
               ganador_jugador_id, ganador_id
        FROM torneos.partidos
        WHERE torneo_id = CAST(:tid AS UUID) AND division_id IS NOT NULL
    """), {"tid": torneo_id})).mappings().all()]

    partidos_por_div: dict[str, list] = {}
    jugs_por_div: dict[str, list] = {}
    for p in partidos:
        did = str(p["division_id"])
        partidos_por_div.setdefault(did, []).append(p)
        for col in ("jugador_local_id", "jugador_visitante_id"):
            if p.get(col) and str(p[col]) in jug_by_id:
                jugs_por_div.setdefault(did, {})[str(p[col])] = jug_by_id[str(p[col])]
    for j in jugadores:
        if j.get("division_id"):
            jugs_por_div.setdefault(str(j["division_id"]), {})[str(j["id"])] = j

    total_insertados = 0
    for did, p_list in partidos_por_div.items():
        j_list = list(jugs_por_div.get(did, {}).values())
        filas_calc = calcular_puestos_division(p_list, j_list, coeficiente=coef)
        canon = div_canonica.get(did, "KUMITE-X-OPEN")

        for item in filas_calc:
            jrow = jug_by_id.get(item["jugador_id"])
            if not jrow:
                continue
            aid = await vincular_o_crear_atleta(session, jrow, jrow.get("dojo_nombre"))
            await session.execute(text("""
                INSERT INTO torneos.ranking_puntos
                    (torneo_id, division_id, categoria_canonica, atleta_id, equipo_id,
                     puesto, puntos_base, coeficiente, puntos, temporada, fecha)
                VALUES
                    (CAST(:tid AS UUID), CAST(:did AS UUID), :cc, CAST(:aid AS UUID), CAST(:eid AS UUID),
                     :puesto, :pbase, :coef, :pts, :temp, :fecha)
                ON CONFLICT (torneo_id, division_id, atleta_id)
                DO UPDATE SET
                    puesto = EXCLUDED.puesto,
                    puntos_base = EXCLUDED.puntos_base,
                    coeficiente = EXCLUDED.coeficiente,
                    puntos = EXCLUDED.puntos,
                    categoria_canonica = EXCLUDED.categoria_canonica,
                    fecha = EXCLUDED.fecha
            """), {
                "tid": torneo_id,
                "did": did,
                "cc": canon,
                "aid": aid,
                "eid": item["equipo_id"],
                "puesto": item["puesto"],
                "pbase": item["puntos_base"],
                "coef": item["coeficiente"],
                "pts": item["puntos"],
                "temp": temporada,
                "fecha": fecha_torneo,
            })
            total_insertados += 1

    await session.commit()
    return {
        "ok": True,
        "torneo_id": torneo_id,
        "temporada": temporada,
        "coeficiente": coef,
        "registros_creados": total_insertados,
        "mensaje": f"Ranking Nacional publicado: {total_insertados} registro(s) de puntos calculados (coef. {coef}x).",
    }


@router.post("/api/karate/torneos/{torneo_id}/ranking/calcular")
async def calcular_ranking_torneo_endpoint(
    torneo_id: str,
    session: AsyncSession = Depends(get_session),
    current_user: dict = Depends(get_current_user),
):
    await verificar_gestor_torneo(session, torneo_id, current_user)
    return await calcular_ranking_torneo_interno(session, torneo_id)


# ─── Endpoints Públicos de Consulta (/api/ranking) ────────────────────────────

@router.get("/api/ranking")
async def consultar_ranking_nacional(
    temporada: Optional[int] = None,
    categoria: Optional[str] = None,
    modalidad: Optional[str] = None,
    genero: Optional[str] = None,
    q: Optional[str] = None,
    session: AsyncSession = Depends(get_session),
):
    """
    Ranking Nacional FPK público (solo lectura).
    Desempate oficial: más puntos -> más oros -> más platas -> mejor resultado más reciente.
    """
    await _ensure_schema(session)
    filtros = ["1=1"]
    params: dict = {}

    if temporada and temporada > 0:
        filtros.append("rp.temporada = :temp")
        params["temp"] = temporada
    if categoria and categoria != "ALL":
        filtros.append("rp.categoria_canonica = :cat")
        params["cat"] = categoria
    if modalidad and modalidad != "ALL":
        filtros.append("rp.categoria_canonica LIKE :mod_like")
        params["mod_like"] = f"{modalidad.upper()}-%"
    if genero and genero != "ALL":
        filtros.append("rp.categoria_canonica LIKE :gen_like")
        params["gen_like"] = f"%-{genero.upper()}-%"
    if q and q.strip():
        filtros.append("(LOWER(COALESCE(a.nombre_display, a.nombre_normalizado)) LIKE :q OR LOWER(COALESCE(a.dojo_actual, '')) LIKE :q OR COALESCE(a.documento, '') LIKE :q)")
        params["q"] = f"%{q.strip().lower()}%"

    where_sql = " AND ".join(filtros)

    rows = [dict(r) for r in (await session.execute(text(f"""
        SELECT
            a.id AS atleta_id,
            COALESCE(a.nombre_display, a.nombre_normalizado) AS atleta,
            a.documento,
            a.dojo_actual AS dojo,
            a.wkf_profile_url,
            ROUND(SUM(rp.puntos)::numeric, 2) AS puntos,
            COUNT(DISTINCT rp.torneo_id) AS torneos_jugados,
            COUNT(*) FILTER (WHERE rp.puesto = 1) AS oros,
            COUNT(*) FILTER (WHERE rp.puesto = 2) AS platas,
            COUNT(*) FILTER (WHERE rp.puesto = 3) AS bronces,
            MAX(rp.fecha) AS ultima_fecha,
            ARRAY_AGG(DISTINCT rp.categoria_canonica) AS categorias
        FROM torneos.ranking_puntos rp
        JOIN torneos.atletas a ON a.id = rp.atleta_id
        WHERE {where_sql}
        GROUP BY a.id, a.nombre_display, a.nombre_normalizado, a.documento, a.dojo_actual, a.wkf_profile_url
        ORDER BY
            SUM(rp.puntos) DESC,
            COUNT(*) FILTER (WHERE rp.puesto = 1) DESC,
            COUNT(*) FILTER (WHERE rp.puesto = 2) DESC,
            MAX(rp.fecha) DESC NULLS LAST,
            COALESCE(a.nombre_display, a.nombre_normalizado) ASC
    """), params)).mappings().all()]

    return {
        "temporada": temporada or "Histórico",
        "categoria": categoria or "ALL",
        "total": len(rows),
        "ranking": [
            {
                "posicion": idx + 1,
                "atleta_id": str(r["atleta_id"]),
                "atleta": r["atleta"],
                "documento": r["documento"],
                "dojo": r["dojo"] or "Independiente",
                "wkf_profile_url": r["wkf_profile_url"],
                "puntos": float(r["puntos"] or 0),
                "torneos_jugados": int(r["torneos_jugados"] or 0),
                "oros": int(r["oros"] or 0),
                "platas": int(r["platas"] or 0),
                "bronces": int(r["bronces"] or 0),
                "ultima_fecha": str(r["ultima_fecha"]) if r["ultima_fecha"] else None,
                "categorias": r["categorias"] or [],
            }
            for idx, r in enumerate(rows)
        ],
    }


@router.get("/api/ranking/atleta/{atleta_id}")
async def historial_atleta_ranking(
    atleta_id: str,
    session: AsyncSession = Depends(get_session),
):
    await _ensure_schema(session)
    at = (await session.execute(text("""
        SELECT id, documento, COALESCE(nombre_display, nombre_normalizado) AS nombre,
               fecha_nacimiento, genero, dojo_actual, wkf_profile_url
        FROM torneos.atletas
        WHERE id = CAST(:aid AS UUID)
    """), {"aid": atleta_id})).mappings().first()
    if not at:
        raise HTTPException(status_code=404, detail="Atleta no encontrado")

    hist = [dict(r) for r in (await session.execute(text("""
        SELECT
            rp.torneo_id, t.nombre AS torneo_nombre, rp.categoria_canonica,
            rp.puesto, rp.puntos_base, rp.coeficiente, rp.puntos, rp.temporada, rp.fecha,
            COALESCE(e.nombre, '') AS dojo_en_torneo
        FROM torneos.ranking_puntos rp
        JOIN torneos.torneos t ON t.id = rp.torneo_id
        LEFT JOIN torneos.equipos e ON e.id = rp.equipo_id
        WHERE rp.atleta_id = CAST(:aid AS UUID)
        ORDER BY rp.fecha DESC NULLS LAST, rp.creado_en DESC
    """), {"aid": atleta_id})).mappings().all()]

    return {
        "atleta": {
            "id": str(at["id"]),
            "nombre": at["nombre"],
            "documento": at["documento"],
            "fecha_nacimiento": str(at["fecha_nacimiento"]) if at["fecha_nacimiento"] else None,
            "genero": at["genero"],
            "dojo_actual": at["dojo_actual"],
            "wkf_profile_url": at["wkf_profile_url"],
        },
        "total_puntos": round(sum(float(h["puntos"] or 0) for h in hist), 2),
        "historial": [
            {
                "torneo_id": str(h["torneo_id"]),
                "torneo_nombre": h["torneo_nombre"],
                "categoria_canonica": h["categoria_canonica"],
                "puesto": int(h["puesto"]),
                "puntos_base": float(h["puntos_base"]),
                "coeficiente": float(h["coeficiente"]),
                "puntos": float(h["puntos"]),
                "temporada": int(h["temporada"]),
                "fecha": str(h["fecha"]) if h["fecha"] else None,
                "dojo_en_torneo": h["dojo_en_torneo"],
            }
            for h in hist
        ],
    }


@router.get("/api/ranking/dojos")
async def ranking_dojos_nacional(
    temporada: Optional[int] = None,
    session: AsyncSession = Depends(get_session),
):
    await _ensure_schema(session)
    where_sql = "rp.temporada = :temp" if (temporada and temporada > 0) else "1=1"
    params = {"temp": temporada} if (temporada and temporada > 0) else {}

    rows = [dict(r) for r in (await session.execute(text(f"""
        SELECT
            COALESCE(NULLIF(TRIM(e.nombre), ''), NULLIF(TRIM(a.dojo_actual), ''), 'Independiente') AS dojo,
            ROUND(SUM(rp.puntos)::numeric, 2) AS puntos,
            COUNT(DISTINCT rp.atleta_id) AS atletas,
            COUNT(DISTINCT rp.torneo_id) AS torneos_jugados,
            COUNT(*) FILTER (WHERE rp.puesto = 1) AS oros,
            COUNT(*) FILTER (WHERE rp.puesto = 2) AS platas,
            COUNT(*) FILTER (WHERE rp.puesto = 3) AS bronces
        FROM torneos.ranking_puntos rp
        JOIN torneos.atletas a ON a.id = rp.atleta_id
        LEFT JOIN torneos.equipos e ON e.id = rp.equipo_id
        WHERE {where_sql}
        GROUP BY 1
        ORDER BY
            SUM(rp.puntos) DESC,
            COUNT(*) FILTER (WHERE rp.puesto = 1) DESC,
            COUNT(*) FILTER (WHERE rp.puesto = 2) DESC,
            1 ASC
    """), params)).mappings().all()]

    return {
        "temporada": temporada or "Histórico",
        "dojos": [
            {
                "posicion": idx + 1,
                "dojo": r["dojo"],
                "puntos": float(r["puntos"] or 0),
                "atletas": int(r["atletas"] or 0),
                "torneos_jugados": int(r["torneos_jugados"] or 0),
                "oros": int(r["oros"] or 0),
                "platas": int(r["platas"] or 0),
                "bronces": int(r["bronces"] or 0),
            }
            for idx, r in enumerate(rows)
        ],
    }


@router.get("/api/ranking/categorias")
async def ranking_categorias_disponibles(
    temporada: Optional[int] = None,
    session: AsyncSession = Depends(get_session),
):
    await _ensure_schema(session)
    where_sql = "temporada = :temp" if (temporada and temporada > 0) else "1=1"
    params = {"temp": temporada} if (temporada and temporada > 0) else {}
    rows = (await session.execute(text(f"""
        SELECT categoria_canonica, COUNT(DISTINCT atleta_id) AS atletas, ROUND(SUM(puntos)::numeric, 2) AS total_puntos
        FROM torneos.ranking_puntos
        WHERE {where_sql}
        GROUP BY categoria_canonica
        ORDER BY categoria_canonica ASC
    """), params)).mappings().all()
    return {
        "temporada": temporada or "Histórico",
        "categorias": [
            {
                "categoria_canonica": r["categoria_canonica"],
                "atletas": int(r["atletas"] or 0),
                "total_puntos": float(r["total_puntos"] or 0),
            }
            for r in rows
        ],
    }
