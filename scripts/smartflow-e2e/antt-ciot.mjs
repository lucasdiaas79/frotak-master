// Simulador dos servicos de CIOT do DCS PEF v1.1 (ANTT) para a E2E da Onda 5 (demandas 20 a 29).
// Responde como o DCS descreve (docs/smartflow/pesquisa): JSON com Codigo e Mensagem em lista, 110
// e sucesso, codigos de rejeicao do DCS (216, 217, 219, 220, 221, 222, 251, 291, 320). Os codigos
// marcados "simulado" nao estao no DCS e so servem para o cenario mostrar a recusa.
//
//   DeclaracaoOperacaoTransporte   confere o identificador, o RNTRC, a frota e os dados; gera o
//                                  CIOT (12 posicoes + 4 do verificador) e o AvisoTransportador
//   ConsultarCIOTGerado            pelo identificador e ano; 220 quando nao existe
//   CancelamentoOperacaoTransporte pelo CIOT de 16 posicoes; 222 quando ja estava cancelado
//   EncerramentoOperacaoTransporte pelo CIOT de 16 posicoes; 251 quando ja estava encerrado
//   RetificacaoOperacaoTransporte  so carga fracionada (320 na lotacao)
//
// Controle para o cenario (HTTP, no servidor do simulador da Focus, sem certificado):
//   POST /__control/antt {declare, cancel, close, rectify, down, clear}  fila de respostas
//   GET  /__control/antt                                                 operacoes e fila
//   POST /__control/antt/reset                                           apaga tudo
//   declare: gerar (padrao) | rejeitar_piso | sem_resposta | registra_sem_resposta
//   cancel:  cancelar (padrao) | fora_prazo | sem_resposta
//   close:   encerrar (padrao) | recusar | sem_resposta
//   rectify: retificar (padrao) | recusar | sem_resposta
//   down: true deixa todos os servicos da ANTT fora do ar (HTTP 503) ate down: false.

const NOTICE =
  "Aviso ao transportador: o pagamento do frete desta operação deve ser feito pelo meio informado na declaração, até a data de vencimento. Guarde o comprovante.";

function fresh() {
  return {
    operations: new Map(),
    queue: { declare: [], cancel: [], close: [], rectify: [] },
    down: false,
    sequence: 0,
    protocol: 0,
  };
}

let state = fresh();

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function unavailable(res) {
  res.writeHead(503, { "Content-Type": "text/html" });
  res.end("<html><body>503 Service Unavailable</body></html>");
}

const reply = (codes, messages, extra = {}) => ({
  Codigo: [].concat(codes),
  Mensagem: [].concat(messages),
  ...extra,
});

/** Data e hora de Brasilia no formato do DCS (sem fuso). */
function brasilia(date = new Date()) {
  return new Date(date.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 19);
}

function protocol() {
  state.protocol += 1;
  return `ANTT${brasilia().slice(0, 10).replace(/-/g, "")}${String(state.protocol).padStart(6, "0")}`;
}

/** Verificador de 4 digitos do CIOT (no simulador, derivado do proprio codigo). */
function verifierOf(code) {
  let sum = 0;
  for (const [index, digit] of [...code].entries()) sum += Number(digit) * (index + 3);
  return String((sum * 7919) % 10000).padStart(4, "0");
}

function byCode(full) {
  const code = String(full ?? "").replace(/[^0-9]/g, "");
  if (code.length !== 16) return null;
  const operation = [...state.operations.values()].find((item) => item.code === code.slice(0, 12));
  return operation && operation.verifier === code.slice(12) ? operation : null;
}

function next(kind, fallback) {
  return state.queue[kind].shift() ?? fallback;
}

/** Regras do DCS que o simulador confere na declaracao (as outras ficam para a ANTT real). */
function declarationProblem(body, fleet) {
  if (!/^[0-9A-Za-z]{12}$/.test(String(body.IdOperacaoTransporte ?? ""))) {
    return reply("201", "Rejeição: identificador da operação de transporte inválido (simulado).");
  }
  if (!["1", "2"].includes(String(body.TipoOperacao ?? ""))) {
    return reply("203", "Rejeição: tipo da operação inválido (simulado).");
  }
  if (String(body.RNTRCContratado ?? "") !== "012345678") {
    return reply("216", "Rejeição: CPF/CNPJ e RNTRC informados não correspondem a um transportador com RNTRC ativo.");
  }
  const vehicles = Array.isArray(body.Veiculos) ? body.Veiculos : [];
  if (!vehicles.length) return reply("210", "Rejeição: informe os veículos da operação.");
  const outside = vehicles.map((item) => String(item?.Placa ?? "")).filter((plate) => !fleet.includes(plate));
  if (outside.length) {
    return reply("217", `Rejeição: veículo ${outside.join(", ")} não está na frota ativa do RNTRC do transportador.`);
  }
  const today = brasilia().slice(0, 10);
  if (String(body.DataInicioViagem ?? "") < today) {
    return reply("208", "Rejeição: a data de início da viagem não pode ser anterior à data da declaração.");
  }
  const cargo = body.DadosCarga ?? {};
  if (!/^\d{4}$/.test(String(cargo.CodigoNaturezaCarga ?? ""))) {
    return reply("211", "Rejeição: código da natureza da carga inválido.");
  }
  if (!(Number(cargo.PesoCarga) > 0)) return reply("226", "Rejeição: peso da carga inválido.");
  const route = Array.isArray(body.OrigemDestino) ? body.OrigemDestino[0] : null;
  if (!(Number(route?.DistanciaPercorrida) > 0)) return reply("292", "Rejeição: distância percorrida inválida.");
  if (body.IndContingencia === "true" && !String(body.JustificativaContingencia ?? "").trim()) {
    return reply("227", "Rejeição: informe a justificativa da contingência.");
  }
  return null;
}

function declare(res, body, fleet, log) {
  const mode = next("declare", "gerar");
  if (mode === "sem_resposta") return unavailable(res);
  if (mode === "rejeitar_piso") {
    return json(
      res,
      200,
      reply("291", "Rejeição: o valor do frete está abaixo do piso mínimo de frete da ANTT.", { Protocolo: protocol() }),
    );
  }
  const id = String(body.IdOperacaoTransporte ?? "");
  if (state.operations.has(id)) {
    return json(res, 200, reply("219", "Rejeição: identificador da operação de transporte já utilizado."));
  }
  const problem = declarationProblem(body, fleet);
  if (problem) return json(res, 200, { ...problem, Protocolo: protocol() });
  state.sequence += 1;
  const code = `26${String(state.sequence).padStart(10, "0")}`;
  const operation = {
    id,
    year: Number(String(body.DataDeclaracao ?? brasilia()).slice(0, 4)),
    code,
    verifier: verifierOf(code),
    status: "gerado",
    type: String(body.TipoOperacao),
    contingency: body.IndContingencia === "true",
    protocol: protocol(),
    values: {
      ValorFrete: body.ValorFrete,
      ...(body.DadosCarga ?? {}),
    },
    declaredAt: brasilia(),
  };
  state.operations.set(id, operation);
  log({ operation: id, ciot: code, contingency: operation.contingency });
  // A ANTT registrou, mas a resposta nao chegou ao FrotaK (queda depois do processamento).
  if (mode === "registra_sem_resposta") return unavailable(res);
  return json(
    res,
    200,
    reply("110", "Operação de transporte declarada com sucesso.", {
      CodigoIdentificacaoOperacao: `${operation.code}${operation.verifier}`,
      Protocolo: operation.protocol,
      AvisoTransportador: NOTICE,
    }),
  );
}

function consult(res, body) {
  const operation = state.operations.get(String(body.CodigoIdentificacaoOperacao ?? ""));
  if (!operation || Number(body.AnoDeclaracao) !== operation.year) {
    return json(res, 200, reply("220", "Rejeição: operação de transporte não encontrada."));
  }
  // A consulta devolve o CIOT e a situacao; o AvisoTransportador so vem na declaracao.
  return json(
    res,
    200,
    reply("110", "Consulta realizada com sucesso.", {
      CodigoIdentificacaoOperacao: `${operation.code}${operation.verifier}`,
      SituacaoOperacao: operation.status,
      Protocolo: operation.protocol,
    }),
  );
}

function cancel(res, body) {
  const operation = byCode(body.CodigoIdentificacaoOperacao);
  if (!operation) return json(res, 200, reply("220", "Rejeição: operação de transporte não encontrada."));
  if (operation.status === "cancelado") {
    return json(res, 200, reply("222", "Rejeição: a operação de transporte já está cancelada."));
  }
  if (operation.status === "encerrado") {
    return json(res, 200, reply("223", "Rejeição: operação encerrada não pode ser cancelada (simulado)."));
  }
  const mode = next("cancel", "cancelar");
  if (mode === "sem_resposta") return unavailable(res);
  if (mode === "fora_prazo") {
    return json(
      res,
      200,
      reply("221", "Rejeição: prazo de cancelamento expirado (24 horas do início da viagem).", { Protocolo: protocol() }),
    );
  }
  operation.status = "cancelado";
  operation.cancelReason = String(body.MotivoCancelamento ?? "");
  return json(
    res,
    200,
    reply("110", "Operação de transporte cancelada com sucesso.", {
      Protocolo: protocol(),
      DataCancelamento: brasilia(),
    }),
  );
}

function close(res, body) {
  const operation = byCode(body.CodigoIdentificacaoOperacao);
  if (!operation) return json(res, 200, reply("220", "Rejeição: operação de transporte não encontrada."));
  if (operation.status === "encerrado") {
    return json(res, 200, reply("251", "Rejeição: a operação de transporte já está encerrada."));
  }
  if (operation.status === "cancelado") {
    return json(res, 200, reply("252", "Rejeição: operação cancelada não pode ser encerrada (simulado)."));
  }
  const mode = next("close", "encerrar");
  if (mode === "sem_resposta") return unavailable(res);
  if (mode === "recusar") {
    return json(
      res,
      200,
      reply("253", "Rejeição: o peso total da carga não confere com o declarado (simulado).", { Protocolo: protocol() }),
    );
  }
  operation.status = "encerrado";
  operation.closedWith = body.DadosCarga ?? null;
  return json(
    res,
    200,
    reply("110", "Operação de transporte encerrada com sucesso.", {
      Protocolo: protocol(),
      DataEncerramento: brasilia(),
    }),
  );
}

function rectify(res, body) {
  const operation = byCode(body.CodigoIdentificacaoOperacao);
  if (!operation) return json(res, 200, reply("220", "Rejeição: operação de transporte não encontrada."));
  if (operation.status !== "gerado") {
    return json(res, 200, reply("321", "Rejeição: só operação ativa pode ser retificada (simulado)."));
  }
  if (operation.type === "1") {
    return json(res, 200, reply("320", "Rejeição: operação de carga lotação não pode ser retificada."));
  }
  const mode = next("rectify", "retificar");
  if (mode === "sem_resposta") return unavailable(res);
  if (mode === "recusar") {
    return json(
      res,
      200,
      reply("324", "Rejeição: a retificação mudaria a natureza da operação (simulado).", { Protocolo: protocol() }),
    );
  }
  operation.values = {
    ...operation.values,
    ...(body.ValorFrete ? { ValorFrete: body.ValorFrete } : {}),
    ...(body.DadosCarga ?? {}),
  };
  return json(
    res,
    200,
    reply("110", "Operação de transporte retificada com sucesso.", {
      Protocolo: protocol(),
      DataRetificacao: brasilia(),
    }),
  );
}

const SERVICES = {
  DeclaracaoOperacaoTransporte: declare,
  ConsultarCIOTGerado: consult,
  CancelamentoOperacaoTransporte: cancel,
  EncerramentoOperacaoTransporte: close,
  RetificacaoOperacaoTransporte: rectify,
};

/** ANTT fora do ar para todos os servicos (o cenario da contingencia). */
export function anttDown() {
  return state.down;
}

/** Atende um servico de CIOT; devolve false para os outros (consultas da Onda 2). */
export function handleAnttCiot(res, service, body, { fleet, log }) {
  const handler = SERVICES[service];
  if (!handler) return false;
  if (state.down) {
    unavailable(res);
    return true;
  }
  handler(res, body, fleet, log);
  return true;
}

export function anttControl(req, res, url, body) {
  if (url.pathname === "/__control/antt/reset") {
    state = fresh();
    return json(res, 200, { ok: true });
  }
  if (req.method === "GET") {
    return json(res, 200, {
      down: state.down,
      queue: state.queue,
      operations: [...state.operations.values()],
    });
  }
  if (body?.clear) {
    state.queue = { declare: [], cancel: [], close: [], rectify: [] };
    state.down = false;
  }
  for (const kind of ["declare", "cancel", "close", "rectify"]) {
    if (body?.[kind]) state.queue[kind].push(...[].concat(body[kind]));
  }
  if (typeof body?.down === "boolean") state.down = body.down;
  return json(res, 200, { ok: true, down: state.down, queue: state.queue });
}
