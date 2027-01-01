# Tabela oficial do piso mínimo da ANTT (D57, D84)

O TMS calcula o piso do CIOT com a versão da tabela que vale no dia (`domain/piso.ts`). Na
produção só conta versão **oficial**, e versão oficial só entra por migration. Esta pasta gera
essa migration a partir do texto publicado pela ANTT, sem digitar nenhum coeficiente à mão.

| Arquivo | O que é |
|---|---|
| `fontes/` | Texto do ato como o ANTTlegis entregou, sem mudar um byte (o `.gitattributes` impede o Git de trocar as quebras de linha) |
| `versoes/<ID>.json` | Dados da versão: norma, vigência, fonte, parâmetros (fator do retorno vazio), SHA-256 do texto, valores de conferência e células que precisam estar vazias |
| `anexo.mjs` | Leitura das tabelas A a D do anexo, com as travas de formato |
| `gerar-migration.mjs` | Gera (ou confere, com `--conferir`) a migration da versão |
| `anexo.test.mjs` | Testes: travas de formato e a migration guardada igual à que o texto gera (roda no `verify-all`) |

## Versão em vigor

`ANTT-SUROC-22-2026`: Anexo II da Resolução 5.867/2020 (redação da Resolução 6.084/2026), com
os coeficientes reajustados pela Portaria SUROC nº 22, de 28/09/2026 (DOU de 29/09/2026, edição
extra), em vigor desde 30/09/2026. Diesel S10 de referência: R$ 7,33. Retorno vazio: 92% do CCD
pela distância de volta (art. 5º, § 6º). São 272 coeficientes: tabela A 78, B 58, C 78 e D 58.
O texto publicado repete a tabela D, e as duas cópias são idênticas. Migration:
`supabase/migrations/202701010001_smartflow_piso_oficial.sql`.

## Quando a ANTT publicar tabela nova

A ANTT publica a tabela semestral até 20/01 e 20/07 (Lei 13.703/2018) e reajusta os coeficientes
por portaria da SUROC quando o diesel varia mais de 5% (Resolução 5.867/2020, art. 6º). A próxima
tabela semestral sai até **20/01/2027**.

1. Baixe o texto do ato no ANTTlegis para `fontes/`, sem abrir nem salvar de novo no editor:
   `curl -sSL -o scripts/smartflow-piso/fontes/<ato>.html "<endereço do ato no ANTTlegis>"`.
2. Calcule o SHA-256 (`sha256sum`) e crie `versoes/<ID>.json` a partir da versão atual: id,
   norma, vigência, data de publicação, fonte, parâmetros, `textoOficial` e o nome da migration
   nova (número maior que o da última migration).
3. Preencha `conferencias` com pelo menos dois valores tirados de outra fonte (notícia da ANTT,
   texto compilado da resolução ou tabela publicada por terceiros) e `ausentes` com células vazias.
4. Gere: `node scripts/smartflow-piso/gerar-migration.mjs scripts/smartflow-piso/versoes/<ID>.json`.
   A migration fecha a vigência da versão oficial anterior na véspera da nova.
5. Rode `node --test scripts/smartflow-piso/anexo.test.mjs` (acrescente a nova versão no teste),
   `stack.sh reset` e `stack.sh test-sql`, e a Onda 5 do E2E. Depois publique na VPS.

Se o texto sair do formato (tipo de carga fora de ordem, CCD sem CC, coluna a menos, casas
decimais diferentes, tabela repetida com outro valor, entidade HTML desconhecida), o gerador para
com o motivo. Nesse caso, confira o texto e ajuste o `anexo.mjs`, nunca a migration.
