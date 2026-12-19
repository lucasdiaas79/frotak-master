
(function () {
  var ETAPAS = [
    { nome: "Disponíveis", sub: "Disponível no pátio ou na oficina", selo: "Disponível no pátio", kpi: "Disponíveis", base: 64, icone: "i-check" },
    { nome: "Carregamento", sub: "Aguardando motorista, em rota para carga", selo: "Aguardando motorista", kpi: "Carregamento", base: 2, icone: "i-route" },
    { nome: "Aguardando CT-e/MDF-e", sub: "Fretes pendentes de CT-e/MDF-e", selo: "Aguardando CT-e", kpi: "Aguardando CT-e/MDF-e", base: 0, icone: "i-file" },
    { nome: "Descarga", sub: "Em rota para descarregar", selo: "Em rota indo descarregar", kpi: "Descarga", base: 0, icone: "i-truck" },
    { nome: "Rota finalizada", sub: "Parado aguardando comando ou retornando", selo: "Retornando", kpi: "Rota finalizada", base: 1, icone: "i-clock" }
  ];
  // Placas e rotas ilustrativas, no formato dos cartões reais
  var FILA = [
    ["QKN9C69", "LS", "Clínquer", "Estância - SE", "Candeias - BA"],
    ["QKT8G48", "LS", "Escória", "Laranjeiras - SE", "Camaçari - BA"],
    ["OZB6G30", "Bi-caçamba", "Clínquer", "Camaçari - BA", "Candeias - BA"],
    ["QKV5G00", "LS", "Escória", "Candeias - BA", "Laranjeiras - SE"],
    ["OES5D04", "LS", "Clínquer", "Maruim - SE", "Candeias - BA"],
    ["OEP5060", "LS", "Sal", "Ipojuca - PE", "Aracaju - SE"],
    ["PXA4173", "LS", "Clínquer", "Maruim - SE", "Ipojuca - PE"],
    ["OEP4660", "LS", "Clínquer", "Laranjeiras - SE", "Candeias - BA"],
    ["OEP4630", "LS", "Clínquer", "Laranjeiras - SE", "Candeias - BA"],
    ["OER5D76", "Bi-caçamba", "Cimento (granel pressurizado)", "Maruim - SE", "Ipojuca - PE"],
    ["NVJ1627", "Carreta", "Areia", "Pedra Branca - SE", "Aracaju - SE"],
    ["NVK6281", "LS", "Calcário", "Laranjeiras - SE", "Salvador - BA"],
    ["PXB2E19", "Bi-caçamba", "Cimento (granel pressurizado)", "Sergipe - SE", "Recife - PE"],
    ["QKR2H50", "LS", "Escória", "Laranjeiras - SE", "Camaçari - BA"]
  ];
  var INICIAL = [[0, 1, 2], [3, 4, 5], [6], [7, 8], [9, 10, 11]];
  var proxima = 12;
  var root = document.querySelector("[data-freight]");
  if (!root) return;
  var mock = root.querySelector("#mock"), escala = root.querySelector("#mockEscala");
  var quadro = root.querySelector("#quadro"), kpis = root.querySelector("#mockKpis");
  var listas = [], contadores = [], kpiNums = [], kpiAtivos;
  var s = 1;
  var viewport = window.matchMedia("(max-width: 47.99rem)");
  var suave = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  function preencher(card, etapa) {
    var d = FILA[card.dataset.i];
    var linhas = etapa === 0
      ? '<div class="kc-l">' + d[1] + '</div><div class="kc-l">' + d[3] + '</div>'
      : '<div class="kc-l">' + d[1] + '</div><div class="kc-l">' + d[2] + '</div><div class="kc-l">' + d[3] + ' → ' + d[4] + '</div>';
    card.className = "kc t" + etapa;
    card.innerHTML = '<div class="kc-placa">' + d[0] + '</div><i class="kc-grip"></i>' + linhas + '<span class="kc-badge">' + ETAPAS[etapa].selo + '</span>';
  }
  function novoCard(i, etapa) { var c = el("article"); c.dataset.i = i; preencher(c, etapa); return c; }

  // monta KPIs e colunas
  kpiAtivos = el("b");
  var ka = el("div", "mock-kpi ativos"); ka.append(el("div", "ic", '<svg><use href="#i-layers"/></svg>'), kpiAtivos, el("span", "", "Ativos")); kpis.append(ka);
  ETAPAS.forEach(function (e, k) {
    var kp = el("div", "mock-kpi t" + k), n = el("b");
    kp.append(el("div", "ic", '<svg><use href="#' + e.icone + '"/></svg>'), n, el("span", "", e.kpi)); kpis.append(kp); kpiNums.push(n);
    var col = el("div", "coluna t" + k), cab = el("div", "col-cab"), cont = el("span", "contador");
    cab.append(el("div", "ic", '<svg><use href="#' + e.icone + '"/></svg>'), el("div", "", "<strong>" + e.nome + "</strong><small>" + e.sub + "</small>"), cont);
    var lista = el("div", "col-cards");
    col.append(cab, lista); quadro.append(col);
    listas.push(lista); contadores.push(cont);
    INICIAL[k].forEach(function (i) { lista.append(novoCard(i, k)); });
  });

  function contar(animar) {
    var total = 0;
    listas.forEach(function (l, k) {
      var cards = l.querySelectorAll(".kc").length, v = cards + ETAPAS[k].base;
      total += v;
      [contadores[k], kpiNums[k]].forEach(function (n) {
        if (animar && n.textContent !== String(v)) { n.classList.remove("pula"); void n.offsetWidth; n.classList.add("pula"); }
        n.textContent = v;
      });
      var vazio = l.querySelector(".vazio");
      if (!cards && !vazio) l.append(el("div", "vazio", "Sem demandas"));
      if (cards && vazio) vazio.remove();
    });
    kpiAtivos.textContent = total;
  }
  contar(false);

  // Dimensiona as colunas com base na altura dos cartões da esteira.
  function alturaColunas() {
    var h = 0, rows = !viewport.matches && root.classList.contains("pipeline-demo--card") ? 4 : 3;
    mock.querySelectorAll(".kc").forEach(function (c) { h = Math.max(h, c.offsetHeight); });
    if (h) listas.forEach(function (l) { l.style.height = (h * rows + 8 * (rows - 1) + 18 + 4) + "px"; });
  }
  function ajustar() {
    alturaColunas();
    if (viewport.matches) {
      s = 1;
      mock.style.removeProperty("transform");
      escala.style.removeProperty("height");
      return;
    }
    s = escala.clientWidth / 1180;
    mock.style.transform = "scale(" + s + ")";
    escala.style.height = (mock.offsetHeight * s) + "px";
  }
  ajustar();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(ajustar);
  if (window.ResizeObserver) new ResizeObserver(ajustar).observe(escala); else window.addEventListener("resize", ajustar);

  var columns = Array.from(quadro.children);
  var back = root.querySelector("[data-column-back]");
  var forward = root.querySelector("[data-column-forward]");
  var columnLabel = root.querySelector("[data-column-label]");
  var currentColumn = 0;
  function syncColumns() {
    if (!viewport.matches || !quadro.clientWidth) return;
    var pad = parseFloat(getComputedStyle(quadro).paddingLeft);
    var position = quadro.scrollLeft + pad;
    currentColumn = columns.reduce(function (closest, column, index) {
      return Math.abs(column.offsetLeft - position) < Math.abs(columns[closest].offsetLeft - position) ? index : closest;
    }, 0);
    var label = (currentColumn + 1) + " de " + columns.length + " · " + ETAPAS[currentColumn].nome;
    if (columnLabel.textContent !== label) columnLabel.textContent = label;
    back.disabled = currentColumn === 0;
    forward.disabled = currentColumn === columns.length - 1;
  }
  function moveColumn(step) {
    var column = columns[currentColumn + step];
    if (!column) return;
    var pad = parseFloat(getComputedStyle(quadro).paddingLeft);
    quadro.scrollTo({ left: column.offsetLeft - pad, behavior: suave ? "instant" : "smooth" });
  }
  back.addEventListener("click", function () { moveColumn(-1); });
  forward.addEventListener("click", function () { moveColumn(1); });
  quadro.addEventListener("scroll", syncColumns, { passive: true });
  viewport.addEventListener("change", function () { ajustar(); syncColumns(); });
  syncColumns();

  if (!Element.prototype.animate) return;

  var toast = document.getElementById("mockToast"), toastTxt = document.getElementById("mockToastTxt"), toastTimer;
  function avisar(html) {
    toastTxt.innerHTML = html; toast.dataset.oculto = "0";
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { toast.dataset.oculto = "1"; }, 2000);
  }

  function posicoes() {
    var m = new Map();
    mock.querySelectorAll(".kc").forEach(function (c) { m.set(c, c.getBoundingClientRect()); });
    return m;
  }
  // FLIP: mede, muda o DOM, anima cada cartão da posição antiga para a nova
  function mover(de, para, msg) {
    var card = listas[de].firstElementChild;
    if (!card || !card.classList.contains("kc")) return;
    var antes = posicoes();
    listas[para].prepend(card);
    preencher(card, para);
    card.classList.add("voando");
    contar(true);
    if (suave) { card.classList.remove("voando"); if (msg) avisar(msg); return; }
    antes.forEach(function (r0, c) {
      var r1 = c.getBoundingClientRect(), dx = (r0.left - r1.left) / s, dy = (r0.top - r1.top) / s;
      if (c === card) {
        c.animate([
          { transform: "translate(" + dx + "px," + dy + "px) scale(1)" },
          { transform: "translate(" + dx * 0.55 + "px," + (dy * 0.55 - 46) + "px) scale(1.07) rotate(" + (suave ? 0 : -2.5) + "deg)", offset: 0.45 },
          { transform: "translate(0,0) scale(1.03) rotate(" + (suave ? 0 : 0.6) + "deg)", offset: 0.86 },
          { transform: "none" }
        ], { duration: 1150, easing: "cubic-bezier(.45,.05,.25,1)" }).onfinish = function () {
          c.classList.remove("voando"); c.classList.add("pousou");
          setTimeout(function () { c.classList.remove("pousou"); }, 800);
          if (msg) avisar(msg);
        };
      } else if (dx || dy) {
        c.animate([{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }], { duration: 650, delay: 120, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" });
      }
    });
  }
  function sair() {
    var card = listas[4].lastElementChild;
    if (!card || !card.classList.contains("kc")) return;
    card.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(16px) scale(.96)" }], { duration: 450, easing: "ease-in" }).onfinish = function () { card.remove(); contar(true); };
  }
  function entrar() {
    var i = proxima % FILA.length; proxima++;
    var antes = posicoes(), c = novoCard(i, 0);
    listas[0].prepend(c); contar(true);
    antes.forEach(function (r0, x) { var r1 = x.getBoundingClientRect(), dy = (r0.top - r1.top) / s; if (dy) x.animate([{ transform: "translateY(" + dy + "px)" }, { transform: "none" }], { duration: 600, easing: "cubic-bezier(.2,.8,.2,1)" }); });
    c.animate([{ opacity: 0, transform: "scale(.85)" }, { opacity: 1, transform: "scale(1.04)", offset: .6 }, { opacity: 1, transform: "none" }], { duration: 650, easing: "cubic-bezier(.2,.8,.2,1)" });
    avisar("<b>Novo frete</b> · " + FILA[i][0] + " disponível no pátio");
  }
  function placa(k) { var c = listas[k].firstElementChild; return c && c.dataset.i != null ? FILA[c.dataset.i][0] : ""; }

  var passos = [
    function () { sair(); },
    function () { var p = placa(3); mover(3, 4, "<b>" + p + "</b> descarregou · rota finalizada"); },
    function () { var p = placa(2); mover(2, 3, "<b>CT-e e MDF-e autorizados</b> · " + p + " em rota"); },
    function () { var p = placa(1); mover(1, 2, "<b>" + p + "</b> carregado · aguardando CT-e"); },
    function () { var p = placa(0); mover(0, 1, "<b>" + p + "</b> saiu para carregar"); },
    function () { entrar(); }
  ];
  var n = 0, timer = null, visivel = false;
  var state = root.querySelector("[data-active-status]");
  var table = root.querySelector("[data-pipeline-table]");
  var mode = "pipeline";
  var manual = false;
  function updateTable() {
    var tbody = table.querySelector("tbody");
    tbody.replaceChildren();
    listas.forEach(function (list, k) {
      list.querySelectorAll(".kc").forEach(function (card) {
        var row = el("tr"), data = FILA[card.dataset.i];
        [data[0], ETAPAS[k].nome, data[4]].forEach(function (value) { var cell = el("td"); cell.textContent = value; row.append(cell); });
        tbody.append(row);
      });
    });
  }
  root.querySelectorAll("[data-pipeline-mode]").forEach(function (button) {
    button.addEventListener("click", function () {
      mode = button.dataset.pipelineMode; root.querySelectorAll("[data-pipeline-mode]").forEach(function (b) { b.setAttribute("aria-pressed", String(b === button)); });
      table.hidden = mode !== "table"; root.querySelector(".janela").hidden = mode !== "pipeline";
      if (mode === "table") { desligar(); updateTable(); } else { ajustar(); ligar(); }
    });
  });
  var manualStep = 0;
  root.querySelector("[data-pipeline-next]")?.addEventListener("click", function () {
    manual = true; desligar(); var from = manualStep % 4;
    if (listas[from].querySelector(".kc")) mover(from, from + 1, "Frete · " + ETAPAS[from + 1].nome);
    manualStep++; state.textContent = ETAPAS[from + 1].nome;
    if (mode === "table") updateTable();
  });
  function tique() { passos[n % passos.length](); if (state) state.textContent = ["Rota finalizada", "Rota finalizada", "Descarga", "Aguardando CT-e/MDF-e", "Carregamento", "Disponíveis"][n % passos.length]; n++; }
  function ligar() { if (!timer && visivel && !document.hidden && !suave && mode === "pipeline" && !manual) timer = setInterval(tique, 2300); }
  function desligar() { clearInterval(timer); timer = null; }
  if (window.IntersectionObserver) new IntersectionObserver(function (es) { visivel = es[0].isIntersecting; visivel ? ligar() : desligar(); }).observe(escala);
  document.addEventListener("visibilitychange", function () { document.hidden ? desligar() : ligar(); });
  ligar();
})();
