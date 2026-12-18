/**
 * /api/live — estado ao vivo do Farense na plataforma NBN23.
 *
 * A API não tem WebSocket nem subscrições: cada acção da mesa é escrita no
 * backend durante o jogo, por isso polling dá o mesmo resultado com 3 a 5 s de
 * atraso.
 *
 * Esta função é o equivalente do `live.py` local, adaptada a um ambiente sem
 * estado duradouro:
 *   - a agenda fica em cache 5 minutos por instância;
 *   - só os jogos a decorrer são pedidos em detalhe;
 *   - os próximos jogos vêm da agenda, sem um pedido por jogo;
 *   - o resultado completo fica em cache 4 s (com jogo) ou 25 s (sem jogo).
 *
 * As credenciais vêm das variáveis de ambiente SWISH_EMAIL e SWISH_PASSWORD.
 */
import https from 'node:https';

import EQUIPAS from '../lib/equipas.mjs';
import { lojaAoVivo, lerBlob } from '../lib/blobs.mjs';

const FIREBASE_KEY = 'AIzaSyDfES1qET23MQ0Y5_cgbDYbeQ168xVcpiA';
const AUTH_URL = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_KEY}`;
const GRAPHQL = 'https://internal.nbn23.app/graphql';
const PKG = 'com.nbn23.fansapp';
const VER = '2.17.0';
const DEVICE_ID = crypto.randomUUID();

// O gateway devolve 502 quando o User-Agent não é exactamente o da app:
// "com.nbn23.fansapp/<versão>". O sufixo "(uid=...)" foi rejeitado com 502
// (12/2026); sem ele o mesmo pedido devolve 200. Ver swish_client.py.
const GATEWAY_TENTATIVAS = 4;

// E devolve 502 a handshakes TLS 1.3 feitos com OpenSSL (Node e Python); a app
// usa BoringSSL e o curl do Windows usa Schannel, por isso passam. Com TLS 1.2
// o mesmo pedido devolve 200. O `fetch` do Node não permite fixar a versão,
// daí o https.request com o agente abaixo. Ver docs/nbn23-api-em-baixo.md.
const AGENTE = new https.Agent({ maxVersion: 'TLSv1.2', keepAlive: true });

function pedirGraphql(corpo, tk) {
  return new Promise((resolve, reject) => {
    const req = https.request(GRAPHQL, {
      method: 'POST',
      agent: AGENTE,
      timeout: TIMEOUT,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(corpo),
        Authorization: `Bearer ${tk}`,
        'User-Agent': `${PKG}/${VER}`,
        Accept: '*/*',
        'x-package-name': PKG,
        'x-package-version': VER,
        'x-device-id': DEVICE_ID,
        'x-user-premium': 'false',
        'apollographql-client-name': PKG,
        'apollographql-client-version': VER,
      },
    }, (r) => {
      let texto = '';
      r.setEncoding('utf8');
      r.on('data', (parte) => { texto += parte; });
      r.on('end', () => resolve({
        ok: r.statusCode >= 200 && r.statusCode < 300,
        status: r.statusCode,
        text: async () => texto,
        json: async () => JSON.parse(texto),
      }));
    });
    req.on('timeout', () => req.destroy(new Error('tempo esgotado')));
    req.on('error', reject);
    req.end(corpo);
  });
}

// A API usa 'N/A' quando o jogador não tem fotografia.
const limparFoto = (v) => {
  const x = String(v || '').trim();
  return !x || ['N/A', 'NA', 'NULL'].includes(x.toUpperCase()) ? null : x;
};

const TTL_VIVO = 4000;
const TTL_IDLE = 25000;
const TTL_AGENDA = 5 * 60 * 1000;
const TTL_AGENDA_JOGO = 30 * 1000;
// Janela em que um jogo pode estar a decorrer (as horas da API são locais, ver CLAUDE.md).
const JANELA_ANTES = 30 * 60 * 1000;
const JANELA_DEPOIS = 4 * 3600 * 1000;
// Jogos acabados há pouco continuam em `terminados` até o JSON os ter.
const JANELA_TERMINADOS = 5 * 3600 * 1000;
const TTL_TERMINADO = 5 * 60 * 1000;
const terminadoCache = new Map();
const PRAZO = 12000;
const TIMEOUT = 8000;
const ultimoBom = new Map(); // fid → { j, em }: último detalhe obtido sem erro

const Q_SCHED = `query S($projectKey: String!, $competitionFid: String!, $teamFid: String!) {
  teamMatch(projectKey: $projectKey, competitionFid: $competitionFid, teamFid: $teamFid) {
    fid date timeStatus { status period time }
    homeTeam { id name } awayTeam { id name }
    scores { total { homeScore awayScore } }
  } }`;

const Q_MATCH = `query L($projectKey: String!, $fid: String!) {
  matchBy(projectKey: $projectKey, fid: $fid) {
    fid status date roundName
    homeTeam { fid name } awayTeam { fid name }
    scores { total { homeScore awayScore }
             partials { period homeScore awayScore } }
    timeStatus { status period time }
    stats { biggestLead { homeTeam awayTeam } timesTied leadChanges }
    boxscore {
      homeTeam { players { player { fid name lastName number photo } stats {
        timePlayed points inArcThrowsMade outArcThrowsMade freeThrowsMade
        freeThrowsFailed fouls receivedFouls fibaRating plusMinus } } }
      awayTeam { players { player { fid name lastName number photo } stats {
        timePlayed points inArcThrowsMade outArcThrowsMade freeThrowsMade
        freeThrowsFailed fouls receivedFouls fibaRating plusMinus } } } }
    actions { period time actor { fid type } code subCode value result teamFid createdAt isEdited sequence }
    events { code createdAt }
  } }`;

let token = { valor: null, exp: 0 };
let agenda = { mapa: null, em: 0 };
let instantaneo = null;
let instantaneoEm = 0;
let emCurso = null;

// ------------------------------------------------------------------ formato --
const relogio = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Lisbon',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hour12: false,
});

const agoraTexto = () => relogio.format(new Date());

// -------------------------------------------------------------------- auth --
async function idToken() {
  if (token.valor && Date.now() < token.exp) return token.valor;

  const email = process.env.SWISH_EMAIL;
  const password = process.env.SWISH_PASSWORD;

  if (!email || !password) {
    throw new Error('ao vivo não configurado: faltam SWISH_EMAIL e SWISH_PASSWORD');
  }

  const r = await fetch(AUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
    signal: AbortSignal.timeout(TIMEOUT),
  });

  const d = await r.json().catch(() => ({}));

  if (!r.ok || !d.idToken) {
    const motivo = (d.error && d.error.message) || `HTTP ${r.status}`;
    throw new Error(`autenticação recusada: ${motivo}`);
  }

  const segundos = Math.max(60, (parseInt(d.expiresIn, 10) || 3600) - 120);
  token = { valor: d.idToken, exp: Date.now() + segundos * 1000 };
  return token.valor;
}

async function gql(query, variables, tentativa = 0) {
  const tk = await idToken();

  // Como no swish_client.py: um 502/503/504 é só uma ligação que calhou numa
  // réplica doente do balanceador; repetir costuma bastar.
  let r;
  for (let n = 0; n < GATEWAY_TENTATIVAS; n++) {
    r = await pedirGraphql(JSON.stringify({ query, variables }), tk);
    if (![502, 503, 504].includes(r.status) || n === GATEWAY_TENTATIVAS - 1) break;
    await new Promise((res) => setTimeout(res, 150 * (n + 1) * (0.5 + Math.random())));
  }

  if (r.status === 401 && tentativa === 0) {
    token = { valor: null, exp: 0 };
    return gql(query, variables, 1);
  }

  if (!r.ok) {
    const texto = await r.text().catch(() => '');
    throw new Error(`GraphQL ${r.status}: ${texto.slice(0, 120)}`);
  }

  return r.json();
}

// ------------------------------------------------------------------- agenda --
// Há jogo que começa já ou que devia estar a decorrer? Então a agenda refresca
// depressa para apanhar a mudança para LIVE.
export function emJanela(m, agora) {
  const quando = Date.parse(m && m.date);
  const ts = (m && m.timeStatus) || {};
  return !Number.isNaN(quando) && ts.status !== 'FINISHED'
    && quando - agora < JANELA_ANTES && agora - quando < JANELA_DEPOIS;
}

// O relay dos GitHub Actions usa isto para decidir se continua a recolher:
// jogo a decorrer ou a comecar dentro da janela. Jogos ja fechados nao o
// mantem vivo (o script ainda fica alguns minutos para publicar `terminados`).
export function haJogoParaAcompanhar(mapa, agora = Date.now()) {
  if (!mapa || !mapa.size) return false;
  for (const { m } of mapa.values()) {
    const ts = (m && m.timeStatus) || {};
    if (ts.status === 'LIVE') return true;
    if (ts.status === 'CLOSED' || ts.status === 'FINISHED') continue;
    const quando = Date.parse(m && m.date);
    if (Number.isNaN(quando)) continue;
    if (quando - agora < JANELA_ANTES && agora - quando < JANELA_DEPOIS) return true;
  }
  return false;
}

// Ultima agenda obtida da API e quando foi obtida (ms). O relay publica-a no
// retrato para o vigia saber o estado dos jogos e decidir quando acordar.
export function estadoAgenda() {
  return { mapa: agenda.mapa, em: agenda.em };
}

function haJogoNaJanela() {
  if (!agenda.mapa) return false;
  const agora = Date.now();
  for (const { m } of agenda.mapa.values()) if (emJanela(m, agora)) return true;
  return false;
}

// forcar: ignora a cache (usado pelo vigia, que precisa do estado actual).
export async function carregarAgenda(forcar = false) {
  if (!forcar && agenda.mapa && Date.now() - agenda.em < (haJogoNaJanela() ? TTL_AGENDA_JOGO : TTL_AGENDA)) {
    return agenda.mapa;
  }

  const inicio = Date.now();
  const mapa = new Map();

  // Em lotes de 4 para não abrir 16 ligações ao mesmo tempo.
  for (let i = 0; i < EQUIPAS.length; i += 4) {
    if (Date.now() - inicio > PRAZO) break;

    const lote = EQUIPAS.slice(i, i + 4);
    const respostas = await Promise.all(lote.map(async (t) => {
      try {
        const d = await gql(Q_SCHED, {
          projectKey: t.projectKey,
          competitionFid: t.compFid,
          teamFid: t.teamFid,
        });
        return { t, jogos: (d && d.data && d.data.teamMatch) || [] };
      } catch (e) {
        console.log(`agenda: ${t.id} falhou: ${e.message}`);
        return { t, jogos: [] };
      }
    }));

    for (const { t, jogos } of respostas) {
      for (const m of jogos) {
        if (m && m.fid) mapa.set(String(m.fid), { m, equipa: t });
      }
    }
  }

  if (mapa.size) agenda = { mapa, em: Date.now() };
  return agenda.mapa || mapa;
}

function campoEquipa(t) {
  return {
    id: t.id,
    nome: t.nome,
    teamFid: t.teamFid,
    compFid: t.compFid,
    competicao: t.competicao,
    epoca: t.epoca,
  };
}

// --------------------------------------------------------------- jogo atual --
async function jogoDetalhado(fid) {
  const entrada = agenda.mapa && agenda.mapa.get(String(fid));
  if (!entrada) return null;

  const t = entrada.equipa;
  const d = await gql(Q_MATCH, { projectKey: t.projectKey, fid: fid });
  const m = ((d && d.data && d.data.matchBy) || [])[0];
  if (!m) return null;

  const ts = m.timeStatus || {};
  const total = (m.scores && m.scores.total) || {};
  const stats = m.stats || {};

  const out = {
    fid: String(fid),
    status: m.status,
    inicio: m.date,
    jornada: m.roundName,
    periodo: ts.period,
    relogio: ts.time,
    casa: (m.homeTeam || {}).name,
    fora: (m.awayTeam || {}).name,
    casaFid: (m.homeTeam || {}).fid,
    foraFid: (m.awayTeam || {}).fid,
    pontos: [total.homeScore ?? 0, total.awayScore ?? 0],
    parciais: ((m.scores && m.scores.partials) || []).map((q) => [q.period, q.homeScore, q.awayScore]),
    lideranca: stats.biggestLead
      ? {
        maiorCasa: (stats.biggestLead || {}).homeTeam,
        maiorFora: (stats.biggestLead || {}).awayTeam,
        empates: stats.timesTied,
        trocas: stats.leadChanges,
      }
      : null,
    jogadores: { casa: [], fora: [] },
    accoes: [],
    eventos: [],
    equipa: campoEquipa(t),
  };

  for (const [lado, chave] of [['casa', 'homeTeam'], ['fora', 'awayTeam']]) {
    const bloco = (m.boxscore && m.boxscore[chave]) || {};
    for (const r of bloco.players || []) {
      if (!r || !r.stats) continue;
      const p = r.player || {};
      const s = r.stats;
      out.jogadores[lado].push({
        fid: p.fid,
        num: p.number,
        nome: `${p.name || ''} ${p.lastName || ''}`.trim(),
        min: s.timePlayed,
        pts: s.points,
        c2: s.inArcThrowsMade,
        c3: s.outArcThrowsMade,
        cll: s.freeThrowsMade,
        fll: s.freeThrowsFailed,
        foto: limparFoto(p.photo),
        ft: s.fouls,
        fr: s.receivedFouls,
        val: s.fibaRating,
        pm: s.plusMinus,
      });
    }
  }

  const accoes = (m.actions || []).slice().sort((a, b) => (a.period || 0) - (b.period || 0) || (a.time || 0) - (b.time || 0));
  for (const a of accoes) {
    out.accoes.push([
      a.period, a.time,
      (a.actor || {}).fid, (a.actor || {}).type,
      a.code, a.subCode, a.value, a.result, a.teamFid,
      a.createdAt, !!a.isEdited,
      a.sequence != null ? Math.trunc(a.sequence) : null,
    ]);
  }
  out.eventos = (m.events || []).map((e) => [e.code, e.createdAt])
    .sort((a, b) => String(a[1] || '').localeCompare(String(b[1] || '')));

  pontosDoFluxo(out);
  return out;
}

// O placard da Swish só atualiza no fim de cada período; o fluxo de jogo (ações)
// é em direto. Marcador, parciais, período e pontos por jogador saem da soma das ações de pontos (igual ao
// live.py e ao overlay.html). Sem ações, ficam os valores do placard.
function pontosDoFluxo(out) {
  const tot = { casa: 0, fora: 0 };
  const per = new Map();
  const porJog = new Map();
  let viu = false;
  for (const a of out.accoes) {
    if (a[4] !== 'POINTS' || !a[7]) continue;
    const lado = String(a[8]) === String(out.casaFid) ? 'casa'
      : String(a[8]) === String(out.foraFid) ? 'fora' : null;
    if (!lado) continue;
    const v = a[6] || (a[5] === 'FREE_THROW' ? 1 : a[5] === 'OUT_ARC' ? 3 : 2);
    tot[lado] += v;
    if (!per.has(a[0])) per.set(a[0], { casa: 0, fora: 0 });
    per.get(a[0])[lado] += v;
    if (a[2]) porJog.set(String(a[2]), (porJog.get(String(a[2])) || 0) + v);
    viu = true;
  }
  if (!viu) return;
  out.pontos = [tot.casa, tot.fora];
  out.parciais = [...per.entries()].sort((x, y) => x[0] - y[0]).map(([p, d]) => [p, d.casa, d.fora]);
  // Pontos por jogador (melhores marcadores) saem também das ações.
  for (const lista of Object.values(out.jogadores)) {
    for (const j of lista) j.pts = porJog.get(String(j.fid)) || 0;
  }
  // Período: um SOQ por período iniciado; sem eventos, o maior período das ações.
  const soq = out.eventos.filter((e) => e[0] === 'SOQ').length;
  const perAcc = Math.max(0, ...out.accoes.map((a) => a[0] || 0));
  out.periodo = soq || perAcc || out.periodo;
}

// ------------------------------------------------------------------ refresh --
async function atualizar() {
  let erro = null;
  const jogos = [];
  const terminados = [];

  try {
    const mapa = await carregarAgenda();
    if (!mapa.size) throw new Error('agenda vazia');

    const agora = Date.now();
    const vivos = [];
    const recentes = [];

    for (const [fid, entrada] of mapa) {
      const ts = (entrada.m && entrada.m.timeStatus) || {};
      // LIVE na agenda, ou jogo dentro da janela horária: a agenda pode estar
      // atrasada, o detalhe diz a verdade.
      if (ts.status === 'LIVE' || emJanela(entrada.m, agora)) {
        vivos.push(fid);
        continue;
      }
      // Acabado nas últimas horas: a agenda dá-o como CLOSED.
      const quando = Date.parse(entrada.m && entrada.m.date);
      if ((ts.status === 'FINISHED' || ts.status === 'CLOSED') && !Number.isNaN(quando)
        && agora - quando > 0 && agora - quando < JANELA_TERMINADOS) {
        recentes.push(fid);
      }
    }

    for (const fid of recentes) {
      try {
        let c = terminadoCache.get(fid);
        if (!c || Date.now() - c.em > TTL_TERMINADO) {
          const j = await jogoDetalhado(fid);
          c = { j: j && j.status === 'CLOSED' ? j : null, em: Date.now() };
          terminadoCache.set(fid, c);
        }
        if (c.j) terminados.push(c.j);
      } catch (e) {
        erro = `terminado ${fid}: ${e.message}`;
      }
    }

    for (const fid of vivos) {
      try {
        const j = await jogoDetalhado(fid);
        if (j && (j.status === 'LIVE' || j.estadoRelogio === 'LIVE')) {
          jogos.push(j);
          ultimoBom.set(fid, { j, em: Date.now() });
        } else if (j && j.status === 'CLOSED') {
          terminados.push(j);
        }
      } catch (e) {
        erro = `jogo ${fid}: ${e.message}`;
        // Falha pontual da plataforma: mantém o último estado bom em vez de
        // fazer o jogo desaparecer do direto.
        const ant = ultimoBom.get(fid);
        if (ant && Date.now() - ant.em < 90000) jogos.push(ant.j);
      }
    }
  } catch (e) {
    erro = e.message || String(e);
  }

  instantaneo = {
    atualizado: agoraTexto(),
    jogos,
    terminados,
    erro,
  };
  instantaneoEm = Date.now();

  return instantaneo;
}

function resposta(corpo) {
  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(corpo),
  };
}

function respostaWeb(corpo) {
  return new Response(JSON.stringify(corpo), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function paraWeb(r) {
  return new Response(r.body, { status: r.statusCode || 200, headers: r.headers });
}

// Consulta directa a API (equivalente ao live.py). No Netlify nao funciona:
// o gateway responde 502 a saida do Netlify; quem a chama e o relay dos
// GitHub Actions (scripts/relay.mjs) e o teste local scripts/check-live.mjs.
export const handlerDireto = async () => {
  try {
    const ttl = instantaneo && instantaneo.jogos.length ? TTL_VIVO : TTL_IDLE;

    if (instantaneo && Date.now() - instantaneoEm < ttl) {
      return resposta(instantaneo);
    }

    if (emCurso) {
      await emCurso.catch(() => {});
      return resposta(instantaneo || { atualizado: null, jogos: [], erro: null });
    }

    emCurso = atualizar();
    try {
      await emCurso;
    } finally {
      emCurso = null;
    }

    return resposta(instantaneo);
  } catch (e) {
    return resposta({
      atualizado: instantaneo ? instantaneo.atualizado : null,
      jogos: instantaneo ? instantaneo.jogos : [],
      erro: e.message || String(e),
    });
  }
};

// No Netlify serve o ultimo retrato publicado pelo relay em Netlify Blobs
// (store `ao-vivo`, chave `snapshot`). O retrato traz `em` (ms do relay) para
// se saber se ainda ha recolha a correr. Sem Blobs (teste local), consulta a
// API directamente.
//
// Tem de ser export default (Functions v2): as funcoes v1/Lambda-compat
// (export `handler`, como a api.mjs) nao recebem NETLIFY_BLOBS_CONTEXT, por
// isso o getStore() falha ou fica sem `uncachedEdgeURL` para leitura forte.
const TTL_SNAPSHOT = 2 * 60 * 1000;
const TTL_SNAPSHOT_VIVO = 15 * 60 * 1000;

export default async () => {
  let snap = null;
  try {
    snap = await lerBlob('snapshot');
  } catch (e) {
    console.log(`live: falha a ler o snapshot: ${e.message || e}`);
  }

  if (snap && typeof snap === 'object') {
    const em = Number(snap.em);
    const idade = Number.isFinite(em) ? Math.abs(Date.now() - em) : Infinity;
    const corpo = {
      atualizado: snap.atualizado ?? null,
      jogos: Array.isArray(snap.jogos) ? snap.jogos : [],
      terminados: Array.isArray(snap.terminados) ? snap.terminados : [],
      erro: snap.erro ?? null,
    };
    if (idade < TTL_SNAPSHOT) return respostaWeb(corpo);
    // Relay parado a meio de um jogo: mostra o ultimo estado conhecido com aviso
    // durante uns minutos, em vez de fazer o jogo desaparecer logo.
    if (corpo.jogos.length && idade < TTL_SNAPSHOT_VIVO) {
      return respostaWeb({ ...corpo, erro: corpo.erro || 'recolha em direto atrasada' });
    }
  } else if (!lojaAoVivo()) {
    return paraWeb(await handlerDireto());
  }

  // Sem recolha recente: fora de jogos o relay nao esta a correr.
  return respostaWeb({ atualizado: agoraTexto(), jogos: [], terminados: [], erro: null });
};
