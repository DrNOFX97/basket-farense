// Carregamento e derivação de dados. Tudo o que as vistas precisam de calcular
// a partir do JSON vive aqui, para não haver contas espalhadas pelo interface.

import { accoesOrdenadas } from './analise.js';

let DADOS = null;

// Uma segunda tentativa cobre falhas de rede transitórias; o erro final diz
// qual foi a causa (rede, resposta do servidor ou JSON inválido).
async function pedir() {
  let r;
  try {
    r = await fetch('/data/farense.json', { cache: 'no-cache' });
  } catch {
    throw new Error('não foi possível contactar o servidor (verifica a ligação à Internet)');
  }
  if (!r.ok) throw new Error(`o servidor respondeu ${r.status} ao pedir data/farense.json`);
  try {
    return await r.json();
  } catch {
    throw new Error('o ficheiro de dados está corrompido (JSON inválido)');
  }
}

async function pedirFotos() {
  try {
    const r = await fetch('/fotos/fotos.json', { cache: 'no-cache' });
    if (!r.ok) return null;
    const mapa = await r.json();
    return mapa && typeof mapa === 'object' ? mapa : null;
  } catch {
    return null;
  }
}

// As fotos manuais têm prioridade sobre as que vierem da API.
function aplicarFotos(d, mapa) {
  if (!mapa) return;
  for (const ep of d.epocas || []) {
    for (const t of ep.equipas || []) {
      for (const p of t.plantel || []) {
        const f = mapa[String(p.fid)];
        if (f) p.foto = f;
      }
      for (const j of t.jogos || []) {
        for (const lado of ['casa', 'fora']) {
          for (const p of (j.jogadores && j.jogadores[lado]) || []) {
            const f = mapa[String(p.fid)];
            if (f) p.foto = f;
          }
        }
      }
    }
  }
}

export async function carregar() {
  try {
    DADOS = await pedir();
  } catch {
    await new Promise((res) => setTimeout(res, 800));
    DADOS = await pedir();
  }
  aplicarFotos(DADOS, await pedirFotos());
  if (!DADOS.epocas || !DADOS.epocas.length) throw new Error('o ficheiro de dados está vazio');
  return DADOS;
}

export function dados() { return DADOS; }

export function epocas() { return DADOS ? DADOS.epocas : []; }

export function epoca(id) {
  return epocas().find((e) => e.id === id) || null;
}

export function equipa(epocaId, equipaId) {
  const e = epoca(epocaId);
  return e ? e.equipas.find((t) => t.id === equipaId) || null : null;
}

export function equipaPorFid(epocaId, fid) {
  const e = epoca(epocaId);
  if (!e) return null;
  return e.equipas.find((t) => t.teamFid === String(fid)) || null;
}

// Primeira época com jogos realizados (a mais recente), e a primeira equipa.
export function arranque() {
  const lista = epocas();
  const e = lista[lista.length - 1] || lista[0];
  return { epoca: e.id, equipa: e.equipas[0].id };
}

export function realizados(t) {
  return t.jogos.filter((j) => j.jogado);
}

export function futuros(t) {
  return t.jogos.filter((j) => !j.jogado);
}

// Próximo jogo: por jogar e com data de hoje em diante. A data vem da fonte
// como texto local (sem fusos), por isso compara-se o dia como texto. Jogos
// por jogar com data já passada (adiados ou erros da fonte) não contam.
// `excluir`: conjunto de fids a ignorar (jogos ao vivo, que já têm o seu bloco).
export function proximoJogo(t, excluir) {
  const d = new Date();
  const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const f = futuros(t).filter((j) => (!j.data || String(j.data).slice(0, 10) >= hoje)
    && !(excluir && excluir.has(String(j.fid))));
  return f.length ? f[0] : null;
}

// Marcos do jogo (início/fim de períodos) intercalados com as acções, por ordem.
// Com teamFid só entram as acções dessa equipa. Cada item: {marco, texto, per} ou {a: acção}. O período de cada marco vem da
// contagem de inícios de período (SOQ), porque o evento não o traz.
const MARCOS = {
  SOM: () => 'Início do jogo',
  SOQ: (p) => `Início do período ${p}`,
  EOQ: (p) => `Fim do período ${p}`,
  EOM: () => 'Fim do jogo',
  CLOSE: () => 'Ata fechada',
  DEFER: () => 'Jogo adiado',
};

// O campo "tempo" das acções é o que falta no período (600000 no início, 0 no
// fim), por isso a ordem cronológica é tempo decrescente dentro do período.
export { accoesOrdenadas };

// Leitura do jogo só do lado do Farense: cinco inicial, destaques e totais por período.
export function resumoFarense(j) {
  const lado = j.emCasa ? 'casa' : 'fora';
  const meu = String(j.emCasa ? j.casaFid : j.foraFid);
  const jog = (j.jogadores && j.jogadores[lado]) || [];
  const minhas = accoesOrdenadas(j).filter((a) => String(a[8]) === meu);

  // O cinco inicial entra em campo no relógio de abertura do 1.º período.
  const entradas = minhas.filter((a) => a[0] === 1 && a[4] === 'SWAP' && a[5] === 'SWAP_IN');
  const abertura = Math.max(0, ...entradas.map((a) => a[1] || 0));
  const iniciais = new Set(entradas.filter((a) => (a[1] || 0) === abertura).map((a) => String(a[2])));

  const melhor = (k) => jog.reduce((m, p) => ((p[k] || 0) > (m ? m[k] || 0 : -Infinity) ? p : m), null);
  const periodos = (j.parciais || []).map(([per, casa, fora]) => ({
    per,
    pts: j.emCasa ? casa : fora,
    sof: j.emCasa ? fora : casa,
    faltas: minhas.filter((a) => a[0] === per && a[4] === 'FOUL').length,
    timeouts: minhas.filter((a) => a[0] === per && a[4] === 'TIMEOUT').length,
  }));

  return {
    iniciais,
    periodos,
    destaques: { pts: melhor('pts'), val: melhor('val'), pm: melhor('pm') },
  };
}

export function cronologia(j, teamFid = null) {
  const acts = accoesOrdenadas(j).filter((a) => !teamFid || String(a[8]) === String(teamFid));
  const antes = new Map();
  const depois = new Map();
  const inicio = [];
  const fim = [];
  let per = 0;
  for (const [code, em] of j.eventos || []) {
    const f = MARCOS[code];
    if (!f) continue;
    if (code === 'SOQ') per += 1;
    const m = { marco: code, texto: f(per), per, em };
    if (code === 'SOM') inicio.push(m);
    else if (code === 'SOQ') antes.set(per, m);
    else if (code === 'EOQ') depois.set(per, m);
    else fim.push(m);
  }
  const out = [...inicio];
  const pers = [...new Set([...acts.map((a) => a[0]), ...antes.keys(), ...depois.keys()])]
    .filter((p) => p != null).sort((a, b) => a - b);
  for (const p of pers) {
    if (antes.has(p)) out.push(antes.get(p));
    for (const a of acts) if (a[0] === p) out.push({ a });
    if (depois.has(p)) out.push(depois.get(p));
  }
  return out.concat(fim);
}

export function ultimoJogo(t) {
  const r = realizados(t);
  return r.length ? r[r.length - 1] : null;
}

export function forma(t, n = 5) {
  return realizados(t).slice(-n);
}

// Jogo acabado que o JSON ainda não tem (ou tem a meio, como LIVE com parciais):
// completa-o em memória com o que o /api/live devolveu em "terminados"
// (resultado, parciais, boxscore, ações). Devolve true se mudou alguma coisa.
export function fecharComDireto(ep, l) {
  if (!l || l.status !== 'CLOSED') return false;
  const t = equipa(ep.id, l.equipa && l.equipa.id) || equipaPorFid(ep.id, l.equipa && l.equipa.teamFid);
  const j = t && jogo(t, l.fid);
  if (!j || j.estado === 'CLOSED') return false;
  const [pc, pf] = l.pontos || [0, 0];
  Object.assign(j, {
    estado: 'CLOSED', jogado: true,
    meus: j.emCasa ? pc : pf, adv: j.emCasa ? pf : pc,
    parciais: l.parciais || j.parciais, lideranca: l.lideranca || j.lideranca,
    jogadores: l.jogadores || j.jogadores, accoes: l.accoes || j.accoes,
    eventos: l.eventos || j.eventos, detalhe: true,
  });
  j.resultado = j.meus > j.adv ? 'V' : 'D';
  return true;
}

export function jogo(t, fid) {
  return t.jogos.find((j) => String(j.fid) === String(fid)) || null;
}

// Agrega as linhas de todos os boxscores do jogador na época.
export function statsPlantel(t) {
  const mapa = new Map();
  const campos = ['min', 'pts', 'c2', 'f2', 'c3', 'f3', 'cll', 'fll', 'ft', 'fr', 'val', 'pm'];

  for (const j of t.jogos) {
    if (!j.detalhe) continue;
    const lado = String(j.casaFid) === String(t.teamFid) ? 'casa' : 'fora';
    for (const p of (j.jogadores && j.jogadores[lado]) || []) {
      let a = mapa.get(p.fid);
      if (!a) {
        a = { fid: p.fid, nome: p.nome, num: p.num, foto: p.foto || null, j: 0 };
        for (const k of campos) a[k] = 0;
        mapa.set(p.fid, a);
      }
      a.j += 1;
      for (const k of campos) a[k] += p[k] || 0;
      if (p.num && !a.num) a.num = p.num;
      if (p.foto && !a.foto) a.foto = p.foto;
    }
  }

  // Junta quem está no plantel mas ainda não jogou.
  for (const p of t.plantel || []) {
    if (!mapa.has(p.fid)) {
      const a = { fid: p.fid, nome: p.nome, num: p.num, foto: p.foto || null, j: 0 };
      for (const k of campos) a[k] = 0;
      mapa.set(p.fid, a);
    } else {
      const a = mapa.get(p.fid);
      if (!a.nome) a.nome = p.nome;
      if (!a.foto) a.foto = p.foto || null;
    }
  }

  const lista = [...mapa.values()].map((a) => ({
    ...a,
    ppg: a.j ? a.pts / a.j : 0,
    mpg: a.j ? a.min / a.j : 0,
    valpg: a.j ? a.val / a.j : 0,
    // A plataforma não registra lançamentos de campo falhados: só existem
    // convertidos. Tentativas de 2 e 3 pontos são desconhecidas.
    t2: null,
    t3: null,
    tll: a.cll + a.fll,
    p2: null,
    p3: null,
    pll: a.cll + a.fll ? a.cll / (a.cll + a.fll) : null,
    tca: null,
    tct: a.c2 + a.c3 + a.cll,
  }));

  lista.sort((x, y) => y.pts - x.pts || y.j - x.j || x.nome.localeCompare(y.nome));
  return lista;
}

// Estatísticas registadas à mão (JT Ball Stats, campo `man` de cada jogador).
// A Swish vence sempre: convertidos e pontos vêm dela; do manual entram só
// falhados, ressaltos, assistências, roubos, bloqueios e perdas. Tudo o que não
// tem registo fica null (a interface mostra "–"), nunca 0.
const novoMan = () => ({ jm: 0, pts: 0, c2: 0, f2: 0, c3: 0, f3: 0, res: 0, ast: 0, rb: 0, blq: 0, to: 0 });

function acumularMan(a, p) {
  a.jm += 1;
  a.pts += p.pts || 0;
  a.c2 += p.c2 || 0; a.c3 += p.c3 || 0;
  a.f2 += p.man.f2 || 0; a.f3 += p.man.f3 || 0;
  for (const k of ['res', 'ast', 'rb', 'blq', 'to']) a[k] += p.man[k] || 0;
}

// Percentagens e médias a partir dos totais acumulados (null sem jogos/tentativas).
export function derivadasMan(a) {
  if (!a || !a.jm) return null;
  const pct = (c, f) => (c + f ? c / (c + f) : null);
  return {
    ...a,
    rpj: a.res / a.jm, apj: a.ast / a.jm, rbpj: a.rb / a.jm, bpj: a.blq / a.jm, topj: a.to / a.jm,
    t2: a.c2 + a.f2, t3: a.c3 + a.f3,
    p2: pct(a.c2, a.f2), p3: pct(a.c3, a.f3), pc: pct(a.c2 + a.c3, a.f2 + a.f3),
  };
}

// Totais da equipa num jogo com dados manuais; null se o jogo não os tem.
export function manualJogo(t, j) {
  if (!j || !j.detalhe || !j.jogadores) return null;
  const lado = String(j.casaFid) === String(t.teamFid) ? 'casa' : 'fora';
  const a = novoMan();
  for (const p of j.jogadores[lado] || []) if (p.man) acumularMan(a, p);
  if (!a.jm) return null;
  return { ...a, t2: a.c2 + a.f2, t3: a.c3 + a.f3 };
}

// Modelo completo para as vistas: por jogador (acumulado), da equipa (acumulado)
// e jogo a jogo. null se a equipa não tem nenhum jogo com dados manuais.
export function statsManual(t) {
  const porJogo = [];
  const equipa = novoMan();
  const jogadores = new Map();
  for (const j of t.jogos) {
    if (!j.jogado) continue;
    const m = manualJogo(t, j);
    porJogo.push({
      fid: j.fid, data: j.data, jornada: j.jornada, emCasa: j.emCasa,
      adv: j.emCasa ? j.fora : j.casa, resultado: j.resultado, man: m,
    });
    if (!m) continue;
    const lado = String(j.casaFid) === String(t.teamFid) ? 'casa' : 'fora';
    for (const p of j.jogadores[lado] || []) {
      if (!p.man) continue;
      acumularMan(equipa, p);
      let a = jogadores.get(String(p.fid));
      if (!a) { a = novoMan(); jogadores.set(String(p.fid), a); }
      acumularMan(a, p);
    }
  }
  const jogos = porJogo.filter((g) => g.man).length;
  if (!jogos) return null;
  porJogo.sort((x, y) => String(x.data).localeCompare(String(y.data)));
  return {
    jogos,
    jogados: porJogo.length,
    porJogo,
    equipa: { ...derivadasMan({ ...equipa, jm: jogos }), jm: jogos },
    jogador: (fid) => derivadasMan(jogadores.get(String(fid))),
  };
}

// Totais de uma equipa num jogo, a partir do boxscore.
export function totaisJogo(lista) {
  const t = { pts: 0, c2: 0, f2: 0, c3: 0, f3: 0, cll: 0, fll: 0, ft: 0, fr: 0, val: 0, pm: 0, min: 0 };
  for (const p of lista || []) {
    for (const k of Object.keys(t)) t[k] += p[k] || 0;
  }
  t.tca = null;
  t.tct = t.c2 + t.c3 + t.cll;
  t.p2 = null;
  t.p3 = null;
  t.pll = t.cll + t.fll ? t.cll / (t.cll + t.fll) : null;
  return t;
}

// Totais da equipa na época, somando os boxscores jogo a jogo.
// Só os lances livres têm convertidos e falhados. A fonte não regista
// lançamentos de campo falhados (nem no boxscore nem no log de ações), por isso
// não há percentagem de campo: 2P e 3P são apenas convertidos.
export function totaisEquipa(t) {
  const lista = statsPlantel(t);
  const s = (k) => lista.reduce((x, a) => x + (a[k] || 0), 0);
  const c2 = s('c2'); const f2 = s('f2');
  const c3 = s('c3'); const f3 = s('f3');
  const cll = s('cll'); const fll = s('fll');
  return {
    c2, f2, c3, f3, cll, fll,
    t2: null, t3: null, tll: cll + fll,
    p2: null,
    p3: null,
    pll: cll + fll ? cll / (cll + fll) : null,
    pts: s('pts'), ft: s('ft'), fr: s('fr'), val: s('val'), pm: s('pm'),
    min: s('min'),
    boxscores: t.jogos.filter((j) => j.detalhe).length,
    jogados: t.jogos.filter((j) => j.jogado).length,
  };
}

// Nomes dos jogadores das duas equipas, para traduzir as acções.
export function nomesJogo(j) {
  const mapa = {};
  for (const lado of ['casa', 'fora']) {
    for (const p of (j.jogadores && j.jogadores[lado]) || []) {
      if (p.fid) mapa[String(p.fid)] = p.nome;
    }
  }
  return mapa;
}

// Logos por fid: o próprio clube e os adversários que constam da classificação.
// É a única fonte de logos no JSON; os jogos só trazem nomes e fids.
export function logosEquipa(t) {
  const mapa = new Map();
  if (t.logo) mapa.set(String(t.teamFid), t.logo);
  for (const g of t.classificacao || []) {
    for (const l of g.linhas || []) {
      if (l.logo) mapa.set(String(l.fid), l.logo);
    }
  }
  return mapa;
}

// Pontos de classificação: 2 por vitória e 1 por derrota (regra da FPB).
// A fonte não publica este campo, por isso é derivado do registo.
function pontosClassificacao(l) {
  if (l.pts != null) return l.pts;
  if (l.v == null && l.d == null) return null;
  return 2 * (l.v || 0) + (l.d || 0);
}

// Classificação: devolve o grupo e as linhas, com a equipa marcada.
export function classificacao(t) {
  const g = (t.classificacao || [])[0];
  if (!g) return null;
  return {
    grupo: g.grupo,
    linhas: (g.linhas || []).map((l) => ({
      ...l,
      eu: String(l.fid) === String(t.teamFid),
      pts: pontosClassificacao(l),
    })),
  };
}

export function posicao(t) {
  const c = classificacao(t);
  if (!c) return null;
  const l = c.linhas.find((x) => x.eu);
  return l ? l.pos : null;
}

// Jogos em que o jogador consta do boxscore, por ordem de data, com os números
// de cada um. Serve o cartão de jogador (evolução jogo a jogo).
export function jogosJogador(t, fid) {
  const out = [];
  for (const j of t.jogos) {
    if (!j.detalhe) continue;
    const emCasa = String(j.casaFid) === String(t.teamFid);
    const lista = (j.jogadores && j.jogadores[emCasa ? 'casa' : 'fora']) || [];
    const p = lista.find((x) => String(x.fid) === String(fid));
    if (!p) continue;
    out.push({
      fid: j.fid, data: j.data, jornada: j.jornada, emCasa,
      adv: emCasa ? j.fora : j.casa, resultado: j.resultado,
      pts: p.pts || 0, val: p.val || 0, min: p.min || 0, ft: p.ft || 0,
      cll: p.cll || 0, fll: p.fll || 0, c2: p.c2 || 0, c3: p.c3 || 0,
      man: p.man || null,
    });
  }
  out.sort((a, b) => String(a.data).localeCompare(String(b.data)));
  return out.map((g, i) => {
    const m = /(\d+)/.exec(g.jornada || '');
    return { ...g, rot: `J${m ? m[1] : i + 1}` };
  });
}
