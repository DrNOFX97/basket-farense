// Cartão de jogador: foto, número, escalão, números da época e evolução
// jogo a jogo. Abre num <dialog>: sheet de baixo em telemóvel (com puxador para
// arrastar), painel lateral em tablet/desktop. O <dialog> trata do foco preso,
// do Esc e do aria-modal; aqui trata-se de devolver o foco a quem o abriu.

import * as D from './data.js';
import * as F from './format.js';
import * as G from './charts.js';
import * as M from './manual.js';
import { esc, avatar, vazio } from './ui.js';

const METRICAS = [['pts', 'Pontos'], ['val', 'Valorização'], ['min', 'Minutos'], ['ft', 'Faltas']];

let dlg = null;
let gatilho = null;
let estado = { t: null, epoca: null, fid: null, metrica: 'pts', ordemMan: { k: 'data', dir: 1 } };
let obs = null;

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');

// HTML do conteúdo do cartão. Puro (sem DOM), para o teste de fumo.
// Jogo a jogo do registo manual, ordenável por coluna. Jogos sem registo ficam
// sempre no fim; a linha de total fica sempre em baixo.
const COLS_MAN = [
  { k: 'data', t: 'Jogo', cls: 'name' },
  { k: 'res', t: 'RT' }, { k: 'ast', t: 'AST' }, { k: 'rb', t: 'RB' }, { k: 'blq', t: 'BLQ' }, { k: 'to', t: 'TO' },
  { k: 'c2', t: '2P' }, { k: 'c3', t: '3P' }, { k: 'pc', t: 'Campo%' },
];

function valorManJogo(g, k) {
  if (k === 'data') return String(g.data);
  if (!g.man) return null;
  if (k === 'c2') return g.c2;
  if (k === 'c3') return g.c3;
  if (k === 'pc') {
    const tot = g.c2 + g.man.f2 + g.c3 + g.man.f3;
    return tot ? (g.c2 + g.c3) / tot : null;
  }
  return g.man[k] ?? null;
}

export function tabelaManualHTML(jogos, mj, ordem = { k: 'data', dir: 1 }) {
  const { k, dir } = ordem;
  const lista = [...jogos].sort((x, y) => {
    const vx = valorManJogo(x, k); const vy = valorManJogo(y, k);
    if (vx === null && vy === null) return String(x.data).localeCompare(String(y.data));
    if (vx === null) return 1;
    if (vy === null) return -1;
    if (typeof vx === 'string') return dir * vx.localeCompare(vy);
    return vx === vy ? String(x.data).localeCompare(String(y.data)) : dir * (vx - vy);
  });
  const cab = COLS_MAN.map((c) => {
    const act = k === c.k;
    return `<th scope="col" class="sortable ${act ? 'act' : ''} ${c.cls || ''}" data-sort-jc="${c.k}"
      aria-sort="${act ? (dir === 1 ? 'ascending' : 'descending') : 'none'}">${c.t}${act ? `<span class="arrow">${dir === 1 ? '↑' : '↓'}</span>` : ''}</th>`;
  }).join('');
  const linhas = lista.map((g) => `<tr><td class="name">${esc(g.rot)} · ${g.emCasa ? '' : '@ '}${esc(g.adv)}</td>${M.celulas(g.man ? { ...g.man, c2: g.c2, c3: g.c3 } : null)}</tr>`).join('');
  return `<div class="tw"><table class="box">
    <thead><tr>${cab}</tr></thead>
    <tbody>${linhas}${mj ? `<tr class="total"><td class="name">Total</td>${M.celulas(mj)}</tr>` : ''}</tbody>
  </table></div>`;
}

export function cartaoHTML(t, epocaId, fid, metrica = 'pts', ordemMan = { k: 'data', dir: 1 }) {
  const a = D.statsPlantel(t).find((x) => String(x.fid) === String(fid));
  if (!a) return vazio('Jogador não encontrado', 'Este jogador não consta do plantel.');
  const jogos = D.jogosJogador(t, fid);

  const kpi = (rotulo, valor, sub = '') => `<div class="kpi"><span>${rotulo}</span><b>${valor}</b>${sub ? `<span class="kpi-v">${sub}</span>` : ''}</div>`;
  const kpis = a.j
    ? `<div class="kpis kpis-sm">
        ${kpi('Jogos', a.j)}
        ${kpi('Pontos', a.pts, `${F.num(a.ppg, 1)} por jogo`)}
        ${kpi('Minutos', F.mmss(a.mpg), 'por jogo')}
        ${kpi('Valorização', a.val, `${F.num(a.valpg, 1)} por jogo`)}
        ${kpi('Lances livres', `${a.cll}/${a.tll}`, `${a.cll} convertidos · ${a.fll} falhados`)}
        ${kpi('% lances livres', a.tll ? pct(a.cll, a.tll) : '—')}
        ${kpi('Faltas', a.ft, `${F.num(a.ft / a.j, 1)} por jogo`)}
        ${kpi('2 e 3 pontos', `${a.c2} · ${a.c3}`, 'convertidos')}
      </div>`
    : '<div class="empty"><b>Ainda sem jogos</b>Está inscrito, mas ainda não consta de nenhum boxscore.</div>';

  // Registo manual (JT Ball Stats): acumulado e jogo a jogo; "–" sem registo.
  const man = D.statsManual(t);
  const mj = man ? man.jogador(fid) : null;
  const v = (x) => (mj ? x : M.NADA);
  const manualKpis = man && a.j
    ? `<h3 class="jc-h">Registo manual · acumulado</h3>
       <div class="kpis kpis-sm">
        ${kpi('Ressaltos', v(mj && mj.res), mj ? `${F.num(mj.rpj, 1)} por jogo` : 'sem registo')}
        ${kpi('Assistências', v(mj && mj.ast), mj ? `${F.num(mj.apj, 1)} por jogo` : '')}
        ${kpi('Roubos de bola', v(mj && mj.rb), mj ? `${F.num(mj.rbpj, 1)} por jogo` : '')}
        ${kpi('Bloqueios', v(mj && mj.blq), mj ? `${F.num(mj.bpj, 1)} por jogo` : '')}
        ${kpi('Perdas de bola', v(mj && mj.to), mj ? `${F.num(mj.topj, 1)} por jogo` : '')}
        ${kpi('2 pontos', mj && mj.t2 ? `${mj.c2}/${mj.t2}` : M.NADA, mj ? M.pctTxt(mj.p2) : '')}
        ${kpi('3 pontos', mj && mj.t3 ? `${mj.c3}/${mj.t3}` : M.NADA, mj ? M.pctTxt(mj.p3) : '')}
        ${kpi('Campo %', mj ? M.pctTxt(mj.pc) : M.NADA, mj ? `${mj.jm} de ${a.j} jogos com registo` : '')}
       </div>
       <h3 class="jc-h">Registo manual · jogo a jogo</h3>
       <div data-jc-manual>${tabelaManualHTML(jogos, mj, ordemMan)}</div>
       <p class="box-leg" style="padding:6px 0 0">Clica num título de coluna para ordenar; jogos sem registo ficam no fim. 2P e 3P ordenam pelos convertidos. ${M.LEGENDA}</p>`
    : '';

  const serie = G.serieJogador(jogos, metrica);
  const grafico = jogos.length
    ? `<h3 class="jc-h">Jogo a jogo</h3>
       <div class="seg seg-sm" role="group" aria-label="Estatística do gráfico">
         ${METRICAS.map(([k, n]) => `<button type="button" data-jc-metrica="${k}" aria-pressed="${metrica === k}" class="${metrica === k ? 'on' : ''}">${n}</button>`).join('')}
       </div>
       <div class="grafico jc-grafico" data-jc-grafico role="img" aria-label="${esc(G.descreverJogador(serie, METRICAS.find(([k]) => k === metrica)[1]))}"></div>
       <p class="box-leg" style="padding:6px 0 0">Linha tracejada: média de ${F.num(G.mediaSerie(serie), 1)}${metrica === 'min' ? ' minutos' : ''} por jogo.</p>
       <ul class="jc-jogos">${jogos.map((g) => `<li>
         <a href="#/${esc(epocaId)}/${esc(t.id)}/jogo/${esc(g.fid)}" data-jc-fechar>
           <span class="jc-j">${esc(g.rot)}</span>
           <span class="jc-adv">${g.emCasa ? '' : '@ '}${esc(g.adv)}</span>
           <span class="jc-res ${g.resultado === 'V' ? 'v' : g.resultado === 'D' ? 'd' : ''}">${esc(g.resultado || '')}</span>
           <span class="jc-n"><b>${g.pts}</b> pts</span>
           <span class="jc-n">${F.mmss(g.min)}</span>
           <span class="jc-n">VAL ${g.val}</span>
         </a></li>`).join('')}</ul>`
    : '';

  return `<div class="jc-topo">
      ${avatar(a.foto, a.nome, 'pavatar-xl')}
      <div class="jc-id">
        <h2 id="jcard-t">${esc(a.nome)}</h2>
        <p>${a.num ? `<b>#${esc(a.num)}</b> · ` : ''}${esc(t.nomeCurto)} · ${esc(t.competicao)}</p>
      </div>
    </div>
    ${kpis}
    ${manualKpis}
    ${grafico}
    <p class="nota" style="margin:14px 0 0">2 e 3 pontos são só convertidos: a fonte não regista falhados de campo.</p>`;
}

function desenharGrafico() {
  const el = dlg && dlg.querySelector('[data-jc-grafico]');
  if (!el) return;
  const w = Math.round(el.clientWidth);
  if (!w) return;
  const jogos = D.jogosJogador(estado.t, estado.fid);
  el.innerHTML = G.barrasJogador(G.serieJogador(jogos, estado.metrica), w);
}

function pintar() {
  const corpo = dlg.querySelector('.jc-corpo');
  corpo.innerHTML = cartaoHTML(estado.t, estado.epoca, estado.fid, estado.metrica, estado.ordemMan);
  desenharGrafico();
}

function criar() {
  if (dlg) return;
  dlg = document.createElement('dialog');
  dlg.className = 'sheet jcard';
  dlg.setAttribute('aria-labelledby', 'jcard-t');
  dlg.innerHTML = `<div class="sheet-painel jcard-painel">
    <div class="sheet-grip" aria-hidden="true"><i></i></div>
    <button type="button" class="jc-fechar" aria-label="Fechar cartão">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
    </button>
    <div class="jc-corpo"></div>
  </div>`;
  document.body.appendChild(dlg);

  const painel = dlg.querySelector('.jcard-painel');
  dlg.querySelector('.jc-fechar').addEventListener('click', () => dlg.close());

  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) { dlg.close(); return; }
    const m = e.target.closest('[data-jc-metrica]');
    if (m) { estado.metrica = m.dataset.jcMetrica; pintar(); const n = dlg.querySelector(`[data-jc-metrica="${estado.metrica}"]`); if (n) n.focus(); return; }
    const th = e.target.closest('[data-sort-jc]');
    if (th) {
      const k = th.dataset.sortJc;
      if (estado.ordemMan.k === k) estado.ordemMan = { k, dir: -estado.ordemMan.dir };
      else estado.ordemMan = { k, dir: k === 'data' ? 1 : -1 };
      const alvo = dlg.querySelector('[data-jc-manual]');
      const man = D.statsManual(estado.t);
      if (alvo && man) alvo.innerHTML = tabelaManualHTML(D.jogosJogador(estado.t, estado.fid), man.jogador(estado.fid), estado.ordemMan);
      return;
    }
    if (e.target.closest('[data-jc-fechar]')) dlg.close();
  });

  dlg.addEventListener('close', () => {
    if (obs) { obs.disconnect(); obs = null; }
    document.body.classList.remove('sem-scroll');
    if (gatilho && document.contains(gatilho)) gatilho.focus({ preventScroll: true });
    gatilho = null;
  });

  // Se a navegação mudar (botão Voltar, link), o cartão não pode ficar por cima.
  window.addEventListener('hashchange', () => { if (dlg.open) dlg.close(); });

  // Arrastar para baixo fecha (≥ 90 px): pelo puxador, pelo cabeçalho do cartão
  // ou, com o conteúdo no topo, de qualquer ponto do corpo.
  const corpo = dlg.querySelector('.jc-corpo');
  let y0 = null;
  const comecar = (y) => { y0 = y; painel.style.transition = 'none'; };
  const mover = (y) => { if (y0 !== null) painel.style.transform = `translateY(${Math.max(0, y - y0)}px)`; };
  const largar = (y) => {
    if (y0 === null) return;
    const dy = y - y0;
    y0 = null;
    painel.style.transition = '';
    painel.style.transform = '';
    if (dy > 90) dlg.close();
  };

  const puxador = dlg.querySelector('.sheet-grip');
  puxador.addEventListener('pointerdown', (e) => { comecar(e.clientY); puxador.setPointerCapture(e.pointerId); });
  puxador.addEventListener('pointermove', (e) => mover(e.clientY));
  puxador.addEventListener('pointerup', (e) => largar(e.clientY));
  puxador.addEventListener('pointercancel', (e) => largar(e.clientY));

  // Corpo: só começa a arrastar se estava no topo e o gesto vai para baixo.
  let tocou = null;
  corpo.addEventListener('touchstart', (e) => {
    tocou = corpo.scrollTop <= 0 ? e.touches[0].clientY : null;
  }, { passive: true });
  corpo.addEventListener('touchmove', (e) => {
    if (tocou === null) return;
    const y = e.touches[0].clientY;
    if (y0 === null) {
      if (y - tocou < 8) return;
      comecar(tocou);
    }
    e.preventDefault();
    mover(y);
  }, { passive: false });
  const fimToque = (e) => {
    tocou = null;
    if (y0 !== null) largar(e.changedTouches[0].clientY);
  };
  corpo.addEventListener('touchend', fimToque);
  corpo.addEventListener('touchcancel', fimToque);
}

export function abrir(t, epocaId, fid, origem = null) {
  criar();
  estado = { t, epoca: epocaId, fid: String(fid), metrica: 'pts', ordemMan: { k: 'data', dir: 1 } };
  gatilho = origem;
  pintar();
  if (!dlg.open) dlg.showModal();
  document.body.classList.add('sem-scroll');
  desenharGrafico();
  if (typeof ResizeObserver !== 'undefined') {
    if (obs) obs.disconnect();
    obs = new ResizeObserver(desenharGrafico);
    obs.observe(dlg.querySelector('.jc-corpo'));
  }
}

// Abre o mesmo cartão com HTML já pronto (ex.: cartão de equipa). O HTML deve
// ter o título com id="jcard-t" para o diálogo ficar etiquetado.
export function abrirHTML(html, origem = null) {
  criar();
  if (obs) { obs.disconnect(); obs = null; }
  gatilho = origem;
  dlg.querySelector('.jc-corpo').innerHTML = html;
  if (!dlg.open) dlg.showModal();
  document.body.classList.add('sem-scroll');
}

// Liga o clique em qualquer [data-jogador] da página. obterContexto devolve
// { ep, t } da vista actual.
export function ligar(obterContexto) {
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-jogador]');
    if (!b) return;
    e.preventDefault();
    const { ep, t } = obterContexto();
    abrir(t, ep.id, b.dataset.jogador, b);
  });
}
