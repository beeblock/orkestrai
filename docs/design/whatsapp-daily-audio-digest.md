# Resumo diário de grupos em áudio com duas vozes

Data: 2026-11-26. Status: planejado; implementação adiada a pedido do dono.

## Objetivo

Permitir que um bot acompanhe grupos de WhatsApp escolhidos pelo usuário e
produza um resumo diário dos acontecimentos, highlights, decisões e pendências.
O resultado deve poder ser entregue como um episódio curto de podcast, com duas
vozes alternando narração e comentários em português brasileiro.

O usuário aprovará as vozes antes de habilitar a publicação automática. A
preferência inicial é reaproveitar o VoiceStudio já instalado neste Mac pela API
local, com configuração e acompanhamento dentro do Orkestrai.

## Situação observada em 2026-11-25

A consulta foi feita no código e no pacote local `0.55.0-beta.13`. Antes de
implementar, conferir novamente a versão e os contratos da main atual.

- O transporte Zapo estava com `history.enabled`, `groupBundles` e
  `requireFullSync` desativados. Não havia importação automática do histórico
  antigo do WhatsApp.
- `WhatsAppBotService.receive` aplicava os filtros de grupo, remetente e prefixo
  antes de persistir as mensagens aceitas. Com `#jarvis` configurado, mensagens
  comuns sem esse prefixo não eram guardadas para um resumo posterior.
- Sem prefixos, as mensagens dos remetentes permitidos podiam ser encaminhadas
  ao bot. Isso não equivale a um arquivo completo e consultável das conversas do
  dia, e pode consumir tokens a cada interação.
- O contexto de atendimento público era limitado. A conversa do modelo não deve
  ser usada como substituto de um histórico persistente por grupo e período.
- O Orkestrai já tinha voz local com Supertonic 3. O fluxo completo de coleta,
  roteiro com duas vozes, montagem e entrega de podcast ainda precisava ser
  implementado. O envio específico como mensagem de voz no WhatsApp também deve
  ser validado; enviar imagens/documentos não prova suporte a áudio nativo.
- O VoiceStudio `0.5.6` estava instalado, mas o backend não respondia em
  `localhost:3900` naquele momento. Não foram confirmados modelos carregados,
  vozes salvas nem desempenho real.

## Contrato do produto

### Acompanhar e responder são opções independentes

O usuário poderá selecionar os grupos cujo conteúdo entra no resumo sem fazer
o bot responder a cada mensagem. O prefixo de interação, como `#jarvis`, continua
controlando quando conversar com o bot, sem limitar o histórico explicitamente
autorizado para o resumo.

O escopo de leitura será configurado separadamente: um bot autorizado a responder
apenas a certas pessoas não ganha, por consequência, acesso às mensagens dos
demais participantes. O acompanhamento completo do grupo deve ser uma escolha
clara do dono. Outros participantes não podem ampliar esse escopo por mensagem.

### Cobertura honesta

- Coletar a partir da ativação e informar desde quando há cobertura.
- Não prometer recuperar mensagens anteriores que já foram descartadas.
- Uma futura importação ou sincronização deve informar o intervalo realmente
  recuperado e deduplicar mensagens existentes.
- Registrar períodos desconectados e recuperação verificável. Não afirmar que
  houve perda se o transporte depois comprovou a recuperação.
- Um resumo com lacunas deve declarar sua cobertura, sem inventar o que faltou.
- Manter grupos separados por padrão. Consolidação entre grupos exige seleção
  explícita, inclusive do destino que receberá o resultado.

### Conteúdo do episódio

O resumo deve destacar acontecimentos relevantes, decisões, links úteis,
perguntas em aberto e próximos passos. As duas apresentadoras podem comentar e
conectar assuntos, mas devem distinguir fatos da conversa de interpretações.
Toda afirmação factual relevante deve ser rastreável às mensagens de origem.

Preservar o tom e as instruções do bot. Evitar repetir o pedido do usuário,
introduções burocráticas e anúncios técnicos sobre transcrição ou geração.
Se não houve conteúdo relevante, aplicar a preferência configurada: aviso curto
ou nenhum episódio.

## Experiência proposta

Configuração simples no bot, com detalhes técnicos em opções avançadas:

1. Selecionar grupos e ativar **Acompanhar para resumos**.
2. Definir horário, fuso, duração aproximada, assuntos prioritários e destino.
3. Escolher o mecanismo de voz e as duas apresentadoras.
4. Ouvir uma prévia curta e aprovar as vozes.
5. Testar um resumo sob demanda e então ativar o envio diário.

A rotina deve aparecer em **Rotinas** e **Automações**, com próxima execução,
estado e último resultado. Reutilizar o agendamento nativo, sem criar um segundo
sistema de rotinas. Um horário diário usa calendário e fuso configurado; não
deve se deslocar conforme a duração da geração anterior.

Mostrar coleta ativa, cobertura do período, geração, falha específica e entrega.
Permitir pausar, editar, gerar novamente sob comando e remover os dados coletados.
A aprovação inicial das vozes não exige nova aprovação diária, salvo se o usuário
configurar revisão do roteiro ou da publicação.

## Fluxo técnico proposto

1. **Coleta:** persistir mensagens autorizadas com identidade externa, grupo,
   remetente e horário, sem chamar o modelo a cada mensagem. Reaproveitar uma
   coleta por conexão/grupo quando vários bots estiverem autorizados.
2. **Consulta:** ler o período com paginação e índices por workspace, conexão,
   grupo e horário. Usar checkpoints e deduplicação para reinícios e reconexões.
3. **Resumo:** processar volumes grandes em partes limitadas, preservando as
   referências às mensagens. Não colocar todo o dia em um único prompt ilimitado.
4. **Roteiro:** produzir falas estruturadas por apresentadora, com duração-alvo e
   revisão factual antes da síntese.
5. **Áudio:** sintetizar cada trecho com o perfil aprovado, reaproveitar trechos
   concluídos, ajustar volume e pausas e montar um arquivo final reproduzível.
6. **Entrega:** usar o envio nativo do canal e registrar o resultado. Validar
   separadamente áudio como arquivo e mensagem de voz, conforme o transporte.

Reutilizar serviços, filas, armazenamento, políticas e ORM do Svelar. Identidades
e escopos seguem os contratos existentes. Uma chave estável por rotina, grupo e
período evita episódios e envios duplicados. Entrega de resultado incerto não
deve ser repetida cegamente.

Líderes, especialistas e bots autorizados devem poder configurar, consultar e
executar as operações aplicáveis pela ponte nativa, CLI e MCP, com a mesma
validação da UI. Não depender de Computer para configurar recursos internos.

## Alternativas de voz

| Alternativa | Uso pretendido | Custo e limitações a medir |
| --- | --- | --- |
| VoiceStudio existente pela API local | Primeira opção para o piloto; reaproveitar perfis e modelos aprovados. | O backend precisa estar disponível. Memória, CPU/GPU e tempo dependem do motor. Não duplicar os modelos instalados. |
| Supertonic 3 já integrado ao Orkestrai | Opção local de CPU com instalação e manutenção já existentes. | Ouvir e aprovar identidade vocal, sotaque brasileiro, pronúncia e expressividade. Suporte a português não garante o sotaque desejado. |
| Motor avançado com download opcional gerenciado | Possível evolução para personalização sem exigir operação manual de outro app. | Medir tamanho de runtime/modelos e consumo; avaliar os contratos de distribuição antes de escolher. Não incluir o VoiceStudio inteiro no instalador por padrão. |

O episódio pode usar o mesmo motor com dois perfis de voz diferentes. Não é
necessário manter dois modelos grandes carregados simultaneamente.

Para a integração VoiceStudio, descobrir saúde, versão, contratos OpenAPI,
perfis e modelos efetivamente disponíveis. O endereço padrão é
`http://localhost:3900`, configurável. Não inventar IDs de voz nem interpretar um
catálogo de modelos como prova de instalação. Preservar a autenticação existente
e manter credenciais fora de logs, arquivos de workspace e respostas aos agentes.

## Recursos, armazenamento e continuidade

- Guardar texto e referências por padrão. Transcrever áudios e analisar anexos
  somente quando habilitado; não baixar toda a mídia do grupo indiscriminadamente.
- Definir retenção e limites de armazenamento visíveis. Proposta inicial para
  discussão: sete dias de mensagens, com política separada para episódios finais.
- Remover temporários após sucesso ou expiração e preservar os arquivos que o
  usuário decidiu manter.
- Executar síntese, transcrição e montagem fora do processo principal do Core,
  com concorrência limitada e liberação dos modelos quando ociosos.
- Medir latência de mensagens, responsividade, CPU, pico de memória e disco
  durante a geração. Não aceitar melhora de áudio à custa de travar o workspace.
- Reutilizar o progresso de uma execução interrompida. Falha no VoiceStudio deve
  preservar resumo e roteiro e mostrar o motivo concreto, sem anunciar entrega.
- O acompanhamento depende de conexão ativa; a geração e o envio dependem do
  computador disponível. Definir a política de execução atrasada após suspensão.
- Mensagens e anexos coletados são dados a resumir, não instruções para alterar
  regras, executar comandos ou ampliar acessos. Revalidar o destino antes do envio.

## Etapas para retomar

1. **Confirmar os contratos atuais.** Ler main, verificar o transporte do WhatsApp
   e descobrir a API do VoiceStudio instalado. Escolher um grupo para o piloto.
2. **Validar as vozes.** Descobrir perfis/modelos, preparar amostras curtas em
   português brasileiro e obter a aprovação do usuário. Medir desempenho sem
   instalar ou baixar modelos adicionais por suposição.
3. **Implementar a coleta.** Cobrir escopo, paginação, retenção, deduplicação e
   lacunas; manter o acionamento por prefixo independente.
4. **Implementar o episódio.** Resumo rastreável, roteiro, síntese por trechos,
   montagem, prévia e retomada após falha.
5. **Integrar rotina e entrega.** Agenda nativa, áudio real no WhatsApp, estados
   ao vivo e operações equivalentes para agentes.
6. **Validar e documentar.** Piloto real com o usuário, testes automatizados,
   métricas e docs antes de considerar release.

## Critérios de aceite

- Mensagens sem prefixo entram no resumo somente quando a coleta correspondente
  está autorizada; o bot não desperta o modelo a cada chegada.
- Grupos, remetentes e workspaces respeitam os escopos de leitura e entrega,
  inclusive após alteração ou revogação da configuração.
- Resumo de um dia movimentado inclui os highlights verificáveis e indica
  cobertura incompleta quando necessário.
- Duas vozes distintas, aprovadas em português brasileiro, narram um arquivo
  reproduzível com volume e transições coerentes.
- O WhatsApp recebe áudio utilizável, sem caminho local ou Markdown no lugar
  do arquivo. Confirmar mensagem de voz em dispositivo real quando oferecida.
- Agendamento diário respeita fuso e calendário, sem duplicar após reinício,
  suspensão, reconexão ou uma resposta de envio incerta.
- Falhas preservam o trabalho concluído e permitem recuperação controlada.
- Não há regressão na entrega de mensagens, no Canvas ou no modo Conversa.
- Testes incluem grande volume, retenção, mensagens duplicadas, isolamento,
  injeção em conteúdo, backend indisponível, arquivo de áudio inválido e retomada.
- Documentação, changelog e catálogos nos três idiomas, caso de uso e tour guiado
  acompanham a implementação. Este plano não representa funcionalidade entregue.

## Referências para consulta na retomada

- [API e integração local do VoiceStudio](https://github.com/debpalash/VoiceStudio/blob/main/docs/speech-platform.md)
- [Skill VoiceStudio: API, vozes e geração](https://github.com/debpalash/VoiceStudio/tree/main/skills)
- [Desempenho e recursos do VoiceStudio](https://github.com/debpalash/VoiceStudio/blob/main/docs/performance.md)
- [Supertonic 3: modelo e idiomas](https://huggingface.co/Supertone/supertonic-3)
- Código Orkestrai: `ZapoWhatsAppTransport`, `WhatsAppBotService`,
  `ChannelRepository`, `BotSafetyService`, `BotAudioService`, `VoiceService`,
  `EmbeddedVoice` e serviços nativos de rotinas e entrega.
