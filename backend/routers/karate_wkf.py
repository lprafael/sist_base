"""
routers/karate_wkf.py
Flujo oficial de torneos de Karate WKF sobre las tablas reales del torneo
(torneos.torneos / categorias / divisiones / equipos / tournament_players / partidos).

Reemplaza a los endpoints de routers/marciales.py (agrupacion-wkf, generar-sorteo-llaves-wkf,
pesaje-oficial), que trabajaban sobre torneos_generales.* y no encontraban los torneos
creados desde el panel del organizador.

Endpoints (prefijo /api/karate/torneos/{torneo_id}):
  GET  /atletas   → atletas con dojo, categoría, división y límite de peso
  POST /agrupar   → asigna a cada atleta su categoría/división (género, edad, peso, modalidad)
  POST /sorteo    → genera la llave de eliminación directa por división con byes,
                    separación de compañeros de dojo y tatami fijo por división
  POST /pesaje    → registra el pesaje oficial (±tolerancia) y aplica walkover si excede

avanzar_llave_karate(session, partido_id) se llama desde PATCH /cancha/torneos/partidos/{id}
al finalizar un combate: registra el ganador y lo coloca en el combate siguiente de la llave.
"""

import json
import math
import random
import re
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

router = APIRouter(prefix="/api/karate/torneos", tags=["Karate WKF"])

# ─── Esquema ──────────────────────────────────────────────────────────────────

_schema_ok = False


async def _ensure_schema(session: AsyncSession):
    """Agrega tournament_players.division_id y torneos.usa_repechaje si no existen."""
    global _schema_ok
    if _schema_ok:
        return
    await session.execute(text("""
        ALTER TABLE torneos.tournament_players
        ADD COLUMN IF NOT EXISTS division_id UUID
        REFERENCES torneos.divisiones(id) ON DELETE SET NULL
    """))
    await session.execute(text("""
        ALTER TABLE torneos.torneos
        ADD COLUMN IF NOT EXISTS usa_repechaje BOOLEAN DEFAULT FALSE
    """))
    await session.commit()
    _schema_ok = True


# ─── Interpretación de categorías / divisiones ────────────────────────────────

RE_EDAD_RANGO = re.compile(r"(\d{1,2})\s*(?:-|–|a|y)\s*(\d{1,2})\s*a[ñn]os")
RE_EDAD_HASTA = re.compile(r"hasta\s*(\d{1,2})\s*a[ñn]os")
RE_EDAD_MAS = re.compile(r"\+\s*(\d{1,2})\s*a[ñn]os")
RE_PESO = re.compile(r"([+-])\s*(\d{2,3}(?:[.,]\d+)?)\s*(?:kg|kilos)")

EDADES_WKF = [  # (palabra clave, edad_min, edad_max)
    ("sub-14", 12, 13), ("sub 14", 12, 13), ("u14", 12, 13),
    ("sub-21", 18, 20), ("sub 21", 18, 20), ("u21", 18, 20), ("under 21", 18, 20),
    ("cadete", 14, 15), ("junior", 16, 17), ("master", 35, 99),
    ("senior", 18, 99), ("sénior", 18, 99),
]


def _norm_genero(g: Optional[str]) -> Optional[str]:
    g = (g or "").strip().lower()
    if g.startswith("f") or g.startswith("dam") or g.startswith("muj"):
        return "F"
    if g.startswith("m") or g.startswith("var") or g.startswith("hom"):
        return "M"
    return None


def _norm_modalidad(m: Optional[str]) -> Optional[str]:
    m = (m or "").strip().lower()
    if m in ("formas", "kata", "forma"):
        return "formas"
    if m in ("combate", "kumite", "combates"):
        return "combate"
    return None


def meta_division(cat: dict, div: dict) -> dict:
    """Restricciones de una división: estructuradas en la categoría o deducidas del nombre."""
    texto = f"{cat.get('nombre') or ''} {div.get('nombre') or ''} {cat.get('descripcion') or ''}".lower()

    modalidad = _norm_modalidad(cat.get("modalidad"))
    if not modalidad:
        if "kata" in texto or "formas" in texto:
            modalidad = "formas"
        elif "kumite" in texto or "combate" in texto:
            modalidad = "combate"

    genero = _norm_genero(cat.get("genero"))
    if not genero:
        if re.search(r"femen|damas|mujer", texto):
            genero = "F"
        elif re.search(r"mascul|varon|varón|hombre", texto):
            genero = "M"

    edad_min, edad_max = cat.get("edad_min"), cat.get("edad_max")
    if edad_min is None and edad_max is None:
        m = RE_EDAD_RANGO.search(texto)
        if m:
            edad_min, edad_max = int(m.group(1)), int(m.group(2))
        elif RE_EDAD_HASTA.search(texto):
            edad_min, edad_max = 0, int(RE_EDAD_HASTA.search(texto).group(1))
        elif RE_EDAD_MAS.search(texto):
            edad_min, edad_max = int(RE_EDAD_MAS.search(texto).group(1)), 99
        else:
            for clave, emin, emax in EDADES_WKF:
                if clave in texto:
                    edad_min, edad_max = emin, emax
                    # WKF 2026: Kata Sénior admite desde 16 años
                    if clave.startswith("s") and "enior" in clave and modalidad == "formas":
                        edad_min = 16
                    break

    peso_min = float(cat["peso_min"]) if cat.get("peso_min") is not None else None
    peso_max = float(cat["peso_max"]) if cat.get("peso_max") is not None else None
    if peso_min is None and peso_max is None:
        # El peso suele estar en el nombre de la división ("-54 kg", "+75 kg")
        m = RE_PESO.search((div.get("nombre") or "").lower()) or RE_PESO.search(texto)
        if m:
            valor = float(m.group(2).replace(",", "."))
            if m.group(1) == "-":
                peso_max = valor
            else:
                peso_min = valor

    return {
        "modalidad": modalidad, "genero": genero,
        "edad_min": edad_min, "edad_max": edad_max,
        "peso_min": peso_min, "peso_max": peso_max,
    }


def _edad(fecha_nac: Optional[date], fecha_ref: Optional[date]) -> Optional[int]:
    if not fecha_nac:
        return None
    ref = fecha_ref or date.today()
    return ref.year - fecha_nac.year - ((ref.month, ref.day) < (fecha_nac.month, fecha_nac.day))


ORDEN_MOTIVOS = {"modalidad distinta": 1, "género distinto": 2, "sin fecha de nacimiento": 3,
                 "edad fuera de rango": 3, "sin pesaje": 4, "peso excedido": 5, "peso por debajo del mínimo": 5}


def evaluar_atleta(at: dict, meta: dict, edad: Optional[int], tolerancia: float) -> tuple[bool, str]:
    """(compatible, motivo_si_no). El peso usa la tolerancia reglamentaria."""
    if meta["modalidad"] and at.get("modalidad") and _norm_modalidad(at["modalidad"]) != meta["modalidad"]:
        return False, "modalidad distinta"
    if meta["genero"] and _norm_genero(at.get("genero")) and _norm_genero(at["genero"]) != meta["genero"]:
        return False, "género distinto"
    if meta["edad_min"] is not None or meta["edad_max"] is not None:
        if edad is None:
            return False, "sin fecha de nacimiento"
        if meta["edad_min"] is not None and edad < meta["edad_min"]:
            return False, "edad fuera de rango"
        if meta["edad_max"] is not None and edad > meta["edad_max"]:
            return False, "edad fuera de rango"
    if meta["modalidad"] != "formas" and (meta["peso_min"] is not None or meta["peso_max"] is not None):
        peso = at.get("peso_verificado")
        if peso is None:
            return False, "sin pesaje"
        peso = float(peso)
        if meta["peso_max"] is not None and peso > meta["peso_max"] + tolerancia:
            return False, "peso excedido"
        if meta["peso_min"] is not None and peso <= meta["peso_min"]:
            return False, "peso por debajo del mínimo"
    return True, ""


async def _cargar_contexto(session: AsyncSession, torneo_id: str):
    t = (await session.execute(
        text("SELECT id, fecha_inicio FROM torneos.torneos WHERE id = CAST(:tid AS UUID)"),
        {"tid": torneo_id},
    )).mappings().first()
    if not t:
        raise HTTPException(status_code=404, detail="Torneo no encontrado")

    divisiones = [dict(r) for r in (await session.execute(text("""
        SELECT d.id AS division_id, d.nombre AS division_nombre,
               c.id AS categoria_id, c.nombre, c.descripcion, c.genero, c.edad_min, c.edad_max,
               c.peso_min, c.peso_max, c.modalidad
        FROM torneos.divisiones d
        JOIN torneos.categorias c ON c.id = d.categoria_id
        WHERE c.torneo_id = CAST(:tid AS UUID)
        ORDER BY c.nombre, d.nombre
    """), {"tid": torneo_id})).mappings().all()]
    for d in divisiones:
        d["meta"] = meta_division(d, {"nombre": d["division_nombre"]})

    atletas = [dict(r) for r in (await session.execute(text("""
        SELECT j.id, j.nombre, j.genero, j.fecha_nacimiento, j.modalidad, j.peso_verificado,
               j.estado, j.categoria_id, j.division_id, j.torneo_equipo_id,
               e.nombre AS equipo_nombre, e.inscripcion_confirmada
        FROM torneos.tournament_players j
        JOIN torneos.equipos e ON e.id = j.torneo_equipo_id
        WHERE e.torneo_id = CAST(:tid AS UUID) AND COALESCE(j.activo, TRUE)
        ORDER BY j.nombre
    """), {"tid": torneo_id})).mappings().all()]
    return t, divisiones, atletas


# ─── 1. Atletas ───────────────────────────────────────────────────────────────

@router.get("/{torneo_id}/atletas")
async def listar_atletas(torneo_id: str, session: AsyncSession = Depends(get_session)):
    await _ensure_schema(session)
    t, divisiones, atletas = await _cargar_contexto(session, torneo_id)
    por_div = {str(d["division_id"]): d for d in divisiones}
    salida = []
    for a in atletas:
        d = por_div.get(str(a["division_id"])) if a["division_id"] else None
        salida.append({
            "id": str(a["id"]), "nombre": a["nombre"], "genero": a["genero"],
            "edad": _edad(a["fecha_nacimiento"], t["fecha_inicio"]),
            "modalidad": a["modalidad"], "peso_verificado": float(a["peso_verificado"]) if a["peso_verificado"] is not None else None,
            "estado": a["estado"], "equipo_nombre": a["equipo_nombre"],
            "division_id": str(a["division_id"]) if a["division_id"] else None,
            "division_nombre": f"{d['nombre']} {d['division_nombre']}" if d else None,
            "peso_max": d["meta"]["peso_max"] if d else None,
            "peso_min": d["meta"]["peso_min"] if d else None,
        })
    return {
        "atletas": salida,
        "divisiones": [{
            "id": str(d["division_id"]), "nombre": f"{d['nombre']} — {d['division_nombre']}",
            **{k: v for k, v in d["meta"].items()},
        } for d in divisiones],
    }


# ─── 2. Agrupación ────────────────────────────────────────────────────────────

class AgruparRequest(BaseModel):
    respetar_asignaciones: bool = True   # no tocar atletas que ya tienen división
    tolerancia_kg: float = 1.0


@router.post("/{torneo_id}/agrupar")
async def agrupar(torneo_id: str, payload: AgruparRequest = AgruparRequest(),
                  session: AsyncSession = Depends(get_session),
                  current_user: dict = Depends(get_current_user)):
    await verificar_gestor_torneo(session, torneo_id, current_user)
    await _ensure_schema(session)
    t, divisiones, atletas = await _cargar_contexto(session, torneo_id)
    if not divisiones:
        raise HTTPException(status_code=400, detail="El torneo no tiene categorías con divisiones.")

    asignados, sin_categoria = {}, []
    for a in atletas:
        if (a["estado"] or "").lower() == "descalificado":
            sin_categoria.append({"id": str(a["id"]), "nombre": a["nombre"], "razon": "descalificado"})
            continue
        if payload.respetar_asignaciones and a["division_id"]:
            asignados.setdefault(str(a["division_id"]), []).append(a["nombre"])
            continue
        edad = _edad(a["fecha_nacimiento"], t["fecha_inicio"])
        candidatas, cercanas = [], []
        for d in divisiones:
            ok, motivo = evaluar_atleta(a, d["meta"], edad, payload.tolerancia_kg)
            if ok:
                # más restricciones definidas = división más específica
                especificidad = sum(v is not None for v in d["meta"].values())
                candidatas.append((especificidad, d))
            else:
                # evaluar_atleta corta en el primer criterio que falla (modalidad, género, edad, peso):
                # cuanto más tarde falla, más cerca estuvo el atleta de esa división
                cercanas.append((ORDEN_MOTIVOS.get(motivo, 0), motivo, d))
        if not candidatas:
            if cercanas:
                cercanas.sort(key=lambda x: -x[0])
                _, motivo, dc = cercanas[0]
                razon = f"{motivo} ({dc['nombre']} — {dc['division_nombre']})"
            else:
                razon = "ninguna división compatible"
            sin_categoria.append({"id": str(a["id"]), "nombre": a["nombre"], "razon": razon})
            continue
        candidatas.sort(key=lambda x: -x[0])
        d = candidatas[0][1]
        await session.execute(text("""
            UPDATE torneos.tournament_players
            SET division_id = CAST(:did AS UUID), categoria_id = CAST(:cid AS UUID)
            WHERE id = CAST(:jid AS UUID)
        """), {"did": str(d["division_id"]), "cid": str(d["categoria_id"]), "jid": str(a["id"])})
        asignados.setdefault(str(d["division_id"]), []).append(a["nombre"])
    await session.commit()

    nombres = {str(d["division_id"]): f"{d['nombre']} — {d['division_nombre']}" for d in divisiones}
    resumen = [{"division_id": k, "categoria": nombres.get(k, k), "atletas": len(v)} for k, v in asignados.items()]
    return {
        "mensaje": f"{sum(r['atletas'] for r in resumen)} atletas agrupados en {len(resumen)} divisiones.",
        "resumen": sorted(resumen, key=lambda r: r["categoria"]),
        "sin_categoria": sin_categoria,
    }


# ─── 3. Sorteo de llaves ──────────────────────────────────────────────────────

class SorteoRequest(BaseModel):
    tatamis: int = 3
    aleatorio: bool = True
    reemplazar: bool = False       # regenerar llaves de divisiones sin combates finalizados
    division_id: Optional[str] = None


def orden_siembra(n: int) -> list[int]:
    """Posición de cada cabeza de serie en una llave de n (potencia de 2): 1 y 2 en mitades opuestas."""
    orden = [1]
    while len(orden) < n:
        m = len(orden) * 2 + 1
        orden = [x for s in orden for x in (s, m - s)]
    return orden


def nombre_ronda(partidos_en_ronda: int) -> str:
    return {1: "Final", 2: "Semifinal", 4: "Cuartos de Final", 8: "Octavos de Final"}.get(
        partidos_en_ronda, f"Ronda de {partidos_en_ronda * 2}")


def _intercalar_por_dojo(atletas: list[dict], aleatorio: bool) -> list[dict]:
    """Ordena para la siembra intercalando dojos: compañeros quedan en mitades distintas."""
    grupos: dict[str, list] = {}
    for a in atletas:
        grupos.setdefault(str(a["torneo_equipo_id"]), []).append(a)
    listas = list(grupos.values())
    if aleatorio:
        for l in listas:
            random.shuffle(l)
        random.shuffle(listas)
    listas.sort(key=len, reverse=True)
    orden = []
    while any(listas):
        for l in listas:
            if l:
                orden.append(l.pop(0))
    return orden


def _stats_iniciales(area: int, bracket: dict, kata: bool) -> dict:
    base = {"puntos": 0, "yuko": 0, "waza_ari": 0, "ippon": 0, "senshu": False,
            "penalizaciones": 0, "jogai": 0, "video_review": "ACTIVE"}
    return {
        "tipo_reglamento": "WKF", "modalidad": "kata" if kata else "kumite",
        "area": area, "bracket": bracket,
        "local": {"color": "AKA", **base}, "visitante": {"color": "AO", **base},
    }


@router.post("/{torneo_id}/sorteo")
async def sorteo(torneo_id: str, payload: SorteoRequest = SorteoRequest(),
                 session: AsyncSession = Depends(get_session),
                 current_user: dict = Depends(get_current_user)):
    await verificar_gestor_torneo(session, torneo_id, current_user)
    await _ensure_schema(session)
    t, divisiones, atletas = await _cargar_contexto(session, torneo_id)
    tatamis = max(1, min(int(payload.tatamis or 1), 12))

    por_div: dict[str, list] = {}
    for a in atletas:
        if a["division_id"] and (a["estado"] or "").lower() != "descalificado":
            por_div.setdefault(str(a["division_id"]), []).append(a)

    objetivo = [d for d in divisiones if not payload.division_id or str(d["division_id"]) == payload.division_id]
    avisos, creadas = [], []

    # Divisiones con llave existente
    existentes = {str(r["division_id"]): r for r in (await session.execute(text("""
        SELECT division_id, COUNT(*) AS total,
               COUNT(*) FILTER (WHERE estado = 'finalizado') AS finalizados,
               MIN((estadisticas->>'area')::int) AS area
        FROM torneos.partidos
        WHERE torneo_id = CAST(:tid AS UUID) AND estadisticas->'bracket' IS NOT NULL
        GROUP BY division_id
    """), {"tid": torneo_id})).mappings().all()}

    # Carga actual por tatami (para repartir divisiones)
    carga = {i: 0 for i in range(1, tatamis + 1)}
    for r in existentes.values():
        if r["area"] in carga:
            carga[r["area"]] += r["total"]

    plan = []
    for d in objetivo:
        did = str(d["division_id"])
        nombre = f"{d['nombre']} — {d['division_nombre']}"
        lista = por_div.get(did, [])
        if did in existentes:
            ex = existentes[did]
            if not payload.reemplazar:
                avisos.append(f"{nombre}: ya tiene llave (usar 'reemplazar' para regenerarla).")
                continue
            if ex["finalizados"]:
                avisos.append(f"{nombre}: no se regenera porque ya tiene combates finalizados.")
                continue
            await session.execute(text("""
                DELETE FROM torneos.partidos
                WHERE torneo_id = CAST(:tid AS UUID) AND division_id = CAST(:did AS UUID)
                  AND estadisticas->'bracket' IS NOT NULL
            """), {"tid": torneo_id, "did": did})
            carga[ex["area"]] = max(0, carga.get(ex["area"], 0) - ex["total"])
        if len(lista) < 2:
            avisos.append(f"{nombre}: {len(lista)} atleta(s), no se genera llave.")
            continue
        plan.append((d, lista))

    # Divisiones más grandes primero, cada una al tatami con menos combates
    plan.sort(key=lambda x: -len(x[1]))
    seed_global = random.randint(1, 10**6)
    for d, lista in plan:
        did = str(d["division_id"])
        kata = d["meta"]["modalidad"] == "formas"
        n = len(lista)
        size = 2 ** math.ceil(math.log2(n))
        rondas = int(math.log2(size))
        area = min(carga, key=lambda k: (carga[k], k))

        orden = _intercalar_por_dojo(lista, payload.aleatorio)
        posiciones = orden_siembra(size)          # posiciones[i] = cabeza de serie en el hueco i
        huecos = [orden[s - 1] if s <= n else None for s in posiciones]

        # Crear todos los combates de la llave (ronda 1 .. final). Los que aún no tienen
        # ambos atletas quedan "programado" sin rival: las pantallas los muestran como "Esperando rivales"
        ids = {}
        for r in range(1, rondas + 1):
            en_ronda = size // (2 ** r)
            for pos in range(en_ronda):
                mid = str(uuid.uuid4())
                ids[(r, pos)] = mid
                bracket = {"division_id": did, "ronda": r, "pos": pos, "rondas": rondas,
                           "size": size, "seed": seed_global}
                await session.execute(text("""
                    INSERT INTO torneos.partidos
                        (id, torneo_id, division_id, fase, fase_nombre, ronda, numero_ronda, jornada,
                         estado, goles_local, goles_visitante, estadisticas)
                    VALUES (CAST(:id AS UUID), CAST(:tid AS UUID), CAST(:did AS UUID), 'eliminatoria',
                            :rn, :rn, :r, :jor, 'programado', 0, 0, :st)
                """), {"id": mid, "tid": torneo_id, "did": did, "rn": nombre_ronda(en_ronda),
                       "r": r, "jor": pos + 1, "st": json.dumps(_stats_iniciales(area, bracket, kata))})

        # Ubicar atletas en ronda 1; los byes pasan directo a ronda 2
        async def colocar(r, pos, lado, atleta):
            await session.execute(text(f"""
                UPDATE torneos.partidos
                SET jugador_{lado}_id = CAST(:jid AS UUID), equipo_{lado}_id = CAST(:eid AS UUID)
                WHERE id = CAST(:mid AS UUID)
            """), {"jid": str(atleta["id"]), "eid": str(atleta["torneo_equipo_id"]), "mid": ids[(r, pos)]})

        byes = []
        for pos in range(size // 2):
            a1, a2 = huecos[2 * pos], huecos[2 * pos + 1]
            if a1 and a2:
                await colocar(1, pos, "local", a1)
                await colocar(1, pos, "visitante", a2)
            else:
                unico = a1 or a2
                if unico and rondas > 1:
                    await colocar(2, pos // 2, "local" if pos % 2 == 0 else "visitante", unico)
                    byes.append(unico["nombre"])
                # el combate de ronda 1 con bye no se disputa
                await session.execute(text("DELETE FROM torneos.partidos WHERE id = CAST(:mid AS UUID)"),
                                      {"mid": ids[(1, pos)]})

        disputados = sum(1 for pos in range(size // 2) if huecos[2 * pos] and huecos[2 * pos + 1]) \
            + (size // 2 - 1 if rondas > 1 else 0)
        carga[area] += disputados
        creadas.append({"division": f"{d['nombre']} — {d['division_nombre']}", "atletas": n,
                        "combates": disputados, "tatami": area, "byes": byes})

    await session.commit()
    return {
        "mensaje": f"Sorteo generado: {len(creadas)} llave(s), {sum(c['combates'] for c in creadas)} combates.",
        "llaves": creadas,
        "avisos": avisos,
    }


# ─── 4. Avance de llave ───────────────────────────────────────────────────────

def _lado_ganador(p: dict) -> Optional[str]:
    st = p.get("estadisticas") or {}
    if isinstance(st, str):
        try:
            st = json.loads(st)
        except Exception:
            st = {}
    if st.get("ganador_lado") in ("local", "visitante"):
        return st["ganador_lado"]
    gl, gv = p.get("goles_local") or 0, p.get("goles_visitante") or 0
    if gl != gv:
        return "local" if gl > gv else "visitante"
    loc, vis = st.get("local") or {}, st.get("visitante") or {}
    if loc.get("senshu") != vis.get("senshu"):
        return "local" if loc.get("senshu") else "visitante"
    for campo in ("ippon", "waza_ari"):
        if (loc.get(campo) or 0) != (vis.get(campo) or 0):
            return "local" if (loc.get(campo) or 0) > (vis.get(campo) or 0) else "visitante"
    return None  # empate sin Hantei: no se avanza


async def avanzar_llave_karate(session: AsyncSession, partido_id: str) -> Optional[dict]:
    p = (await session.execute(text("""
        SELECT id, torneo_id, division_id, estado, estadisticas, goles_local, goles_visitante,
               jugador_local_id, jugador_visitante_id, equipo_local_id, equipo_visitante_id
        FROM torneos.partidos WHERE id = CAST(:pid AS UUID)
    """), {"pid": str(partido_id)})).mappings().first()
    if not p or p["estado"] != "finalizado":
        return None
    p = dict(p)
    st = p["estadisticas"] if isinstance(p["estadisticas"], dict) else json.loads(p["estadisticas"] or "{}")
    br = st.get("bracket")
    lado = _lado_ganador(p)
    if not lado:
        return None
    jug = p[f"jugador_{lado}_id"]
    eq = p[f"equipo_{lado}_id"]
    await session.execute(text("""
        UPDATE torneos.partidos
        SET ganador_jugador_id = CAST(:jid AS UUID), ganador_id = CAST(:eid AS UUID)
        WHERE id = CAST(:pid AS UUID)
    """), {"jid": str(jug) if jug else None, "eid": str(eq) if eq else None, "pid": str(partido_id)})

    resultado = {"ganador_lado": lado}
    # Caso A: Combate de Repechaje WKF -> avanzar al siguiente escalón de su rama
    if br and br.get("tipo") == "repechaje" and jug:
        paso_actual = int(br.get("paso", 0))
        total_pasos = int(br.get("total_pasos", 0))
        rama = br.get("rama")
        if paso_actual + 1 < total_pasos and rama:
            sig_rep = (await session.execute(text("""
                SELECT id FROM torneos.partidos
                WHERE torneo_id = CAST(:tid AS UUID) AND division_id = CAST(:did AS UUID)
                  AND estadisticas->'bracket'->>'tipo' = 'repechaje'
                  AND estadisticas->'bracket'->>'rama' = :rama
                  AND (estadisticas->'bracket'->>'paso')::int = :paso
            """), {
                "tid": str(p["torneo_id"]),
                "did": str(p["division_id"]),
                "rama": rama,
                "paso": paso_actual + 1,
            })).scalar()
            if sig_rep:
                await session.execute(text("""
                    UPDATE torneos.partidos
                    SET jugador_local_id = CAST(:jid AS UUID), equipo_local_id = CAST(:eid AS UUID)
                    WHERE id = CAST(:sid AS UUID) AND estado <> 'finalizado'
                """), {"jid": str(jug), "eid": str(eq) if eq else None, "sid": str(sig_rep)})
                resultado["siguiente_partido"] = str(sig_rep)
        await session.commit()
        return resultado

    # Caso B: Combate de llave principal -> avanzar a siguiente ronda
    if br and br.get("ronda", 0) < br.get("rondas", 0) and jug:
        sig_r, sig_pos = br["ronda"] + 1, br["pos"] // 2
        destino = "local" if br["pos"] % 2 == 0 else "visitante"
        sig = (await session.execute(text("""
            SELECT id FROM torneos.partidos
            WHERE torneo_id = CAST(:tid AS UUID) AND division_id = CAST(:did AS UUID)
              AND COALESCE(estadisticas->'bracket'->>'tipo', 'principal') = 'principal'
              AND (estadisticas->'bracket'->>'ronda')::int = :r
              AND (estadisticas->'bracket'->>'pos')::int = :pos
        """), {"tid": str(p["torneo_id"]), "did": str(p["division_id"]), "r": sig_r, "pos": sig_pos})).scalar()
        if sig:
            await session.execute(text(f"""
                UPDATE torneos.partidos
                SET jugador_{destino}_id = CAST(:jid AS UUID), equipo_{destino}_id = CAST(:eid AS UUID)
                WHERE id = CAST(:sid AS UUID) AND estado <> 'finalizado'
            """), {"jid": str(jug), "eid": str(eq) if eq else None, "sid": str(sig)})
            resultado["siguiente_partido"] = str(sig)

        # Si acaba de finalizar una Semifinal (ronda == rondas - 1), generar Repechaje WKF SOLO si el torneo tiene usa_repechaje = TRUE
        if br.get("ronda") == br.get("rondas", 0) - 1 and p.get("division_id"):
            await _ensure_schema(session)
            usa_rep = (await session.execute(text("""
                SELECT COALESCE(usa_repechaje, FALSE)
                    OR LOWER(COALESCE(configuracion->>'usa_repechaje', 'false')) = 'true'
                FROM torneos.torneos
                WHERE id = CAST(:tid AS UUID)
            """), {"tid": str(p["torneo_id"])})).scalar()
            if usa_rep:
                rama = "A" if br.get("pos", 0) == 0 else "B"
                rep_creados = await _generar_repechaje_rama(
                    session, str(p["torneo_id"]), str(p["division_id"]), str(jug), rama,
                    int(st.get("area") or 1), st.get("modalidad") == "kata"
                )
                if rep_creados:
                    resultado["repechaje_generado"] = rep_creados

    # Si se cerró la Final de una división (ronda == rondas) y el torneo es ranqueable, recalcular ranking automáticamente
    if br and br.get("tipo", "principal") == "principal" and br.get("ronda") and br.get("ronda") == br.get("rondas"):
        try:
            es_ranq = (await session.execute(
                text("SELECT COALESCE(es_ranqueable, FALSE) FROM torneos.torneos WHERE id = CAST(:tid AS UUID)"),
                {"tid": str(p["torneo_id"])},
            )).scalar()
            if es_ranq:
                from routers.ranking_nacional import calcular_ranking_torneo_interno
                await session.commit()
                await calcular_ranking_torneo_interno(session, str(p["torneo_id"]))
                resultado["ranking_actualizado"] = True
                return resultado
        except Exception as e:
            print(f"[AVISO auto-ranking en Final]: {e}")

    await session.commit()
    return resultado


async def _generar_repechaje_rama(
    session: AsyncSession,
    torneo_id: str,
    division_id: str,
    finalista_jugador_id: str,
    rama: str,
    area: int,
    kata: bool,
) -> list[str]:
    """
    Regla oficial WKF de Repechaje (doble 3.º puesto):
    Toma todos los competidores derrotados por el finalista en orden ascendente de ronda
    (ej. Octavos -> Cuartos -> Semifinal) y genera los combates escalonados de su rama
    hasta el combate oficial por el 3er Puesto (Bronce A o Bronce B).
    """
    # Evitar duplicar si esta rama ya tiene combates de repechaje creados
    ya_existe = (await session.execute(text("""
        SELECT COUNT(*) FROM torneos.partidos
        WHERE torneo_id = CAST(:tid AS UUID) AND division_id = CAST(:did AS UUID)
          AND estadisticas->'bracket'->>'tipo' = 'repechaje'
          AND estadisticas->'bracket'->>'rama' = :rama
    """), {"tid": torneo_id, "did": division_id, "rama": rama})).scalar()
    if ya_existe and ya_existe > 0:
        return []

    # Buscar todos los combates ganados por este finalista en la llave principal de esta división
    combates = [dict(r) for r in (await session.execute(text("""
        SELECT id, jugador_local_id, jugador_visitante_id, equipo_local_id, equipo_visitante_id,
               ganador_jugador_id, estadisticas, numero_ronda
        FROM torneos.partidos
        WHERE torneo_id = CAST(:tid AS UUID) AND division_id = CAST(:did AS UUID)
          AND estado = 'finalizado'
          AND COALESCE(estadisticas->'bracket'->>'tipo', 'principal') = 'principal'
          AND (jugador_local_id = CAST(:fid AS UUID) OR jugador_visitante_id = CAST(:fid AS UUID))
        ORDER BY COALESCE((estadisticas->'bracket'->>'ronda')::int, numero_ronda, 1) ASC
    """), {"tid": torneo_id, "did": division_id, "fid": finalista_jugador_id})).mappings().all()]

    derrotados = []
    for c in combates:
        st_c = c["estadisticas"] if isinstance(c["estadisticas"], dict) else json.loads(c["estadisticas"] or "{}")
        br_c = st_c.get("bracket") or {}
        # No incluir la Final misma
        if br_c.get("rondas") and br_c.get("ronda") == br_c.get("rondas"):
            continue
        if str(c["jugador_local_id"]) == finalista_jugador_id and c["jugador_visitante_id"]:
            derrotados.append((str(c["jugador_visitante_id"]), str(c["equipo_visitante_id"]) if c["equipo_visitante_id"] else None))
        elif str(c["jugador_visitante_id"]) == finalista_jugador_id and c["jugador_local_id"]:
            derrotados.append((str(c["jugador_local_id"]), str(c["equipo_local_id"]) if c["equipo_local_id"] else None))

    # Se necesitan al menos 2 derrotados para disputar repechaje (si solo hubo 1, es Bronce directo)
    if len(derrotados) < 2:
        return []

    # Escalera WKF:
    # Paso 0: derrotados[0] vs derrotados[1]
    # Paso k (k >= 1): ganador(paso k-1) [en local] vs derrotados[k+1] [en visitante]
    total_pasos = len(derrotados) - 1
    creados = []
    for paso in range(total_pasos):
        mid = str(uuid.uuid4())
        es_bronce = (paso == total_pasos - 1)
        fase_nom = f"3er Puesto (Bronce {rama})" if es_bronce else f"Repechaje {rama} — Ronda {paso + 1}"
        br_rep = {
            "division_id": division_id,
            "tipo": "repechaje",
            "rama": rama,
            "paso": paso,
            "total_pasos": total_pasos,
            "es_bronce": es_bronce,
        }
        loc_j, loc_e = (derrotados[0] if paso == 0 else (None, None))
        vis_j, vis_e = derrotados[paso + 1]
        await session.execute(text("""
            INSERT INTO torneos.partidos
                (id, torneo_id, division_id, fase, fase_nombre, ronda, numero_ronda, jornada,
                 estado, goles_local, goles_visitante,
                 jugador_local_id, equipo_local_id, jugador_visitante_id, equipo_visitante_id,
                 estadisticas)
            VALUES (
                CAST(:id AS UUID), CAST(:tid AS UUID), CAST(:did AS UUID), 'repechaje',
                :fn, :fn, :nr, :jor, 'programado', 0, 0,
                CAST(:lj AS UUID), CAST(:le AS UUID), CAST(:vj AS UUID), CAST(:ve AS UUID),
                :st
            )
        """), {
            "id": mid, "tid": torneo_id, "did": division_id,
            "fn": fase_nom, "nr": 100 + paso, "jor": 1 if rama == "A" else 2,
            "lj": loc_j, "le": loc_e, "vj": vis_j, "ve": vis_e,
            "st": json.dumps(_stats_iniciales(area, br_rep, kata)),
        })
        creados.append(mid)
    return creados


class RepechajeRequest(BaseModel):
    division_id: Optional[str] = None


class RepechajeConfigRequest(BaseModel):
    usa_repechaje: bool = False


@router.get("/{torneo_id}/repechaje-config")
async def obtener_config_repechaje(torneo_id: str, session: AsyncSession = Depends(get_session)):
    await _ensure_schema(session)
    usa_rep = (await session.execute(text("""
        SELECT COALESCE(usa_repechaje, FALSE)
            OR LOWER(COALESCE(configuracion->>'usa_repechaje', 'false')) = 'true'
        FROM torneos.torneos
        WHERE id = CAST(:tid AS UUID)
    """), {"tid": torneo_id})).scalar()
    return {"torneo_id": torneo_id, "usa_repechaje": bool(usa_rep)}


@router.put("/{torneo_id}/repechaje-config")
async def actualizar_config_repechaje(
    torneo_id: str,
    payload: RepechajeConfigRequest,
    session: AsyncSession = Depends(get_session),
    current_user: dict = Depends(get_current_user),
):
    await verificar_gestor_torneo(session, torneo_id, current_user)
    await _ensure_schema(session)
    await session.execute(text("""
        UPDATE torneos.torneos
        SET usa_repechaje = :ur
        WHERE id = CAST(:tid AS UUID)
    """), {"ur": payload.usa_repechaje, "tid": torneo_id})
    await session.commit()
    return {"ok": True, "usa_repechaje": payload.usa_repechaje}


@router.post("/{torneo_id}/repechaje")
async def generar_repechajes_torneo(
    torneo_id: str,
    payload: RepechajeRequest = RepechajeRequest(),
    session: AsyncSession = Depends(get_session),
    current_user: dict = Depends(get_current_user),
):
    """Genera manualmente las llaves de Repechaje WKF (doble 3.º puesto) para semifinales ya finalizadas."""
    await verificar_gestor_torneo(session, torneo_id, current_user)
    filtro_div = "AND division_id = CAST(:did AS UUID)" if payload.division_id else ""
    params = {"tid": torneo_id}
    if payload.division_id:
        params["did"] = payload.division_id

    semis = [dict(r) for r in (await session.execute(text(f"""
        SELECT id, division_id, ganador_jugador_id, estadisticas, goles_local, goles_visitante,
               jugador_local_id, jugador_visitante_id, equipo_local_id, equipo_visitante_id
        FROM torneos.partidos
        WHERE torneo_id = CAST(:tid AS UUID) {filtro_div}
          AND estado = 'finalizado'
          AND COALESCE(estadisticas->'bracket'->>'tipo', 'principal') = 'principal'
          AND (estadisticas->'bracket'->>'ronda')::int = (estadisticas->'bracket'->>'rondas')::int - 1
    """), params)).mappings().all()]

    total_creados = 0
    for s in semis:
        st_s = s["estadisticas"] if isinstance(s["estadisticas"], dict) else json.loads(s["estadisticas"] or "{}")
        br_s = st_s.get("bracket") or {}
        lado = _lado_ganador(s)
        if not lado or not s.get("division_id"):
            continue
        fid = s.get(f"jugador_{lado}_id") or s.get("ganador_jugador_id")
        if not fid:
            continue
        rama = "A" if br_s.get("pos", 0) == 0 else "B"
        creados = await _generar_repechaje_rama(
            session, torneo_id, str(s["division_id"]), str(fid), rama,
            int(st_s.get("area") or 1), st_s.get("modalidad") == "kata"
        )
        total_creados += len(creados)
    await session.commit()
    return {
        "ok": True,
        "combates_repechaje_creados": total_creados,
        "mensaje": f"Se generaron {total_creados} combate(s) de Repechaje oficial WKF (doble bronce)." if total_creados
                   else "No hay nuevas ramas de repechaje pendientes (o los finalistas solo disputaron semifinal).",
    }


# ─── 5. Pesaje oficial ────────────────────────────────────────────────────────

class PesajeRequest(BaseModel):
    jugador_id: str
    peso: float
    tolerancia_kg: float = 1.0
    limite_kg: Optional[float] = None   # si no se envía, se usa el de la división del atleta


@router.post("/{torneo_id}/pesaje")
async def pesaje(torneo_id: str, payload: PesajeRequest,
                 session: AsyncSession = Depends(get_session),
                 current_user: dict = Depends(get_current_user)):
    await verificar_gestor_torneo(session, torneo_id, current_user)
    await _ensure_schema(session)
    t, divisiones, atletas = await _cargar_contexto(session, torneo_id)
    a = next((x for x in atletas if str(x["id"]) == payload.jugador_id), None)
    if not a:
        raise HTTPException(status_code=404, detail="Atleta no encontrado en este torneo")

    d = next((x for x in divisiones if a["division_id"] and str(x["division_id"]) == str(a["division_id"])), None)
    limite = payload.limite_kg if payload.limite_kg is not None else (d["meta"]["peso_max"] if d else None)
    if limite is None:
        raise HTTPException(status_code=400, detail="El atleta no tiene división con límite de peso. Agrupá primero o indicá el límite.")

    limite_efectivo = round(limite + payload.tolerancia_kg, 2)
    apto = payload.peso <= limite_efectivo
    await session.execute(text("""
        UPDATE torneos.tournament_players
        SET peso_verificado = :peso, estado = :estado
        WHERE id = CAST(:jid AS UUID)
    """), {"peso": payload.peso, "estado": "habilitado" if apto else "descalificado", "jid": payload.jugador_id})

    wo = []
    if not apto:
        # Walkover en los combates pendientes donde el rival ya está definido
        filas = (await session.execute(text("""
            SELECT id, jugador_local_id, jugador_visitante_id, estadisticas
            FROM torneos.partidos
            WHERE torneo_id = CAST(:tid AS UUID) AND estado <> 'finalizado'
              AND (jugador_local_id = CAST(:jid AS UUID) OR jugador_visitante_id = CAST(:jid AS UUID))
              AND jugador_local_id IS NOT NULL AND jugador_visitante_id IS NOT NULL
        """), {"tid": torneo_id, "jid": payload.jugador_id})).mappings().all()
        for f in filas:
            ganador = "visitante" if str(f["jugador_local_id"]) == payload.jugador_id else "local"
            st = f["estadisticas"] if isinstance(f["estadisticas"], dict) else json.loads(f["estadisticas"] or "{}")
            st["ganador_lado"] = ganador
            st["metodo_victoria"] = f"Walkover: rival excedió el peso ({payload.peso} kg > {limite_efectivo} kg)"
            await session.execute(text("""
                UPDATE torneos.partidos SET estado = 'finalizado', es_wo = TRUE, estadisticas = :st
                WHERE id = CAST(:pid AS UUID)
            """), {"st": json.dumps(st), "pid": str(f["id"])})
            await session.commit()
            await avanzar_llave_karate(session, str(f["id"]))
            wo.append(str(f["id"]))
    await session.commit()

    return {
        "apto": apto,
        "atleta": a["nombre"],
        "division": f"{d['nombre']} — {d['division_nombre']}" if d else None,
        "limite_kg": limite,
        "limite_efectivo": limite_efectivo,
        "diferencia": round(payload.peso - limite_efectivo, 2),
        "walkovers_aplicados": wo,
        "mensaje": "Apto para competir" if apto else "Peso excedido: atleta descalificado"
                   + (f" y walkover en {len(wo)} combate(s)" if wo else ""),
    }


# ─── 6. Ranking Federativo Anual Multi-Torneo (WKF) ───────────────────────────

@router.get("/ranking-federativo")
async def ranking_federativo_anual(
    temporada: Optional[int] = None,
    organizador_id: Optional[str] = None,
    categoria: Optional[str] = None,
    torneo_id: Optional[str] = None,
    session: AsyncSession = Depends(get_session),
):
    """
    Calcula el Ranking Federativo Anual acumulado multi-torneo (1.º=100 pts, 2.º=70 pts, 3.º=50 pts + 10 pts/victoria)
    por atleta, categoría y dojo/escuela para clasificación a Selección Nacional.
    """
    filtros = ["p.estado = 'finalizado'"]
    params: dict = {}

    if temporada and temporada > 0:
        filtros.append("EXTRACT(YEAR FROM COALESCE(t.fecha_inicio, t.created_at)) = :temp")
        params["temp"] = temporada

    if organizador_id:
        filtros.append("t.organizador_id = CAST(:oid AS UUID)")
        params["oid"] = organizador_id
    elif torneo_id:
        # Si pasan torneo_id, resolver su organizador para agrupar toda la temporada de la misma federación
        org_row = (await session.execute(
            text("SELECT organizador_id FROM torneos.torneos WHERE id = CAST(:tid AS UUID)"),
            {"tid": torneo_id},
        )).first()
        if org_row and org_row[0]:
            filtros.append("t.organizador_id = CAST(:oid AS UUID)")
            params["oid"] = str(org_row[0])

    filtros.append("""(
        LOWER(COALESCE(t.deporte, '')) LIKE '%karate%'
        OR LOWER(COALESCE(t.deporte, '')) LIKE '%marcial%'
        OR LOWER(COALESCE(t.deporte, '')) LIKE '%wkf%'
        OR LOWER(COALESCE(t.deporte, '')) LIKE '%asam%'
        OR p.estadisticas->>'tipo_reglamento' IN ('WKF', 'ASAM')
    )""")

    where_sql = " AND ".join(filtros)

    rows = [dict(r) for r in (await session.execute(text(f"""
        SELECT
            p.id, p.torneo_id, t.nombre AS torneo_nombre,
            EXTRACT(YEAR FROM COALESCE(t.fecha_inicio, t.created_at))::int AS anio,
            p.division_id,
            COALESCE(c.nombre, '') AS cat_nombre,
            COALESCE(d.nombre, '') AS div_nombre,
            COALESCE(p.fase_nombre, p.fase, '') AS fase_txt,
            p.goles_local, p.goles_visitante, p.estadisticas,
            p.jugador_local_id, p.jugador_visitante_id,
            p.equipo_local_id, p.equipo_visitante_id,
            p.ganador_jugador_id, p.ganador_id,
            COALESCE(jl.nombre, el.nombre, 'Atleta AKA') AS local_nombre,
            COALESCE(jv.nombre, ev.nombre, 'Atleta AO') AS visitante_nombre,
            COALESCE(jl.dni, '') AS local_dni,
            COALESCE(jv.dni, '') AS visitante_dni,
            COALESCE(el.nombre, 'Independiente') AS local_dojo,
            COALESCE(ev.nombre, 'Independiente') AS visitante_dojo
        FROM torneos.partidos p
        JOIN torneos.torneos t ON t.id = p.torneo_id
        LEFT JOIN torneos.divisiones d ON d.id = p.division_id
        LEFT JOIN torneos.categorias c ON c.id = d.categoria_id
        LEFT JOIN torneos.tournament_players jl ON jl.id = p.jugador_local_id
        LEFT JOIN torneos.tournament_players jv ON jv.id = p.jugador_visitante_id
        LEFT JOIN torneos.equipos el ON el.id = p.equipo_local_id
        LEFT JOIN torneos.equipos ev ON ev.id = p.equipo_visitante_id
        WHERE {where_sql}
    """), params)).mappings().all()]

    # Detectar divisiones con combate explícito de Bronce/Repechaje
    divs_con_bronce = set()
    torneos_map = {}
    categorias_set = set()
    for r in rows:
        torneos_map[str(r["torneo_id"])] = {"id": str(r["torneo_id"]), "nombre": r["torneo_nombre"], "anio": r["anio"]}
        cat_label = " — ".join([x for x in (r["cat_nombre"], r["div_nombre"]) if x]) or "General"
        r["_cat_label"] = cat_label
        categorias_set.add(cat_label)
        fl = (r["fase_txt"] or "").lower()
        if ("bronce" in fl or "tercer" in fl or "3er" in fl) and r["division_id"]:
            divs_con_bronce.add((str(r["torneo_id"]), str(r["division_id"])))

    atletas_map: dict[str, dict] = {}
    dojos_map: dict[str, dict] = {}

    def get_atleta(nombre: str, dni: str, dojo: str, cat: str):
        key = (dni.strip() if dni and dni.strip() else nombre.strip().lower())
        if key not in atletas_map:
            atletas_map[key] = {
                "clave": key,
                "nombre": nombre.strip(),
                "dni": dni.strip() if dni else "",
                "dojo": dojo.strip(),
                "categorias": set(),
                "torneos": set(),
                "oro": 0,
                "plata": 0,
                "bronce": 0,
                "victorias": 0,
                "puntos": 0,
            }
        at = atletas_map[key]
        if cat:
            at["categorias"].add(cat)
        return at

    def get_dojo(dojo: str):
        key = (dojo or "Independiente").strip()
        if key not in dojos_map:
            dojos_map[key] = {
                "dojo": key,
                "oro": 0,
                "plata": 0,
                "bronce": 0,
                "victorias": 0,
                "puntos": 0,
                "atletas": set(),
                "torneos": set(),
            }
        return dojos_map[key]

    for r in rows:
        cat_label = r["_cat_label"]
        if categoria and categoria != "ALL" and categoria.lower() not in cat_label.lower():
            continue

        lado = _lado_ganador(r)
        if not lado:
            continue

        tid_s = str(r["torneo_id"])
        gan_nom = r["local_nombre"] if lado == "local" else r["visitante_nombre"]
        gan_dni = r["local_dni"] if lado == "local" else r["visitante_dni"]
        gan_dojo = r["local_dojo"] if lado == "local" else r["visitante_dojo"]
        per_nom = r["visitante_nombre"] if lado == "local" else r["local_nombre"]
        per_dni = r["visitante_dni"] if lado == "local" else r["local_dni"]
        per_dojo = r["visitante_dojo"] if lado == "local" else r["local_dojo"]

        at_g = get_atleta(gan_nom, gan_dni, gan_dojo, cat_label)
        at_p = get_atleta(per_nom, per_dni, per_dojo, cat_label)
        at_g["torneos"].add(tid_s)
        at_p["torneos"].add(tid_s)
        at_g["victorias"] += 1
        at_g["puntos"] += 10

        dj_g = get_dojo(gan_dojo)
        dj_p = get_dojo(per_dojo)
        dj_g["atletas"].add(at_g["nombre"])
        dj_p["atletas"].add(at_p["nombre"])
        dj_g["torneos"].add(tid_s)
        dj_p["torneos"].add(tid_s)
        dj_g["victorias"] += 1
        dj_g["puntos"] += 10

        fl = (r["fase_txt"] or "").lower()
        if "final" in fl and "semi" not in fl and "cuarto" not in fl and "octavo" not in fl:
            # 1.º = 100 pts, 2.º = 70 pts
            at_g["oro"] += 1
            at_g["puntos"] += 100
            at_p["plata"] += 1
            at_p["puntos"] += 70
            dj_g["oro"] += 1
            dj_g["puntos"] += 100
            dj_p["plata"] += 1
            dj_p["puntos"] += 70
        elif "bronce" in fl or "tercer" in fl or "3er" in fl:
            # 3.º oficial = 50 pts
            at_g["bronce"] += 1
            at_g["puntos"] += 50
            dj_g["bronce"] += 1
            dj_g["puntos"] += 50
        elif "semi" in fl:
            if not (r["division_id"] and (tid_s, str(r["division_id"])) in divs_con_bronce):
                at_p["bronce"] += 1
                at_p["puntos"] += 50
                dj_p["bronce"] += 1
                dj_p["puntos"] += 50

    ranking_atletas = sorted(
        [
            {
                "nombre": a["nombre"],
                "dni": a["dni"],
                "dojo": a["dojo"],
                "categorias": sorted(list(a["categorias"])),
                "torneos_disputados": len(a["torneos"]),
                "oro": a["oro"],
                "plata": a["plata"],
                "bronce": a["bronce"],
                "victorias": a["victorias"],
                "puntos": a["puntos"],
            }
            for a in atletas_map.values()
        ],
        key=lambda x: (-x["puntos"], -x["oro"], -x["plata"], -x["bronce"], -x["victorias"], x["nombre"]),
    )

    ranking_dojos = sorted(
        [
            {
                "dojo": d["dojo"],
                "atletas_activos": len(d["atletas"]),
                "torneos_disputados": len(d["torneos"]),
                "oro": d["oro"],
                "plata": d["plata"],
                "bronce": d["bronce"],
                "victorias": d["victorias"],
                "puntos": d["puntos"],
            }
            for d in dojos_map.values()
        ],
        key=lambda x: (-x["puntos"], -x["oro"], -x["plata"], -x["bronce"], x["dojo"]),
    )

    return {
        "temporada": temporada or "Histórico",
        "escala_puntos": {"oro": 100, "plata": 70, "bronce": 50, "victoria": 10},
        "torneos": list(torneos_map.values()),
        "categorias": sorted(list(categorias_set)),
        "ranking_atletas": ranking_atletas,
        "ranking_dojos": ranking_dojos,
    }


# ─── 7. Portal de Inscripción Masiva por Dojo (Padrón Histórico + Pago Consolidado) ─

@router.get("/{torneo_id}/inscripcion-dojo/padron")
async def obtener_padron_dojo(
    torneo_id: str,
    dojo_nombre: Optional[str] = None,
    session: AsyncSession = Depends(get_session),
):
    """
    Devuelve el contexto del torneo (divisiones, costo unitario, dojos existentes)
    y el padrón histórico de atletas del dojo (reutilizando DNI, fecha de nacimiento y género
    de torneos anteriores o de academias.alumnos para evitar re-tipiar en cada torneo).
    """
    await _ensure_schema(session)
    t_row = (await session.execute(text("""
        SELECT id, nombre, deporte, fecha_inicio, configuracion
        FROM torneos.torneos
        WHERE id = CAST(:tid AS UUID)
    """), {"tid": torneo_id})).mappings().first()
    if not t_row:
        raise HTTPException(status_code=404, detail="Torneo no encontrado")

    cfg = t_row["configuracion"] if isinstance(t_row["configuracion"], dict) else json.loads(t_row["configuracion"] or "{}")
    costo_unitario = int(cfg.get("costo_inscripcion_atleta") or cfg.get("costo_inscripcion") or 100000)

    divisiones = [dict(r) for r in (await session.execute(text("""
        SELECT d.id, c.id AS categoria_id, c.nombre AS categoria_nombre, d.nombre AS division_nombre, c.modalidad
        FROM torneos.divisiones d
        JOIN torneos.categorias c ON c.id = d.categoria_id
        WHERE c.torneo_id = CAST(:tid AS UUID)
        ORDER BY c.nombre, d.nombre
    """), {"tid": torneo_id})).mappings().all()]

    # Lista de dojos conocidos en el historial de MiCancha
    dojos_hist = [r[0] for r in (await session.execute(text("""
        SELECT DISTINCT TRIM(e.nombre) AS nombre
        FROM torneos.equipos e
        JOIN torneos.torneos t ON t.id = e.torneo_id
        WHERE TRIM(COALESCE(e.nombre, '')) <> ''
          AND (
            LOWER(COALESCE(t.deporte, '')) LIKE '%karate%'
            OR LOWER(COALESCE(t.deporte, '')) LIKE '%marcial%'
            OR LOWER(COALESCE(t.deporte, '')) LIKE '%wkf%'
            OR t.id = CAST(:tid AS UUID)
          )
        ORDER BY 1
    """), {"tid": torneo_id})).all()]

    padron = []
    if dojo_nombre and dojo_nombre.strip():
        dn = dojo_nombre.strip()
        # 1) Atletas históricos de este dojo en torneos anteriores
        hist_rows = [dict(r) for r in (await session.execute(text("""
            SELECT DISTINCT ON (LOWER(TRIM(j.nombre)))
                j.nombre, j.dni, j.fecha_nacimiento, j.genero, j.modalidad, j.peso_verificado
            FROM torneos.tournament_players j
            JOIN torneos.equipos e ON e.id = j.torneo_equipo_id
            WHERE LOWER(TRIM(e.nombre)) = LOWER(TRIM(:dn))
            ORDER BY LOWER(TRIM(j.nombre)), j.id DESC
        """), {"dn": dn})).mappings().all()]

        # 2) Marcar cuáles ya están inscritos en este torneo actual
        ya_inscritos = {
            r[0].strip().lower()
            for r in (await session.execute(text("""
                SELECT j.nombre
                FROM torneos.tournament_players j
                JOIN torneos.equipos e ON e.id = j.torneo_equipo_id
                WHERE e.torneo_id = CAST(:tid AS UUID)
                  AND LOWER(TRIM(e.nombre)) = LOWER(TRIM(:dn))
            """), {"tid": torneo_id, "dn": dn})).all()
            if r[0]
        }

        for r in hist_rows:
            padron.append({
                "nombre": r["nombre"],
                "dni": r["dni"] or "",
                "fecha_nacimiento": str(r["fecha_nacimiento"]) if r["fecha_nacimiento"] else "",
                "genero": r["genero"] or "M",
                "modalidad": r["modalidad"] or "combate",
                "peso_declarado": float(r["peso_verificado"]) if r["peso_verificado"] is not None else None,
                "ya_inscrito": r["nombre"].strip().lower() in ya_inscritos,
            })

    return {
        "torneo": {
            "id": str(t_row["id"]),
            "nombre": t_row["nombre"],
            "fecha_inicio": str(t_row["fecha_inicio"]) if t_row["fecha_inicio"] else None,
            "costo_unitario": costo_unitario,
        },
        "divisiones": [
            {
                "id": str(d["id"]),
                "categoria_id": str(d["categoria_id"]),
                "nombre": f"{d['categoria_nombre']} — {d['division_nombre']}",
                "modalidad": d["modalidad"] or "combate",
            }
            for d in divisiones
        ],
        "dojos_disponibles": dojos_hist,
        "padron": padron,
    }


class AtletaInscripcionDojo(BaseModel):
    nombre: str
    dni: Optional[str] = None
    fecha_nacimiento: Optional[str] = None
    genero: Optional[str] = "M"
    modalidad: Optional[str] = "combate"
    division_id: Optional[str] = None
    peso_declarado: Optional[float] = None


class InscripcionMasivaDojoRequest(BaseModel):
    dojo_nombre: str
    sensei_nombre: Optional[str] = None
    telefono: Optional[str] = None
    monto_unitario: int = 100000
    metodo_pago: str = "Transferencia"
    comprobante_ref: Optional[str] = None
    atletas: list[AtletaInscripcionDojo]


@router.post("/{torneo_id}/inscripcion-dojo/registrar")
async def registrar_inscripcion_masiva_dojo(
    torneo_id: str,
    payload: InscripcionMasivaDojoRequest,
    session: AsyncSession = Depends(get_session),
):
    """
    Inscribe en bloque a todos los atletas seleccionados de un Dojo en el torneo,
    creando/reutilizando el equipo del dojo y generando un resumen consolidado de pago.
    """
    await _ensure_schema(session)
    dojo = (payload.dojo_nombre or "").strip()
    if not dojo:
        raise HTTPException(status_code=400, detail="Ingresá el nombre del Dojo / Escuela.")
    if not payload.atletas:
        raise HTTPException(status_code=400, detail="Seleccioná al menos un atleta para inscribir.")

    # Buscar o crear el equipo/dojo en este torneo
    eq_row = (await session.execute(text("""
        SELECT id FROM torneos.equipos
        WHERE torneo_id = CAST(:tid AS UUID) AND LOWER(TRIM(nombre)) = LOWER(TRIM(:nom))
        LIMIT 1
    """), {"tid": torneo_id, "nom": dojo})).first()

    if eq_row:
        equipo_id = str(eq_row[0])
    else:
        equipo_id = str(uuid.uuid4())
        await session.execute(text("""
            INSERT INTO torneos.equipos (id, torneo_id, nombre, entrenador, telefono_contacto, inscripcion_confirmada)
            VALUES (CAST(:eid AS UUID), CAST(:tid AS UUID), :nom, :ent, :tel, FALSE)
        """), {
            "eid": equipo_id,
            "tid": torneo_id,
            "nom": dojo,
            "ent": (payload.sensei_nombre or "").strip() or None,
            "tel": (payload.telefono or "").strip() or None,
        })

    # Mapa division_id -> categoria_id
    div_cat_map = {
        str(r[0]): str(r[1])
        for r in (await session.execute(text("""
            SELECT d.id, d.categoria_id
            FROM torneos.divisiones d
            JOIN torneos.categorias c ON c.id = d.categoria_id
            WHERE c.torneo_id = CAST(:tid AS UUID)
        """), {"tid": torneo_id})).all()
    }

    existentes = {
        r[0].strip().lower()
        for r in (await session.execute(text("""
            SELECT nombre FROM torneos.tournament_players
            WHERE torneo_equipo_id = CAST(:eid AS UUID)
        """), {"eid": equipo_id})).all()
        if r[0]
    }

    insertados = []
    omitidos = []
    for at in payload.atletas:
        nom = (at.nombre or "").strip()
        if not nom:
            continue
        if nom.lower() in existentes:
            omitidos.append(nom)
            continue
        fnac = None
        if at.fecha_nacimiento:
            try:
                fnac = date.fromisoformat(at.fecha_nacimiento[:10])
            except Exception:
                fnac = None
        did = at.division_id if at.division_id and at.division_id in div_cat_map else None
        cid = div_cat_map.get(did) if did else None
        pid = str(uuid.uuid4())
        await session.execute(text("""
            INSERT INTO torneos.tournament_players
                (id, torneo_equipo_id, nombre, dni, fecha_nacimiento, genero, modalidad,
                 division_id, categoria_id, peso_verificado, estado, activo)
            VALUES (
                CAST(:pid AS UUID), CAST(:eid AS UUID), :nom, :dni, :fnac, :gen, :mod,
                CAST(:did AS UUID), CAST(:cid AS UUID), :peso, 'habilitado', TRUE
            )
        """), {
            "pid": pid,
            "eid": equipo_id,
            "nom": nom,
            "dni": (at.dni or "").strip() or None,
            "fnac": fnac,
            "gen": _norm_genero(at.genero) or "M",
            "mod": _norm_modalidad(at.modalidad) or "combate",
            "did": did,
            "cid": cid,
            "peso": at.peso_declarado,
        })
        existentes.add(nom.lower())
        insertados.append({"id": pid, "nombre": nom, "dni": at.dni or "", "modalidad": at.modalidad or "combate"})

    await session.commit()
    total_monto = len(insertados) * max(0, int(payload.monto_unitario or 0))
    return {
        "ok": True,
        "equipo_id": equipo_id,
        "dojo": dojo,
        "sensei": payload.sensei_nombre,
        "inscritos_count": len(insertados),
        "omitidos_duplicados": omitidos,
        "monto_unitario": payload.monto_unitario,
        "monto_total_consolidado": total_monto,
        "metodo_pago": payload.metodo_pago,
        "comprobante_ref": payload.comprobante_ref,
        "atletas_inscritos": insertados,
        "mensaje": f"Se inscribieron {len(insertados)} atleta(s) del dojo {dojo}. Total consolidado: Gs. {total_monto:,}".replace(",", "."),
    }


# ─── 8. Módulo de Árbitros WKF, Licencias y Cronograma por Tatami ─────────────

_arbitros_wkf_schema_ok = False


async def _ensure_arbitros_wkf_schema(session: AsyncSession):
    global _arbitros_wkf_schema_ok
    if _arbitros_wkf_schema_ok:
        return
    for stmt in [
        "ALTER TABLE torneos.arbitros ADD COLUMN IF NOT EXISTS licencia VARCHAR(80)",
        "ALTER TABLE torneos.arbitros ADD COLUMN IF NOT EXISTS categoria_habilitada VARCHAR(120)",
        "ALTER TABLE torneos.arbitros ADD COLUMN IF NOT EXISTS tatami_asignado INTEGER",
        "ALTER TABLE torneos.arbitros ADD COLUMN IF NOT EXISTS telefono VARCHAR(40)",
    ]:
        await session.execute(text(stmt))
    await session.commit()
    _arbitros_wkf_schema_ok = True


class ArbitroWKFCreate(BaseModel):
    nombre: str
    dni: Optional[str] = None
    rol: str = "Árbitro Principal"
    licencia: Optional[str] = "Nacional FPK"
    categoria_habilitada: Optional[str] = "Kumite & Kata"
    tatami_asignado: Optional[int] = 1
    telefono: Optional[str] = None


class ArbitroWKFUpdate(BaseModel):
    tatami_asignado: Optional[int] = None
    licencia: Optional[str] = None
    categoria_habilitada: Optional[str] = None
    rol: Optional[str] = None


@router.get("/{torneo_id}/arbitros-wkf")
async def listar_arbitros_wkf(torneo_id: str, session: AsyncSession = Depends(get_session)):
    await _ensure_arbitros_wkf_schema(session)
    rows = (await session.execute(text("""
        SELECT id, nombre, dni, rol, licencia, categoria_habilitada, tatami_asignado, telefono
        FROM torneos.arbitros
        WHERE torneo_id = CAST(:tid AS UUID)
        ORDER BY COALESCE(tatami_asignado, 99) ASC, nombre ASC
    """), {"tid": torneo_id})).mappings().all()
    return [
        {
            "id": str(r["id"]),
            "nombre": r["nombre"],
            "dni": r["dni"],
            "rol": r["rol"],
            "licencia": r["licencia"] or "Nacional FPK",
            "categoria_habilitada": r["categoria_habilitada"] or "Kumite & Kata",
            "tatami_asignado": r["tatami_asignado"],
            "telefono": r["telefono"],
        }
        for r in rows
    ]


@router.post("/{torneo_id}/arbitros-wkf")
async def crear_arbitro_wkf(
    torneo_id: str,
    payload: ArbitroWKFCreate,
    session: AsyncSession = Depends(get_session),
    current_user: dict = Depends(get_current_user),
):
    await verificar_gestor_torneo(session, torneo_id, current_user)
    await _ensure_arbitros_wkf_schema(session)
    aid = str(uuid.uuid4())
    await session.execute(text("""
        INSERT INTO torneos.arbitros
            (id, torneo_id, nombre, dni, rol, licencia, categoria_habilitada, tatami_asignado, telefono)
        VALUES
            (CAST(:id AS UUID), CAST(:tid AS UUID), :nom, :dni, :rol, :lic, :cat, :tat, :tel)
    """), {
        "id": aid,
        "tid": torneo_id,
        "nom": payload.nombre.strip(),
        "dni": (payload.dni or "").strip() or None,
        "rol": payload.rol,
        "lic": payload.licencia,
        "cat": payload.categoria_habilitada,
        "tat": payload.tatami_asignado,
        "tel": (payload.telefono or "").strip() or None,
    })
    await session.commit()
    return {"ok": True, "id": aid}


@router.patch("/{torneo_id}/arbitros-wkf/{arbitro_id}")
async def actualizar_arbitro_wkf(
    torneo_id: str,
    arbitro_id: str,
    payload: ArbitroWKFUpdate,
    session: AsyncSession = Depends(get_session),
    current_user: dict = Depends(get_current_user),
):
    await verificar_gestor_torneo(session, torneo_id, current_user)
    await _ensure_arbitros_wkf_schema(session)
    await session.execute(text("""
        UPDATE torneos.arbitros
        SET tatami_asignado = COALESCE(:tat, tatami_asignado),
            licencia = COALESCE(:lic, licencia),
            categoria_habilitada = COALESCE(:cat, categoria_habilitada),
            rol = COALESCE(:rol, rol)
        WHERE id = CAST(:aid AS UUID) AND torneo_id = CAST(:tid AS UUID)
    """), {
        "tat": payload.tatami_asignado,
        "lic": payload.licencia,
        "cat": payload.categoria_habilitada,
        "rol": payload.rol,
        "aid": arbitro_id,
        "tid": torneo_id,
    })
    await session.commit()
    return {"ok": True}


@router.delete("/{torneo_id}/arbitros-wkf/{arbitro_id}")
async def eliminar_arbitro_wkf(
    torneo_id: str,
    arbitro_id: str,
    session: AsyncSession = Depends(get_session),
    current_user: dict = Depends(get_current_user),
):
    await verificar_gestor_torneo(session, torneo_id, current_user)
    await session.execute(
        text("DELETE FROM torneos.arbitros WHERE id = CAST(:aid AS UUID) AND torneo_id = CAST(:tid AS UUID)"),
        {"aid": arbitro_id, "tid": torneo_id},
    )
    await session.commit()
    return {"ok": True}


@router.get("/{torneo_id}/cronograma-tatamis")
async def cronograma_tatamis_wkf(
    torneo_id: str,
    hora_inicio: str = "09:00",
    minutos_combate: int = 4,
    session: AsyncSession = Depends(get_session),
):
    """
    Calcula el orden de salida y cronograma estimado por Tatami y División,
    incluyendo los árbitros asignados a cada área.
    """
    await _ensure_arbitros_wkf_schema(session)
    try:
        hh, mm = [int(x) for x in hora_inicio.split(":")[:2]]
        base_min = hh * 60 + mm
    except Exception:
        base_min = 9 * 60
    min_c = max(1, min(int(minutos_combate or 4), 20))

    # Árbitros por tatami
    arbs = (await session.execute(text("""
        SELECT id, nombre, rol, licencia, categoria_habilitada, tatami_asignado
        FROM torneos.arbitros
        WHERE torneo_id = CAST(:tid AS UUID)
        ORDER BY COALESCE(tatami_asignado, 99), nombre
    """), {"tid": torneo_id})).mappings().all()
    arbs_por_tatami: dict[int, list] = {}
    for a in arbs:
        t_num = int(a["tatami_asignado"] or 1)
        arbs_por_tatami.setdefault(t_num, []).append(dict(a))

    # Divisiones y cantidad de combates por tatami
    divs = (await session.execute(text("""
        SELECT
            COALESCE((p.estadisticas->>'area')::int, 1) AS area,
            p.division_id,
            COALESCE(c.nombre, 'General') AS cat_nombre,
            COALESCE(d.nombre, '') AS div_nombre,
            COUNT(*) AS total_combates,
            COUNT(*) FILTER (WHERE p.estado = 'finalizado') AS finalizados
        FROM torneos.partidos p
        LEFT JOIN torneos.divisiones d ON d.id = p.division_id
        LEFT JOIN torneos.categorias c ON c.id = d.categoria_id
        WHERE p.torneo_id = CAST(:tid AS UUID)
        GROUP BY 1, 2, 3, 4
        ORDER BY 1 ASC, 3 ASC, 4 ASC
    """), {"tid": torneo_id})).mappings().all()

    por_tatami: dict[int, list] = {}
    for d in divs:
        area = int(d["area"] or 1)
        por_tatami.setdefault(area, []).append(dict(d))

    all_areas = sorted(set(list(por_tatami.keys()) + list(arbs_por_tatami.keys())) or {1})

    def fmt_hm(total_m: int) -> str:
        return f"{(total_m // 60) % 24:02d}:{total_m % 60:02d}"

    tatamis_out = []
    for area in all_areas:
        cursor = base_min
        orden_salida = []
        total_area = 0
        for idx, d in enumerate(por_tatami.get(area, []), start=1):
            cnt = int(d["total_combates"] or 0)
            dur = cnt * min_c
            inicio_str = fmt_hm(cursor)
            fin_str = fmt_hm(cursor + dur)
            cursor += dur + 3  # 3 min de transición entre categorías
            total_area += cnt
            nombre_div = " — ".join([x for x in (d["cat_nombre"], d["div_nombre"]) if x])
            orden_salida.append({
                "orden": idx,
                "division_id": str(d["division_id"]) if d["division_id"] else None,
                "division": nombre_div,
                "combates": cnt,
                "finalizados": int(d["finalizados"] or 0),
                "hora_inicio": inicio_str,
                "hora_fin": fin_str,
                "duracion_min": dur,
            })
        tatamis_out.append({
            "tatami": area,
            "total_combates": total_area,
            "hora_fin_estimada": fmt_hm(cursor),
            "arbitros": [
                {
                    "id": str(a["id"]),
                    "nombre": a["nombre"],
                    "rol": a["rol"],
                    "licencia": a["licencia"] or "Nacional FPK",
                    "categoria_habilitada": a["categoria_habilitada"] or "Kumite & Kata",
                }
                for a in arbs_por_tatami.get(area, [])
            ],
            "orden_salida": orden_salida,
        })

    return {
        "hora_inicio": hora_inicio,
        "minutos_combate": min_c,
        "tatamis": tatamis_out,
    }
