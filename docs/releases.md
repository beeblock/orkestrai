# Releases e auto-update do Orkestrai

## Instalação das dependências para compilar

Use npm 11.6.2 e `npm run install:dependencies` nas cópias limpas. O comando
executa `npm ci --ignore-scripts`, valida e aplica os patches por hash e só
então executa `npm rebuild`. O node-gyp mantém o checksum dos headers e usa
o extrator TAR atualizado com entrada assíncrona; o postinstall da raiz seria
tarde demais para corrigir a chamada antes da compilação do node-pty.

O código-fonte, o workflow, os instaladores, os blockmaps e os manifests de
atualização ficam em `beeblock/orkestrai`. O repositório público legado
`beeblock/orkestrai-releases` é preservado somente como ponte para instalações
que ainda consultam o feed antigo.

## Modelos de voz fixados

`node scripts/validate-voice-model-downloads.mjs` consulta somente os metadados
oficiais dos dois arquivos de voz e exige o ID do asset, nome, estado, tamanho,
URL e SHA-256 revisados em `infrastructure/voice/voice-models.mjs`. O CI roda
essa checagem antes dos testes/build; não baixa os pesos nem aprende hashes.
Uma troca ou remoção upstream bloqueia a release até revisar o arquivo real.
O teste de biblioteca nativa empacotada não substitui essa verificação.

Em 25/12/2026 o fornecedor substituiu o arquivo Parakeet no mesmo endereço.
A 0.60.2 fixa o novo asset depois de conferir o download completo e mantém
a verificação de bytes no app. Modelos completos já instalados são preservados.

## Indisponibilidade temporária do feed

A checagem repete uma falha temporária do feed uma vez e pode consultar a API pública oficial de releases do GitHub para descobrir a versão mais recente. A resposta é limitada e validada (versão estável, origem e instalador compatível). Se o feed estiver indisponível e houver uma versão nova, o app oferece a página oficial de download. Essa consulta não baixa nem instala arquivos, não substitui manifests ou SHA-512 e não contorna assinatura ou política de instalação. Se ambas as fontes falharem, a checagem continua informando erro.

## Falha na inicialização e migrações interrompidas

Desde a 0.39.1, as três migrações históricas de pastas de workspaces podem
retomar um estado parcial compatível, sem apagar registros. Colunas, chave
estrangeira e índice existentes são verificados antes da recuperação. Uma
estrutura incompatível continua bloqueada e exige análise; não deve ser
convertida automaticamente em um banco vazio.

A 0.39.2 também recupera o schema incompleto observado em uma instalação real:
grupos com id, name, created_at, updated_at e parent_id, mas sem position ou
collapsed; workspaces com group_id, mas sem position. Colunas recuperáveis
ausentes são adicionadas pelo Schema do Svelar, sem recriar tabelas ou alterar
valores existentes. Todas as definições e a propriedade do índice são
validadas antes de escrever. Identidade e nome não são inventados.

Um parent_id legado adicionado por ALTER TABLE pode não ter a FK declarada.
Esse formato é preservado: WorkspaceGroupService já valida pais e remove os
vínculos de filhos/workspaces antes de excluir uma pasta. Referências órfãs
ou FKs incompatíveis continuam bloqueadas sem apagar ou reatribuir dados.
Falhas de coluna incluem automaticamente metadados esperados/atuais limitados,
sem valores de registros nem defaults arbitrários, para diagnóstico pelo log.

O fixture tests/fixtures/reported-workspace-schema.mjs é DDL independente
transcrito das capturas do schema real; não é criado pelas migrações em teste.
O teste empacotado usa a cadeia histórica completa e verifica registros,
relações, novas colunas e o backup anterior à recuperação. A release executa
esse teste no pacote Intel já assinado/notarizado. O runner macOS é Intel e
não executa o binário ARM: o pacote ARM é testado localmente em Apple Silicon.

O lote SQLite e seu histórico ficam na mesma transação. Antes de migrar um
banco existente, a API de backup do SQLite inclui páginas confirmadas no WAL,
o snapshot passa por quick_check e usa permissões privadas. Apenas o backup
automático concluído mais recente é mantido. Inicializações sem migrações
pendentes não criam outra cópia. Isso substitui a cópia simples do arquivo no
boot, que não incluía necessariamente os dados do WAL.

O atualizador inicia antes do servidor. Uma falha abre um diálogo nativo em
pt-BR/en/es para baixar a versão atual, tentar novamente ou acessar os logs,
mesmo sem HTTP ou renderer. A 0.23.0 distribuída não pode receber esse novo
fluxo enquanto falha antes de iniciar seu atualizador: é necessária uma
substituição manual única do aplicativo. Preserve a pasta de dados.

Agentes responsáveis por uma release devem usar a skill
`.agents/skills/orkestrai-release` (espelhada para Claude em
`.claude/skills/orkestrai-release`). Ela cobre preflight, publicação, recuperação
de falhas e auditoria do feed público.

## Recuperação de indisponibilidade do runner ARM

Se os quatro pacotes passaram, mas o GitHub cancelou o job ARM sem executar
nenhum passo por não conseguir alocar um runner hospedado, use o workflow
manual `Recover verified desktop release`. Informe a tag anotada existente e
o ID do run original de `Release Desktop`. Ele executa o mesmo teste nativo
do pacote assinado em `macos-26` ARM, sem recompilar nem mover a tag.

O validador exige o commit exato da tag, versão correspondente, CI aprovado
nesse commit, os quatro builds aprovados, evidência explícita da falha de
alocação e os quatro artefatos imutáveis ainda válidos. Uma falha em código
nativo, cancelamento depois de iniciar, pacote ausente/expirado, fork ou
release já pública bloqueiam a recuperação. Downloads usam os IDs validados
e falham diante de divergência de digest.

O publicador só roda após o teste ARM passar e mantém as validações normais
dos 15 arquivos, SHA-512, manifests e notas do changelog do commit original.
A tag é conferida novamente antes da publicação. Nunca use esse caminho para
contornar uma falha de teste ou modificar uma versão já publicada.

## Pin temporário de segurança do node-forge

A 0.39.2 fixa o código revisado do PR upstream
https://github.com/digitalbazaar/forge/pull/1152 no commit imutável
ceba34402e329f0365134f23fe19898756527d65, com SHA-512 no lockfile. O PR ainda
não foi integrado nem publicado oficialmente: não é uma versão oficial
estável. Comparado à 1.4.0, só muda o controle de elementos do DigestAlgorithm,
o teste upstream, o changelog e o número de pré-release já existente no upstream.
Não há dependências de runtime ou scripts de instalação adicionais.

O patch local `patches/node-forge+1.4.1-0.patch`, aplicado pelo postinstall
existente, também exige valor vazio para parâmetros NULL presentes. Um teste
independente mostrou que o PR ainda aceitava bytes em NULL; a verificação
adicional recusa essa estrutura inválida sem mudar assinaturas válidas.
Referência de codificação: https://www.rfc-editor.org/rfc/rfc8017.html#section-9.2.

Isso corrige https://github.com/advisories/GHSA-86w9-cpqp-85rv sem fazer o
downgrade incompatível de Postman sugerido pelo npm audit. O bloqueio
`npm audit --audit-level=moderate` permanece intacto. O teste independente
`tests/fixtures/forge-signature-validation.mjs` gera chaves efêmeras sem
persisti-las, verifica assinaturas válidas, recusa cinco formatos malformados
e confirma importação de chave privada. Ele roda também contra a dependência
do pacote Intel assinado antes do upload. É uma regressão de parsing, não uma
demonstração de ataque sem chave privada. Substitua esse pin pela release
oficial quando ela incorporar o fix e passar pelos mesmos testes.

## Dependências de segurança na 0.39.3

O gate `npm audit --audit-level=moderate` permanece completo. http-cache-semantics
4.3.0, Joi 17.13.8 e source-map-js 1.2.2 corrigem os avisos publicados desde a
última release. O downloader legado do empacotador continua usando a mesma
API `bootstrap` de global-agent 4.1.3; um teste local de proxy HTTP confirma a
compatibilidade. Essa versão remove roarr/sprintf-js, ainda sem correção oficial.

O braces sem correção oficial era trazido exclusivamente pelo patch-package.
Os cinco patches existentes continuam em `patches/`, sem alterações. O novo
`scripts/apply-dependency-patches.mjs` usa jsdiff 9.0.0 e o contrato versionado
`patches/dependency-patches.json`: verifica as versões e os SHA-256 exatos antes
e depois dos oito arquivos, confina os alvos, recusa symlinks e valida tudo antes
de escrever. Arquivos temporários são preparados antes das trocas atômicas;
ENOSPC não trunca os módulos instalados. A aplicação é idempotente e preserva
LF/CRLF. Mudança de versão ou fonte desconhecida bloqueia a instalação e exige
revisão dos patches, nunca aplicação com contexto aproximado. Os testes cobrem
todos os patches, fonte inesperada, arquivo ausente, versão divergente, symlink,
hash incompatível, patch sem contrato e falta de espaço.

Não há advisories ignorados nem pacote renomeado para ocultar vulnerabilidade.
O install-time check de NULL do node-forge permanece obrigatório e é testado
novamente no pacote Intel assinado antes da publicação.

## Dependências de segurança na 0.40.0

Handlebars fica fixado na versão oficial 4.7.10 para os consumidores Postman e
Bruno, sem rebaixar seus runtimes. Esse patch corrige os advisories
[GHSA-xw65-4hp5-5hc7](https://github.com/advisories/GHSA-xw65-4hp5-5hc7),
[GHSA-8r5x-fm3f-whwj](https://github.com/advisories/GHSA-8r5x-fm3f-whwj) e
[GHSA-p8wg-vrv2-v86f](https://github.com/advisories/GHSA-p8wg-vrv2-v86f).
Os testes verificam a versão resolvida por cada consumidor, renderização
compatível, rejeição de AST malformada e de acesso ao construtor, e escape de
terminadores de script pré-compilado. Os testes existentes também executam
as visualizações do Postman e os scripts do Bruno. O gate completo
`npm audit --audit-level=moderate` permanece obrigatório, sem exceções.

## Voz embarcada e arquitetura dos instaladores

A 0.44.1 corrige um pacote ARM64 da 0.44.0 que continha apenas a biblioteca
Intel do sherpa-onnx. Os dois empacotadores macOS continuam em runners Intel
com memória para o build, mas o hook `package-voice-runtime.mjs` busca o pacote
da arquitetura de destino no endereço e versão do lockfile. Verifica SHA-512,
metadados, arquivos regulares e o cabeçalho Mach-O/ELF/PE de cada biblioteca
antes de copiar para o aplicativo e assinar. Preserva os modelos já baixados.

`validate-voice-runtime.mjs` verifica a estrutura e executa o addon com um WAV
curto em Node real, incluindo os buffers externos que o Electron não permite.
Os jobs Intel, Windows e Linux executam esse teste no pacote final. Um job
separado em `macos-26` ARM64 extrai o ZIP assinado, verifica sua assinatura e
executa o mesmo teste sem instalar dependências do projeto ou baixar modelos.
A publicação depende desse job. Isso prova o carregamento nativo e buffers,
não a permissão do microfone nem a inferência de todos os modelos; esses
continuam exigindo testes específicos.

## Recuperação da fila de mensagens

Codex e Claude ocupados podem receber mensagens durante o turno. O Codex
precisa confirmar que a entrada está disponível; perguntas ou aprovações
abertas mantêm a entrega aguardando. As outras CLIs e os avisos de supervisão
ou recuperação de agente ocioso continuam esperando o fim do turno. Recibos
exatos e a separação da digitação do dono continuam obrigatórios. No Windows
nativo e WSL, Ctrl+E antes do Enter automático encerra a rajada de
colagem do Codex mesmo quando a máquina lê as teclas com atraso. A 0.53.1
substitui End por esse controle de um byte, que não pode ser lido como Esc.

A 0.53.1 limita a separação de teclas do dono ao intervalo entre a colagem
automática e seu Enter, com uma leitura separada em cerca de 4 segundos após
a primeira tecla (até cerca de 7 segundos no pior caso da ConPTY). Um recibo
ausente não retém a digitação. Após 30 segundos com o agente parado sem
recibo, a fila avança sem redigitar a mensagem anterior; o chamador faz uma
última leitura do recibo antes de encerrar a espera. Ctrl+C do dono também
libera a fila. A confirmação tardia continua sendo reconhecida, e a consulta
de lotes ainda não confirmados passa a cada 15 segundos após dois minutos e
a cada minuto depois. Rotinas não repetem uma entrega incerta.

A 0.53.0 reúne os fixes preparados para a 0.52.8, que não foi publicada.
Ela diferencia teclas reais dos relatórios automáticos enviados pelo
xterm no mesmo canal de entrada. Mouse e respostas atrasadas ou duplicadas
do cursor não criam um rascunho falso nem prendem o Enter. O Enter manual de
uma mensagem automática ainda pendente mantém sua identidade e a recuperação
por evidência se ele também falhar. O aviso de texto reservado deixa de
recomendar Ctrl+C: esse comando pode limpar a colagem ou encerrar a CLI.
Uma PTY ausente informa seu id também em erros de entrada/redimensionamento;
a recuperação confere o histórico salvo antes de reenfileirar o conteúdo
persistido, sem redigitar mensagens já confirmadas.

Uma confirmação exata ausente podia deixar `awaitingDeliveryIdle` ativo para
sempre. O dispatcher consultava esse bloqueio antes do transcript e nunca
chegava à evidência de que o agente já havia terminado. A 0.44.1 recupera a
fila apenas quando o transcript da conversa exata, no home nativo ou WSL,
comprova um turno iniciado depois do Enter real e já encerrado. Preserva
rascunhos humanos, diálogos de inicialização, identidade da entrega e
restrições explícitas. A liberação não confirma nem redigita o prompt antigo.

O monitor do PTY e o remetente compartilham a confirmação. A recuperação fica
registrada nessa chamada para que, se o monitor a observar primeiro, o
remetente também saia da espera. A consulta adicional é limitada a uma vez
por 1,5 s e lê um único snapshot limitado do transcript. Um turno abortado
pode estar pronto para receber sem ser tratado como uma resposta concluída.
Cards A fazer atribuídos aceitam perguntas; conclusão, arquivamento e troca
de responsável continuam invalidando mensagens antigas.

`tests/feature/inbox-turn-boundary.test.ts` usa PTY e transcript reais em um
home temporário, sem CLI autenticada ou uso de modelos. Reproduz a ausência da
confirmação exata, exige a próxima mensagem antes do timeout de confirmação,
confere um único envio do primeiro prompt e mantém seu recibo não confirmado.
Desativar a recuperação faz esse teste falhar. Testes menores cobrem a corrida
dos monitores, nativo/WSL, reinício, turnos abertos e proteção do rascunho.

## Validação de coleções na 0.44.1

O advisory [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)
passou a ser retornado pela auditoria durante esta preparação. O
[fix oficial do Zod](https://github.com/colinhacks/zod/commit/a0ebf97)
rejeita coleções com limite superior antes de percorrer seus elementos. O
pacote 4.6.7 incorpora esse fix na API v4, mas sua API de compatibilidade v3
ainda percorria arrays e sets acima do limite: mudar só a versão não corrige
essa execução.

A dependência é fixada em 4.6.7 em todos os workspaces. Os schemas existentes
passam a importar explicitamente `zod/v3`, preservando defaults, refinamentos,
erros e os contratos JSON Schema. O patch `zod+4.6.7.patch` adiciona rejeição
antecipada a arrays acima de max/length e sets acima de max, nos arquivos ESM
e CommonJS. Arrays válidos e schemas sem limite mantêm a validação anterior.
Não há supressão global de issues nem exceção à auditoria.

O Svelar continua em 0.7.9: migrar para 0.8.0 envolveria mudanças de banco,
autenticação e outros subsistemas. Seu patch altera apenas os imports Zod dos
nove arquivos de runtime/declarations publicados para o subpath v3. Cada
fonte foi comparada ao tarball oficial com SHA-512 e tem hashes anterior e
posterior no mesmo contrato de patches. O postinstall valida agora 19 alvos
antes de escrever, preservando a aplicação atômica e a recusa de symlinks.

`tests/fixtures/zod-size-validation.mjs` exercita os entry points reais v4/v3
em ESM/CommonJS, parsing síncrono/assíncrono, arrays, sets, maps v4 e paths
aninhados; exige uma única issue e zero elementos visitados para inputs acima
do limite. Também confirma a mesma instância v3 no Svelar e a conversão JSON
Schema. Roda nas dependências locais e no payload de cada instalador, incluindo
o ZIP assinado ARM64, sem depender de módulos do checkout. A auditoria completa
`npm audit --audit-level=moderate` permanece obrigatória.

## Runtime nativo do Computer

O hook `scripts/after-pack.mjs` inclui o runtime do Cua correspondente ao sistema
e à arquitetura do instalador, não à máquina de build. Isso também cobre um
instalador Intel gerado em Apple Silicon. O pacote vem do endereço exato fixado
no `package-lock.json`, com verificação SHA-512 antes da extração, sem executar
scripts do pacote. Binários, metadados e aviso de licença são incluídos antes da
assinatura; pacote ausente, incompatível ou adulterado interrompe o build.

O mesmo hook recompila o SQLite já copiado para o runtime e a arquitetura exatos
do Electron, antes da assinatura, e verifica o entry point da ABI no binário.
Isso evita reutilizar um binário do Node por causa de marcadores antigos de
rebuild, inclusive ao gerar o pacote Intel em Apple Silicon. A verificação local
usa um banco em memória sob o Electron e não altera os dados do usuário.

## Credenciais

O workflow usa o `GITHUB_TOKEN` automático do próprio repositório, com
`contents: write`, para criar releases em `beeblock/orkestrai`. Nenhum PAT é
necessário para as versões normais.

A versão `0.1.4` é a release única de transição. Ela precisa ser publicada com
os mesmos artefatos no repositório principal e no legado, para que as versões
até `0.1.3` recebam um aplicativo configurado para o novo feed. Para essa versão,
mantenha também um fine-grained personal access token com:

- acesso somente ao repositório `beeblock/orkestrai-releases`;
- permissão **Contents: Read and write**;
- sem permissões adicionais.

Cadastre o token em `beeblock/orkestrai` como secret de Actions chamado
`RELEASES_TOKEN`. Não remova o repositório legado nem a release `0.1.4`: uma
instalação antiga pode permanecer offline por meses antes de fazer a migração.

## Proteções de desempenho contra regressão

O smoke de atualização do pacote verifica que um workspace legado começa com
Code Intelligence desativado e recusa indexação com HTTP 403. Só então ativa
Manual pela API do workspace e testa scanner, workers, WASM, FTS e persistência
da escolha explícita. O gate não depende mais de um modo implícito antigo.

A auditoria do tour de indexação também prepara Manual explicitamente; os
demais tours mantêm o grafo desativado. O teste de cancelamento do ditado espera
o término da navegação inicial do Canvas antes do clique real, preservando as
asserções de cancelamento, liberação do microfone e descarte de texto antigo.

Na 0.50.0, o grafo de código passa a usar um SQLite próprio e workers fora da
thread principal do Core. A preparação verifica a identidade do banco e a cópia
antes de retirar as tabelas antigas; uma falha preserva os dados e permite abrir
as conversas. Os backups posteriores formam um par com o mesmo timestamp:
`database.db.bak-*` e `database.db.code-graph.sqlite.bak-*`. Restaure o par antes
de testar um rollback de banco/aplicativo; versões anteriores não conhecem o
arquivo separado. Não apague WALs ativos nem anotações para liberar espaço.

`code-graph-storage-isolation.test.ts` cobre mensagens durante publicação,
rollback, retomada de cache, vínculos de arquivos inalterados, restauração de
FTS e preservação de cópias divergentes. `code-graph-metrics.test.ts` cobre o
escopo e o contrato comum de UI/CLI/MCP. O benchmark opt-in
`vitest.graph-runtime.config.ts` copia metadados de uma fonte explicitamente
indicada em modo somente leitura; ele exige p95 de buscas por nome abaixo de
100 ms e de persistência de mensagens abaixo de 200 ms durante a indexação
real. Não o aponte para outro banco sem autorização nem interprete esses
números como recibos do terminal ou economia comprovada de tokens.

Ao mudar a semântica de parsers/resolução, atualize a versão de configuração
em `CodeGraphIndexService` (`INDEXER_VERSION`); mudanças no formato do cache também exigem sua
versão de codec. O cache persistente não deve reaproveitar análise incompatível.

A CI obrigatória do mesmo SHA da release executa os testes abaixo; não remova
esses casos nem flexibilize limites para contornar uma falha de publicação.

Desde a 0.51.2, o job Windows também executa as políticas de snapshot, exclusões
Git, leitura limitada de instruções e abertura assíncrona de pastas. Casos com
Git nativo verificam estado interno já rastreado, checkouts vinculados, conteúdo
portátil preservado, workspaces em subpastas e orçamento de disco. Esses gates
comparam o conteúdo canônico do Git com `core.autocrlf` ligado e desligado,
preservando a política de LF/CRLF de cada repositório. Eles
complementam os testes Linux; não substituem reproduzir o projeto afetado no
Windows nem autorizam apagar andares antigos com trabalho pendente.

- `tests/feature/workspace-leadership.test.ts` e
  `tests/unit/orkestrai-cli-leadership.test.ts`: transição persistente sem trocar
  conta/conversa/modelo, identidade real dos revisores, aceite independente dos
  dois, correções com aprovações novas, recuperação de conclusão e avanço dos
  cards independentes. `tests/e2e/workspace-leadership.spec.ts` verifica os
  controles de liderança e os estados de revisão no build de produção.
- `tests/feature/agent-inbox.test.ts`: ask padrão retorna em menos de 12 s
  (espera configurada de 8 s), um terminal lento não serializa outros agentes,
  respostas concorrentes não duplicam e a recuperação cobre reinício, lotes,
  falha de consulta, paginação e sinais novos durante uma recuperação.
- `tests/feature/floor-service.test.ts`: integração e commit na main com
  alterações locais, repetição após hook recusado, exclusões, permissões de
  execução e caminhos literais sem incluir arquivos privados ignorados.
- `tests/unit/heavy-run-service.test.ts` e
  `tests/unit/orkestrai-cli-inbox.test.ts`: limite da fila, perda de reserva,
  encerramento da árvore do comando e parada por falta de espaço.
- `tests/unit/edge-performance.test.ts` e
  `tests/unit/terminal-output-buffer.test.ts`: cálculos compartilhados em
  snapshots imutáveis limitados, geometria de hubs com muitas conexões,
  ordenação/limites da saída oculta e retomada por foco ou visibilidade estável.
- `tests/e2e/canvas-idle-performance.spec.ts`: arestas elásticas convergem e
  ficam sem alterações no path em repouso; um canvas de 399 nós e 727 arestas,
  incluindo 208 imagens carregadas e 188 notas longas, passa por pan/zoom e
  arraste de um hub com 236 conexões sem desmontar nós, erros de página ou
  intervalo entre frames de 500 ms ou mais. Terminais continuam executando
  enquanto sua pintura é adiada. Esse limite detecta travamentos graves, não
  prova 60 FPS nem mede CPU do Electron no workspace real.
- `tests/e2e/terminal-load.spec.ts`: a navegação nativa por deep link leva ao
  terminal antes de medir entrada, mantendo o estado XYFlow alinhado ao zoom
  exibido. A entrada exige foco real, mantém o limite de 2 segundos e cobre
  atualização do grafo, recuperação de conexão e rascunho de prompt.

O benchmark de navegação prepara pixels com `HTMLImageElement.decode()` e
fontes carregadas, preservando as 208 imagens de 1024×1024 e o limite de
500 ms. Ele não mede a preparação fria desses assets. Registre os marcadores
transitórios durante o gesto: exigir `data-canvas-moving` depois de um comando
de arraste retornar cria uma corrida com os 150 ms de estabilização. Nunca
substitua a navegação real por alterações diretas no CSS do viewport: isso
diverge do estado interno e pode manter terminais corretamente ocultos.

Execute as suítes e o build em sequência. O Playwright usa banco e diretórios
de usuário isolados e um build estável; remova seus traces depois. A tag só
pode ser criada com a CI completa verde no mesmo SHA. O pacote portátil
testado é verificado por procedência e hash antes do empacotamento nativo.

Para acompanhar o time real, use `orkestrai stats` para latências p50/p95,
idade das caixas de entrada, cards, Floors e fila pesada. Cruze esses números
com os eventos do Control Center e os commits para separar comunicação,
tempo trabalhando e tempo esperando integração; esses dois últimos tempos
não são contadores prontos do `stats`. Compare janelas
equivalentes, número de agentes, tamanho do canvas e carga de builds; não use
quantidade de ferramentas ou cards done como substituto de commits
integrados. Arraste/zoom no Moedex, CPU do Electron e tempo de conclusão de
trabalho arbitrário continuam exigindo validação em uso real. Testes verdes
não garantem um prazo do modelo ou do provider.

## Proteções da fila e supervisão na 0.50.1

A fila limita a seis os envios simultâneos ao terminal e libera cada vaga após
Enter, mantendo a confirmação exata e a ordem por agente. Leituras de transcritos
e confirmações demoradas não reservam essas vagas. Os resultados de perguntas,
respostas e limites de turno usam caches por revisão, com até 128 entradas e
16 MiB estimados por cache; falhas temporárias de leitura são tentadas novamente.
Inicializações persistentes usam uma fila independente com até quatro inícios,
prioridade para líderes e nova checagem de pausa e modo antes de iniciar.

`transcript-team-throughput.test.ts`, `agent-inbox.test.ts` e
`agent-runtime-service.test.ts` cobrem equipes de 30 agentes, Claude/Codex,
leituras nativas/WSL, concorrência limitada e continuidade da supervisão.
`chat-conversation-isolation.spec.ts` cobre os nove cenários de troca de
conversa, workspace e liderança sem mover mensagens nem apagar rascunhos novos.
A versão também usa os contadores agregados suportados pelo Svelar na tarefa
de saúde da fila, em vez da chamada inexistente `Queue.stats()`.

Um envio que demora mais de 30 segundos ou um atraso do timer acima de um
segundo pode gerar um diagnóstico numérico no log local, no máximo uma vez por
minuto. Ele inclui contagens de filas, atraso do Core e memória do processo;
nunca prompts, identidades, caminhos ou credenciais. Isso não substitui uma
medição de CPU e a validação em uso na máquina afetada.

## Criar uma versão

A verificação de navegador roda em quatro jobs isolados, com um worker por
máquina e sem dividir a ordem interna dos arquivos de teste. Cada job instala
suas próprias dependências, usa banco e home de teste isolados e valida os hashes
do mesmo candidato de build. Não há quatro builds web. O candidato
`browser-candidate-<SHA>` ainda não é elegível para release. Somente depois dos
quatro jobs, testes unitários, transporte Windows, relay e scan de segredos
aprovados, outro job verifica os mesmos bytes e publica o artifact de produção.
Uma partição recusada impede essa publicação; os limites e as asserções dos
testes permanecem ativos. Não execute essas partições em paralelo no computador
do dono: o isolamento é feito por máquinas independentes no CI.

A CI envia um artifact `production-build-<SHA>` somente depois de testes e E2E
bem-sucedidos em um push de `main`. A release resolve o ID desse artifact no
run concluído do mesmo commit e verifica o digest do download, a versão, o
hash do lockfile e o SHA-256 de cada arquivo. Assim, não repete o build web
em macOS, Windows e Linux. O bundle contém somente código/assets portáveis;
binários nativos são recusados no artifact e continuam sendo preparados
para o Electron e a arquitetura de cada pacote. Se o artifact já expirou
ou uma CI antiga não o enviou, cada target faz o build do checkout verificado.
Um artifact encontrado, mas com digest ou procedência inválidos, bloqueia
o pipeline; não é tratado como ausência e não recebe fallback silencioso.
Artifacts de CI não substituem instaladores públicos assinados.

O `.gitattributes` mantém `package-lock.json` em LF em todos os checkouts,
inclusive no Windows com `core.autocrlf=true`, sem relaxar a comparação exata
do hash. A CI e o empacotamento Windows exercitam essa conversão com Git real.

O hook do SQLite instala explicitamente o prebuild da versão Electron e CPU
do pacote e verifica a ABI antes de assinar. Não dependa apenas de
`electron-rebuild --force` depois da cópia: o empacotador remove `binding.gyp`,
e a descoberta pode terminar sem reconstruir o módulo. Ausência do prebuild
correto bloqueia a release; o binário do checkout para testes não é alterado.

1. Atualize a versão em `package.json` e `package-lock.json`:

   ```bash
   npm version 0.1.1 --no-git-tag-version
   ```

2. Atualize no mesmo commit o `CHANGELOG.md` em inglês e os três catálogos
   traduzidos em `src/lib/i18n/docs/`. O workflow usa o `CHANGELOG.md` como
   fonte exclusiva das notas públicas da release.
3. Rode os testes e faça o commit. A CI executa auditoria de dependências,
   testes unitários, transporte nativo do Computer no Windows, build de produção
   e toda a suíte E2E do Playwright. O teste nativo mantém prazo de 20 segundos
   para o processo e 30 segundos para a asserção, incluindo a inicialização fria
   do PowerShell. Aguarde
   a CI de `main` terminar com sucesso nesse mesmo SHA; tanto o preflight local
   quanto o workflow de release bloqueiam a tag/publicação se a CI estiver
   ausente, pendente, cancelada ou falhar.
4. Crie uma tag anotada ou leve exatamente igual à versão:

   ```bash
   git tag v0.1.1
   git push origin main v0.1.1
   ```

O workflow `Release Desktop` compila:

- macOS Apple Silicon: DMG, ZIP e blockmaps;
- macOS Intel: DMG, ZIP e blockmaps;
- Windows x64: instalador NSIS e blockmap;
- Linux x64: AppImage, RPM e manifest `latest-linux.yml` (o electron-builder não gera blockmap separado para AppImage).

O build macOS usa o runner padrão `macos-26-intel` de 14 GB de RAM, em vez do
runner M1 de 7 GB. O heap do build web permite até 12 GB; os binários nativos
são selecionados pela arquitetura de cada instalador, não pela do runner.
Os dois pacotes continuam exigindo assinatura Developer ID e notarização.
Consulte as [especificações dos runners do GitHub](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).

Apple Silicon e Intel agora usam duas instâncias independentes desse runner,
com `max-parallel: 2` e `fail-fast: false`. Assinatura e notarização podem
acontecer ao mesmo tempo; cada CPU conserva todos os gates. Cada artifact
leva um manifest com nome próprio. O publisher verifica ambos os manifests,
tamanhos e SHA-512 antes de combiná-los em um único `latest-mac.yml` e executar
a validação completa. Não use merge de artifacts com manifests de mesmo nome:
isso perderia uma arquitetura. O tempo final ainda depende da fila dos
runners e da Apple; meça o workflow concluído antes de prometer um prazo.

Depois dos builds, `scripts/validate-release-artifacts.mjs` confere versão,
arquivos referenciados, tamanho e SHA-512 dos manifests `latest-mac.yml`,
`latest.yml` e `latest-linux.yml`. A release fica em draft durante o upload e só
é publicada quando todas as validações passam. Na `0.1.4`, os dois destinos são
preparados e validados antes da publicação; a partir da `0.1.5`, somente o
repositório principal recebe releases novas.

## Assinatura

Os runners hospedados `macos-15-intel` podem perder a conexão HTTP/3 com o
CloudKit ao anexar o ticket, com `NSURLErrorDomain -1005` e `stapler Error 68`.
O workaround confirmado em [actions/runner-images#14924](https://github.com/actions/runner-images/issues/14924)
bloqueia UDP/443 somente no runner efêmero, fazendo o cliente usar HTTPS/TCP.
O workflow aplica a regra antes do empacotamento macOS; não modifica o Mac do
dono nem dispensa assinatura, notarização, Gatekeeper ou `stapler validate`.

Se uma falha de infraestrutura exigir apenas corrigir o workflow, ele pode
ser disparado de `main` com `tag` apontando para a tag existente. Todos os
checkouts, a verificação de CI e a procedência do bundle continuam presos ao
SHA da tag. Isso permite recuperar uma release ainda não publicada sem mover
a tag nem recompilar o aplicativo de outro commit. Alterações no aplicativo
continuam exigindo novo SHA, CI correspondente e o procedimento de recuperação.

Windows NSIS, Linux AppImage e Linux RPM atualizam mesmo sem assinatura. Windows mostra o
aviso esperado do SmartScreen até existir um certificado.

No macOS, a troca automática exige Developer ID Application e notarização. Sem
isso, `scripts/package-macos.sh` assina o bundle inteiro de forma ad-hoc para
evitar a mensagem falsa de aplicativo danificado e grava `stagingPercentage: 0`
no feed para bloquear updaters antigos. O app novo consulta a release principal
diretamente e oferece o download manual seguro sem tocar na instalação atual.
No primeiro uso, tente abrir o app e feche o aviso. Depois abra **Ajustes do
Sistema → Privacidade e Segurança**, desça até **Segurança**, clique em **Abrir
Mesmo Assim**, autentique e confirme **Abrir**. O botão aparece por cerca de uma
hora após a tentativa. Para eliminar esse passo e habilitar a troca automática,
cadastre:

- `MAC_CSC_LINK`: certificado `.p12` em base64;
- `MAC_CSC_KEY_PASSWORD`: senha do `.p12`;
- `APPLE_ID`;
- `APPLE_APP_SPECIFIC_PASSWORD`;
- `APPLE_TEAM_ID`.

O fallback ad-hoc existe somente para builds locais. O workflow oficial define
`ORKESTRAI_REQUIRE_MAC_SIGNING=true` e falha imediatamente se qualquer um dos
cinco secrets estiver ausente. Com as credenciais presentes, o electron-builder
assina com Developer ID Application, habilita Hardened Runtime, envia o app ao
serviço de notarização da Apple e anexa o ticket ao bundle.

Antes do upload, o CI valida nas duas arquiteturas: assinatura profunda,
autoridade Developer ID, Team ID, flag de Hardened Runtime, aceitação pelo
Gatekeeper e ticket com `stapler`. DMG e ZIP também continuam passando por
verificação de integridade.

Também execute `node scripts/validate-macos-permissions.mjs <Orkestrai.app>`:
o app e cada helper precisam de `com.apple.security.device.audio-input` e
`com.apple.security.automation.apple-events`. Uma assinatura válida sem esses
entitlements não comprova que o microfone ou a automação funcionam.
Para QA local com a identidade já presente no Keychain, peça autorização
explícita ao proprietário antes de iniciar. O macOS pode pedir a senha várias
vezes porque o bundle contém muitos binários; cancelar um pedido não cancela
o empacotamento inteiro. Nunca altere permissões do Keychain automaticamente.
Somente após essa autorização, use
`ORKESTRAI_MAC_ALLOW_KEYCHAIN_PROMPTS=true ORKESTRAI_MAC_LOCAL_SIGNING_IDENTITY="Developer ID Application: ..." npm run package:mac -- --arm64`.
Sem a autorização explícita, o wrapper recusa esse modo antes de assinar.
O build local padrão continua ad-hoc, sem consultar uma identidade do Keychain.
Ele não depende de CI nem de push: gere o pacote, substitua a instalação local
e reteste. Esse modo desabilita Hardened Runtime, não publica e não declara
notarização. Validação de assinatura oficial é uma etapa separada da release,
não um pré-requisito para o teste local padrão.
O workflow oficial continua exigindo todos os secrets e a notarização da Apple.

### Pacote assinado de QA sem publicar

Prefira a CI quando a chave local exigir interação com o Keychain. Depois de
commitar, enviar `main` e passar a CI nesse SHA, execute:

```sh
gh workflow run release.yml --repo beeblock/orkestrai --ref main -f tag="$(git rev-parse HEAD)" -f build_only=true
```

Esse modo gera apenas o instalador Apple Silicon assinado e notarizado, verifica
as permissões reais do app e helpers e disponibiliza o artifact
`release-macos-arm64` no run. Não cria tag, release pública nem altera feeds de
atualização. Baixe o
artifact desse run, instale o DMG exato e valide hardware/interação. As etapas
seguintes fazem checkout do SHA resolvido na validação, nunca de uma referência
que possa avançar durante o build. O fluxo normal por tag mantém as cinco etapas
e só publica depois de validar os artefatos de todas as plataformas.

## Recuperação

Se um build ou upload falhar, a release permanece ausente ou como draft e não é
vista pelo updater. Para falha transitória sem mudança no código, execute o
workflow novamente informando a mesma tag em **Run workflow**. Se a correção
alterar a fonte, confirme em todos os destinos aplicáveis que a release ainda
não existe (ou é draft), faça commit/push e mova a tag para o novo commit antes
de disparar o workflow. O job aceita completar um draft e substitui assets com
o mesmo nome, mas se recusa a modificar uma release que já esteja pública.

Nunca publique manualmente uma release incompleta: o `electron-updater` depende
do manifest e do instalador correspondente estarem disponíveis ao mesmo tempo.

O job macOS precisa passar `codesign --verify --deep --strict` nos bundles das
duas arquiteturas, `hdiutil verify` nos DMGs e `unzip -t` nos ZIPs antes do
upload. Um checksum correto não substitui essa verificação: a `0.1.2` tinha
arquivos íntegros, mas uma assinatura ad-hoc parcial que o Gatekeeper reportava
como aplicativo danificado.

## Bootstrap do auto-update na 0.1.1

`electron-updater` precisa permanecer em `dependencies`, nunca em
`devDependencies`: o electron-builder remove dependências de desenvolvimento do
aplicativo final. As versões `0.0.1` e `0.1.0` foram distribuídas sem esse
módulo e não conseguem buscar a própria correção. Esses usuários fazem uma
instalação manual única da `0.1.1`; a pasta de dados fica fora do bundle e é
preservada. O teste `packaged updater` em `release-artifacts.test.ts` protege
essa regra nas próximas releases.

## October 2026 matcher security update

CI keeps the complete `npm audit --audit-level=moderate` gate, without waivers.
Joi 17.13.9 and follow-redirects 1.16.2 fix their new advisories. All Minimatch
copies resolve to 11.0.1; modern Glob consumers use 14.0.2. The callback Glob 7
used by existing packaging dependencies keeps its API and uses the patched
matcher. Electron and the native-module ABI remain pinned.

Minimatch 11 uses a namespace CommonJS export and nonrecursive compiled matcher
objects. A source-hash-verified patch restores the callable CommonJS export,
legacy `globParts`/`_glob` metadata and `String.match` delegation to the patched
matcher. Legacy constructors default to optimization level 0 for their original
segment layout; explicitly requested optimization levels retain upstream limits.
The ESM implementation and matching engine are unchanged. The patch is mandatory
at postinstall and unknown sources/versions fail before any file is modified.

`tests/unit/dependency-glob-compatibility.test.ts` exercises CommonJS and ESM,
callback and promise Glob, dotfiles, ignored paths, Windows-style paths, real
asar/ZIP production dependencies, and the upstream amplification reproduction
in a memory/time-limited subprocess. `dependency-patches.test.ts` additionally
checks exact pre/post hashes, idempotency, CRLF, corruption and ENOSPC.

Upstream fixes: [Minimatch](https://github.com/isaacs/minimatch/commit/77a0f5c4b80bdc641c3c930a1d9edf5ad2db57f8),
[Glob](https://github.com/isaacs/node-glob/commit/4682e8c9babee1b385202ede36389634e12076d7),
[Joi](https://github.com/advisories/GHSA-4528-x5fx-h6hg), and
[follow-redirects](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p).

## Standard Intel runner recovery

The signed packaging jobs use `macos-26-intel`, the standard x64 runner with
14 GB of RAM. During the 0.51.3 recovery on November 4, 2026, the job API
temporarily reported queued jobs even after they had executed. Read completed
job logs before attributing a delay to runner allocation. A read-only probe
verified the replacement host's architecture, memory and Apple tooling.
The production bundle is still pinned to its successful CI source hash;
Developer ID, Hardened Runtime, notarization, Gatekeeper, installer integrity
and native Apple Silicon voice validation remain mandatory. The standard
runner is free for this public repository; no larger paid runner is selected.
See GitHub's [runner specifications](https://docs.github.com/en/actions/how-tos/write-workflows/choose-where-workflows-run/choose-the-runner-for-a-job).

The failed ARM64 packaging log exposed an Apple timestamp failure while
individually signing a compressed web asset (`build/client/**/*.js.br`). The
release workflow passes electron-builder's narrowly scoped `mac.signIgnore`
for `.br`/`.gz` files inside `Contents/Resources/app/build/client/` only.
These files remain protected by the outer application's resource seal;
the executable, helpers, native modules and libraries still receive their
normal signatures and mandatory release timestamps. No notarization or
Gatekeeper check is bypassed. A macOS regression fixture verifies that changing
one of these sealed resources invalidates the bundle signature.
See [electron-builder's signing filter](https://www.electron.build/v26/docs/mac/#signignore)
and [Apple's resource sealing rules](https://developer.apple.com/library/archive/technotes/tn2206/).

## Manual Shell agent replies in 0.52.2

The Windows desktop transport gate now runs the real CMD fixture that changes
directory and starts a simulated Claude. It checks structured answers, explicit
bridge replies and reverse asks, child exit, cancellation, workspace identity
and absence of duplicate delivery, without using provider credentials.
`pty-packaged-imports.test.ts` stages only manifest-listed source files and loads
the production type-stripped PTY transport, catching omitted runtime imports
before packaging. These checks supplement the full suite and existing native
startup/signature gates; they do not claim reproduction on every user's PC.

The child-exit regression waits for the actual terminal writer to queue the
request behind the owner draft. An absent submit receipt is not a queue-entry
signal: on Windows the initial CIM lookup can still be running. The fixture
adds read latency on faster hosts and retains its original 15-second deadline.

The Linux process `comm` is not always the executable name: Node 24.22.2
reports `MainThread` while its executable argument remains `node`. Provider
matching accepts the known runtime from either identity field and still checks
its exact CLI entrypoint. The regression also rejects unrelated scripts and
non-runtime commands with a provider name as an ordinary argument.

## Windows update handoff and installed-package verification

On Windows, verified updates remain cached until the existing Restart and
update action. Closing the app must not start a detached silent NSIS installer:
NSIS removes the previous installation before extracting the new one, so
interruption can leave a shortcut without its executable. This is the failure
class documented in [electron-builder #7807](https://github.com/electron-userland/electron-builder/issues/7807).
It is a confirmed risk in the previous on-quit policy, not proof of the cause
on every reporting machine. Antivirus quarantine, a stale shortcut and an
interrupted installer still require the affected installation's evidence.

The updater uses the existing bounded diagnostics logger for all stages and
errors, with the same credential redaction as other native diagnostics. The
regression drives the pinned updater's real quit hook after a synthetic verified
download: Windows quits do not install, while the explicit install path and
trusted macOS/Linux behavior remain available.

Release validation now runs the real NSIS installer on a fresh Windows runner:
install the preceding public version, apply the candidate with `--updated`,
compare executable/runtime hashes, resolve shortcut targets, and execute the
installed Core smoke twice. This supplements the existing unpacked-payload
tests; it does not exercise every renderer interaction or external antivirus.
The script refuses ordinary local machines and existing installations, removes
its own temporary application afterwards and does not forward CI credentials.

For a Windows-only QA build from a branch, dispatch Release Desktop with
`tag=<branch>`, `build_only=true` and `windows_only=true`. It builds from that
source without requiring a main CI artifact, runs the Windows gates and uploads
QA artifacts. It skips all macOS/Linux jobs and publication. Real tag releases
retain the complete CI and all-platform publication requirements.

## Owner-approved 0.54.0 security guards

The November 18 audit initially blocked the image-cleanup release before tests/build.
Compatible updates use SvelteKit 2.70.4, adapter-node 5.5.8 and fast-xml-parser
5.12.1. The Picomatch fix is pinned to the reviewed, not yet merged,
[source commit](https://github.com/micromatch/picomatch/pull/262)
`3222059ac27492d9c0147fee5c65f751bbd851ab`; package-lock retains the archive
SHA-512 and the audit guard verifies the parser SHA-256. Isolated bounded
regression tests exercise native/Windows/Bash matching and amplification inputs.

Raw npm audit still reports GHSA-fc5q-39xc-vjpf for that package version. It also
reports GHSA-3r8g-jcqq-3p5j and GHSA-6cf5-gc4q-fm3x for SvelteKit remote
functions. Those functions are explicitly disabled, absent from app source and
not required by the native bridge. The official fix needs SvelteKit 3, whose
breaking changes and Svelar peer incompatibility require a separate migration.

The owner approved this bounded exception on November 18, 2026.
`audit-reviewed-guards.mjs` replaces the
previous no-exception gate for version 0.54.0 through November 25, 2026. It runs
the complete npm audit, rejects other moderate/high/critical advisories, invalid
audit output and missing evidence, and separately reports these three guarded
findings. It fails if remote functions are enabled, a remote module appears,
the exact framework/source changes, the version changes or the deadline passes.
A successful guarded gate is not a claim of zero npm vulnerabilities or of an
official upstream Picomatch release. The exception remains restricted to this
release and deadline; it does not authorize unrelated advisory exclusions.

Validation before the owner decision: the Canvas feature passed 201 focused
tests and all 138 Windows native Canvas/CLI/MCP tests in CI run
[44293415699](https://github.com/beeblock/orkestrai/actions/runs/44293415699).
That run stopped at raw npm audit before production compilation. The isolated
local suite later passed 3,318 tests with two missing-dependency failures; both
passed after repairing only private dependency copies, in a 66-test focused
run that also covered the nine new security-guard tests. The site catalog has
nine passing tests. A local build capped at 8 GB exhausted the Node heap;
release compilation is validated in CI, without increasing pressure on the
owner's Mac. Candidate CI [44297460255](https://github.com/beeblock/orkestrai/actions/runs/44297460255)
passed 3,318 tests, production compilation, Windows transport and Codex smoke
checks, and all four browser shards (339 passed, one passed on retry, two
skipped). Four additional cold-start checks passed. The exact main-push CI
still gates the release tag.

## Desktop asset compression and build memory in 0.56.0

The first 0.56.0 CI attempt compiled client and SSR output, then exhausted the
Node heap while the adapter prepared the deployable server. Keep the pinned
official adapter-node and its supported precompress=false option: loopback
assets do not need duplicate HTTP gzip/Brotli files inside an installer that
is compressed separately. The production command exposes GC only to the build
process; the adapter collects completed compiler graphs before beginning its
own bundling. Runtime processes do not receive that flag. CI also disables
large build core dumps, which prolonged the failed job and consumed disk.
The same source must still pass exact-commit CI, startup and browser gates.

## Portable voice setup and visible Windows updates in 0.60.3

Voice model extraction runs in an isolated JavaScript worker, using the pinned
bzip2 decoder and tar reader. No OS tar/bzip2/Git/Python is needed. Cached model
archives are rehashed before reuse; extraction failure retains verified archives
and removes private staging. Required model files (including ONNX external weights)
are checked before writing `.complete`. Runtime archives are checksum-pinned,
extract only the real Node binary, and Windows reuses its packaged CLI Node.
If a standalone-runtime download is unavailable, an existing system Node remains
a fallback after checking that it is real Node (not Electron) and supports the
worker API. Setup reports an error if neither runtime is usable.
Fresh Windows/macOS/Linux CI downloads both models, extracts with an empty PATH,
and performs actual recognition and Portuguese TTS from those files. Installed
Windows QA additionally exercises the compiled Core download/status/transcription/
speech HTTP endpoints from fresh application data. Interrupted extraction staging
is reclaimed on the next attempt instead of accumulating model-sized directories.

Explicit Windows updates now invoke visible NSIS. Even an older client's silent
`--updated` call is switched to a progress window. Shortcuts point to a small native
launcher beside, outside, the replaced install directory. The installer writes a
pending marker before removing files and clears it after installation succeeds.
While pending and the installer mutex is held, a launch explains that installation
is ongoing. If interrupted, the remaining marker prompts a repair installation.
Uninstall removes only the launcher's three known files and keeps any other
files in that directory. A fast compile of the pinned builder's actual templates
catches installer/uninstaller integration errors before the full application build.
The normal app's data directory is never removed. Starting the executable directly
inside a partially replaced installation is not a supported launch path; the stable
launcher protects desktop/Start menu shortcuts. No installer can guarantee recovery
from disk failure, antivirus quarantine or a user deleting application files.

Installed-package QA runs the preceding public installer, keeps its Electron
executable running while applying the update, tries the launcher during actual
replacement, verifies interrupted-install refusal, checks executable/runtime hashes
and shortcut targets, and starts the installed Core twice. Phase timings are logged.
Dependency source maps are removed only from staged packages, never source or type
declarations. The full unit/feature suite is partitioned across four isolated CI
hosts; all shards and existing browser/native/signature gates remain mandatory.

The Windows transport job has a 25-minute outer budget after a cold runner reached
the previous 15-minute limit while tests were still passing. Per-test deadlines
and explicit responsiveness assertions are unchanged; no test is skipped or
accepted on failure. This prevents rerunning the entire successful prefix merely
because setup and module transforms consumed the job budget.
