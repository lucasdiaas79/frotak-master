// Abre um arquivo (PDF, XML) numa aba nova sem tirar o motorista do app.
// Com "noopener" o window.open sempre devolve null: o app entenderia que o celular bloqueou a aba
// e trocaria a propria tela pelo arquivo. Aqui a aba abre normal, o vinculo com o app e cortado e
// a aba atual so e usada quando o navegador de fato bloqueia a aba nova.
export function openDocumentInNewTab(url: string): void {
  const opened = window.open(url, "_blank");
  if (opened) opened.opener = null;
  else window.location.assign(url);
}
