// ==UserScript==
// @name         Sofascore — Exportador bruto de rodada
// @namespace    rangel-sofascore-scout
// @version      0.2.0
// @description  Exporta em JSON os dados brutos conhecidos de uma liga, temporada e rodada.
// @match        https://www.sofascore.com/*/football/tournament/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
  "use strict";

  const API_BASE = `${location.origin}/api/v1`;
  const REQUEST_DELAY_MS = 400;
  const PANEL_ID = "ss-raw-export-panel";
  let busy = false;

  function getContext() {
    const tournamentMatch = location.pathname.match(/\/tournament\/[^/]+\/[^/]+\/(\d+)/);
    const seasonMatch = location.hash.match(/(?:^|[&#])id:(\d+)/);
    if (!tournamentMatch || !seasonMatch) return null;
    return {
      tournamentId: tournamentMatch[1],
      seasonId: seasonMatch[1],
      pageUrl: location.href,
    };
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function fetchRaw(path) {
    const url = `${API_BASE}${path}`;
    try {
      const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const text = await response.text();
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        body = { rawText: text };
      }
      return {
        url,
        status: response.status,
        ok: response.ok,
        data: body,
      };
    } catch (error) {
      return {
        url,
        status: null,
        ok: false,
        error: String(error?.message || error),
      };
    }
  }

  function downloadJson(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }

  function safeFilename(value) {
    return String(value).replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "");
  }

  function addPanel() {
    if (document.getElementById(PANEL_ID)) return;
    const context = getContext();
    if (!context) return;

    const style = document.createElement("style");
    style.textContent = `
      #${PANEL_ID}{position:fixed;z-index:2147483000;right:18px;top:100px;width:310px;padding:14px;
        color:#f5f7fb;background:#171a21;border:1px solid #3a4250;border-radius:10px;
        box-shadow:0 8px 28px #0008;font:14px/1.45 Arial,sans-serif}
      #${PANEL_ID} *{box-sizing:border-box}
      #${PANEL_ID} .ss-title{font-size:15px;font-weight:700;margin:0 0 10px}
      #${PANEL_ID} .ss-context{font-size:12px;color:#b8c2d1;margin-bottom:12px;overflow-wrap:anywhere}
      #${PANEL_ID} label{display:block;margin:8px 0;color:#e1e6ee}
      #${PANEL_ID} input[type=number]{width:82px;padding:7px;border-radius:5px;border:1px solid #566174;
        background:#202631;color:#fff;font-size:14px}
      #${PANEL_ID} input[type=checkbox]{vertical-align:middle}
      #${PANEL_ID} button{width:100%;padding:9px 10px;margin-top:8px;border:0;border-radius:6px;
        background:#3977f6;color:white;font-weight:700;cursor:pointer}
      #${PANEL_ID} button:disabled{opacity:.55;cursor:wait}
      #${PANEL_ID} .ss-status{min-height:35px;margin-top:10px;color:#b8c2d1;font-size:12px;overflow-wrap:anywhere}
      #${PANEL_ID} .ss-note{font-size:11px;color:#919bad;margin-top:8px}
    `;
    document.head.appendChild(style);

    const panel = document.createElement("section");
    panel.id = PANEL_ID;
    panel.innerHTML = `
      <div class="ss-title">Exportar dados brutos</div>
      <div class="ss-context"></div>
      <label>Rodada: <input class="ss-round" type="number" min="1" step="1" placeholder="Ex.: 15"></label>
      <label><input class="ss-standings" type="checkbox"> Incluir snapshot da classificação</label>
      <button class="ss-export">Buscar e baixar JSON</button>
      <div class="ss-status" role="status">Escolha a rodada e inicie a exportação.</div>
      <div class="ss-note">Os dados são salvos como respostas brutas. Chamadas sem resposta ficam registradas no JSON.</div>
    `;
    document.body.appendChild(panel);

    const contextLabel = panel.querySelector(".ss-context");
    contextLabel.textContent = `Torneio ${context.tournamentId} · Temporada ${context.seasonId}`;
    panel.querySelector(".ss-export").addEventListener("click", () => exportRound(panel));
  }

  async function exportRound(panel) {
    if (busy) return;
    const context = getContext();
    const round = Number.parseInt(panel.querySelector(".ss-round").value, 10);
    const status = panel.querySelector(".ss-status");
    const button = panel.querySelector(".ss-export");

    if (!context) {
      status.textContent = "Não consegui identificar torneio e temporada pela URL.";
      return;
    }
    if (!Number.isInteger(round) || round < 1) {
      status.textContent = "Digite um número de rodada válido.";
      return;
    }

    busy = true;
    button.disabled = true;
    const bundle = {
      metadata: {
        format: "sofascore-raw-round-export",
        formatVersion: 2,
        exportedAt: new Date().toISOString(),
        sourcePage: location.href,
        tournamentId: context.tournamentId,
        seasonId: context.seasonId,
        round,
      },
      season: null,
      roundEvents: null,
      matches: [],
    };

    try {
      if (panel.querySelector(".ss-standings").checked) {
        status.textContent = "Buscando snapshot da classificação…";
        bundle.season = {
          standings: await fetchRaw(
            `/unique-tournament/${context.tournamentId}/season/${context.seasonId}/standings/total`,
          ),
        };
        await wait(REQUEST_DELAY_MS);
      }

      status.textContent = `Buscando jogos da rodada ${round}…`;
      bundle.roundEvents = await fetchRaw(
        `/unique-tournament/${context.tournamentId}/season/${context.seasonId}/events/round/${round}`,
      );
      const events = bundle.roundEvents?.data?.events;
      if (!Array.isArray(events)) {
        status.textContent = "A resposta da rodada não contém uma lista 'events'; baixando a resposta recebida para inspeção.";
      } else {
        for (let index = 0; index < events.length; index += 1) {
          const event = events[index];
          const eventId = event?.id ?? null;
          const home = event?.homeTeam?.name || "Mandante";
          const away = event?.awayTeam?.name || "Visitante";
          const item = { eventId, event, details: {} };

          if (eventId == null) {
            item.details.error = "A partida não trouxe um ID; não foi possível consultar detalhes.";
            bundle.matches.push(item);
            continue;
          }

          const endpoints = [
            ["lineups", `/event/${eventId}/lineups`],
            ["statistics", `/event/${eventId}/statistics`],
            ["incidents", `/event/${eventId}/incidents`],
          ];
          for (const [key, path] of endpoints) {
            status.textContent = `Jogo ${index + 1}/${events.length}: ${home} × ${away} — ${key}`;
            item.details[key] = await fetchRaw(path);
            await wait(REQUEST_DELAY_MS);
          }
          bundle.matches.push(item);
        }
      }

      const filename = `sofascore-t${safeFilename(context.tournamentId)}-s${safeFilename(context.seasonId)}-r${round}-${new Date().toISOString().slice(0, 10)}.json`;
      downloadJson(bundle, filename);
      status.textContent = `Concluído: ${bundle.matches.length} partida(s) incluída(s). O JSON foi baixado.`;
    } catch (error) {
      bundle.metadata.exportError = String(error?.message || error);
      const filename = `sofascore-export-parcial-r${round}-${Date.now()}.json`;
      downloadJson(bundle, filename);
      status.textContent = `Exportação parcial baixada. Erro: ${String(error?.message || error)}`;
    } finally {
      busy = false;
      button.disabled = false;
    }
  }

  function init() {
    if (!document.body || !getContext()) return;
    addPanel();
  }

  init();
  const routeWatcher = setInterval(() => {
    if (!document.getElementById(PANEL_ID)) init();
  }, 1200);
  window.addEventListener("pagehide", () => clearInterval(routeWatcher), { once: true });
})();
