# Focus NF · API de CT-e e MDF-e (pesquisa de 2026-12-28)

Fonte: documentação oficial em <https://doc.focusnfe.com.br/> (o endereço antigo
`https://focusnfe.com.br/doc/` redireciona para ele) e páginas de campos em
<https://campos.focusnfe.com.br/>. Itens marcados **(conferir)** não foram lidos na fonte e
precisam ser confirmados antes do código que depende deles.

Páginas lidas: `reference/autenticacao`, `reference/ambiente`, `reference/referencia`,
`docs/cuidado-com-o-rate-limit`, `reference/emitir_cte`, `reference/consultar_cte_cte_os`,
`reference/cancelar_cte_cte_os`, `reference/carta_correcao_cte_cte_os`,
`cte_cteos/ConhecimentoTransporteXML.html` (parcial), `cte_cteos/TransporteRodoviarioXML.html`,
`reference/emitir_mdfe`, `reference/encerrar_mdfe`, `reference/incluir_condutor_mdfe`,
`docs/webhooks`, `reference/criar_webhook`, `reference/criar_empresa`.

## Ambientes e autenticação

| Ambiente | URL base | Observação |
|---|---|---|
| Homologação | `https://homologacao.focusnfe.com.br` | sem validade fiscal |
| Produção | `https://api.focusnfe.com.br` | |

- Rotas com prefixo `/v2`.
- HTTP Basic: o token vai como usuário, senha vazia (`curl -u 'TOKEN:'`).
- Cada empresa tem um token por ambiente (`token_homologacao`, `token_producao`).
- Limite: **100 requisições por minuto por token**; acima disso, HTTP 429. A Focus recomenda
  webhook em vez de consulta repetida e espera crescente entre tentativas.

## Referência (`ref`) e duplicidade

- A referência é nossa: única dentro do token, só letras e números.
- Envio com uma `ref` que está em processamento ou já autorizada responde **409**
  (`cte_em_processamento`, `cte_ja_autorizado`, `mdfe_em_processamento`, `mdfe_ja_autorizado`).
- Depois de erro de autorização, em geral dá para reenviar com a mesma `ref` após corrigir.
- Depois de autorizada (mesmo cancelada), a `ref` não serve para nova emissão.

## CT-e

| Ação | Método e rota | Sincronia |
|---|---|---|
| Emitir | `POST /v2/cte?ref=REF` | pré-validação síncrona (400/422); depois assíncrono, resposta 202 `processando_autorizacao` |
| Consultar | `GET /v2/cte/REF?completa=1` | síncrono |
| Cancelar | `DELETE /v2/cte/REF` com `{"justificativa": "..."}` (15 a 255 caracteres) | síncrono; só `autorizado` |
| Carta de correção | `POST /v2/cte/REF/carta_correcao` | síncrono |
| Reenviar notificação | `POST /v2/cte/REF/hook` **(conferir)** | |

- Situações: `processando_autorizacao`, `autorizado`, `cancelado`, `erro_autorizacao`,
  `erro_cancelamento`.
- Retorno da consulta: `status`, `status_sefaz`, `mensagem_sefaz`, `chave`, `numero`, `serie`,
  `modelo`, `caminho_xml`, `caminho_dacte`, `caminho_xml_cancelamento`, `erros`; com `completa=1`,
  também `requisicao` e `protocolo`.
- Erros documentados na emissão: 400 `parametros_modal_nao_informados`, 400 `requisicao_invalida`,
  401, 409 (acima), 422 `permissao_negada` ("CNPJ do emitente não autorizado.").
- Carta de correção: obrigatórios `campo_corrigido` e `valor_corrigido`; opcionais
  `grupo_corrigido`, `numero_item_grupo_corrigido` (começa em 1) e `campo_api` (padrão 1). Até 20
  cartas, vale a última. **Não corrige**: valores de imposto (base, alíquota, valor), remetente,
  destinatário, data de emissão ou de saída. Resposta traz `numero_carta_correcao` e `caminho_xml`.
- Arquivos: não há rota própria; `caminho_xml` e `caminho_dacte` vêm nas respostas.

### Campos do CT-e (modal rodoviário)

Obrigatórios pela página de campos (versão 3.0/4.0 da tag CTe):

- Identificação: `cfop`, `natureza_operacao`, `data_emissao`, `tipo_documento` (0 normal),
  `codigo_municipio_envio`, `municipio_envio`, `uf_envio`, `modal` (`01` rodoviário),
  `tipo_servico` (0 normal), `codigo_municipio_inicio`, `municipio_inicio`, `uf_inicio`,
  `codigo_municipio_fim`, `municipio_fim`, `uf_fim`, `retirar_mercadoria`, `detalhes_retirar`,
  `indicador_inscricao_estadual_tomador`, `tomador` (0 remetente, 1 expedidor, 2 recebedor,
  3 destinatário, 4 outros; com 4, os campos `*_tomador`).
- Emitente: `cnpj_emitente`, `inscricao_estadual_emitente`, `nome_emitente`, `logradouro_emitente`,
  `numero_emitente`, `bairro_emitente`, `codigo_municipio_emitente`, `municipio_emitente`,
  `uf_emitente` (e `regime_tributario_emitente`).
- Remetente e destinatário: `cnpj_*` ou `cpf_*`, `nome_*`, `logradouro_*`, `numero_*`,
  `bairro_*`, `codigo_municipio_*`, `municipio_*`, `cep_*`, `uf_*`, `codigo_pais_*`, `pais_*`
  (telefone e inscrição estadual quando houver). Expedidor e recebedor seguem o mesmo padrão,
  quando existirem.
- Valores: `valor_total`, `valor_receber`, `componentes_valor` (`nome`, `valor`).
- ICMS: `icms_situacao_tributaria` (00, 20, 40, 41, 51, 60, 70, 90, 90_outra_uf,
  90_simples_nacional); conforme a situação, `icms_base_calculo`, `icms_aliquota`, `icms_valor`,
  `icms_reducao_base_calculo`.
- Reforma tributária (a partir de 2026): `ibs_cbs_situacao_tributaria` e
  `ibs_cbs_classificacao_tributaria` aparecem como obrigatórios **(conferir regra de vigência)**.
- Carga: `valor_total_carga`, `produto_predominante`, `quantidades` (1 a 100, com
  `codigo_unidade_medida` 00 M3, 01 KG, 02 TON, 03 UNIDADE, 04 LITROS, 05 MMBTU; `tipo_medida`;
  `quantidade`).
- Documentos: `nfes` com `chave_nfe` **(conferir o restante do grupo)**.
- Modal: `modal_rodoviario.rntrc` (8 caracteres, obrigatório).

## MDF-e

| Ação | Método e rota | Sincronia |
|---|---|---|
| Emitir | `POST /v2/mdfe?ref=REF` | pré-validação síncrona; depois assíncrono (síncrono se a empresa usar `mdfe_sincrono`) |
| Consultar | `GET /v2/mdfe/REF` **(conferir campos)** | |
| Encerrar | `POST /v2/mdfe/REF/encerrar` com `data`, `sigla_uf`, `nome_municipio` | síncrono; 422 `mdfe_ja_encerrado` |
| Incluir condutor | `POST /v2/mdfe/REF/inclusao_condutor` com `nome`, `cpf` | síncrono |
| Cancelar | **(conferir rota e campos)**; só `autorizado`; síncrono | |

- Obrigatórios mínimos no esquema: `data_emissao`, `cnpj_emitente`, `veiculo_tracao.placa`.
- Restante dos campos (UF de início e fim, municípios de carregamento, percurso, documentos,
  reboques, condutores, CIOT, contratantes, seguro, produto predominante, totais): ler
  `https://campos.focusnfe.com.br/mdfe/MDFeXML.html` antes da demanda 31.
- Encerrar é diferente de cancelar: encerrar = operação concluída; cancelar = operação que não
  começou.

## Webhooks (gatilhos)

- `POST /v2/hooks` com `event`, `url`, `cnpj` (ou `cpf`), `authorization` (valor do cabeçalho) e
  `authorization_header` (nome do cabeçalho). Também `GET /v2/hooks`, `GET /v2/hooks/{id}`,
  `DELETE /v2/hooks/{id}`.
- Eventos de interesse: `cte` (CT-e autorizado) e `mdfe` (MDF-e autorizado). O corpo é o mesmo da
  consulta do documento.
- A política de novas tentativas da Focus não está documentada. Por isso o webhook é tratado como
  aviso: o estado oficial vem sempre de uma consulta, e a consulta periódica cobre aviso perdido.

## Empresas

- `POST /v2/empresas` (com `dry_run=1` para simular) cadastra empresa, com
  `arquivo_certificado_base64` e `senha_certificado`, flags `habilita_cte` e `habilita_mdfe` e
  `mdfe_sincrono`. Exige o token principal da conta (revenda). A resposta traz os tokens por
  ambiente.

## Teste de conexão sem emitir (Onda 2, D31)

- O Central consulta `GET /v2/cte/frotakteste0conexao` e `GET /v2/mdfe/frotakteste0conexao`, uma
  referência que nunca existe. Nada é emitido nem cobrado.
- Respostas e o que elas provam:

  | Resposta | Significado | Mensagem ao operador |
  |---|---|---|
  | 404 com `{"codigo": "nao_encontrado"}` (ou 200) | token aceito e documento liberado | "Token aceito pela Focus em homologação: CT-e e MDF-e respondem." |
  | 401 ou 403 | token recusado ou de outro ambiente | "A Focus recusou o token. Confira se é o token deste ambiente." |
  | 422 com `{"codigo": "permissao_negada"}` | o CNPJ do token não tem CT-e ou MDF-e habilitado | "MDF-e: A Focus não liberou este CNPJ para o documento…" |
  | 429 | passou de 100 consultas por minuto | pede para tentar em um minuto |
  | sem resposta ou 5xx | Focus fora do ar | pede para tentar em alguns minutos |

- O corpo do 401 muda: a documentação e o simulador mandam HTML, mas a homologação real, vista da
  VPS de serviço em 2026-12-29 com um token falso, respondeu 401 em JSON:
  `{"codigo": "permissao_negada", "mensagem": "Access token inválido (host: homologacao.focusnfe.com.br)"}`.
  É o mesmo código do 422 de CNPJ sem o documento, por isso o Central decide pelo status e só lê o
  código no 404 e no 422.
- Token recusado na primeira rota encerra o teste: a segunda consulta não acrescentaria nada.
- O endereço de cada ambiente é fixo no código. No ambiente de teste local, as variáveis
  `SMARTFLOW_FOCUS_URL_HOMOLOGACAO` e `SMARTFLOW_FOCUS_URL_PRODUCAO` apontam para o simulador.
