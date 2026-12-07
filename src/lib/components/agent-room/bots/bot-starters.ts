import { getLocale } from '$lib/paraglide/runtime.js';
import type { BotPresetId } from '$lib/modules/agent-room/domain/bot-preset-types.js';

/**
 * First tasks offered in an empty owner chat, three per preset. Clicking one only fills the
 * composer: the owner still reviews and sends it. Structured catalog per language, kept in
 * the same order in every language (see tests/unit/bot-starters.test.ts).
 */
export type BotStarterKey = BotPresetId | 'generic';
type Catalog = Record<BotStarterKey, [string, string, string]>;

const PT: Catalog = {
  generic: ['O que você sabe fazer por mim?', 'Mostre como você responderia a um cliente novo', 'Que informações você ainda precisa de mim para trabalhar melhor?'],
  assistant: ['Organize minha semana com as tarefas mais importantes', 'Me lembre todo dia às 8h das minhas prioridades', 'Resuma o que eu preciso resolver hoje'],
  support: ['Como você responderia a um cliente com problema no pedido?', 'Monte um FAQ curto com as 5 dúvidas mais comuns', 'Que informações você precisa para atender meus clientes?'],
  sales: ['Escreva uma mensagem de boas-vindas para um cliente interessado', 'Como você responderia a um cliente que acha caro?', 'Monte um roteiro curto para fechar uma venda pelo WhatsApp'],
  calendar: ['Quais compromissos eu tenho amanhã?', 'Encontre um horário livre para uma reunião de 1 hora', 'Crie um lembrete toda segunda às 9h'],
  research: ['Pesquise 3 concorrentes do meu negócio e compare os preços', 'Resuma as principais notícias do meu setor nesta semana', 'Encontre fontes confiáveis sobre um tema que eu te passar'],
  reports: ['Monte um resumo diário com os números mais importantes', 'Leia uma planilha e me diga os destaques', 'Crie uma rotina que me mande um relatório toda sexta'],
  developer: ['Explique a estrutura deste projeto', 'Encontre e corrija o teste que está falhando', 'Revise as últimas mudanças e aponte os riscos'],
  devops: ['Verifique se os serviços estão funcionando', 'Resuma os erros dos logs de hoje', 'Monte um checklist para publicar com segurança'],
  writer: ['Escreva um post curto sobre o meu negócio', 'Revise um texto e deixe mais claro', 'Crie 3 títulos chamativos para um anúncio'],
  social: ['Sugira 5 ideias de posts para esta semana', 'Escreva a legenda de um post com uma chamada para ação', 'Monte um calendário de conteúdo para o mês'],
  teacher: ['Me explique um assunto como se eu fosse iniciante', 'Crie 5 perguntas para eu treinar', 'Monte um plano de estudo de 2 semanas'],
  coach: ['Me ajude a definir 3 metas para este mês', 'Faça um check-in rápido comigo toda manhã', 'Como eu posso organizar melhor a minha rotina?'],
  finance: ['Organize os gastos do mês por categoria', 'Calcule quanto preciso guardar por mês para uma meta', 'Me lembre das contas a pagar desta semana'],
  travel: ['Monte um roteiro de 3 dias para uma viagem', 'Compare opções de hospedagem para mim', 'Faça uma lista do que levar na viagem'],
  community: ['Escreva uma mensagem de boas-vindas para novos membros', 'Escreva regras simples para o grupo', 'Sugira uma atividade para engajar a comunidade'],
  creative: ['Crie a imagem de um post para o meu negócio', 'Sugira 3 ideias de campanha para este mês', 'Escreva o roteiro de um vídeo curto'],
};

const EN: Catalog = {
  generic: ['What can you do for me?', 'Show how you would answer a new customer', 'What information do you still need from me to work better?'],
  assistant: ['Plan my week around the most important tasks', 'Remind me of my priorities every day at 8 AM', 'Summarize what I need to handle today'],
  support: ['How would you answer a customer with an order problem?', 'Write a short FAQ with the 5 most common questions', 'What information do you need to serve my customers?'],
  sales: ['Write a welcome message for an interested customer', 'How would you answer a customer who says it is too expensive?', 'Write a short script to close a sale on WhatsApp'],
  calendar: ['What do I have scheduled tomorrow?', 'Find a free slot for a 1-hour meeting', 'Create a reminder every Monday at 9 AM'],
  research: ['Research 3 competitors of my business and compare prices', 'Summarize the main news in my industry this week', 'Find reliable sources about a topic I give you'],
  reports: ['Build a daily summary with the most important numbers', 'Read a spreadsheet and tell me the highlights', 'Create a routine that sends me a report every Friday'],
  developer: ['Explain the structure of this project', 'Find and fix the failing test', 'Review the latest changes and point out the risks'],
  devops: ['Check that the services are running', 'Summarize today\'s errors in the logs', 'Write a checklist for a safe release'],
  writer: ['Write a short post about my business', 'Review a text and make it clearer', 'Create 3 catchy headlines for an ad'],
  social: ['Suggest 5 post ideas for this week', 'Write a post caption with a call to action', 'Build a content calendar for the month'],
  teacher: ['Explain a topic to me as a beginner', 'Create 5 practice questions for me', 'Build a 2-week study plan'],
  coach: ['Help me set 3 goals for this month', 'Check in with me briefly every morning', 'How can I organize my routine better?'],
  finance: ['Group this month\'s expenses by category', 'Calculate how much I need to save each month for a goal', 'Remind me of the bills due this week'],
  travel: ['Plan a 3-day trip itinerary', 'Compare lodging options for me', 'Make a packing list for the trip'],
  community: ['Write a welcome message for new members', 'Write simple rules for the group', 'Suggest an activity to engage the community'],
  creative: ['Create a post image for my business', 'Suggest 3 campaign ideas for this month', 'Write the script for a short video'],
};

const ES: Catalog = {
  generic: ['¿Qué puedes hacer por mí?', 'Muestra cómo responderías a un cliente nuevo', '¿Qué información necesitas todavía de mí para trabajar mejor?'],
  assistant: ['Organiza mi semana con las tareas más importantes', 'Recuérdame mis prioridades todos los días a las 8', 'Resume lo que tengo que resolver hoy'],
  support: ['¿Cómo responderías a un cliente con un problema en su pedido?', 'Arma un FAQ corto con las 5 dudas más comunes', '¿Qué información necesitas para atender a mis clientes?'],
  sales: ['Escribe un mensaje de bienvenida para un cliente interesado', '¿Cómo responderías a un cliente que dice que es caro?', 'Arma un guion corto para cerrar una venta por WhatsApp'],
  calendar: ['¿Qué compromisos tengo mañana?', 'Encuentra un horario libre para una reunión de 1 hora', 'Crea un recordatorio todos los lunes a las 9'],
  research: ['Investiga 3 competidores de mi negocio y compara precios', 'Resume las principales noticias de mi sector esta semana', 'Encuentra fuentes confiables sobre un tema que te pase'],
  reports: ['Arma un resumen diario con los números más importantes', 'Lee una planilla y dime lo más destacado', 'Crea una rutina que me envíe un informe cada viernes'],
  developer: ['Explica la estructura de este proyecto', 'Encuentra y corrige la prueba que falla', 'Revisa los últimos cambios y señala los riesgos'],
  devops: ['Verifica que los servicios estén funcionando', 'Resume los errores de los logs de hoy', 'Arma una lista para publicar con seguridad'],
  writer: ['Escribe un post corto sobre mi negocio', 'Revisa un texto y déjalo más claro', 'Crea 3 títulos llamativos para un anuncio'],
  social: ['Sugiere 5 ideas de posts para esta semana', 'Escribe el texto de un post con una llamada a la acción', 'Arma un calendario de contenido para el mes'],
  teacher: ['Explícame un tema como si fuera principiante', 'Crea 5 preguntas para practicar', 'Arma un plan de estudio de 2 semanas'],
  coach: ['Ayúdame a definir 3 metas para este mes', 'Haz un check-in rápido conmigo cada mañana', '¿Cómo puedo organizar mejor mi rutina?'],
  finance: ['Organiza los gastos del mes por categoría', 'Calcula cuánto necesito ahorrar por mes para una meta', 'Recuérdame las cuentas a pagar de esta semana'],
  travel: ['Arma un itinerario de 3 días para un viaje', 'Compara opciones de alojamiento para mí', 'Haz una lista de lo que llevar en el viaje'],
  community: ['Escribe un mensaje de bienvenida para nuevos miembros', 'Escribe reglas simples para el grupo', 'Sugiere una actividad para animar a la comunidad'],
  creative: ['Crea la imagen de un post para mi negocio', 'Sugiere 3 ideas de campaña para este mes', 'Escribe el guion de un video corto'],
};

export const BOT_STARTERS: Readonly<Record<'pt-BR' | 'en' | 'es', Catalog>> = Object.freeze({ 'pt-BR': PT, en: EN, es: ES });

export function botStarters(presetId: BotPresetId | null, locale: string = getLocale()): string[] {
  const catalog = BOT_STARTERS[locale === 'pt-BR' || locale === 'es' ? locale : 'en'];
  return [...(presetId ? catalog[presetId] : catalog.generic)];
}
