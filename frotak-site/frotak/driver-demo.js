
(function () {
  // regiões em % de cada print: tela, topo, esquerda, largura, altura
  var PASSOS = [
    { tela: 0, f: [44.4, 3.4, 92.6, 32.2], chip: "<b>Pedágio · R$ 8,00</b><br>lançado pelo motorista", ic: "i-coins" },
    { tela: 1, f: [28.8, 3.8, 92.8, 13.8], chip: "<b>Itabaiana - SE</b><br>posição atualizada agora", ic: "i-route" },
    { tela: 0, f: [77.6, 3.4, 92.6, 7], chip: "<b>“Qual o horário de corte em Suape?”</b><br>Assistente FrotaK responde", ic: "i-chat" },
    { tela: 1, f: [78.6, 3.6, 93.2, 13.2], chip: "<b>Chegou na central</b><br>painel do gestor atualizado", ic: "i-check" }
  ];
  var DUR = 4600;
  var telas = document.getElementById("motTelas"), foco = document.getElementById("motFoco");
  var chip = document.getElementById("motChip"), txt = document.getElementById("motChipTxt"), ic = document.getElementById("motChipIc");
  var palco = document.getElementById("motPalco"), botoes = document.querySelectorAll("#motPassos button");
  if (!telas) return;
  var atual = -1, timer = null, visivel = false, chipTimer;
  var reduzir = matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById("motPassos").style.setProperty("--dur", DUR / 1000 + "s");

  function ir(n) {
    atual = n % PASSOS.length;
    var p = PASSOS[atual];
    telas.dataset.tela = p.tela;
    telas.querySelectorAll("img").forEach(function (image, index) { image.setAttribute("aria-hidden", String(index !== p.tela)); });
    foco.style.top = p.f[0] + "%"; foco.style.left = p.f[1] + "%"; foco.style.width = p.f[2] + "%"; foco.style.height = p.f[3] + "%";
    botoes.forEach(function (b, k) { b.setAttribute("aria-current", String(k === atual)); });
    chip.dataset.oculto = "1";
    clearTimeout(chipTimer);
    chipTimer = setTimeout(function () {
      txt.innerHTML = p.chip; ic.innerHTML = '<svg><use href="#' + p.ic + '"/></svg>';
      var tela = palco.querySelector(".tela-area"), r = tela.getBoundingClientRect(), rp = palco.getBoundingClientRect();
      chip.style.top = (r.top - rp.top + r.height * (p.f[0] + p.f[3] / 2) / 100 - chip.offsetHeight / 2) + "px";
      if (window.innerWidth > 640) chip.style.left = Math.max(8, Math.min(r.right - rp.left - 70, rp.width - chip.offsetWidth - 8)) + "px";
      chip.dataset.oculto = "0";
    }, reduzir ? 0 : 450);
  }
  function ligar() { if (!timer && visivel && !document.hidden && !reduzir) timer = setInterval(function () { ir(atual + 1); }, DUR); }
  function desligar() { clearInterval(timer); timer = null; }
  botoes.forEach(function (b, k) { b.addEventListener("click", function () { desligar(); ir(k); ligar(); }); });
  if (window.IntersectionObserver) new IntersectionObserver(function (es) { visivel = es[0].isIntersecting; visivel ? ligar() : desligar(); }).observe(palco);
  document.addEventListener("visibilitychange", function () { document.hidden ? desligar() : ligar(); });
  ir(0); ligar();
  window.addEventListener("resize", function () { ir(atual); });
})();
