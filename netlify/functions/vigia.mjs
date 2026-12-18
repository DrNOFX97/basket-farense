/**
 * Vigia — função agendada (a cada minuto) que acorda o relay ao vivo e dispara
 * a actualização dos dados quando um jogo acaba.
 *
 * Já não consulta a API NBN23: o Netlify não a consegue alcançar (502 na
 * saída; ver docs/nbn23-api-em-baixo.md). Lê o retrato/agenda que o relay dos
 * GitHub Actions publica em Netlify Blobs (store `ao-vivo`, chave `snapshot`)
 * e, quando não há retrato/agenda, usa a agenda de `data/farense.json`.
 *
 * Dispara:
 *   - `ao-vivo.yml` quando há um jogo a começar ou a decorrer e o relay não
 *     está vivo (`em` do retrato fresco);
 *   - `atualizar-dados.yml` quando um jogo passa a CLOSED (e 45 min depois),
 *     ou de 15 em 15 min quando não há agenda fresca (reserva FPB).
 *
 * Variáveis de ambiente: GITHUB_DISPATCH_TOKEN (token restrito a este
 * repositório, só Actions: write) e, opcionalmente, GITHUB_REPO (por omissão
 * DrNOFX97/basket-farense).
 */
import { getStore } from '@netlify/blobs';
import dados from '../../data/farense.json' with { type: 'json' };
import { lerBlob } from '../lib/blobs.mjs';

const JANELA_RECENTE = 6 * 3600 * 1000; // jogo acabado há menos disto conta como "acabou agora"
const ATRASO_EXTRA = 45 * 60 * 1000;
const DEBOUNCE = 4 * 60 * 1000; // no máximo um disparo por este intervalo
const INTERVALO_SEM_AGENDA = 15 * 60 * 1000; // sem agenda, reserva FPB a este ritmo
const RELAY_VIVO = 90 * 1000; // retrato mais recente que isto = relay a correr
const RELAY_ANTES = 25 * 60 * 1000; // acorda o relay antes do início (o relay abre a janela aos 30 min)
const RELAY_DEPOIS = 4 * 3600 * 1000; // jogo que devia ter começado há menos disto
const RELAY_DEBOUNCE = 2 * 60 * 1000; // não repetir o disparo do relay a cada tick
const AGENDA_VELHA = 3 * 60 * 1000; // agenda que o relay não consegue refrescar

/**
 * Lógica pura. `prev` é o estado guardado, `jogos` a agenda actual
 * ([{ fid, estado, inicio }]), `agora` em ms. Devolve o que fazer e o novo estado.
 */
export function decidir(prev, jogos, agora) {
  const anterior = (prev && prev.estados) || {};
  // Parte do estado anterior: uma agenda incompleta não pode fazer esquecer jogos.
  const estados = { ...anterior };
  const extras = [...((prev && prev.extras) || [])];
  let disparar = !!(prev && prev.porDisparar);
  const motivos = [];

  for (const { fid, estado, inicio } of jogos) {
    estados[fid] = estado;
    const antes = anterior[fid];
    if (estado !== 'CLOSED' || antes === 'CLOSED') continue;
    const recente = Number.isFinite(inicio) && inicio <= agora && agora - inicio < JANELA_RECENTE;
    if (antes === 'LIVE' || recente) {
      disparar = true;
      extras.push(agora + ATRASO_EXTRA);
      motivos.push(`jogo ${fid} terminou`);
    }
  }

  const vencidos = extras.filter((t) => t <= agora);
  const restantes = extras.filter((t) => t > agora);
  if (vencidos.length) {
    disparar = true;
    motivos.push('verificação tardia');
  }

  const ultimoDisparo = (prev && prev.ultimoDisparo) || 0;
  const seguro = agora - ultimoDisparo >= DEBOUNCE;

  return {
    disparar: disparar && seguro,
    motivos,
    // Se ficou retido pelo debounce, mantém-se pendente para o tick seguinte.
    estado: { estados, extras: restantes, porDisparar: disparar && !seguro, ultimoDisparo },
  };
}

/**
 * Há jogo que justifique acordar o relay? `jogos` em [{ estado, inicio }].
 * Jogos fechados não contam; LIVE conta sempre; por começar conta dentro de
 * RELAY_ANTES (ou já passado da hora há menos de 4 h, à espera que arranque).
 */
export function precisaRelay(jogos, agora) {
  return (jogos || []).some(({ estado, inicio }) => {
    if (estado === 'LIVE') return true;
    if (estado === 'CLOSED' || estado === 'FINISHED') return false;
    return Number.isFinite(inicio)
      && inicio - agora < RELAY_ANTES
      && agora - inicio < RELAY_DEPOIS;
  });
}

// Agenda de recurso quando ainda não há retrato em Blobs (ou veio sem agenda).
function agendaEstatica() {
  const out = [];
  const vistos = new Set();
  for (const ep of dados.epocas || []) {
    for (const t of ep.equipas || []) {
      for (const j of t.jogos || []) {
        const fid = String(j.fid);
        if (vistos.has(fid)) continue;
        vistos.add(fid);
        out.push({ fid, estado: j.estado, inicio: Date.parse(j.data) });
      }
    }
  }
  return out;
}

const AGENDA_ESTATICA = agendaEstatica();

async function dispararWorkflow(token, repo, ficheiro, inputs) {
  const corpo = { ref: 'main' };
  if (inputs) corpo.inputs = inputs;
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${ficheiro}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'farense-basket-vigia',
    },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(10000),
  });
  if (r.status !== 204) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 120)}`);
}

export default async () => {
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!token) {
    console.log('vigia: falta GITHUB_DISPATCH_TOKEN, nada a fazer');
    return new Response('sem token', { status: 200 });
  }
  const repo = process.env.GITHUB_REPO || 'DrNOFX97/basket-farense';
  const loja = getStore('vigia');
  const agora = Date.now();
  const prev = (await loja.get('estado', { type: 'json' }).catch(() => null)) || {};
  const novo = { ...prev };

  let snap = null;
  try {
    snap = await lerBlob('snapshot');
  } catch (e) {
    console.log(`vigia: falha a ler o retrato: ${e.message || e}`);
  }

  const emRelay = Number(snap && snap.em);
  const relayVivo = Number.isFinite(emRelay) && Math.abs(agora - emRelay) < RELAY_VIVO;
  const agendaSnap = snap && Array.isArray(snap.agenda)
    ? snap.agenda.filter((j) => j && j.fid != null)
    : [];
  const temAgenda = agendaSnap.length > 0;
  const agendaRelay = temAgenda ? agendaSnap : AGENDA_ESTATICA;

  // Relay: garantir a recolha quando há jogo a começar ou a decorrer.
  if (precisaRelay(agendaRelay, agora) && !relayVivo
      && agora - (Number(prev.ultimoRelay) || 0) >= RELAY_DEBOUNCE) {
    try {
      await dispararWorkflow(token, repo, 'ao-vivo.yml');
      novo.ultimoRelay = agora;
      console.log('vigia: relay ao vivo disparado');
    } catch (e) {
      novo.ultimoRelay = agora; // também limita as tentativas
      console.log(`vigia: falhou o disparo do relay: ${e.message}`);
    }
  }

  // Dados: com agenda, transições para CLOSED e verificação tardia; sem agenda
  // fresca (API em baixo), a reserva FPB corre de 15 em 15 min.
  const agendaEm = Number(snap && snap.agendaEm);
  const agendaVelha = Number.isFinite(agendaEm) && agora - agendaEm > AGENDA_VELHA;
  const semAgenda = !temAgenda || (relayVivo && agendaVelha);

  if (semAgenda) {
    if (agora - (Number(prev.ultimoFallback) || 0) >= INTERVALO_SEM_AGENDA) {
      try {
        await dispararWorkflow(token, repo, 'atualizar-dados.yml', { publicar: 'se-mudou' });
        novo.ultimoFallback = agora;
        console.log('vigia: sem agenda fresca, atualizar-dados disparado');
      } catch (e) {
        novo.ultimoFallback = agora;
        console.log(`vigia: falhou o disparo da reserva: ${e.message}`);
      }
    }
  } else {
    const r = decidir(prev, agendaSnap, agora);
    Object.assign(novo, r.estado);
    if (r.disparar) {
      try {
        await dispararWorkflow(token, repo, 'atualizar-dados.yml', { publicar: 'se-mudou' });
        novo.porDisparar = false;
        novo.ultimoDisparo = agora;
        console.log(`vigia: workflow disparado (${r.motivos.join(', ') || 'pendente'})`);
      } catch (e) {
        novo.porDisparar = true; // repete no próximo tick
        console.log(`vigia: falhou o disparo: ${e.message}`);
      }
    }
  }

  await loja.setJSON('estado', novo);
  return new Response('ok', { status: 200 });
};

export const config = { schedule: '* * * * *' };
