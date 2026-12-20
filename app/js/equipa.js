// Cartão de equipa adversária: abre ao clicar no nome na classificação, no
// mesmo diálogo do cartão de jogador. Resume a posição e os números da equipa
// na tabela, os confrontos com o Farense e, quando há boxscore desses jogos,
// quem mais marcou contra o Farense.

import * as D from './data.js';
import * as F from './format.js';
import { esc, logo, vazio } from './ui.js';
import { abrirHTML } from './jogador.js';

const sinal = (n, dec = 0) => (n > 0 ? '+' : '') + F.num(n, dec);
const media = (total, jogos, dec = 1) => (jogos ? F.num(total / jogos, dec) : '—');

// Confrontos diretos desta equipa com o Farense, por ordem de data.
function confrontos(t, fid) {
  return t.jogos
    .filter((g) => String(g.casaFid) === String(fid) || String(g.foraFid) === String(fid))
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));
}

// Quem mais pontos fez contra o Farense nos jogos com boxscore.
function marcadores(jogos, fid) {
  const m = new Map();
  for (const g of jogos) {
    if (!g.jogadores) continue;
    const lado = String(g.casaFid) === String(fid) ? 'casa' : 'fora';
    for (const p of g.jogadores[lado] || []) {
      const x = m.get(p.fid) || { nome: p.nome, pts: 0, j: 0 };
      x.pts += p.pts || 0;
      x.j += 1;
      m.set(p.fid, x);
    }
  }
  return [...m.values()].filter((x) => x.pts > 0).sort((a, b) => b.pts - a.pts).slice(0, 3);
}

// Lances livres da época: "LL 17/24 · 71%". Ficheiros antigos não têm os
// campos (nada a mostrar); sem tentativas mostra só "LL 0/0".
function lancesLivres(p) {
  if (p.lla == null) return '';
  const pc = F.pct(p.llc, p.lla);
  return `<span class="eq-ll">LL ${p.llc}/${p.lla}${pc != null ? ` · <b>${pc}%</b>` : ''}</span>`;
}

// Melhores marcadores da época de uma equipa adversária (data/adversarios.json).
export function marcadoresEpocaHTML(lista) {
  if (!lista || !lista.length) return '';
  return `<h3 class="jc-h">Melhores marcadores da época</h3>
    <ul class="jc-jogos eq-marc">${lista.map((p) => `<li>
      <span class="jc-adv">${p.num ? `<b>#${esc(p.num)}</b> ` : ''}${esc(p.nome || 'Jogador')}</span>
      <span class="jc-n"><b>${F.num(p.ppg, 1)}</b> por jogo · ${p.pts} pts · ${p.j} ${p.j === 1 ? 'jogo' : 'jogos'}${lancesLivres(p)}</span>
    </li>`).join('')}</ul>`;
}

// O ficheiro só é pedido quando se abre o primeiro cartão (fica em memória).
let pedido = null;
function carregarAdversarios() {
  if (!pedido) {
    pedido = fetch('/data/adversarios.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return pedido;
}

// HTML do conteúdo do cartão. Puro (sem DOM), para o teste de fumo.
export function cartaoEquipaHTML(t, epocaId, fid) {
  const c = D.classificacao(t);
  const l = c && c.linhas.find((x) => String(x.fid) === String(fid));
  if (!l) return vazio('Equipa não encontrada', 'Esta equipa não consta da classificação.');

  const kpi = (rotulo, valor, sub = '') => `<div class="kpi"><span>${rotulo}</span><b>${valor}</b>${sub ? `<span class="kpi-v">${sub}</span>` : ''}</div>`;
  const kpis = l.j
    ? `<div class="kpis kpis-sm eq-kpis">
        ${kpi('Classificação', `${esc(l.pos)}.º`, `${l.pts ?? '—'} pontos`)}
        ${kpi('Jogos', l.j, `${l.v ?? 0} vitórias · ${l.d ?? 0} derrotas`)}
        ${kpi('Pontos marcados', l.pm != null ? F.num(l.pm, 0) : '—', `${media(l.pm, l.j)} por jogo`)}
        ${kpi('Pontos sofridos', l.ps != null ? F.num(l.ps, 0) : '—', `${media(l.ps, l.j)} por jogo`)}
        ${kpi('Diferença', l.dif != null ? sinal(l.dif) : '—', l.dif != null ? `${sinal(l.dif / l.j, 1)} por jogo` : '')}
      </div>`
    : '<div class="empty"><b>Ainda sem jogos</b>Esta equipa ainda não tem jogos na classificação.</div>';

  const jogos = confrontos(t, fid);
  const lista = jogos.length
    ? `<h3 class="jc-h">Contra o Farense</h3>
       <ul class="jc-jogos eq-jogos">${jogos.map((g) => `<li>
         <a href="#/${esc(epocaId)}/${esc(t.id)}/jogo/${esc(g.fid)}" data-jc-fechar>
           <span class="jc-j">${esc(F.dataCurta(g.data))}</span>
           <span class="jc-adv">${g.emCasa ? 'Em casa' : 'Fora'}${g.jornada ? ` · ${esc(g.jornada)}` : ''}</span>
           <span class="jc-res ${g.resultado === 'V' ? 'v' : g.resultado === 'D' ? 'd' : ''}">${esc(g.jogado ? g.resultado || '' : '')}</span>
           <span class="jc-n">${g.jogado ? `<b>${g.meus}</b>–${g.adv}` : 'por jogar'}</span>
         </a></li>`).join('')}</ul>`
    : '';

  const top = marcadores(jogos, fid);
  const marc = top.length
    ? `<h3 class="jc-h">Mais pontos contra o Farense</h3>
       <ul class="jc-jogos eq-marc">${top.map((p) => `<li><span class="jc-adv">${esc(p.nome)}</span><span class="jc-n"><b>${p.pts}</b> pts · ${p.j} ${p.j === 1 ? 'jogo' : 'jogos'}</span></li>`).join('')}</ul>`
    : '';

  return `<div class="jc-topo">
      ${logo(l.logo, 'tlogo-lg')}
      <div class="jc-id">
        <h2 id="jcard-t">${esc(l.nome)}</h2>
        <p>${esc(c.grupo || t.competicao)} · ${esc(t.nomeCurto)}</p>
      </div>
    </div>
    ${kpis}
    <div data-eq-marc="${esc(fid)}"></div>
    ${lista}
    ${marc}
    <p class="nota" style="margin:14px 0 0">Números da classificação publicada. Os jogos e marcadores são só os desta equipa contra o Farense.</p>`;
}

export function abrir(t, epocaId, fid, origem = null) {
  abrirHTML(cartaoEquipaHTML(t, epocaId, fid), origem);
  // Os marcadores da época chegam depois, sem atrasar a abertura do cartão.
  carregarAdversarios().then((d) => {
    const lista = d && d.epocas && d.epocas[epocaId] && d.epocas[epocaId][t.id] && d.epocas[epocaId][t.id][String(fid)];
    const el = document.querySelector(`[data-eq-marc="${String(fid).replace(/"/g, '')}"]`);
    if (el && lista) el.innerHTML = marcadoresEpocaHTML(lista);
  });
}

// Liga o clique em qualquer [data-equipa] da página.
export function ligar(obterContexto) {
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-equipa]');
    if (!b) return;
    e.preventDefault();
    const { ep, t } = obterContexto();
    // Na página inicial o jogo pertence a um escalão que não é o da rota.
    const tj = (b.dataset.t && D.equipa(ep.id, b.dataset.t)) || t;
    abrir(tj, ep.id, b.dataset.equipa, b);
  });
  // Os <span role="button"> não ativam com Enter/Espaço por si.
  document.addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches || !e.target.matches('.eq-link')) return;
    e.preventDefault();
    e.target.click();
  });
}
