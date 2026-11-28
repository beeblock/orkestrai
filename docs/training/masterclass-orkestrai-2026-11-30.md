# Do zero à sua equipe de IA: agentes, automações e bots no WhatsApp

**Período:** 30 de novembro a 4 de dezembro de 2026, de segunda a sexta-feira.  
**Duração:** 1 hora por dia, totalizando 5 horas.  
**Público:** pessoas começando com IA e agentes, sem conhecimento prévio.

A meta das cinco horas é dar **autonomia prática**: a pessoa entender as ferramentas, montar uma equipe, criar bots úteis e verificar se as entregas realmente aconteceram.

Uma empresa fictícia será o fio condutor — por exemplo, a **BeeHub**, com um pequeno sistema, clientes, produtos e dados de vendas. Assim, cada aula aproveita o que foi construído na anterior.

## Visão geral

| Dia | Tema | Entrega ao final |
|---|---|---|
| Segunda, 30/11 | Entender IA e criar o primeiro bot | Assistente pessoal respondendo pelo WhatsApp |
| Terça, 01/12 | CLI, ferramentas e orquestração | Equipe implementando uma funcionalidade e avisando pelo WhatsApp |
| Quarta, 02/12 | Dados, documentos e rotinas | Relatório em PDF com envio recorrente |
| Quinta, 03/12 | Atendimento com agentes | Cliente envia problema e anexos; equipe investiga e responde |
| Sexta, 04/12 | Fluxos criativos e comerciais | Pedido pelo WhatsApp vira material visual entregue no próprio chat |

## Segunda — Da primeira conversa ao primeiro bot

**Objetivo:** tirar o medo das ferramentas e mostrar uma primeira aplicação útil.

| Minutos | O que o instrutor faz |
|---|---|
| 00–10 | Explica IA, LLM, prompt, contexto, tokens e ferramentas, com exemplos simples |
| 10–20 | Mostra ChatGPT, Claude, Codex e Claude Code; diferencia web, desktop e CLI |
| 20–30 | Transforma um pedido vago em uma tarefa clara e explica o que caracteriza um agente |
| 30–50 | Monta o primeiro bot no Orkestrai e conecta ao WhatsApp |
| 50–55 | Testa uma solicitação real e altera a personalidade para demonstrar a mudança |
| 55–60 | Perguntas e exercício para o dia seguinte |

Na comparação das ferramentas, usar as interfaces atuais: o Codex está disponível na experiência desktop do ChatGPT, além de outras formas de acesso; o Claude Code também pode ser usado pelo terminal, pelo desktop e pela web. Isso ajuda a separar **o agente da interface usada para acessá-lo**. Referências: [OpenAI](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex), [Claude Code](https://code.claude.com/docs/en/overview).

### Caso 1: assistente pessoal de pesquisa e organização

Montagem ao vivo:

1. Criar o bot a partir do preset de assistente.
2. Definir nome, função, personalidade e informações de referência.
3. Escolher conta, modelo e raciocínio.
4. Vincular o WhatsApp e configurar um prefixo, como `#jarvis`.
5. Enviar um pedido pelo telefone e conferir a resposta.

Pedido de demonstração:

> #jarvis pesquise três ferramentas para organizar o atendimento da minha empresa. Compare as diferenças, cite as fontes e recomende um próximo passo considerando que somos uma equipe pequena.

**O que comprova o resultado:** resposta no WhatsApp, fontes consultáveis e recomendação coerente com o contexto fornecido.

O aluno leva uma fórmula de pedido:

**Objetivo + contexto + fontes + restrições + formato da entrega + como conferir.**

## Terça — Do agente individual à equipe que entrega

**Objetivo:** mostrar como uma tarefa vira trabalho coordenado, implementação e validação.

| Minutos | O que o instrutor faz |
|---|---|
| 00–08 | Retoma a aula anterior e explica escolha de modelo, raciocínio, contexto e consumo |
| 08–20 | Abre uma CLI, demonstra uma pequena alteração e apresenta instruções, skills, MCP e hooks |
| 20–30 | Cria o workspace, líder, especialistas e quadro de tarefas no Orkestrai |
| 30–50 | Executa uma pequena funcionalidade com a equipe |
| 50–55 | Valida no Portal, confere a integração e recebe o aviso no WhatsApp |
| 55–60 | Perguntas e revisão do processo |

Os conceitos entram associados ao trabalho:

| Conceito | Explicação simples | Demonstração |
|---|---|---|
| Instruções do projeto | Regras recorrentes da equipe | Arquivos de instruções adequados ao provedor |
| MCP | Conexão do agente com ferramentas e dados | Agente consultando e movimentando tarefas |
| Skill | Procedimento reutilizável | Checklist de revisão de uma funcionalidade |
| Hook | Ação disparada por um evento | Verificação ou registro automático após uma alteração |

Essas distinções seguem os mecanismos documentados de [MCP](https://modelcontextprotocol.io/docs/getting-started/intro), [skills](https://code.claude.com/docs/en/skills) e [hooks](https://code.claude.com/docs/en/hooks-guide).

### Caso 2: equipe de desenvolvimento acionada pelo WhatsApp

Montagem ao vivo:

1. Abrir um projeto pequeno já preparado.
2. Criar um líder e dois especialistas, com responsabilidades claras.
3. Definir o pedido e os critérios de conclusão no Kanban.
4. Mostrar os especialistas trabalhando e explicar os Floors como áreas isoladas de trabalho.
5. Conferir a funcionalidade no Portal, os testes e a integração.
6. Habilitar o destino dos avisos e receber a conclusão pelo WhatsApp.

Pedido de demonstração:

> Adicione o campo empresa ao formulário de contato. Ele deve aparecer na tela, ser salvo e continuar disponível ao consultar o contato. Testem o fluxo completo e avisem pelo WhatsApp quando estiver integrado.

**O que comprova o resultado:** funcionalidade utilizável, dados persistidos, verificação realizada e aviso recebido.

Reforçar uma regra: **quantidade de agentes deve acompanhar tarefas independentes e verificáveis**. Para ensinar, três agentes bem definidos tornam o processo fácil de acompanhar.

## Quarta — Transformar dados em relatórios e automações

**Objetivo:** mostrar uma tarefa que continua sendo útil depois da aula.

| Minutos | O que o instrutor faz |
|---|---|
| 00–08 | Diferencia pedido manual, rotina agendada e execução por evento |
| 08–18 | Apresenta as fontes de dados: arquivo, API e banco conectado |
| 18–43 | Monta um bot que analisa vendas e produz um relatório |
| 43–55 | Configura a rotina, executa um teste e recebe o PDF no WhatsApp |
| 55–60 | Perguntas e exercício de adaptação |

### Caso 3: analista de vendas com relatório diário

Montagem ao vivo:

1. Criar o bot a partir do preset de relatórios.
2. Fornecer um CSV pequeno de vendas fictícias, com totais previamente conferidos.
3. Definir as perguntas: faturamento, pedidos, ticket médio e produtos mais vendidos.
4. Definir o formato: mensagem curta no WhatsApp e PDF com detalhes.
5. Criar a rotina pelo próprio bot.
6. Conferir a rotina em Automações, executar e verificar o arquivo no telefone.

Pedido de demonstração:

> Todos os dias às 8h, no horário de Brasília, analise as vendas disponíveis. Envie neste WhatsApp um resumo com faturamento, quantidade de pedidos, ticket médio e principais mudanças. Anexe o relatório em PDF. Se faltarem dados, informe isso sem inventar valores.

Para demonstrar a execução recorrente durante a aula, usar temporariamente um intervalo curto e depois salvar a agenda definitiva.

**O que comprova o resultado:** cálculos corretos, PDF abrindo no telefone, rotina visível e próxima execução configurada.

Explicar a diferença entre **“a cada hora” e “todos os dias às 8h”**, além da necessidade de o computador e as conexões estarem disponíveis para a execução local.

## Quinta — Atendimento real: mensagem, PDF e áudio viram uma entrega

**Objetivo:** demonstrar o caso mais completo de atendimento e coordenação.

| Minutos | O que o instrutor faz |
|---|---|
| 00–08 | Define função, tom, referências e regras do bot de suporte |
| 08–18 | Configura grupo, prefixo e acesso dos clientes |
| 18–43 | Monta e executa o fluxo de atendimento com agentes do Canvas |
| 43–53 | Testa mensagens fora do escopo e confere os limites configurados |
| 53–60 | Verifica a entrega e responde perguntas |

### Caso 4: suporte técnico no WhatsApp com investigação e correção

Montagem ao vivo:

1. Criar o bot de suporte da BeeHub.
2. Configurar o grupo de teste e o prefixo `#suporte`.
3. Adicionar um fluxo pelo conteúdo do pedido: “quando alguém relatar uma falha no produto”.
4. Escolher a resposta inicial **“Escrita para cada pedido”**.
5. Configurar as etapas e os critérios de conclusão.
6. Enviar, como cliente, uma mensagem com PDF e áudio.
7. Acompanhar o atendimento, a investigação e a resposta final no grupo.

Na orientação da resposta inicial, escrever:

> Apresente-se como o suporte da BeeHub. Mencione brevemente o problema entendido na mensagem e nos anexos. Diga qual será o próximo passo. Seja direto e não repita todo o pedido.

As etapas ficam assim:

| Agente | Trabalho | Critério de conclusão |
|---|---|---|
| Investigador | Ler os anexos e reproduzir o problema | Apresentar reprodução e evidências |
| Desenvolvedor | Corrigir a causa encontrada | Correção implementada e testes relevantes passando |
| Revisor | Conferir o comportamento no Portal e no ambiente de demonstração | Confirmar o cenário original e registrar o resultado |

**O que comprova o resultado:** confirmação específica sobre o problema, trabalho rastreável no Kanban e resposta final no mesmo grupo, citando o pedido original.

É o momento de ensinar a diferença entre **o dono controlando o workspace** e **um cliente acionando um fluxo autorizado**. Mostrar que uma mensagem tentando mudar as regras do bot precisa ser tratada como conteúdo do cliente.

## Sexta — Pedido pelo telefone, equipe trabalhando e arquivos entregues

**Objetivo:** fechar com uma demonstração visual e deixar os alunos capazes de adaptar os fluxos.

| Minutos | O que o instrutor faz |
|---|---|
| 00–10 | Mostra vários fluxos no mesmo bot e como escolher por conteúdo ou comando |
| 10–35 | Monta um fluxo de criação de materiais comerciais |
| 35–45 | Testa uma variação do pedido e reaproveita os agentes |
| 45–55 | Mostra operação diária: consumo, histórico, avisos, rotinas e correções |
| 55–60 | Desafio final e perguntas |

### Caso 5: estúdio criativo e comercial pelo WhatsApp

Montagem ao vivo:

1. Criar o bot com informações de uma marca fictícia.
2. Adicionar um fluxo de campanha.
3. Definir briefing e texto, criação visual e revisão.
4. Enviar uma imagem de referência e um áudio pelo WhatsApp.
5. Usar o fluxo nativo de imagens, com o agente apropriado.
6. Entregar a arte como imagem e uma apresentação curta em PDF.

Pedido de demonstração:

> #criativo use esta foto como referência para uma campanha do nosso produto. Prepare uma arte para Instagram, uma legenda curta e uma apresentação de uma página. Preserve os dados e as características do produto e envie os arquivos aqui.

**O que comprova o resultado:** referência utilizada, conteúdo coerente com a marca e arquivos recebidos como anexos reais no WhatsApp.

O fechamento reúne tudo: um pedido chega pelo telefone, o bot identifica o fluxo, os agentes trabalham, a revisão acontece e a entrega volta ao solicitante.

## Preparação para as cinco aulas

Deixar pronto um kit pequeno:

- Mesma versão do Orkestrai para a turma, com os recursos demonstrados.
- Contas autenticadas e instruções de instalação enviadas antes da primeira aula.
- Projeto inicial e um ponto de partida recuperável para cada dia.
- CSV de vendas, FAQ da empresa, PDF de um problema, áudio e imagens de referência.
- Grupo de WhatsApp de teste, com outro participante para representar o cliente.
- Fichas dos cinco bots, prompts e critérios de conclusão para os alunos copiarem.
- Ensaio dos cinco caminhos completos, incluindo recebimento dos arquivos no telefone.

## Resultado esperado

O aluno termina com cinco aplicações úteis e um método repetível: **definir o objetivo, fornecer contexto, escolher ferramentas, distribuir trabalho, validar a entrega e automatizar a repetição**.
