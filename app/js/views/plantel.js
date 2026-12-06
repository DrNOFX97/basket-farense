import * as F from '../format.js';
import * as D from '../data.js';
import { esc, card, vazio, jogadorBtn } from '../ui.js';
import * as M from '../manual.js';

let ordem = { k: 'pts', dir: -1 };
let equipaAtual = null;

const pctTxt = (v) => (v === null || v === undefined ? '—' : `${F.num(v * 100, 0)}%`);

const COLS = [
  { k: 'num', t: '#', cls: 'pos' },
  { k: 'nome', t: 'Jogador', cls: 'name' },
  { k: 'j', t: 'J' },
  { k: 'mpg', t: 'MIN', f: (v) => F.mmss(v) },
  { k: 'pts', t: 'PTS', b: true },
  { k: 'ppg', t: 'PPJ', f: (v) => F.num(v, 1) },
  { k: 'c2', t: '2P' },
  { k: 'c3', t: '3P' },
  { k: 'cll', t: 'LL', f: (v, a) => `${a.cll}/${a.tll}` },
  { k: 'pll', t: 'LL%', f: pctTxt },
  { k: 'ft', t: 'FT' },
  { k: 'fr', t: 'FR' },
  { k: 'val', t: 'VAL' },
  { k: 'pm', t: '+/−' },
];

function valor(a, k) {
  if (k === 'nome') return (a.nome || '').toLowerCase();
  if (k === 'num') return parseInt(a.num, 10) || 999;
  const v = a[k];
  return v === null || v === undefined ? -Infinity : v;
}

function tabela(t) {
  const todos = D.statsPlantel(t);
  const lista = todos.filter((a) => a.j > 0);

  if (!lista.length) {
    return vazio('Sem estatísticas individuais',
      'Ainda não há boxscores desta equipa nesta época.');
  }

  // Junta o registo manual (JT Ball Stats) ao quadro principal: serve os
  // cartões de telemóvel e o "Ordenar por". Sem registo fica null ("–").
  const man = D.statsManual(t);
  for (const a of lista) {
    const d = man ? man.jogador(a.fid) : null;
    Object.assign(a, {
      m: d,
      m_res: d ? d.res : null, m_rpj: d ? d.rpj : null, m_ast: d ? d.ast : null,
      m_rb: d ? d.rb : null, m_blq: d ? d.blq : null, m_to: d ? d.to : null, m_pc: d ? d.pc : null,
    });
  }

  // Quem não tem valor fica sempre no fim, qualquer que seja a direção.
  const arr = [...lista].sort((x, y) => {
    const a = valor(x, ordem.k);
    const b = valor(y, ordem.k);
    if (a === -Infinity && b !== -Infinity) return 1;
    if (b === -Infinity && a !== -Infinity) return -1;
    if (typeof a === 'string' || typeof b === 'string') return ordem.dir * String(a).localeCompare(String(b));
    if (a === b) return y.pts - x.pts;
    return ordem.dir * (a - b);
  });

  const cab = COLS.map((c) => {
    const act = ordem.k === c.k;
    return `<th scope="col" class="sortable ${act ? 'act' : ''} ${c.cls || ''}"
      data-sort="${c.k}" aria-sort="${act ? (ordem.dir === 1 ? 'ascending' : 'descending') : 'none'}">
      ${c.t}${act ? `<span class="arrow">${ordem.dir === 1 ? '↑' : '↓'}</span>` : ''}
    </th>`;
  }).join('');

  const linhas = arr.map((a) => `<tr>
    ${COLS.map((c) => {
      if (c.k === 'nome') {
        return `<td class="name">${jogadorBtn(a.fid, a.nome, a.foto)}</td>`;
      }
      const v = c.f ? c.f(a[c.k], a) : (a[c.k] ?? '—');
      return `<td class="${c.cls || ''}">${c.b ? `<b>${v}</b>` : v}</td>`;
    }).join('')}
  </tr>`).join('');

  const soma = (k) => arr.reduce((s, a) => s + (a[k] || 0), 0);
  const tt = (feitos, tentados) => (tentados ? pctTxt(feitos / tentados) : '—');
  const total = `<tr class="total">
    <td class="pos"></td><td class="name">Total</td>
    <td>${arr.length}</td><td>${F.mmss(soma('min'))}</td>
    <td><b>${soma('pts')}</b></td><td>${F.num(soma('pts') / arr.length, 1)}</td>
    <td>${soma('c2')}</td>
    <td>${soma('c3')}</td>
    <td>${soma('cll')}/${soma('cll') + soma('fll')}</td>
    <td>${tt(soma('cll'), soma('cll') + soma('fll'))}</td>
    <td>${soma('ft')}</td><td>${soma('fr')}</td>
    <td>${soma('val')}</td><td>${soma('pm') > 0 ? '+' : ''}${soma('pm')}</td>
  </tr>`;

  return `${seletorOrdem(!!man)}${cartoes(arr, !!man)}<div class="tw tw-alt"><table class="box">
    <thead><tr>${cab}</tr></thead>
    <tbody>${linhas}${total}</tbody>
  </table></div>`;
}

// Detalhe registado à mão (JT Ball Stats): só existe nos jogos transcritos,
// por isso as médias e percentagens são desses jogos e vem sempre avisado.
// Jogador sem registo: "–". Ordenável por coluna, como o quadro principal.
let ordemMan = { k: 'rpj', dir: -1 };

const COLS_MAN = [
  { k: 'num', t: '#', cls: 'pos' },
  { k: 'nome', t: 'Jogador', cls: 'name' },
  { k: 'jm', t: 'JM' },
  { k: 'rpj', t: 'RPJ' },
  { k: 'res', t: 'RT' },
  { k: 'ast', t: 'AST' },
  { k: 'rb', t: 'RB' },
  { k: 'blq', t: 'BLQ' },
  { k: 'to', t: 'TO' },
  { k: 'c2', t: '2P' },
  { k: 'c3', t: '3P' },
  { k: 'pc', t: 'Campo%' },
];

// Quem não tem registo fica sempre no fim, qualquer que seja a direção.
function valorMan(x, k) {
  if (k === 'nome') return (x.a.nome || '').toLowerCase();
  if (k === 'num') return parseInt(x.a.num, 10) || 999;
  const v = x.m ? x.m[k] : null;
  return v === null || v === undefined ? null : v;
}

function tabelaManual(t) {
  const m = D.statsManual(t);
  if (!m) return '';
  const lista = D.statsPlantel(t).filter((a) => a.j > 0).map((a) => ({ a, m: m.jogador(a.fid) }));
  const { k, dir } = ordemMan;
  lista.sort((x, y) => {
    const vx = valorMan(x, k); const vy = valorMan(y, k);
    if (vx === null && vy === null) return y.a.pts - x.a.pts;
    if (vx === null) return 1;
    if (vy === null) return -1;
    if (typeof vx === 'string') return dir * vx.localeCompare(vy);
    return vx === vy ? y.a.pts - x.a.pts : dir * (vx - vy);
  });

  const cab = COLS_MAN.map((c) => {
    const act = ordemMan.k === c.k;
    return `<th scope="col" class="sortable ${act ? 'act' : ''} ${c.cls || ''}" data-sort-man="${c.k}"
      aria-sort="${act ? (dir === 1 ? 'ascending' : 'descending') : 'none'}">${c.t}${act ? `<span class="arrow">${dir === 1 ? '↑' : '↓'}</span>` : ''}</th>`;
  }).join('');
  const linhas = lista.map(({ a, m: d }) => `<tr>
    <td class="pos">${esc(a.num ?? '—')}</td>
    <td class="name">${jogadorBtn(a.fid, a.nome, a.foto)}</td>
    <td>${d ? d.jm : M.NADA}</td><td>${d ? F.num(d.rpj, 1) : M.NADA}</td>${M.celulas(d)}
  </tr>`).join('');
  const e = m.equipa;
  const total = `<tr class="total"><td class="pos"></td><td class="name">Total</td>
    <td>${m.jogos}</td><td>${F.num(e.rpj, 1)}</td>${M.celulas(e)}</tr>`;
  return `<div class="tw"><table class="box">
      <thead><tr>${cab}</tr></thead>
      <tbody>${linhas}${total}</tbody>
    </table></div>`;
}

function detalheManual(t) {
  const m = D.statsManual(t);
  if (!m) return '';
  return `<div class="man-desktop"><div class="head-mini" style="margin-top:22px">
      <h2>Detalhe registado à mão</h2>
      <span>${m.jogos} de ${m.jogados} jogos · JT Ball Stats</span>
    </div>
    <section class="card" id="tabela-manual">${tabelaManual(t)}</section>
    <p class="nota">Acumulado dos ${m.jogos} jogos com registo (de ${m.jogados} jogados). Clica num título de
    coluna para ordenar; quem não tem registo fica sempre no fim. JM = jogos com registo, RT = ressaltos
    totais, RPJ = ressaltos totais por jogo. 2P e 3P ordenam pelos convertidos. ${M.LEGENDA}
    A Swish não regista tempos nem falhados; onde há dados oficiais valem os oficiais.</p></div>
    <p class="nota man-movel">Registo manual (JT Ball Stats) só de ${m.jogos} dos ${m.jogados} jogos: RT = ressaltos totais,
    AST = assistências, RB = roubos de bola, BLQ = bloqueios, TO = perdas, Campo = % de lançamentos de campo.
    Os convertidos vêm da Swish e os falhados do registo; "–" = sem registo. Em "Ordenar por" há estas colunas.</p>`;
}

// Em telemóvel os cabeçalhos da tabela desaparecem; este seletor faz o mesmo
// papel que clicar numa coluna.
const ORDENAVEIS = ['pts', 'ppg', 'mpg', 'val', 'c3', 'ft', 'nome', 'num'];

// Opções extra do registo manual, só nas equipas que o têm.
const ORDENAVEIS_MAN = [
  ['m_res', 'RT (ressaltos totais)'], ['m_rpj', 'RT por jogo'], ['m_ast', 'AST (assistências)'],
  ['m_rb', 'RB (roubos de bola)'], ['m_blq', 'BLQ (bloqueios)'], ['m_to', 'TO (perdas de bola)'],
  ['m_pc', 'Campo %'],
];

function seletorOrdem(comManual = false) {
  const base = COLS.filter((c) => ORDENAVEIS.includes(c.k)).map((c) => [c.k, { nome: 'Nome', num: 'Número' }[c.k] || c.t]);
  const opts = [...base, ...(comManual ? ORDENAVEIS_MAN : [])].map(([k, nome]) => {
    return `<option value="${k}" ${ordem.k === k ? 'selected' : ''}>${nome}</option>`;
  }).join('');
  return `<label class="ord-m"><span>Ordenar por</span>
    <select class="select" data-ordenar>${opts}</select></label>`;
}

// Linhas do registo manual no cartão: "–" quando o jogador não tem registo.
function linhasManual(a) {
  const d = a.m;
  const n = (v) => (d ? v : M.NADA);
  const cx = (c, tt) => (d && tt ? `${c}/${tt}` : M.NADA);
  return `<span class="pdet">RT ${n(d && d.res)} · AST ${n(d && d.ast)} · RB ${n(d && d.rb)} · BLQ ${n(d && d.blq)} · TO ${n(d && d.to)}</span>
      <span class="pdet">2P ${cx(d && d.c2, d && d.t2)} · 3P ${cx(d && d.c3, d && d.t3)} · Campo ${d ? M.pctTxt(d.pc) : M.NADA}</span>`;
}

function cartoes(arr, comManual = false) {
  return `<ul class="cards-m">${arr.map((a) => `<li class="pcard">
    <span class="pnum">${esc(a.num ?? '—')}</span>
    <div class="pmain">
      <strong>${jogadorBtn(a.fid, a.nome, a.foto, '')}</strong>
      <span>${a.j} J · ${F.mmss(a.mpg)} min · ${F.num(a.ppg, 1)} ppj</span>
      <span class="pdet">2P ${a.c2} · 3P ${a.c3} · LL ${a.cll}/${a.tll}</span>
      ${comManual ? linhasManual(a) : ''}
    </div>
    <div class="ppts"><b>${a.pts}</b><span>PTS</span></div>
  </li>`).join('')}</ul>`;
}

export default {
  render(t) {
    if (equipaAtual !== t.id) {
      equipaAtual = t.id;
      ordem = { k: 'pts', dir: -1 };
      ordemMan = { k: 'rpj', dir: -1 };
    }
    const n = D.statsPlantel(t).filter((a) => a.j > 0).length;

    return `
      <div class="head-mini">
        <h2>Plantel</h2>
        <span>${n} jogadores utilizados · ${t.plantel.length} inscritos</span>
      </div>
      <section class="card" id="tabela-plantel">${tabela(t)}</section>
      ${detalheManual(t)}
      <p class="nota">MIN em minutos:segundos por jogo. PPJ = pontos por jogo.
      2P e 3P são apenas convertidos — a fonte não regista falhados de campo.
      LL mostra convertidos/tentados. VAL = valorização FIBA.
      +/− = diferença de pontos com o jogador em campo.</p>`;
  },

  mount(root, t) {
    const man = root.querySelector('#tabela-manual');
    if (man) {
      man.addEventListener('click', (e) => {
        const th = e.target.closest('[data-sort-man]');
        if (!th || !man.contains(th)) return;
        const k = th.dataset.sortMan;
        if (ordemMan.k === k) ordemMan.dir *= -1;
        else ordemMan = { k, dir: k === 'nome' || k === 'num' ? 1 : -1 };
        man.innerHTML = tabelaManual(t);
      });
    }

    const alvo = root.querySelector('#tabela-plantel');
    if (!alvo) return;

    // Delegacao: o cabecalho e substituido a cada ordenacao, por isso o
    // listener tem de viver no contentor, que persiste.
    alvo.addEventListener('click', (e) => {
      const th = e.target.closest('[data-sort]');
      if (!th || !alvo.contains(th)) return;
      const k = th.dataset.sort;
      if (ordem.k === k) ordem.dir *= -1;
      else ordem = { k, dir: k === 'nome' || k === 'num' ? 1 : -1 };
      alvo.innerHTML = tabela(t);
    });

    alvo.addEventListener('change', (e) => {
      const sel = e.target.closest('[data-ordenar]');
      if (!sel) return;
      const k = sel.value;
      ordem = { k, dir: k === 'nome' || k === 'num' ? 1 : -1 };
      alvo.innerHTML = tabela(t);
    });
  },
};
