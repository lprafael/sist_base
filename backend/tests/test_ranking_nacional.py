"""
Pruebas mínimas obligatorias del Ranking Nacional FPK / WKF:
1. Llave de 5 atletas con 3 byes: puestos y puntos correctos.
2. Calcular dos veces da el mismo resultado (idempotencia).
3. Un torneo no ranqueable no genera puntos (HTTP 400).
4. El mismo atleta en dos torneos con dojos distintos queda unificado por su C.I.
5. Un walkover por peso: el descalificado no suma ni participación.
6. Un organizador no puede marcar su torneo como ranqueable (HTTP 403); un admin sí.
"""

import asyncio
import sys
import os
import unittest
from unittest.mock import AsyncMock, MagicMock

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi import HTTPException
from routers.ranking_nacional import (
    calcular_puestos_division,
    generar_categoria_canonica,
    limpiar_documento,
    normalizar_nombre,
    es_admin_usuario,
    vincular_o_crear_atleta,
    actualizar_config_ranking_torneo,
    calcular_ranking_torneo_interno,
    RankingConfigUpdate,
)


class FakeResult:
    def __init__(self, scalar_val=None, mapping_first=None, mappings_all=None):
        self._scalar = scalar_val
        self._first = mapping_first
        self._all = mappings_all or []

    def scalar(self):
        return self._scalar

    def mappings(self):
        m = MagicMock()
        m.first.return_value = self._first
        m.all.return_value = self._all
        return m


class TestRankingNacionalFPK(unittest.TestCase):
    def test_1_llave_5_atletas_con_3_byes(self):
        """Llave de 5 atletas en cuadro de 8 (3 byes): 1 real en cuartos + 2 semis + 1 final."""
        jugadores = [
            {"id": "A", "torneo_equipo_id": "E1", "estado": "habilitado"},
            {"id": "B", "torneo_equipo_id": "E2", "estado": "habilitado"},
            {"id": "C", "torneo_equipo_id": "E3", "estado": "habilitado"},
            {"id": "D", "torneo_equipo_id": "E4", "estado": "habilitado"},
            {"id": "E", "torneo_equipo_id": "E5", "estado": "habilitado"},
        ]
        # Cuadro de 8 (rondas=3):
        # R1 (Cuartos): solo 1 combate real (D vs E, gana D). A, B, C tuvieron BYE.
        # R2 (Semifinales): A vs D (gana A) y B vs C (gana B).
        # R3 (Final): A vs B (gana A).
        partidos = [
            # R1 combate real (Cuartos)
            {
                "id": "m1", "estado": "finalizado", "es_wo": False,
                "jugador_local_id": "D", "jugador_visitante_id": "E",
                "goles_local": 3, "goles_visitante": 1,
                "estadisticas": {"bracket": {"ronda": 1, "pos": 1, "rondas": 3}},
            },
            # R2 Semifinal 1
            {
                "id": "m2", "estado": "finalizado", "es_wo": False,
                "jugador_local_id": "A", "jugador_visitante_id": "D",
                "goles_local": 4, "goles_visitante": 0,
                "estadisticas": {"bracket": {"ronda": 2, "pos": 0, "rondas": 3}},
            },
            # R2 Semifinal 2
            {
                "id": "m3", "estado": "finalizado", "es_wo": False,
                "jugador_local_id": "B", "jugador_visitante_id": "C",
                "goles_local": 2, "goles_visitante": 1,
                "estadisticas": {"bracket": {"ronda": 2, "pos": 1, "rondas": 3}},
            },
            # R3 Final
            {
                "id": "m4", "estado": "finalizado", "es_wo": False,
                "jugador_local_id": "A", "jugador_visitante_id": "B",
                "goles_local": 5, "goles_visitante": 2,
                "estadisticas": {"bracket": {"ronda": 3, "pos": 0, "rondas": 3}},
            },
        ]

        res = calcular_puestos_division(partidos, jugadores, coeficiente=1.0)
        by_j = {r["jugador_id"]: (r["puesto"], r["puntos"]) for r in res}

        self.assertEqual(by_j["A"], (1, 100.0))  # 1º Oro
        self.assertEqual(by_j["B"], (2, 70.0))   # 2º Plata
        self.assertEqual(by_j["D"], (3, 50.0))   # 3º Bronce (perdedor semi)
        self.assertEqual(by_j["C"], (3, 50.0))   # 3º Bronce (perdedor semi)
        self.assertEqual(by_j["E"], (5, 20.0))   # 5º (perdedor cuartos)

    def test_2_idempotencia_calcular_dos_veces(self):
        """Calcular dos veces con el mismo coeficiente produce exactamente el mismo resultado."""
        jugadores = [
            {"id": "A", "torneo_equipo_id": "E1", "estado": "habilitado"},
            {"id": "B", "torneo_equipo_id": "E2", "estado": "habilitado"},
        ]
        partidos = [{
            "id": "f1", "estado": "finalizado", "es_wo": False,
            "jugador_local_id": "A", "jugador_visitante_id": "B",
            "goles_local": 2, "goles_visitante": 0,
            "estadisticas": {"bracket": {"ronda": 1, "pos": 0, "rondas": 1}},
        }]
        r1 = calcular_puestos_division(partidos, jugadores, coeficiente=1.5)
        r2 = calcular_puestos_division(partidos, jugadores, coeficiente=1.5)
        self.assertEqual(r1, r2)
        self.assertEqual(r1[0]["puntos"], 150.0)  # 100 * 1.5
        self.assertEqual(r1[1]["puntos"], 105.0)  # 70 * 1.5

    def test_3_torneo_no_ranqueable_no_genera_puntos(self):
        """Un torneo con es_ranqueable=False rechaza el cálculo con HTTP 400."""
        async def _run():
            session = AsyncMock()
            # Simular schema ya inicializado y torneo no ranqueable
            import routers.ranking_nacional as rn
            rn._ranking_schema_ok = True
            session.execute.return_value = FakeResult(mapping_first={
                "id": "00000000-0000-0000-0000-000000000001",
                "nombre": "Festival Amistoso",
                "es_ranqueable": False,
                "coef_ranking": 1.0,
                "fecha_inicio": None,
                "created_at": None,
                "temporada": 2026,
            })
            with self.assertRaises(HTTPException) as ctx:
                await calcular_ranking_torneo_interno(session, "00000000-0000-0000-0000-000000000001")
            self.assertEqual(ctx.exception.status_code, 400)
        asyncio.run(_run())

    def test_4_unificacion_atleta_por_ci_en_dos_dojos(self):
        """El mismo atleta en dos torneos con dojos distintos queda unificado por su C.I. (y rechaza P-123456)."""
        self.assertIsNone(limpiar_documento("P-123456"))
        self.assertEqual(limpiar_documento("4.567.890"), "4567890")
        self.assertEqual(normalizar_nombre("  María José  Gómez "), "maria jose gomez")

        async def _run():
            session = AsyncMock()
            # Simular que ya existe en torneos.atletas con documento 4567890
            existing_uuid = "11111111-1111-1111-1111-111111111111"
            session.execute.side_effect = [
                FakeResult(scalar_val=existing_uuid),  # SELECT por documento
                FakeResult(),  # UPDATE torneos.atletas (dojo_actual nuevo)
                FakeResult(),  # UPDATE torneos.tournament_players SET atleta_id
            ]
            aid = await vincular_o_crear_atleta(
                session,
                {"id": "22222222-2222-2222-2222-222222222222", "nombre": "Juan Pérez", "dni": "4.567.890", "genero": "M"},
                dojo_nombre="Dojo Nuevo B",
            )
            self.assertEqual(aid, existing_uuid)
        asyncio.run(_run())

    def test_5_walkover_por_peso_descalificado_no_suma(self):
        """En walkover por peso (es_wo=True / descalificado), el rival gana normalmente y el descalificado suma 0."""
        jugadores = [
            {"id": "A", "torneo_equipo_id": "E1", "estado": "habilitado"},
            {"id": "B", "torneo_equipo_id": "E2", "estado": "descalificado"},
            {"id": "C", "torneo_equipo_id": "E3", "estado": "habilitado"},
            {"id": "D", "torneo_equipo_id": "E4", "estado": "habilitado"},
        ]
        partidos = [
            # Semi 1: A gana por WO porque B excedió el peso
            {
                "id": "s1", "estado": "finalizado", "es_wo": True,
                "jugador_local_id": "A", "jugador_visitante_id": "B",
                "goles_local": 0, "goles_visitante": 0,
                "estadisticas": {"ganador_lado": "local", "bracket": {"ronda": 1, "pos": 0, "rondas": 2}},
            },
            # Semi 2: C gana a D
            {
                "id": "s2", "estado": "finalizado", "es_wo": False,
                "jugador_local_id": "C", "jugador_visitante_id": "D",
                "goles_local": 3, "goles_visitante": 1,
                "estadisticas": {"bracket": {"ronda": 1, "pos": 1, "rondas": 2}},
            },
            # Final: A gana a C
            {
                "id": "f1", "estado": "finalizado", "es_wo": False,
                "jugador_local_id": "A", "jugador_visitante_id": "C",
                "goles_local": 2, "goles_visitante": 0,
                "estadisticas": {"bracket": {"ronda": 2, "pos": 0, "rondas": 2}},
            },
        ]
        res = calcular_puestos_division(partidos, jugadores, coeficiente=1.0)
        by_j = {r["jugador_id"]: (r["puesto"], r["puntos"]) for r in res}
        self.assertNotIn("B", by_j)  # Descalificado NO suma ni participación
        self.assertEqual(by_j["A"], (1, 100.0))
        self.assertEqual(by_j["C"], (2, 70.0))
        self.assertEqual(by_j["D"], (3, 50.0))

    def test_6_permisos_admin_vs_organizador(self):
        """Un organizador NO puede marcar su torneo como ranqueable (403); un admin SÍ."""
        self.assertFalse(es_admin_usuario({"role": "organizador", "is_admin": False}))
        self.assertTrue(es_admin_usuario({"role": "admin"}))
        self.assertTrue(es_admin_usuario({"role": "superadmin"}))

        async def _run():
            session = AsyncMock()
            import routers.ranking_nacional as rn
            rn._ranking_schema_ok = True
            payload = RankingConfigUpdate(es_ranqueable=True, coef_ranking=1.5, temporada=2026)

            # Organizador -> 403 Forbidden
            with self.assertRaises(HTTPException) as ctx:
                await actualizar_config_ranking_torneo(
                    "00000000-0000-0000-0000-000000000001",
                    payload,
                    session=session,
                    current_user={"user_id": "u1", "role": "organizador"},
                )
            self.assertEqual(ctx.exception.status_code, 403)

            # Admin -> 200 OK
            resp = await actualizar_config_ranking_torneo(
                "00000000-0000-0000-0000-000000000001",
                payload,
                session=session,
                current_user={"user_id": "u2", "role": "admin"},
            )
            self.assertTrue(resp["ok"])
            self.assertTrue(resp["es_ranqueable"])
            self.assertEqual(resp["coef_ranking"], 1.5)
        asyncio.run(_run())

    def test_extra_categoria_canonica(self):
        """Verifica claves canónicas generadas desde meta_division()."""
        c1 = generar_categoria_canonica({"modalidad": "combate", "genero": "F", "edad_min": 14, "edad_max": 15, "peso_min": None, "peso_max": 54.0})
        c2 = generar_categoria_canonica({"modalidad": "formas", "genero": "F", "edad_min": 16, "edad_max": 99, "peso_min": None, "peso_max": None})
        self.assertEqual(c1, "KUMITE-F-CADETE--54")
        self.assertEqual(c2, "KATA-F-SENIOR")


if __name__ == "__main__":
    unittest.main()
