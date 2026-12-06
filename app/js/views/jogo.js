import * as F from '../format.js';
import * as D from '../data.js';
import * as P from '../painel.js';
import { esc, card, vazio, linhaCmp, logo, jogadorBtn, eqLink } from '../ui.js';

const TIPO = {
  FOUL: 'Falta',
  RECEIVE: 'Falta sofrida',
  TIMEOUT: 'Timeout',
  REBOUND: 'Ressalto',
  ASSIST: 'Assistência',
  STEAL: 'Roubo',
  BLOCK: 'Desarme',
  TURNOVER: 'Perda de bola',
};

let filtro = 'todos';
let aba = 'resumo';

const ABAS = [['resumo', 'Resumo'], ['boxscore', 'Boxscore'], ['pbp', 'Play-by-play']];

function accaoTexto(a) {
  const [, , , , code, sub, val, ok] = a;
  if (code === 'POINTS') {
    if (sub === 'FREE_THROW') {
      return { txt: ok ? 'Lance livre convertido' : 'Lance livre falhado', cls: ok ? 'pts' : 'miss' };
    }
    if (sub === 'DUNK') return { txt: ok ? 'Afundanço' : 'Afundanço falhado', cls: ok ? 'pts' : 'miss' };
    const pts = val || (sub === 'OUT_ARC' ? 3 : 2);
    return { txt: `${pts} pontos${ok ? '' : ' falhados'}`, cls: ok ? 'pts' : 'miss' };
  }
  if (code === 'SWAP') return { txt: sub === 'SWAP_IN' ? 'Entra' : 'Sai', cls: 'mut' };
  return { txt: TIPO[code] || code, cls: '' };
}

// Logo e nome de uma equipa do placar; a adversária abre o cartão de resumo.
export function nomeSb(j, lado, mapaL) {
  const fid = lado === 'casa' ? j.casaFid : j.foraFid;
  const nome = lado === 'casa' ? j.casa : j.fora;
  const conteudo = `${logo(mapaL.get(String(fid)), 'tlogo-lg')}${esc(nome)}`;
  const nossa = lado === (j.emCasa ? 'casa' : 'fora');
  return nossa ? conteudo : eqLink(fid, nome, conteudo);
}

function placar(t, j) {
  const casaPts = j.jogado ? (j.emCasa ? j.meus : j.adv) : null;
  const foraPts = j.jogado ? (j.emCasa ? j.adv : j.meus) : null;
  const mapaL = D.logosEquipa(t);

  const estado = j.estado === 'LIVE'
    ? '<b>a decorrer</b>'
    : (j.estado === 'NOT_STARTED' ? 'por começar' : 'terminado');

  const parciais = (j.parciais || []).length
    ? `<div class="qt">${j.parciais.map(([p, a, b]) => `<span>P${p} <b>${a}-${b}</b></span>`).join('')}</div>`
    : '';

  return `<div class="sb">
    <div class="sb-row">
      <div class="sb-team">${nomeSb(j, 'casa', mapaL)}<small>casa</small></div>
      <div class="sb-sc">${casaPts ?? '—'}<i>–</i>${foraPts ?? '—'}</div>
      <div class="sb-team f">${nomeSb(j, 'fora', mapaL)}<small>fora</small></div>
    </div>
    <div class="sb-meta">
      ${j.jogado ? `<span class="res res-${j.resultado === 'V' ? 'v' : 'd'}">${j.resultado === 'V' ? 'Vitória' : 'Derrota'}</span>` : ''}
      ${esc(F.dataLonga(j.data))}${j.local ? ' · ' + esc(j.local) : ''}
      ${j.jornada ? ' · ' + esc(j.jornada) : ''} · ${estado}
    </div>
    ${parciais}
    ${lideranca(j)}
  </div>`;
}

export function cabecalhoBox(nome, lado) {
  return `<div class="card-h"><h2>${esc(nome)}</h2><span class="side">${lado}</span></div>`;
}

// Estatísticas manuais (data/manual.json): só o que a Swish não regista. Os
// dados oficiais da Swish têm prioridade e nunca são substituídos.
const CABECALHO_MANUAL = (lado) => [
  th(lado, 'ro', 'RO', 'Ressaltos ofensivos (manual)'),
  th(lado, 'rd', 'RD', 'Ressaltos defensivos (manual)'),
  th(lado, 'res', 'RES', 'Ressaltos totais (manual)'),
  th(lado, 'ast', 'AST', 'Assistências (manual)'),
  th(lado, 'rb', 'RB', 'Roubos de bola (manual)'),
  th(lado, 'blq', 'BLQ', 'Bloqueios (manual)'),
  th(lado, 'to', 'TO', 'Perdas de bola (manual)'),
].join('');
const LEGENDA_MANUAL = `<p class="box-leg"><b>RO / RD / RES</b> ressaltos ofensivos / defensivos / totais · <b>AST</b> assistências · <b>RB</b> roubos de bola · <b>BLQ</b> bloqueios · <b>TO</b> perdas de bola. <b>2P / 3P</b> com barra são convertidos/tentados (os tentados vêm do registo manual). Estas colunas vêm de estatísticas registadas manualmente, não são dados oficiais; onde há dados oficiais, valem os oficiais.</p>`;
const MAN = ['ro', 'rd', 'res', 'ast', 'rb', 'blq', 'to'];

// Convertidos (Swish) e, quando há falhados manuais, convertidos/tentados.
function cestos(feitos, falhados) {
  return falhados === undefined || falhados === null ? `${feitos}` : `${feitos}/${feitos + falhados}`;
}

// Só soma os falhados se todos os jogadores com lançamentos os têm.
function falhadosTotal(lista, k) {
  let t = 0;
  for (const p of lista) {
    const f = p.man && p.man[k];
    if (f === undefined || f === null) {
      if ((k === 'f2' ? p.c2 : p.c3) > 0 || !p.man) return null;
      continue;
    }
    t += f;
  }
  return t;
}

function colunasManual(p) {
  return MAN.map((k) => `<td>${p.man && p.man[k] !== null && p.man[k] !== undefined ? p.man[k] : '–'}</td>`).join('');
}

function totaisManual(lista) {
  // Se algum jogador não tem o valor (ex.: jogo só com ressaltos totais), não há total.
  return MAN.map((k) => (lista.some((p) => p.man && (p.man[k] === null || p.man[k] === undefined))
    ? '<td>–</td>'
    : `<td>${lista.reduce((s, p) => s + (p.man ? p.man[k] : 0), 0)}</td>`)).join('');
}

// --- Ordenação por coluna -------------------------------------------------
// O estado vive por tabela (`lado`) e sobrevive às re-renderizações do ao vivo.
const ORDEM = {};
const REGISTO = new Map();
const VALOR = {
  num: (p) => parseInt(p.num, 10),
  nome: (p) => p.nome || '',
  min: (p) => p.min || 0,
  pts: (p) => p.pts ?? 0,
  c2: (p) => p.c2,
  c3: (p) => p.c3,
  cll: (p) => p.cll,
  ft: (p) => p.ft,
  fr: (p) => p.fr ?? 0,
  val: (p) => p.val,
  pm: (p) => p.pm,
};

function valorOrdem(p, k) {
  let v;
  if (MAN.includes(k)) v = p.man ? p.man[k] : null;
  else v = VALOR[k] ? VALOR[k](p) : null;
  return v === undefined || (typeof v === 'number' && Number.isNaN(v)) ? null : v;
}

function ordenar(lista, o) {
  if (!o) return [...lista].sort((a, b) => (b.min || 0) - (a.min || 0) || (b.pts || 0) - (a.pts || 0));
  return [...lista].sort((a, b) => {
    const x = valorOrdem(a, o.k);
    const y = valorOrdem(b, o.k);
    if (x === null && y === null) return (b.pts || 0) - (a.pts || 0);
    if (x === null) return 1; // sem valor: sempre no fim, nos dois sentidos
    if (y === null) return -1;
    const c = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y), 'pt') : x - y;
    return c ? o.dir * c : (b.pts || 0) - (a.pts || 0);
  });
}

function th(lado, k, texto, titulo, cls = '') {
  const o = ORDEM[lado];
  const act = o && o.k === k;
  return `<th scope="col" class="sortable${act ? ' act' : ''}${cls ? ' ' + cls : ''}" data-sort="${k}" tabindex="0"
    title="${titulo} · clique para ordenar" aria-sort="${act ? (o.dir === 1 ? 'ascending' : 'descending') : 'none'}">${texto}${act ? `<span class="arrow">${o.dir === 1 ? '↑' : '↓'}</span>` : ''}</th>`;
}

function alternarOrdem(cabecalho) {
  const wrap = cabecalho.closest('.box-wrap');
  if (!wrap) return;
  const lado = wrap.dataset.box;
  const reg = REGISTO.get(lado);
  if (!reg) return;
  const k = cabecalho.dataset.sort;
  const o = ORDEM[lado];
  ORDEM[lado] = o && o.k === k ? { k, dir: -o.dir } : { k, dir: k === 'nome' || k === 'num' ? 1 : -1 };
  wrap.innerHTML = corpoBox(reg.lista, reg.iniciais, lado);
  const novo = wrap.querySelector(`[data-sort="${k}"]`);
  if (novo) novo.focus();
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const c = e.target.closest && e.target.closest('.box-wrap th[data-sort]');
    if (c) alternarOrdem(c);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const c = e.target.closest && e.target.closest('.box-wrap th[data-sort]');
    if (c) { e.preventDefault(); alternarOrdem(c); }
  });
}

export function tabelaBox(lista, iniciais = new Set(), lado = 'nos') {
  if (!lista || !lista.length) return vazio('Sem boxscore', 'Ainda não há estatísticas individuais deste jogo.');
  REGISTO.set(lado, { lista, iniciais });
  return `<div class="box-wrap" data-box="${esc(lado)}">${corpoBox(lista, iniciais, lado)}</div>`;
}

function corpoBox(lista, iniciais, lado) {
  const manual = lista.some((p) => p.man);
  const jogadores = ordenar(lista, ORDEM[lado]);
  const linhas = jogadores.map((p) => `<tr>
    <td class="pos">${esc(p.num || '-')}</td>
    <td class="name">${p.fid && lado === 'nos' ? jogadorBtn(p.fid, p.nome, p.foto) : `<span class="pname"><span>${esc(p.nome)}</span></span>`}${iniciais.has(String(p.fid)) ? ' <small class="ini" title="Cinco inicial">★</small>' : ''}</td>
    <td>${F.mmss(p.min)}</td>
    <td><b>${p.pts ?? 0}</b></td>
    <td>${cestos(p.c2, p.man && p.man.f2)}</td>
    <td>${cestos(p.c3, p.man && p.man.f3)}</td>
    <td>${p.cll}/${p.cll + p.fll}</td>
    <td class="${p.ft >= 5 ? 'f5' : p.ft === 4 ? 'f4' : ''}"${p.ft >= 5 ? ' title="Excluído por 5 faltas"' : p.ft === 4 ? ' title="4 faltas"' : ''}>${p.ft}</td>
    <td>${p.fr ?? 0}</td>
    <td>${p.val}</td>
    <td>${p.pm > 0 ? '+' : ''}${p.pm}</td>
    ${manual ? colunasManual(p) : ''}
  </tr>`).join('');

  const tt = D.totaisJogo(lista);
  const total = `<tr class="total">
    <td></td><td class="name">Total</td>
    <td>${F.mmss(tt.min)}</td><td><b>${tt.pts}</b></td>
    <td>${cestos(tt.c2, falhadosTotal(lista, 'f2'))}</td>
    <td>${cestos(tt.c3, falhadosTotal(lista, 'f3'))}</td>
    <td>${tt.cll}/${tt.cll + tt.fll}</td>
    <td>${tt.ft}</td><td>${tt.fr}</td><td>${tt.val}</td>
    <td>${tt.pm > 0 ? '+' : ''}${tt.pm}</td>
    ${manual ? totaisManual(lista) : ''}
  </tr>`;

  return `<div class="tw"><table class="box">
    <thead><tr>
      ${th(lado, 'num', '#', 'Número')}${th(lado, 'nome', 'Jogador', 'Jogador', 'name')}
      ${th(lado, 'min', 'MIN', 'Minutos jogados')}
      ${th(lado, 'pts', 'PTS', 'Pontos')}
      ${th(lado, 'c2', '2P', 'Cestos de 2 pontos convertidos')}
      ${th(lado, 'c3', '3P', 'Cestos de 3 pontos convertidos')}
      ${th(lado, 'cll', 'LL', 'Lances livres convertidos / tentados')}
      ${th(lado, 'ft', 'FT', 'Faltas cometidas')}
      ${th(lado, 'fr', 'FR', 'Faltas sofridas')}
      ${th(lado, 'val', 'VAL', 'Valorização (índice FIBA)')}
      ${th(lado, 'pm', '+/−', 'Diferença de pontos com o jogador em campo')}
      ${manual ? CABECALHO_MANUAL(lado) : ''}
    </tr></thead>
    <tbody>${linhas}${total}</tbody>
  </table></div>
  <p class="box-leg"><b>MIN</b> minutos · <b>PTS</b> pontos · <b>2P / 3P</b> cestos convertidos · <b>LL</b> lances livres convertidos/tentados · <b>FT</b> faltas cometidas · <b>FR</b> faltas sofridas · <b>VAL</b> valorização · <b>+/−</b> diferença de pontos com o jogador em campo</p>${manual ? LEGENDA_MANUAL : ''}`;
}

// Jogos sem boxscore: por realizar, terminados sem resultado ou só com o resultado.
function semDetalhe(t, j, ctx) {
  const adv = j.emCasa ? j.fora : j.casa;
  if (j.jogado) {
    return card('Só o resultado', `<div class="empty"><b>Sem boxscore nem play-by-play</b>A plataforma só tem o resultado deste jogo contra ${esc(adv)}.</div>`);
  }
  if (j.estado === 'LIVE') {
    return card('A decorrer', `<div class="empty"><b>Jogo em direto</b>
      <a href="#/${esc(ctx.epoca)}/${esc(t.id)}/ao-vivo">Abrir o marcador ao vivo →</a></div>`);
  }
  if (j.estado === 'CLOSED') {
    return card('Resultado em falta', `<div class="empty"><b>Jogo terminado, sem resultado registado</b>A plataforma ainda não tem o marcador nem as estatísticas. Os dados atualizam-se sozinhos.</div>`);
  }
  const quando = F.quando(j.data);
  return card('Jogo por realizar', `<div class="empty"><b>${esc(F.dataLonga(j.data))}${quando ? ' (' + esc(quando) + ')' : ''}</b>
    ${j.emCasa ? 'Em casa' : 'Fora'} contra ${esc(adv)}${j.local ? ' · ' + esc(j.local) : ''}.<br>As estatísticas aparecem aqui depois do jogo.</div>`);
}

export function porPeriodo(r) {
  if (!r.periodos.length) return '';
  const soma = (k) => r.periodos.reduce((s, p) => s + (p[k] || 0), 0);
  const linha = (rot, p) => `<tr><td>${rot}</td><td><b>${p.pts}</b></td><td>${p.sof}</td><td>${p.faltas}</td><td>${p.timeouts}</td></tr>`;
  return card('Por período', `<div class="tw"><table>
    <thead><tr><th scope="col">Período</th><th scope="col" title="Pontos marcados">Marc.</th>
      <th scope="col" title="Pontos sofridos">Sof.</th><th scope="col" title="Faltas cometidas">Faltas</th>
      <th scope="col" title="Timeouts pedidos">TO</th></tr></thead>
    <tbody>${r.periodos.map((p) => linha(`P${p.per}`, p)).join('')}
    <tr class="total"><td>Total</td><td><b>${soma('pts')}</b></td><td>${soma('sof')}</td><td>${soma('faltas')}</td><td>${soma('timeouts')}</td></tr>
    </tbody></table></div>`);
}

// Marcadores do Farense neste jogo: só quem pontuou, do que mais marcou para o que menos.
export function marcadores(lista) {
  const ms = (lista || []).filter((p) => (p.pts || 0) > 0)
    .sort((a, b) => (b.pts || 0) - (a.pts || 0) || (b.min || 0) - (a.min || 0));
  if (!ms.length) return '';
  const linhas = ms.map((p) => `<tr>
    <td class="name">${p.fid ? jogadorBtn(p.fid, p.nome, p.foto) : `<span class="pname"><span>${esc(p.nome)}</span></span>`}</td>
    <td><b>${p.pts}</b></td><td>${p.c2}</td><td>${p.c3}</td><td>${p.cll}/${p.cll + p.fll}</td>
  </tr>`).join('');
  return card('Marcadores', `<div class="tw"><table>
    <thead><tr><th scope="col" class="name">Jogador</th>
      <th scope="col" title="Pontos">PTS</th>
      <th scope="col" title="Cestos de 2 pontos convertidos">2P</th>
      <th scope="col" title="Cestos de 3 pontos convertidos">3P</th>
      <th scope="col" title="Lances livres convertidos / tentados">LL</th></tr></thead>
    <tbody>${linhas}</tbody></table></div>`);
}

// Linha única no placar, da perspectiva do Farense.
function lideranca(j) {
  const l = j.lideranca;
  if (!l) return '';
  const nomeAdv = j.emCasa ? j.fora : j.casa;
  const nos = j.emCasa ? l.maiorCasa : l.maiorFora;
  const eles = j.emCasa ? l.maiorFora : l.maiorCasa;
  const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;
  const fim = l.empates || l.trocas
    ? `${plural(l.empates || 0, 'empate', 'empates')} · ${plural(l.trocas || 0, 'troca de liderança', 'trocas de liderança')}`
    : 'sem empates nem trocas de liderança';
  return `<div class="sb-lid">Maior vantagem: Farense ${nos ?? 0} · ${esc(nomeAdv)} ${eles ?? 0} · ${fim}</div>`;
}

function pbp(j, nomes) {
  if (!j.accoes || !j.accoes.length) {
    return vazio('Sem play-by-play', 'Este jogo não tem registo de acções.');
  }

  // Só as acções do Farense; as do adversário contam apenas para o marcador.
  const meu = String(j.emCasa ? j.casaFid : j.foraFid);
  let nos = 0;
  let eles = 0;
  const linhas = [];

  for (const it of D.cronologia(j)) {
    if (it.marco) {
      if (filtro === 'todos') {
        linhas.push(`<tr class="marco">
          <td class="per">${it.per ? 'P' + it.per : ''}</td>
          <td class="t">${esc((it.em || '').slice(11, 16))}</td>
          <td colspan="3" class="name">${esc(it.texto)}</td>
        </tr>`);
      }
      continue;
    }
    const a = it.a;
    const [per, t, fid, tipoActor, code, sub, val, ok] = a;
    const eq = String(a[8]);
    const emCasa = eq === String(j.casaFid);

    if (code === 'POINTS' && ok) {
      if (eq === meu) nos += val || 0;
      else eles += val || 0;
    }
    if (eq !== meu) continue;

    const mostra = filtro === 'todos'
      || (filtro === 'cestos' && code === 'POINTS')
      || (filtro === 'faltas' && (code === 'FOUL' || code === 'RECEIVE'))
      || (filtro === 'subs' && code === 'SWAP');
    if (!mostra) continue;

    const { txt, cls } = accaoTexto(a);
    let nome = nomes[String(fid)];
    if (!nome) nome = tipoActor === 'TEAM' ? (emCasa ? j.casa : j.fora) : '—';

    linhas.push(`<tr class="${cls}">
      <td class="per">P${per}</td>
      <td class="t" title="registado às ${esc((a[9] || '').slice(11, 19))}">${F.relogioMs(t)}</td>
      <td class="name">${esc(nome)}</td>
      <td>${esc(txt)}${a[10] ? ' <small class="ed" title="corrigida pela mesa">✎</small>' : ''}</td>
      <td class="sc">${code === 'POINTS' && ok ? `${nos}-${eles}` : ''}</td>
    </tr>`);
  }

  if (!linhas.length) return vazio('Sem acções neste filtro');

  return `<div class="pbp"><table>
    <thead><tr>
      <th scope="col">P</th><th scope="col">Tempo</th><th scope="col" class="name">Jogador</th>
      <th scope="col">Acção</th><th scope="col">Marcador</th>
    </tr></thead>
    <tbody id="pbp-body">${linhas.join('')}</tbody>
  </table></div>`;
}

export default {
  render(t, ctx) {
    const j = D.jogo(t, ctx.param);
    if (!j) return vazio('Jogo não encontrado', 'Este jogo não pertence a esta equipa.');

    filtro = 'todos';
    aba = 'resumo';
    const r = D.resumoFarense(j);
    const nomes = D.nomesJogo(j);

    const corpo = j.detalhe
      ? `<div class="seg abas-jogo" role="tablist" aria-label="Secções do jogo" style="margin-top:14px">
           ${ABAS.map(([k, n]) => `<button type="button" role="tab" id="aba-${k}" data-aba="${k}" aria-controls="painel-${k}"
             aria-selected="${aba === k}" class="${aba === k ? 'on' : ''}">${n}</button>`).join('')}
         </div>
         <div data-painel="resumo" id="painel-resumo" role="tabpanel" aria-labelledby="aba-resumo">
         ${(j.accoes || []).length ? `<div style="margin-top:14px">${P.painelHTML(j)}</div>` : ''}
         ${(j.accoes || []).length ? P.extrasHTML(j) : ''}
         <div class="grid grid-2" style="margin-top:14px">${marcadores(j.emCasa ? j.jogadores.casa : j.jogadores.fora)}${porPeriodo(r)}</div>
         </div>
         <div data-painel="boxscore" id="painel-boxscore" role="tabpanel" aria-labelledby="aba-boxscore" hidden>
         <div style="margin-top:14px">${card(null, cabecalhoBox('SC Farense', j.emCasa ? 'casa' : 'fora') + tabelaBox(j.emCasa ? j.jogadores.casa : j.jogadores.fora, r.iniciais))}</div>
         </div>
         <div data-painel="pbp" id="painel-pbp" role="tabpanel" aria-labelledby="aba-pbp" hidden>
         <div class="card" style="margin-top:14px">
           <div class="card-h">
             <h2>Play-by-play</h2>
             <div class="seg seg-sm" role="group" aria-label="Filtrar acções">
               ${[['todos', 'Tudo'], ['cestos', 'Cestos'], ['faltas', 'Faltas'], ['subs', 'Subs']]
                 .map(([k, n]) => `<button type="button" data-pbp="${k}" class="${filtro === k ? 'on' : ''}">${n}</button>`).join('')}
             </div>
           </div>
           <div id="pbp-wrap">${pbp(j, nomes)}</div>
         </div>
         </div>`
      : `<div style="margin-top:14px">${semDetalhe(t, j, ctx)}</div>`;

    return `<a class="voltar" href="#/${esc(ctx.epoca)}/${esc(t.id)}/jogos">← Jogos</a>
      ${placar(t, j)}
      ${corpo}`;
  },

  mount(root, t, ctx) {
    const j = D.jogo(t, ctx.param);
    if (!j) return;
    let limpaLigacoes = ligar(root, t, j);
    const parar = seguirDireto(root, t, ctx, j, () => {
      // Redesenha com os dados de direto, mantendo a aba e o filtro escolhidos.
      limpaLigacoes();
      const alvo = root.querySelector('#vista');
      if (!alvo) return;
      const abaAtual = aba;
      const filtroAtual = filtro;
      alvo.innerHTML = this.render(t, ctx);
      aba = abaAtual;
      limpaLigacoes = ligar(root, t, j);
      if (filtroAtual !== 'todos') {
        const b = root.querySelector(`[data-pbp="${filtroAtual}"]`);
        if (b) b.click();
      }
    });
    return () => { parar(); limpaLigacoes(); };
  },
};

// Início do jogo como instante local: o texto acaba em Z mas é a hora do
// pavilhão, por isso lê-se pelos componentes, sem converter fusos.
function inicioLocal(iso) {
  const p = F.partes(iso);
  return p ? new Date(p.a, p.m, p.d, p.h || 0, p.mi || 0).getTime() : NaN;
}

// O JSON só é regenerado de tempos a tempos. Se o jogo já devia ter começado e
// o JSON ainda não o dá por terminado, o /api/live (sem cache) completa o que
// falta: marcador, parciais, boxscore e play-by-play. Quando o jogo desaparece
// do direto depois de lá ter estado, fica como terminado com o último marcador.
function seguirDireto(root, t, ctx, j, redesenhar) {
  const ini = inicioLocal(j.data);
  const agora = Date.now();
  if (j.estado === 'CLOSED' || !(agora >= ini - 15 * 60e3 && agora <= ini + 5 * 3600e3)) return () => {};

  let parado = false;
  let timer = null;
  let visto = false;

  async function tick() {
    if (parado) return;
    let vivo = false;
    try {
      const r = await fetch('/api/live', { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      // Resposta com erro da plataforma: não diz nada sobre o jogo.
      if (d.erro && !(d.jogos || []).length) throw new Error(d.erro);
      const l = (d.jogos || []).concat(d.terminados || []).find((x) => String(x.fid) === String(j.fid));
      if (l) {
        visto = true;
        vivo = l.status === 'LIVE';
        const [pc, pf] = l.pontos || [0, 0];
        Object.assign(j, {
          estado: l.status === 'LIVE' ? 'LIVE' : (l.status || j.estado),
          jogado: true,
          meus: j.emCasa ? pc : pf,
          adv: j.emCasa ? pf : pc,
          parciais: l.parciais || j.parciais,
          lideranca: l.lideranca || j.lideranca,
          jogadores: l.jogadores || j.jogadores,
          accoes: l.accoes || j.accoes,
          eventos: l.eventos || j.eventos,
          detalhe: true,
        });
        j.resultado = j.meus > j.adv ? 'V' : 'D';
        redesenhar();
      } else if (visto) {
        // Saiu do direto: acabou. Mantém o último marcador até o JSON chegar.
        j.estado = 'CLOSED';
        redesenhar();
        parado = true;
        return;
      }
    } catch { /* sem direto: mantém o que a página já mostra */ }
    if (!parado) timer = setTimeout(tick, vivo ? 4000 : 25000);
  }

  tick();
  return () => { parado = true; clearTimeout(timer); };
}

// Liga abas, filtro do play-by-play e painel do jogo já desenhado.
function ligar(root, t, j) {
  if (!j.detalhe) return () => {};
  const nomes = D.nomesJogo(j);
    const limpar = P.montar(root, () => [j]);

    const abas = [...root.querySelectorAll('[data-aba]')];
    const mostrar = (k) => {
      aba = k;
      abas.forEach((b) => {
        const on = b.dataset.aba === k;
        b.classList.toggle('on', on);
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
      });
      root.querySelectorAll('[data-painel]').forEach((p) => { p.hidden = p.dataset.painel !== k; });
    };
    abas.forEach((b, i) => {
      b.addEventListener('click', () => mostrar(b.dataset.aba));
      b.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        const prox = abas[(i + d + abas.length) % abas.length];
        mostrar(prox.dataset.aba);
        prox.focus();
      });
    });
    mostrar(aba);

    root.querySelectorAll('[data-pbp]').forEach((b) => {
      b.addEventListener('click', () => {
        filtro = b.dataset.pbp;
        root.querySelectorAll('[data-pbp]').forEach((x) => x.classList.toggle('on', x === b));
        const wrap = root.querySelector('#pbp-wrap');
        if (wrap) wrap.innerHTML = pbp(j, nomes);
      });
    });

    return limpar;
}
