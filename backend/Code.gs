/**
 * Doce Amoreco — API (Google Apps Script)
 *
 * GET  ?action=load&pin=XXXX  -> {ok, rev, data}
 * GET  ?action=rev&pin=XXXX   -> {ok, rev}
 * POST (text/plain) {pin, action: "put"|"remove", col, id, doc} -> {ok, rev}
 *
 * Erros: {ok:false, error:"pin"|"action"|"col"|"id"|"doc"|"json"|"busy"|"setup"}
 */

var COLS = ['produtos', 'ingredientes', 'pedidos', 'gastos', 'config'];
var ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
var SHEET_NAME = 'dados';
var HEADER = ['colecao', 'id', 'json', 'atualizado'];

function props_() {
  return PropertiesService.getScriptProperties();
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function checkPin_(pin) {
  var real = props_().getProperty('PIN');
  return !!real && String(pin || '') === real;
}

function rev_() {
  return Number(props_().getProperty('REV') || 0);
}

function sheet_() {
  var id = props_().getProperty('SHEET_ID');
  if (!id) return null;
  return SpreadsheetApp.openById(id).getSheetByName(SHEET_NAME);
}

function loadAll_(sh) {
  var data = {};
  COLS.forEach(function (c) { data[c] = {}; });
  var last = sh.getLastRow();
  if (last < 2) return data;
  var rows = sh.getRange(2, 1, last - 1, 3).getValues();
  rows.forEach(function (r) {
    var col = String(r[0]), id = String(r[1]);
    if (!data[col] || !id) return;
    try { data[col][id] = JSON.parse(r[2]); } catch (e) { /* linha estragada: ignora */ }
  });
  return data;
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (!checkPin_(p.pin)) return json_({ ok: false, error: 'pin' });
  if (p.action === 'rev') return json_({ ok: true, rev: rev_() });
  if (p.action === 'load') {
    var sh = sheet_();
    if (!sh) return json_({ ok: false, error: 'setup' });
    return json_({ ok: true, rev: rev_(), data: loadAll_(sh) });
  }
  return json_({ ok: false, error: 'action' });
}

function doPost(e) {
  var b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'json' }); }
  if (!b || typeof b !== 'object') return json_({ ok: false, error: 'json' });
  if (!checkPin_(b.pin)) return json_({ ok: false, error: 'pin' });
  if (b.action !== 'put' && b.action !== 'remove') return json_({ ok: false, error: 'action' });
  if (COLS.indexOf(b.col) < 0) return json_({ ok: false, error: 'col' });
  if (typeof b.id !== 'string' || !ID_RE.test(b.id)) return json_({ ok: false, error: 'id' });
  if (b.col === 'config' && b.id !== 'geral') return json_({ ok: false, error: 'id' });

  var text = '';
  if (b.action === 'put') {
    if (!b.doc || typeof b.doc !== 'object' || Array.isArray(b.doc)) return json_({ ok: false, error: 'doc' });
    text = JSON.stringify(b.doc);
    if (text.length > 45000) return json_({ ok: false, error: 'doc' });
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ ok: false, error: 'busy' });
  try {
    var sh = sheet_();
    if (!sh) return json_({ ok: false, error: 'setup' });
    var row = findRow_(sh, b.col, b.id);
    if (b.action === 'put') {
      var values = [[b.col, b.id, text, new Date()]];
      if (row) sh.getRange(row, 1, 1, 4).setValues(values);
      else sh.appendRow(values[0]);
    } else if (row) {
      sh.deleteRow(row);
    }
    SpreadsheetApp.flush();
    var rev = rev_() + 1;
    props_().setProperty('REV', String(rev));
    return json_({ ok: true, rev: rev });
  } finally {
    lock.releaseLock();
  }
}

function findRow_(sh, col, id) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var keys = sh.getRange(2, 1, last - 1, 2).getValues();
  for (var i = 0; i < keys.length; i++) {
    if (keys[i][0] === col && String(keys[i][1]) === id) return i + 2;
  }
  return 0;
}

/**
 * Rode uma vez no editor (Executar > setup).
 * Cria a planilha, a aba "dados", grava os dados iniciais e define o PIN.
 * Se a planilha já existir, não apaga nada.
 */
function setup() {
  var p = props_();
  if (!p.getProperty('PIN') && typeof INITIAL_PIN !== 'undefined') {
    p.setProperty('PIN', String(INITIAL_PIN));
  }
  if (!p.getProperty('REV')) p.setProperty('REV', '1');

  var existing = null;
  try { existing = sheet_(); } catch (e) { existing = null; }
  if (existing) {
    Logger.log('Planilha já existe: ' + existing.getParent().getUrl());
    return existing.getParent().getUrl();
  }

  var ss = SpreadsheetApp.create('Doce Amoreco - dados');
  var sh = ss.getSheets()[0];
  sh.setName(SHEET_NAME);
  sh.getRange(1, 1, 1, 4).setValues([HEADER]).setFontWeight('bold');
  sh.setFrozenRows(1);
  sh.setColumnWidth(3, 500);
  p.setProperty('SHEET_ID', ss.getId());

  var now = new Date();
  var rows = seedRows_().map(function (r) { return [r[0], r[1], JSON.stringify(r[2]), now]; });
  sh.getRange(2, 1, rows.length, 4).setValues(rows);
  p.setProperty('REV', String(rev_() + 1));

  Logger.log('Planilha criada: ' + ss.getUrl());
  return ss.getUrl();
}

/** Troca o PIN: edite o valor abaixo, rode, e depois volte o texto pra '' */
function trocarPin() {
  var novo = '';
  if (!/^\d{4}$/.test(novo)) throw new Error('Coloque 4 dígitos em "novo" antes de rodar.');
  props_().setProperty('PIN', novo);
}

function seedRows_() {
  var rows = [];
  rows.push(['config', 'geral', {
    taxa: 5, extras: 0.10, margem: 0.50,
    cats: ['Ingredientes', 'Embalagens', 'Gás', 'Energia e água', 'Anúncios (Meta)', 'Entregador', 'Equipamentos', 'Outros']
  }]);

  var ings = [
    ['farinha', 'Farinha de trigo', 'g', 1000, 6.50],
    ['acucar', 'Açúcar refinado', 'g', 1000, 5.50],
    ['ovo', 'Ovo', 'un', 30, 22.00],
    ['manteiga', 'Manteiga', 'g', 200, 12.00],
    ['leitecond', 'Leite condensado', 'g', 395, 7.50],
    ['creme', 'Creme de leite', 'g', 200, 4.00],
    ['cacau', 'Chocolate em pó 50%', 'g', 200, 12.00],
    ['chocolate', 'Chocolate meio amargo', 'g', 1000, 55.00],
    ['ninho', 'Leite em pó Ninho', 'g', 380, 22.00],
    ['nutella', 'Nutella', 'g', 350, 30.00],
    ['castanha', 'Castanha-do-pará', 'g', 1000, 60.00],
    ['pote', 'Pote marmita com tampa', 'un', 25, 30.00]
  ];
  ings.forEach(function (x) {
    rows.push(['ingredientes', x[0], { nome: x[1], un: x[2], emb: x[3], preco: x[4], sup: true }]);
  });

  var prods = [
    ['biscoito', 'Biscoito de castanha (pacote)', 'Biscoitos', 23, 0, []],
    ['bemcasado', 'Bem casado (unidade)', 'Doces', 7, 0, []],
    ['doisamores', 'Caseirinho Dois Amores 16cm', 'Bolos', 55, 0, []],
    ['paraense', 'Caseirinho Paraense 16cm', 'Bolos', 60, 0, []],
    ['brownie', 'Brownie marmita ninho e Nutella', 'Doces', 16, 8, [
      { i: 'chocolate', q: 200 }, { i: 'manteiga', q: 150 }, { i: 'acucar', q: 200 },
      { i: 'ovo', q: 4 }, { i: 'farinha', q: 100 }, { i: 'cacau', q: 30 },
      { i: 'ninho', q: 120 }, { i: 'leitecond', q: 395 }, { i: 'creme', q: 200 },
      { i: 'nutella', q: 150 }, { i: 'pote', q: 8 }
    ]]
  ];
  prods.forEach(function (x) {
    rows.push(['produtos', x[0], { nome: x[1], cat: x[2], preco: x[3], rende: x[4], ings: x[5] }]);
  });
  return rows;
}
