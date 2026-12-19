'use strict';

/* ============ Constantes e estado ============ */
const API = window.API_URL;
const LS_PIN = 'da_pin';
const LS_CACHE = 'da_cache';
const COLS = ['produtos', 'ingredientes', 'pedidos', 'gastos', 'config'];
const RETIRADA = 'Retirada pra casa';
const STATUS = ['Encomendado', 'Entregue', 'Pago', 'Cancelado'];
const PAGS = ['Pix', 'Dinheiro', 'Cartão', 'Fiado'];
const UNS = ['g', 'ml', 'un'];
const DEFAULT_CFG = { taxa: 5, extras: 0.10, margem: 0.50, cats: ['Ingredientes', 'Embalagens', 'Gás', 'Energia e água', 'Anúncios (Meta)', 'Entregador', 'Equipamentos', 'Outros'] };

const S = { data: emptyData(), rev: 0, pin: lsGet(LS_PIN), offline: false, pending: 0, loaded: false };
let view = 'inicio';
let month = todayISO().slice(0, 7);
let draft = null;   // formulário de pedido ou gasto
let sub = 'produtos'; // aba interna de Produtos
let editor = null;  // editor de produto / ingrediente / ajustes

const $ = (s) => document.querySelector(s);
const main = $('#main');

/* ============ Utilidades ============ */
function emptyData() { const d = {}; COLS.forEach((c) => { d[c] = {}; }); return d; }
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sem espaço ou bloqueado */ } }
function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignora */ } }
function pad(n) { return String(n).padStart(2, '0'); }
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function ddmm(iso) { return iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : ''; }
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const brlF = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const pctF = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 0 });
const numF = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
function brl(n) { return brlF.format(Number(n) || 0); }
function pct(n) { return pctF.format(Number(n) || 0); }
function parseNum(s) {
  s = String(s == null ? '' : s).trim().replace(/\s|R\$/g, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return Number(s);
}
function numStr(n) {
  if (n === '' || n == null || isNaN(n)) return '';
  return String(round2(n)).replace('.', ',');
}
function sum(arr, f) { return round2(arr.reduce((a, x) => a + (Number(x[f]) || 0), 0)); }
function list(col) { return Object.entries(S.data[col] || {}).map(([id, d]) => Object.assign({ id }, d)); }
function cfg() { return Object.assign({}, DEFAULT_CFG, S.data.config.geral || {}); }
function monthLabel(m) {
  const [y, mo] = m.split('-').map(Number);
  const s = new Date(y, mo - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function shiftMonth(m, k) {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1 + k, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
function itensResumo(itens) { return (itens || []).map((i) => `${i.qtd}× ${i.nome}`).join(', '); }
function byCatNome(a, b) { return (a.cat || '').localeCompare(b.cat || '', 'pt-BR') || (a.nome || '').localeCompare(b.nome || '', 'pt-BR'); }

/* ============ Custos ============ */
function recipeCost(ings) {
  let total = 0;
  (ings || []).forEach((l) => {
    const ing = S.data.ingredientes[l.i];
    const q = Number(l.q) || 0;
    if (!ing || !(Number(ing.emb) > 0) || !q) return;
    total += q * (Number(ing.preco) || 0) / Number(ing.emb);
  });
  return total;
}
function costUnit(p) {
  const rende = Number(p.rende) || 0;
  const ings = (p.ings || []).filter((l) => l.i && Number(l.q) > 0);
  if (!rende || !ings.length) return null;
  return recipeCost(ings) * (1 + (Number(cfg().extras) || 0)) / rende;
}
function suggested(cost) {
  const m = Number(cfg().margem) || 0;
  return m < 1 ? cost / (1 - m) : NaN;
}

/* ============ Cache, API e sincronização ============ */
function saveCache() { lsSet(LS_CACHE, JSON.stringify({ rev: S.rev, data: S.data })); }
function loadCache() {
  try {
    const c = JSON.parse(lsGet(LS_CACHE) || 'null');
    if (c && c.data) { S.data = normalize(c.data); S.rev = c.rev || 0; S.loaded = true; }
  } catch (e) { /* cache estragado */ }
}
function normalize(d) { const out = emptyData(); COLS.forEach((c) => { out[c] = (d && d[c]) || {}; }); return out; }

function fetchT(url, opt, ms) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms || 25000);
  return fetch(url, Object.assign({ redirect: 'follow', signal: c.signal }, opt || {})).finally(() => clearTimeout(t));
}
async function apiGet(action) {
  const r = await fetchT(`${API}?action=${action}&pin=${encodeURIComponent(S.pin || '')}&t=${Date.now()}`);
  return r.json();
}
async function apiPost(body) {
  const r = await fetchT(API, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ pin: S.pin }, body)),
  });
  return r.json();
}

function setOffline(off) {
  S.offline = off;
  $('#offline').hidden = !off;
  syncLabel();
}
function syncLabel() {
  $('#sync').textContent = S.pending ? 'Salvando…' : (S.offline ? 'Sem internet' : '');
}
function isFormOpen() { return view === 'pedido' || view === 'gasto' || (view === 'produtos' && !!editor); }

let loading = false;
async function loadRemote(manual) {
  if (!S.pin || loading) return false;
  loading = true;
  try {
    const j = await apiGet('load');
    if (!j.ok) {
      if (j.error === 'pin') pinFail('O PIN mudou. Digite o PIN novo.');
      else if (manual) toast('O servidor não respondeu direito. Tente de novo.', true);
      return false;
    }
    S.data = normalize(j.data); S.rev = j.rev; S.loaded = true;
    saveCache(); setOffline(false);
    if (!isFormOpen()) render();
    if (manual) toast('Dados atualizados');
    return true;
  } catch (e) {
    setOffline(true);
    if (manual) toast('Sem internet', true);
    return false;
  } finally { loading = false; }
}
async function checkRev() {
  if (!S.pin || S.pending || loading) return;
  try {
    const j = await apiGet('rev');
    if (!j.ok) { if (j.error === 'pin') pinFail('O PIN mudou. Digite o PIN novo.'); return; }
    setOffline(false);
    if (j.rev !== S.rev) await loadRemote();
  } catch (e) { setOffline(true); }
}

/** Gravação otimista: muda na hora; se a API falhar, desfaz. doc = null apaga. */
async function write(col, id, doc) {
  const had = Object.prototype.hasOwnProperty.call(S.data[col], id);
  const prev = S.data[col][id];
  if (doc) S.data[col][id] = doc; else delete S.data[col][id];
  saveCache();
  S.pending++; syncLabel();
  let reload = false;
  try {
    const j = await apiPost(doc ? { action: 'put', col, id, doc } : { action: 'remove', col, id });
    if (!j || !j.ok) {
      if (j && j.error === 'pin') pinFail('O PIN mudou. Digite o PIN novo.');
      throw new Error((j && j.error) || 'erro');
    }
    if (j.rev !== S.rev + 1) reload = true; // alguém mais salvou no meio
    S.rev = j.rev; saveCache(); setOffline(false);
    return true;
  } catch (e) {
    if (had) S.data[col][id] = prev; else delete S.data[col][id];
    saveCache();
    toast('Não salvou, confira a internet', true);
    if (!isFormOpen()) render();
    return false;
  } finally {
    S.pending--; syncLabel();
    if (reload && !S.pending) loadRemote();
  }
}

function canSave() {
  if (navigator.onLine === false || S.offline) {
    toast('Sem internet. Não dá pra salvar agora.', true);
    checkRev();
    return false;
  }
  return true;
}

/* ============ PIN ============ */
function showPin(msg) {
  $('#pin').hidden = false;
  $('#pinMsg').textContent = msg || '';
  $('#pinInput').value = '';
  setTimeout(() => $('#pinInput').focus(), 60);
}
function pinFail(msg) {
  S.pin = null; lsDel(LS_PIN);
  showPin(msg);
}
$('#pinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = $('#pinInput').value.trim();
  const msg = $('#pinMsg');
  if (!/^\d{4}$/.test(v)) { msg.textContent = 'O PIN tem 4 números.'; return; }
  msg.textContent = 'Conferindo…';
  S.pin = v;
  try {
    const j = await apiGet('rev');
    if (j.ok) {
      lsSet(LS_PIN, v);
      $('#pin').hidden = true; msg.textContent = '';
      setOffline(false);
      await loadRemote();
    } else {
      S.pin = null;
      msg.textContent = j.error === 'pin' ? 'PIN errado. Confira e tente de novo.' : 'O servidor não respondeu. Tente de novo.';
      $('#pinInput').value = ''; $('#pinInput').focus();
    }
  } catch (err) {
    S.pin = null;
    msg.textContent = 'Sem internet. Conecte e tente de novo.';
  }
});

/* ============ Toast ============ */
let toastT;
function toast(text, err) {
  const t = $('#toast');
  t.textContent = text; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.hidden = true; }, err ? 3800 : 2200);
}

/* ============ Componentes ============ */
function seg(k, options, value, cls) {
  return `<div class="seg ${cls || ''}">${options.map(([v, label]) =>
    `<button type="button" data-act="seg" data-k="${esc(k)}" data-v="${esc(v)}" class="${String(v) === String(value) ? 'sel' : ''}">${esc(label)}</button>`).join('')}</div>`;
}
function delBtn(kind) {
  return `<button type="button" class="btn danger block" data-act="del" data-kind="${kind}">Apagar</button>`;
}
function statusTag(s) {
  const cls = s === 'Pago' ? 'rosa' : (s === 'Cancelado' ? 'warn' : '');
  return `<span class="tag ${cls}">${esc(s)}</span>`;
}

/* ============ Render ============ */
function render() {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === view));
  main.classList.toggle('has-bar', view === 'pedido');
  const fn = { inicio: vInicio, pedido: vPedido, gasto: vGasto, produtos: vProdutos }[view];
  main.innerHTML = fn();
}
function go(v) {
  view = v;
  render();
  window.scrollTo(0, 0);
}

/* ---------- Início ---------- */
function monthStats(m) {
  const peds = list('pedidos').filter((p) => (p.data || '').startsWith(m));
  const validos = peds.filter((p) => p.status !== 'Cancelado');
  const gs = list('gastos').filter((g) => (g.data || '').startsWith(m));
  const vendas = sum(validos, 'total');
  const gastos = sum(gs.filter((g) => g.cat !== RETIRADA), 'valor');
  const retir = sum(gs.filter((g) => g.cat === RETIRADA), 'valor');
  const lucro = round2(vendas - gastos);
  return { peds, validos, gs, vendas, gastos, retir, lucro, sobrou: round2(lucro - retir), anuncio: validos.filter((p) => p.anuncio).length };
}

function vInicio() {
  const st = monthStats(month);
  const negCls = (n) => (n < 0 ? 'neg' : '');

  const abertos = list('pedidos').filter((p) => p.status === 'Encomendado' || p.status === 'Entregue')
    .sort((a, b) => (a.data || '').localeCompare(b.data || '') || (a.criado || 0) - (b.criado || 0));
  const abertosHtml = abertos.length ? abertos.map((p) => {
    const next = p.status === 'Encomendado' ? 'Entregue' : 'Pago';
    return `<div class="item" data-act="editPedido" data-id="${esc(p.id)}">
      <div class="main"><div class="t">${esc(p.cliente || 'Sem nome')} · ${brl(p.total)}</div>
      <div class="s">${ddmm(p.data)} · ${esc(itensResumo(p.itens))}</div>
      <div style="margin-top:4px">${statusTag(p.status)} <span class="tag">${esc(p.pag || '')}</span></div></div>
      <button type="button" class="btn small primary" data-act="advance" data-id="${esc(p.id)}">→ ${next}</button>
    </div>`;
  }).join('') : '<div class="empty">Nada pendente. 🎉</div>';

  const tops = {};
  st.validos.forEach((p) => (p.itens || []).forEach((i) => {
    const k = i.p || i.nome;
    tops[k] = tops[k] || { nome: i.nome, qtd: 0, val: 0 };
    tops[k].qtd += Number(i.qtd) || 0;
    tops[k].val += (Number(i.qtd) || 0) * (Number(i.preco) || 0);
  }));
  const topArr = Object.values(tops).sort((a, b) => b.qtd - a.qtd || b.val - a.val);
  const max = topArr.length ? topArr[0].qtd : 1;
  const topHtml = topArr.length ? topArr.map((t) => `<div class="top-item">
      <div class="l"><span>${esc(t.nome)}</span><span><b>${numF.format(t.qtd)}</b> · ${brl(t.val)}</span></div>
      <div class="bar"><i style="width:${Math.max(4, Math.round(t.qtd / max * 100))}%"></i></div></div>`).join('')
    : '<div class="empty">Nenhuma venda neste mês.</div>';

  const lanc = [
    ...st.peds.map((p) => ({ tipo: 'p', ...p })),
    ...st.gs.map((g) => ({ tipo: 'g', ...g })),
  ].sort((a, b) => (b.data || '').localeCompare(a.data || '') || (b.criado || 0) - (a.criado || 0));
  const lancHtml = lanc.length ? lanc.map((x) => {
    if (x.tipo === 'p') {
      return `<button type="button" class="item ${x.status === 'Cancelado' ? 'cancel' : ''}" data-act="editPedido" data-id="${esc(x.id)}">
        <div class="main"><div class="t">${esc(x.cliente || 'Pedido')}</div>
        <div class="s">${ddmm(x.data)} · ${esc(x.status)} · ${esc(itensResumo(x.itens))}</div></div>
        <div class="val">+ ${brl(x.total)}</div></button>`;
    }
    const ret = x.cat === RETIRADA;
    return `<button type="button" class="item" data-act="editGasto" data-id="${esc(x.id)}">
      <div class="main"><div class="t">${esc(x.desc || x.cat)}</div>
      <div class="s">${ddmm(x.data)} · ${ret ? '<span class="tag rosa">Retirada pra casa</span>' : esc(x.cat)}</div></div>
      <div class="val ${ret ? 'muted' : 'neg'}">− ${brl(x.valor)}</div></button>`;
  }).join('') : '<div class="empty">Nenhum lançamento neste mês.</div>';

  return `
    <div class="month">
      <button type="button" data-act="month" data-v="-1" aria-label="Mês anterior">‹</button>
      <strong>${monthLabel(month)}</strong>
      <button type="button" data-act="month" data-v="1" aria-label="Próximo mês">›</button>
    </div>
    <div class="lucro">
      <div class="lbl">Lucro do mês</div>
      <div class="big ${negCls(st.lucro)}">${brl(st.lucro)}</div>
      <div class="sub"><span>Vendas <b>${brl(st.vendas)}</b></span><span>Gastos <b>${brl(st.gastos)}</b></span></div>
    </div>
    <div class="stats">
      <div class="stat"><div class="v">${brl(st.retir)}</div><div class="k">Retirado pra casa</div></div>
      <div class="stat"><div class="v ${negCls(st.sobrou)}">${brl(st.sobrou)}</div><div class="k">Sobrou no caixa</div></div>
      <div class="stat"><div class="v">${st.validos.length}</div><div class="k">Pedidos</div></div>
      <div class="stat"><div class="v">${st.anuncio}</div><div class="k">Vieram do anúncio</div></div>
    </div>
    <h2>A entregar ou receber</h2>
    <div class="list">${abertosHtml}</div>
    <h2>Mais vendidos</h2>
    <div class="list">${topHtml}</div>
    <h2>Lançamentos do mês</h2>
    <div class="list">${lancHtml}</div>
    ${S.loaded ? '' : '<p class="muted small" style="text-align:center;margin-top:16px">Carregando dados…</p>'}`;
}

/* ---------- Pedido ---------- */
function newPedido() {
  return { kind: 'pedido', id: null, itens: [], cliente: '', entrega: false, taxa: Number(cfg().taxa) || 0, pag: 'Pix', status: 'Encomendado', anuncio: false, data: todayISO(), criado: null };
}
function openPedido(id) {
  const p = S.data.pedidos[id];
  if (!p) return;
  draft = {
    kind: 'pedido', id,
    itens: (p.itens || []).map((i) => Object.assign({}, i)),
    cliente: p.cliente || '', entrega: !!p.entrega,
    taxa: p.entrega ? Number(p.taxa) || 0 : Number(cfg().taxa) || 0,
    pag: p.pag || 'Pix', status: p.status || 'Encomendado', anuncio: !!p.anuncio,
    data: p.data || todayISO(), criado: p.criado || null,
  };
  go('pedido');
}
function pedidoTotal(d) {
  const t = d.itens.reduce((a, i) => a + (Number(i.qtd) || 0) * (Number(i.preco) || 0), 0);
  return round2(t + (d.entrega ? Number(d.taxa) || 0 : 0));
}
function pedidoGrid() {
  const prods = list('produtos').sort(byCatNome);
  if (!prods.length) return '<div class="empty">Nenhum produto cadastrado. Cadastre em Produtos.</div>';
  return `<div class="grid">${prods.map((p) => {
    const it = draft.itens.find((i) => i.p === p.id);
    const q = it ? it.qtd : 0;
    return `<div style="position:relative">
      <button type="button" class="pbtn ${q ? 'sel' : ''}" data-act="addItem" data-id="${esc(p.id)}" style="width:100%">
        <span class="n">${esc(p.nome)}</span><span class="p">${brl(p.preco)}</span>
        ${q ? `<span class="q">${q}</span>` : ''}
      </button>
      ${q ? `<button type="button" class="minus" data-act="decItem" data-id="${esc(p.id)}" aria-label="Tirar um" style="position:absolute;right:6px;bottom:6px;width:36px;height:36px;font-size:20px">−</button>` : ''}
    </div>`;
  }).join('')}</div>`;
}
function pedidoResumo() {
  if (!draft.itens.length) return '<div class="empty">Toque nos produtos acima pra somar.</div>';
  const linhas = draft.itens.map((i, k) => `<div class="item" style="cursor:default">
      <div class="main"><div class="t">${i.qtd}× ${esc(i.nome)}</div><div class="s">${brl(i.preco)} cada</div></div>
      <div class="val">${brl(i.qtd * i.preco)}</div>
      <button type="button" class="minus" data-act="decIdx" data-k="${k}" aria-label="Tirar um">−</button></div>`).join('');
  const taxa = draft.entrega ? `<div class="item" style="cursor:default"><div class="main"><div class="t">Entrega</div></div><div class="val">${brl(draft.taxa)}</div></div>` : '';
  return linhas + taxa;
}
function pedidoBar() {
  return `<div class="tt"><small>Total</small><b>${brl(pedidoTotal(draft))}</b></div>
    <button type="button" class="btn primary" data-act="savePedido">Salvar</button>`;
}
function refreshPedido() {
  $('#pgrid').innerHTML = pedidoGrid();
  $('#psum').innerHTML = pedidoResumo();
  $('#pbar').innerHTML = pedidoBar();
  const eLbl = main.querySelector('[data-act=seg][data-k=entrega][data-v=true]');
  if (eLbl) eLbl.textContent = `Sim +${brl(draft.taxa)}`;
}
function vPedido() {
  if (!draft || draft.kind !== 'pedido') draft = newPedido();
  const d = draft;
  return `
    <h2>${d.id ? 'Editar pedido' : 'Novo pedido'}</h2>
    <div id="pgrid">${pedidoGrid()}</div>
    <h2>Itens</h2>
    <div class="list" id="psum">${pedidoResumo()}</div>
    <label class="f"><span>Cliente (opcional)</span>
      <input class="inp" data-f="cliente" value="${esc(d.cliente)}" autocomplete="off" placeholder="Nome de quem pediu"></label>
    <div class="f" style="margin-top:14px"><span class="small" style="font-weight:600;display:block;margin-bottom:6px">Entrega?</span>
      ${seg('entrega', [['false', 'Não, retira'], ['true', `Sim +${brl(d.taxa)}`]], d.entrega, 'wide')}</div>
    <div style="margin-top:14px"><span class="small" style="font-weight:600;display:block;margin-bottom:6px">Pagamento</span>
      ${seg('pag', PAGS.map((x) => [x, x]), d.pag, 'wide')}</div>
    <div style="margin-top:14px"><span class="small" style="font-weight:600;display:block;margin-bottom:6px">Situação</span>
      ${seg('status', STATUS.map((x) => [x, x]), d.status, 'wide')}</div>
    <div style="margin-top:14px"><span class="small" style="font-weight:600;display:block;margin-bottom:6px">Veio do anúncio?</span>
      ${seg('anuncio', [['true', 'Sim'], ['false', 'Não']], d.anuncio, 'wide')}</div>
    <label class="f"><span>Data</span>
      <input class="inp" type="date" data-f="data" value="${esc(d.data)}"></label>
    ${d.id ? `<div class="row-btns">${delBtn('pedido')}</div>` : ''}
    <div class="bar-total"><div class="in" id="pbar">${pedidoBar()}</div></div>`;
}
function savePedido() {
  const d = draft;
  if (!d.itens.length) { toast('Escolha pelo menos um produto', true); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.data || '')) { toast('Escolha a data', true); return; }
  if (!canSave()) return;
  const doc = {
    data: d.data, cliente: (d.cliente || '').trim(),
    itens: d.itens.map((i) => ({ p: i.p, nome: i.nome, qtd: Number(i.qtd), preco: Number(i.preco) })),
    entrega: !!d.entrega, taxa: d.entrega ? Number(d.taxa) || 0 : 0,
    total: pedidoTotal(d), pag: d.pag, status: d.status, anuncio: !!d.anuncio,
    criado: d.criado || Date.now(),
  };
  const id = d.id || uid();
  write('pedidos', id, doc);
  const novo = !d.id;
  draft = null; month = doc.data.slice(0, 7);
  go('inicio');
  toast(novo ? 'Pedido salvo' : 'Pedido atualizado');
}

/* ---------- Gasto ---------- */
function newGasto() { return { kind: 'gasto', id: null, valor: '', cat: '', desc: '', data: todayISO(), criado: null }; }
function openGasto(id) {
  const g = S.data.gastos[id];
  if (!g) return;
  draft = { kind: 'gasto', id, valor: numStr(g.valor), cat: g.cat || '', desc: g.desc || '', data: g.data || todayISO(), criado: g.criado || null };
  go('gasto');
}
function vGasto() {
  if (!draft || draft.kind !== 'gasto') draft = newGasto();
  const d = draft;
  const cats = cfg().cats.slice();
  if (d.cat && d.cat !== RETIRADA && !cats.includes(d.cat)) cats.push(d.cat);
  return `
    <h2>${d.id ? 'Editar gasto' : 'Novo gasto'}</h2>
    <input class="inp big-inp" data-f="valor" inputmode="decimal" placeholder="R$ 0,00" value="${esc(d.valor)}" aria-label="Valor" autocomplete="off">
    <h2>Tipo de gasto</h2>
    ${seg('cat', cats.map((c) => [c, c]), d.cat)}
    <div class="retirada">
      ${seg('cat', [[RETIRADA, RETIRADA]], d.cat)}
      <p>Dinheiro da confeitaria usado pra casa. Não conta como gasto do negócio, mas sai do caixa.</p>
    </div>
    <label class="f"><span>Descrição</span>
      <input class="inp" data-f="desc" value="${esc(d.desc)}" autocomplete="off" placeholder="Ex.: 2 kg de chocolate"></label>
    <label class="f"><span>Data</span>
      <input class="inp" type="date" data-f="data" value="${esc(d.data)}"></label>
    <div class="row-btns"><button type="button" class="btn primary block" data-act="saveGasto">Salvar</button></div>
    ${d.id ? `<div class="row-btns">${delBtn('gasto')}</div>` : ''}`;
}
function saveGasto() {
  const d = draft;
  const valor = parseNum(d.valor);
  if (!(valor > 0)) { toast('Digite o valor', true); return; }
  if (!d.cat) { toast('Escolha o tipo de gasto', true); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.data || '')) { toast('Escolha a data', true); return; }
  if (!canSave()) return;
  const doc = { data: d.data, cat: d.cat, desc: (d.desc || '').trim(), valor: round2(valor), criado: d.criado || Date.now() };
  const id = d.id || uid();
  write('gastos', id, doc);
  draft = null; month = doc.data.slice(0, 7);
  go('inicio');
  toast(doc.cat === RETIRADA ? 'Retirada salva' : 'Gasto salvo');
}

/* ---------- Produtos ---------- */
function vProdutos() {
  const tabs = `<div class="subtabs">
    ${[['produtos', 'Produtos'], ['ingredientes', 'Ingredientes'], ['ajustes', 'Ajustes']].map(([k, l]) =>
      `<button type="button" data-act="sub" data-v="${k}" class="${sub === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  if (sub === 'ajustes') return tabs + vAjustes();
  if (editor && editor.kind === 'produto') return vProdEditor();
  if (editor && editor.kind === 'ingrediente') return vIngEditor();
  return tabs + (sub === 'produtos' ? vProdList() : vIngList());
}

function vProdList() {
  const prods = list('produtos').sort(byCatNome);
  const rows = prods.map((p) => {
    const c = costUnit(p);
    let body;
    if (c == null) {
      body = `<div style="margin-top:6px"><span class="muted small">Preço ${brl(p.preco)}</span> <span class="tag warn">Falta a receita</span></div>`;
    } else {
      const sug = suggested(c);
      const lucro = (Number(p.preco) || 0) - c;
      const marg = p.preco ? lucro / p.preco : 0;
      body = `<div class="kv">
          <div>Preço<b>${brl(p.preco)}</b></div>
          <div>Custo/un<b>${brl(c)}</b></div>
          <div>Lucro/un<b class="${lucro < 0 ? 'neg' : ''}">${brl(lucro)}</b></div>
          <div>Margem<b class="${marg < 0 ? 'neg' : ''}">${pct(marg)}</b></div>
          <div>Sugerido<b>${brl(sug)}</b></div>
        </div>
        ${(Number(p.preco) || 0) < sug - 0.005 ? `<div class="alert">Preço abaixo do sugerido (${brl(sug)})</div>` : ''}`;
    }
    return `<button type="button" class="prod" data-act="editProd" data-id="${esc(p.id)}">
      <div class="h"><b>${esc(p.nome)}</b><span class="tag">${esc(p.cat || 'Sem categoria')}</span></div>${body}</button>`;
  }).join('');
  return `<div class="list">${rows || '<div class="empty">Nenhum produto ainda.</div>'}</div>
    <div class="row-btns"><button type="button" class="btn block" data-act="editProd" data-id="">+ Novo produto</button></div>`;
}

function vIngList() {
  const ings = list('ingredientes').sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  const rows = ings.map((i) => `<button type="button" class="item" data-act="editIng" data-id="${esc(i.id)}">
      <div class="main"><div class="t">${esc(i.nome)}</div>
      <div class="s">${numF.format(Number(i.emb) || 0)} ${esc(i.un)} por ${brl(i.preco)}</div></div>
      ${i.sup ? '<span class="tag rosa">conferir preço</span>' : ''}</button>`).join('');
  return `<div class="list">${rows || '<div class="empty">Nenhum ingrediente ainda.</div>'}</div>
    <div class="row-btns"><button type="button" class="btn block" data-act="editIng" data-id="">+ Novo ingrediente</button></div>`;
}

function openProd(id) {
  const p = id ? S.data.produtos[id] : null;
  editor = {
    kind: 'produto', id: id || null,
    doc: p ? {
      nome: p.nome || '', cat: p.cat || '', preco: numStr(p.preco), rende: p.rende ? String(p.rende) : '',
      ings: (p.ings || []).map((l) => ({ i: l.i, q: numStr(l.q) })),
    } : { nome: '', cat: '', preco: '', rende: '', ings: [{ i: '', q: '' }] },
  };
  render(); window.scrollTo(0, 0);
}
function ingOptions(sel) {
  const ings = list('ingredientes').sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  let html = `<option value="">Escolha…</option>`;
  if (sel && !S.data.ingredientes[sel]) html += `<option value="${esc(sel)}" selected>(ingrediente apagado)</option>`;
  return html + ings.map((i) => `<option value="${esc(i.id)}" ${i.id === sel ? 'selected' : ''}>${esc(i.nome)}</option>`).join('');
}
function recipeRows() {
  const d = editor.doc;
  if (!d.ings.length) return '<p class="muted small">Nenhum ingrediente na receita.</p>';
  return d.ings.map((l, k) => {
    const ing = S.data.ingredientes[l.i];
    return `<div class="recipe-row">
      <select class="inp" data-f="ing" data-k="${k}" aria-label="Ingrediente">${ingOptions(l.i)}</select>
      <input class="inp q" data-f="q" data-k="${k}" inputmode="decimal" value="${esc(l.q)}" placeholder="Qtd" aria-label="Quantidade">
      <span class="u">${ing ? esc(ing.un) : ''}</span>
      <button type="button" class="minus" data-act="rmIng" data-k="${k}" aria-label="Remover">×</button>
    </div>`;
  }).join('');
}
function editorProdDoc() {
  const d = editor.doc;
  return {
    nome: d.nome.trim(), cat: d.cat.trim(),
    preco: round2(parseNum(d.preco)),
    rende: parseNum(d.rende) > 0 ? parseNum(d.rende) : 0,
    ings: d.ings.map((l) => ({ i: l.i, q: parseNum(l.q) })).filter((l) => l.i && l.q > 0),
  };
}
function prodPreview() {
  const p = editorProdDoc();
  const c = costUnit(p);
  if (c == null) return '<div class="r"><span>Preencha a receita e o rendimento pra ver o custo.</span></div>';
  const base = recipeCost(p.ings);
  const sug = suggested(c);
  const preco = isNaN(p.preco) ? 0 : p.preco;
  const lucro = preco - c;
  return `<div class="r"><span>Ingredientes da receita</span><b>${brl(base)}</b></div>
    <div class="r"><span>+ ${pct(cfg().extras)} gás, energia e água</span><b>${brl(base * (1 + Number(cfg().extras || 0)))}</b></div>
    <div class="r"><span>Custo por unidade</span><b>${brl(c)}</b></div>
    <div class="r"><span>Lucro por unidade</span><b class="${lucro < 0 ? 'neg' : ''}">${brl(lucro)}</b></div>
    <div class="r"><span>Margem</span><b>${preco ? pct(lucro / preco) : '—'}</b></div>
    <div class="r"><span>Preço sugerido (${pct(cfg().margem)})</span><b>${brl(sug)}</b></div>
    ${preco < sug - 0.005 ? `<div class="alert">Preço abaixo do sugerido</div>` : ''}`;
}
function vProdEditor() {
  const d = editor.doc;
  const cats = [...new Set(list('produtos').map((p) => p.cat).filter(Boolean))];
  return `
    <button type="button" class="back" data-act="closeEditor">‹ Voltar</button>
    <h2>${editor.id ? 'Editar produto' : 'Novo produto'}</h2>
    <label class="f"><span>Nome</span><input class="inp" data-f="nome" value="${esc(d.nome)}" autocomplete="off"></label>
    <label class="f"><span>Categoria</span><input class="inp" data-f="cat" value="${esc(d.cat)}" list="catsList" autocomplete="off" placeholder="Ex.: Bolos"></label>
    <datalist id="catsList">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
    <div style="display:flex;gap:10px">
      <label class="f" style="flex:1"><span>Preço de venda (R$)</span><input class="inp" data-f="preco" inputmode="decimal" value="${esc(d.preco)}" placeholder="0,00"></label>
      <label class="f" style="flex:1"><span>Rende quantas unidades</span><input class="inp" data-f="rende" inputmode="decimal" value="${esc(d.rende)}" placeholder="Ex.: 8"></label>
    </div>
    <h2>Receita</h2>
    <div id="recipe">${recipeRows()}</div>
    <div class="row-btns" style="margin-top:10px"><button type="button" class="btn block" data-act="addIng">+ Adicionar ingrediente</button></div>
    <div class="preview" id="prev">${prodPreview()}</div>
    <div class="row-btns"><button type="button" class="btn primary block" data-act="saveProd">Salvar</button></div>
    ${editor.id ? `<div class="row-btns">${delBtn('produto')}</div>` : ''}`;
}
function saveProd() {
  const doc = editorProdDoc();
  if (!doc.nome) { toast('Digite o nome do produto', true); return; }
  if (isNaN(doc.preco) || doc.preco < 0) { toast('Digite o preço de venda', true); return; }
  if (!canSave()) return;
  const id = editor.id || uid();
  write('produtos', id, doc);
  editor = null; render(); window.scrollTo(0, 0);
  toast('Produto salvo');
}

function openIng(id) {
  const i = id ? S.data.ingredientes[id] : null;
  editor = {
    kind: 'ingrediente', id: id || null,
    doc: i ? { nome: i.nome || '', un: i.un || 'g', emb: numStr(i.emb), preco: numStr(i.preco) } : { nome: '', un: 'g', emb: '', preco: '' },
  };
  render(); window.scrollTo(0, 0);
}
function vIngEditor() {
  const d = editor.doc;
  const usado = list('produtos').filter((p) => (p.ings || []).some((l) => l.i === editor.id)).map((p) => p.nome);
  return `
    <button type="button" class="back" data-act="closeEditor">‹ Voltar</button>
    <h2>${editor.id ? 'Editar ingrediente' : 'Novo ingrediente'}</h2>
    <label class="f"><span>Nome</span><input class="inp" data-f="nome" value="${esc(d.nome)}" autocomplete="off"></label>
    <div style="margin-top:14px"><span class="small" style="font-weight:600;display:block;margin-bottom:6px">Medida</span>
      ${seg('un', UNS.map((u) => [u, u]), d.un, 'wide')}</div>
    <div style="display:flex;gap:10px">
      <label class="f" style="flex:1"><span>Tamanho da embalagem</span><input class="inp" data-f="emb" inputmode="decimal" value="${esc(d.emb)}" placeholder="Ex.: 1000"></label>
      <label class="f" style="flex:1"><span>Preço pago (R$)</span><input class="inp" data-f="preco" inputmode="decimal" value="${esc(d.preco)}" placeholder="0,00"></label>
    </div>
    ${usado.length ? `<p class="muted small">Usado em: ${esc(usado.join(', '))}</p>` : ''}
    <div class="row-btns"><button type="button" class="btn primary block" data-act="saveIng">Salvar</button></div>
    ${editor.id ? `<div class="row-btns">${delBtn('ingrediente')}</div>` : ''}`;
}
function saveIng() {
  const d = editor.doc;
  const doc = { nome: d.nome.trim(), un: d.un, emb: parseNum(d.emb), preco: round2(parseNum(d.preco)), sup: false };
  if (!doc.nome) { toast('Digite o nome', true); return; }
  if (!(doc.emb > 0)) { toast('Digite o tamanho da embalagem', true); return; }
  if (isNaN(doc.preco) || doc.preco < 0) { toast('Digite o preço pago', true); return; }
  if (!canSave()) return;
  const id = editor.id || uid();
  write('ingredientes', id, doc);
  editor = null; render(); window.scrollTo(0, 0);
  toast('Ingrediente salvo');
}

function vAjustes() {
  if (!editor || editor.kind !== 'ajustes') {
    const c = cfg();
    editor = { kind: 'ajustes', doc: { taxa: numStr(c.taxa), extras: numStr(c.extras * 100), margem: numStr(c.margem * 100), cats: c.cats.join('\n') } };
  }
  const d = editor.doc;
  return `
    <label class="f"><span>Taxa de entrega (R$)</span><input class="inp" data-f="taxa" inputmode="decimal" value="${esc(d.taxa)}"></label>
    <label class="f"><span>Gás, energia e água (% sobre os ingredientes)</span><input class="inp" data-f="extras" inputmode="decimal" value="${esc(d.extras)}"></label>
    <label class="f"><span>Margem desejada (%)</span><input class="inp" data-f="margem" inputmode="decimal" value="${esc(d.margem)}"></label>
    <label class="f"><span>Tipos de gasto (um por linha)</span><textarea class="inp" data-f="cats">${esc(d.cats)}</textarea></label>
    <div class="row-btns"><button type="button" class="btn primary block" data-act="saveAjustes">Salvar ajustes</button></div>
    <div class="row-btns"><button type="button" class="btn block" data-act="reload">Atualizar dados agora</button></div>
    <div class="row-btns"><button type="button" class="btn ghost block" data-act="forgetPin">Esquecer o PIN neste aparelho</button></div>`;
}
function saveAjustes() {
  const d = editor.doc;
  const taxa = parseNum(d.taxa), extras = parseNum(d.extras), margem = parseNum(d.margem);
  if (isNaN(taxa) || taxa < 0) { toast('Confira a taxa de entrega', true); return; }
  if (isNaN(extras) || extras < 0) { toast('Confira o % de gás, energia e água', true); return; }
  if (isNaN(margem) || margem < 0 || margem >= 100) { toast('A margem tem que ser entre 0 e 99%', true); return; }
  const cats = [...new Set(d.cats.split('\n').map((s) => s.trim()).filter((s) => s && s !== RETIRADA))];
  if (!cats.length) { toast('Coloque pelo menos um tipo de gasto', true); return; }
  if (!canSave()) return;
  const doc = { taxa: round2(taxa), extras: extras / 100, margem: margem / 100, cats };
  write('config', 'geral', doc);
  editor = null; render();
  toast('Ajustes salvos');
}

/* ============ Ações (cliques) ============ */
function formTarget() { return editor && view === 'produtos' ? editor.doc : draft; }

const ACT = {
  month(el) { month = shiftMonth(month, Number(el.dataset.v)); render(); },
  editPedido(el) { openPedido(el.dataset.id); },
  editGasto(el) { openGasto(el.dataset.id); },
  advance(el) {
    const id = el.dataset.id; const p = S.data.pedidos[id];
    if (!p || !canSave()) return;
    const next = p.status === 'Encomendado' ? 'Entregue' : 'Pago';
    write('pedidos', id, Object.assign({}, p, { status: next }));
    render(); toast(`Marcado como ${next}`);
  },
  seg(el) {
    const t = formTarget(); if (!t) return;
    const k = el.dataset.k; let v = el.dataset.v;
    if (v === 'true') v = true; else if (v === 'false') v = false;
    t[k] = v;
    main.querySelectorAll(`[data-act="seg"][data-k="${k}"]`).forEach((b) => b.classList.toggle('sel', b.dataset.v === String(v)));
    if (view === 'pedido' && k === 'entrega') refreshPedido();
  },
  addItem(el) {
    const p = S.data.produtos[el.dataset.id]; if (!p) return;
    const it = draft.itens.find((i) => i.p === el.dataset.id);
    if (it) it.qtd++; else draft.itens.push({ p: el.dataset.id, nome: p.nome, qtd: 1, preco: Number(p.preco) || 0 });
    refreshPedido();
  },
  decItem(el) {
    const k = draft.itens.findIndex((i) => i.p === el.dataset.id);
    if (k >= 0) decAt(k);
  },
  decIdx(el) { decAt(Number(el.dataset.k)); },
  savePedido() { savePedido(); },
  saveGasto() { saveGasto(); },
  sub(el) { sub = el.dataset.v; editor = null; render(); },
  editProd(el) { openProd(el.dataset.id); },
  editIng(el) { openIng(el.dataset.id); },
  closeEditor() { editor = null; render(); window.scrollTo(0, 0); },
  addIng() { editor.doc.ings.push({ i: '', q: '' }); $('#recipe').innerHTML = recipeRows(); $('#prev').innerHTML = prodPreview(); },
  rmIng(el) { editor.doc.ings.splice(Number(el.dataset.k), 1); $('#recipe').innerHTML = recipeRows(); $('#prev').innerHTML = prodPreview(); },
  saveProd() { saveProd(); },
  saveIng() { saveIng(); },
  saveAjustes() { saveAjustes(); },
  reload() { loadRemote(true); },
  forgetPin() { editor = null; pinFail(''); },
  del(el) {
    if (!el.dataset.armed) {
      el.dataset.armed = '1'; el.classList.add('armed'); el.textContent = 'Toque de novo pra apagar';
      setTimeout(() => { if (el.isConnected) { delete el.dataset.armed; el.classList.remove('armed'); el.textContent = 'Apagar'; } }, 4000);
      return;
    }
    if (!canSave()) return;
    const kind = el.dataset.kind;
    if (kind === 'pedido') { write('pedidos', draft.id, null); draft = null; go('inicio'); toast('Pedido apagado'); }
    if (kind === 'gasto') { write('gastos', draft.id, null); draft = null; go('inicio'); toast('Gasto apagado'); }
    if (kind === 'produto') { write('produtos', editor.id, null); editor = null; render(); toast('Produto apagado'); }
    if (kind === 'ingrediente') { write('ingredientes', editor.id, null); editor = null; render(); toast('Ingrediente apagado'); }
  },
};
function decAt(k) {
  const it = draft.itens[k]; if (!it) return;
  it.qtd--;
  if (it.qtd <= 0) draft.itens.splice(k, 1);
  refreshPedido();
}

main.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || !main.contains(el)) return;
  const fn = ACT[el.dataset.act];
  if (fn) { e.preventDefault(); e.stopPropagation(); fn(el); }
});

main.addEventListener('input', (e) => {
  const el = e.target; const f = el.dataset.f;
  if (!f) return;
  if (view === 'produtos' && editor && editor.kind === 'produto') {
    if (f === 'ing' || f === 'q') {
      const l = editor.doc.ings[Number(el.dataset.k)]; if (!l) return;
      if (f === 'ing') { l.i = el.value; const u = el.parentNode.querySelector('.u'); const ing = S.data.ingredientes[l.i]; if (u) u.textContent = ing ? ing.un : ''; }
      else l.q = el.value;
    } else editor.doc[f] = el.value;
    $('#prev').innerHTML = prodPreview();
    return;
  }
  const t = formTarget(); if (!t) return;
  t[f] = el.value;
});

document.getElementById('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]'); if (!b) return;
  const tab = b.dataset.tab;
  if (tab === 'pedido' && !(draft && draft.kind === 'pedido' && !draft.id)) draft = newPedido();
  if (tab === 'gasto' && !(draft && draft.kind === 'gasto' && !draft.id)) draft = newGasto();
  if (tab === 'produtos' || view === 'produtos') editor = null;
  go(tab);
});

/* ============ Início do app ============ */
loadCache();
render();
if (!S.pin) showPin();
else loadRemote();

setInterval(() => { if (document.visibilityState === 'visible') checkRev(); }, 20000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkRev(); });
window.addEventListener('online', () => checkRev());
window.addEventListener('offline', () => setOffline(true));

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
