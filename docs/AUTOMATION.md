# CLI e API local de análise (KS-75)

A API v1 executa **casos estáticos por ID** fora da interface gráfica. Ela usa o mesmo `parseProject` (migração e referências), `exportOofem`, `parseOofemOutput`, tabelas/CSV e runner Rust do desktop. Não inicia servidor HTTP e não modifica preferências locais do motor.

## Compilar em diretório limpo

Requisitos: Node.js ≥ 22.12, Rust/Cargo ≥ 1.89 com as ferramentas de ligação da plataforma e OOFEM 3.0 real. No Windows GNU, instale também as ferramentas MinGW compatíveis, ou use o toolchain MSVC com os pré-requisitos usuais do desktop.

```sh
npm ci
npm run automation:build
node dist-automation/kstruct.mjs --help
```

O build produz `api.mjs`, `kstruct.mjs` e `kstruct-runner[.exe]` em `dist-automation`. Não exige WebView/Tauri para executar. Configure `OOFEM_BIN` com caminho absoluto, use `--solver`, ou informe `--resources` para um pacote com motor integrado e manifesto válido. A resolução do motor e a conferência do pacote reutilizam o runner do desktop. `--runner` pode selecionar o executável de transporte separado. A compilação não instala nem copia um OOFEM diferente.

## Comandos

```sh
node dist-automation/kstruct.mjs validate --input examples/automation/viga-reference.kstruct.json
node dist-automation/kstruct.mjs analyze --input examples/automation/viga-reference.kstruct.json --case EL --solver /caminho/absoluto/oofem --output resultado.json
node dist-automation/kstruct.mjs export --input resultado.json --table reactions --format csv --output reacoes.csv
```

No Windows, use o caminho absoluto de `oofem.exe`, entre aspas quando contiver espaços. `--input -` lê UTF-8 de stdin. Os comandos aceitam apenas as opções documentadas e rejeitam opções desconhecidas ou repetidas. `--timeout-ms` vai de 1 a 300000 e tem padrão de 60000. `export` aceita reactions, displacements e forces, com padrão forces; o formato padrão é csv. Sem `--output`, os dados vão para stdout. Falhas geram JSON em stderr, sem misturar logs do solver com os dados.

| Código de saída | Significado |
| ---: | --- |
| 0 | Operação concluída |
| 2 | Entrada, projeto, caso ou opções inválidos |
| 3 | Runner/motor indisponível, protocolo inválido ou falha do solver |
| 4 | Cancelamento |
| 5 | Prazo esgotado |

`validate` retorna JSON com `valid`, lista de erros, casos e revisão. Quando inválido, sai com 2. `analyze` exige caso existente e valida a análise antes de chamar o motor. Ctrl+C/SIGTERM solicita cancelamento e aguarda a liberação do processo nativo. Não reutiliza resultados de uma revisão anterior. `export` confere revisão e caso do projeto guardado com o resultado.

## Contrato programável v1

```js
import { readFile } from 'node:fs/promises';
import { analyzeProject, validateProject, exportResults } from './dist-automation/api.mjs';

const source = await readFile('examples/automation/viga-reference.kstruct.json', 'utf8');
console.log(validateProject(source));
const controller = new AbortController();
const run = await analyzeProject(source, 'EL', {
  runner: '/caminho/dist-automation/kstruct-runner',
  resourceDir: '/caminho/recursos',
  executable: '/caminho/oofem',
  timeoutMs: 60000,
  signal: controller.signal,
});
console.log(exportResults(run, 'reactions', 'csv'));
```

As funções aceitam texto JSON ou um objeto de projeto, sempre clonado e migrado. `AutomationError` fornece `code`, `message`, `details` e `toJSON()`. Os códigos distinguem INVALID_PROJECT, CASE_NOT_FOUND, INVALID_OPTIONS, RUNNER_UNAVAILABLE, ENGINE_UNAVAILABLE, SOLVER_FAILED, CANCELLED, TIMEOUT, INVALID_RESULT e STALE_RESULT, entre outros erros do transporte.

A resposta identifica `apiVersion: 1`, versão do KStruct, runId, projectId, caseId, schemaVersion, motor e revisão SHA-256 do projeto normalizado. Inclui o retrato do projeto analisado e os resultados por IDs físicos. `result` guarda valores SI: m, rad, N e N·m, com saída bruta e identificação do OOFEM. `tables` contém as mesmas colunas/linhas de reações, deslocamentos e esforços do desktop. As unidades de exibição ficam em `displayUnits` e nos cabeçalhos: por padrão kN, kN·m e mm. O CSV também usa a formatação e a origem de caso do desktop. `units` descreve os valores brutos, não converte de novo os valores das tabelas.

Cada requisição cria um diretório de controle próprio. O runner nativo cria e remove outro diretório isolado para a entrada/saída do OOFEM, com os limites e encerramento já usados no desktop. O cancelamento é transmitido por um marcador temporário, sem shell. Chamadas simultâneas não compartilham arquivos nem estado de cancelamento. A biblioteca não escreve no arquivo original ou nas preferências do usuário.

O protocolo interno TypeScript–Rust é JSON v1 por stdin/stdout, distinto do contrato de projeto: entrada com deck validado, diretório de recursos, executável opcional, prazo e arquivo de cancelamento; saída com status, motor, saída original e logs limitados. O aplicativo desktop continua usando seu IPC existente e a mesma biblioteca Rust.

## Exemplo Python e resultados conferidos

```sh
python examples/automation/variar_secao.py --solver /caminho/absoluto/oofem
```

O cliente usa somente a biblioteca padrão Python e a CLI compilada. Cria duas cópias temporárias do exemplo, dobra a altura de uma seção retangular e confere o arquivo original byte a byte. Pode receber `--node`, `--cli` e `--project`.

Em 30/11/2026, a viga original de 6 m, seção de 0,15 × 0,20 m, E = 200 GPa, qZ = −10 kN/m e peso próprio desligado produziu:

| Resultado | Altura 0,20 m | Altura 0,40 m |
| --- | ---: | ---: |
| Flecha central UZ | −0,0084375 m | −0,0010546875 m |
| Razão de flechas | 1 | 0,125 |

A viga original teve +30 kN em cada apoio e +45 kN·m no meio do vão. O mesmo arquivo foi aberto e analisado no KStruct desktop Windows com OOFEM 3.0 integrado e equilíbrio verificado. A saída original exportada pela interface coincidiu com todas as reações, deslocamentos e estações de esforço obtidas pela API/CLI. A exportação CSV da API e da CLI coincidiu com o gerador compartilhado do desktop.

Os testes também cobrem projeto/caso inválidos, motor ausente, prazo, cancelamento antes e durante execução, resultado de revisão incompatível e duas análises simultâneas com q e 2q. Para repetir a integração:

```sh
# Configure OOFEM_BIN e KSTRUCT_AUTOMATION_RUNNER com caminhos absolutos.
npm test -- tests/automation.test.ts
cargo test --locked --manifest-path crates/solver-runner/Cargo.toml
```

Os três ensaios de execução da API são explicitamente ignorados quando faltam OOFEM_BIN ou KSTRUCT_AUTOMATION_RUNNER. O job numérico da CI compila a automação e roda esses ensaios com o motor real. Opcionalmente, `KSTRUCT_DESKTOP_OUTPUT` aponta para uma saída original baixada no desktop para repetir a comparação completa com essa captura.
