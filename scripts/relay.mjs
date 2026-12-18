// Relay do estado ao vivo: corre nos GitHub Actions porque o Netlify nao
// consegue chegar a API da NBN23 (502 na saida do Netlify; ver
// docs/nbn23-api-em-baixo.md).
//
//   node scripts/relay.mjs            # fica a recolher enquanto houver jogo
//   node scripts/relay.mjs --uma-vez  # publica um retrato e sai (teste)
//
// Reutiliza a logica do netlify/functions/live.mjs (handlerDireto,
// estadoAgenda, haJogoParaAcompanhar) e publica em Netlify Blobs (store
// `ao-vivo`, chave `snapshot`) o mesmo retrato que o /api/live devolve, mais
// a agenda para o vigia. Precisa de SWISH_EMAIL, SWISH_PASSWORD,
// NETLIFY_AUTH_TOKEN e NETLIFY_SITE_ID no ambiente.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getStore } from '@netlify/blobs';

import {
  handlerDireto,
  estadoAgenda,
  haJogoParaAcompanhar,
} from '../netlify/functions/live.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = 'ao-vivo';
const CHAVE = 'snapshot';
const VIVO_MS = 4000;
const IDLE_MS = 25000;
// Depois do ultimo jogo fechado, mantem o retrato fresco mais um pouco para
// `terminados` continuar disponivel ate o workflow de dados publicar.
const GRACE_MS = 15 * 60 * 1000;
// O job do GitHub Actions tem 6 h no maximo; sai antes para terminar limpo.
const MAX_JOB_MS = 350 * 60 * 1000;
const UMA_VEZ = process.argv.includes('--uma-vez');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Agenda de recurso no proprio repositorio: serve para o relay continuar a
// tentar quando a API falha numa janela de jogo e para o vigia acordar o relay
// antes de existir algum retrato em Blobs.
function mapaEstatico() {
  const mapa = new Map();
  try {
    const dados = JSON.parse(
      fs.readFileSync(path.join(RAIZ, 'data', 'farense.json'), 'utf8'),
    );
    for (const ep of dados.epocas || []) {
      for (const t of ep.equipas || []) {
        for (const j of t.jogos || []) {
          if (!j || j.fid == null) continue;
          const fid = String(j.fid);
          if (mapa.has(fid)) continue;
          mapa.set(fid, {
            m: { date: j.data, timeStatus: { status: j.estado } },
          });
        }
      }
    }
  } catch (e) {
    console.log(`relay: nao consegui ler a agenda estatica: ${e.message || e}`);
  }
  return mapa;
}

const ESTATICA = mapaEstatico();

function agendaDoMapa(mapa) {
  const out = [];
  for (const [fid, entrada] of mapa || []) {
    const m = (entrada && entrada.m) || {};
    out.push({
      fid: String(fid),
      estado: (m.timeStatus && m.timeStatus.status) || null,
      inicio: Date.parse(m.date),
    });
  }
  return out;
}

async function main() {
  const siteID = process.env.NETLIFY_SITE_ID;
  const token = process.env.NETLIFY_AUTH_TOKEN;
  if (!siteID || !token) {
    throw new Error('faltam NETLIFY_SITE_ID e NETLIFY_AUTH_TOKEN');
  }
  const loja = getStore({ name: STORE, siteID, token });

  const inicio = Date.now();
  let ultimoAtivo = 0;
  let resumoAnterior = '';
  let ultimoLog = 0;
  let falhasPublicacao = 0;

  for (;;) {
    const resposta = await handlerDireto();
    const corpo = JSON.parse(resposta.body);
    const { mapa, em: agendaEm } = estadoAgenda();
    const agora = Date.now();

    const emAtividade = haJogoParaAcompanhar(mapa, agora)
      || haJogoParaAcompanhar(ESTATICA, agora);
    if (emAtividade) ultimoAtivo = agora;

    const snapshot = {
      em: agora,
      atualizado: corpo.atualizado ?? null,
      jogos: Array.isArray(corpo.jogos) ? corpo.jogos : [],
      terminados: Array.isArray(corpo.terminados) ? corpo.terminados : [],
      erro: corpo.erro ?? null,
      agenda: agendaDoMapa(mapa),
      agendaEm: Number.isFinite(Number(agendaEm)) && Number(agendaEm) > 0
        ? Number(agendaEm)
        : null,
    };

    try {
      await loja.setJSON(CHAVE, snapshot);
      falhasPublicacao = 0;
    } catch (e) {
      falhasPublicacao += 1;
      console.log(`relay: falhou a publicar o retrato (${falhasPublicacao}): ${e.message || e}`);
      if (falhasPublicacao >= 10) throw e;
    }

    const resumo = `jogos=${snapshot.jogos.length} terminados=${snapshot.terminados.length} `
      + `erro=${snapshot.erro || '-'} agenda=${snapshot.agenda.length} ativo=${emAtividade}`;
    if (resumo !== resumoAnterior || agora - ultimoLog > 5 * 60 * 1000) {
      console.log(`relay: ${resumo}`);
      resumoAnterior = resumo;
      ultimoLog = agora;
    }

    if (UMA_VEZ) break;
    if (!emAtividade && (!ultimoAtivo || agora - ultimoAtivo > GRACE_MS)) {
      console.log('relay: sem jogos na janela, terminado');
      break;
    }
    if (agora - inicio > MAX_JOB_MS) {
      console.log('relay: limite de tempo do trabalho atingido');
      break;
    }

    await sleep(snapshot.jogos.length ? VIVO_MS : IDLE_MS);
  }
}

main().catch((e) => {
  console.error(`relay: ${e && e.message ? e.message : e}`);
  process.exit(1);
});
