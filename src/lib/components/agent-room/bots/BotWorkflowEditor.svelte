<script lang="ts">
  import * as Select from '$lib/components/ui/select';
  import * as Accordion from '$lib/components/ui/accordion';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import { ArrowUp, Plus, Trash2, Workflow } from '@lucide/svelte';
  import type { BotWorkflow } from '$lib/modules/agent-room/contracts/schemas/bot-workflow.schema.js';
  import * as m from '$lib/paraglide/messages.js';
  let { value = $bindable([]), agents, excludedId }: { value?: BotWorkflow[]; agents: Array<{ id: string; title: string }>; excludedId?: string } = $props();
  const targets = $derived(agents.filter(agent => agent.id !== excludedId));
  let opened = $state<string[]>([]);
  function key(plan: BotWorkflow, index: number) { return plan.id ?? `legacy-${index}`; }
  function update(index: number, patch: Partial<BotWorkflow>) { value = value.map((plan, i) => i === index ? { ...plan, ...patch } : plan); }
  function step(index: number, at: number, patch: Partial<BotWorkflow['steps'][number]>) { update(index, { steps: value[index].steps.map((part, i) => i === at ? { ...part, ...patch } : part) }); }
  function add(support = false) {
    if (value.length >= 32) return;
    // Temporary browser identity; the server assigns the persisted UUID v7.
    const id = crypto.randomUUID();
    value = [...value, { id, name: support ? m['bots.flows_support']() : m['bots.flows_new'](), trigger: '',
      when: support ? m['bots.flows_when_example']() : '', acknowledgmentMode: 'contextual', acknowledgment: m['bots.flows_greeting_example'](), publicChat: support,
      steps: [{ nodeId: targets[0]?.id ?? '', instructions: support ? m['bots.flows_action_example']() : '', validation: support ? m['bots.flows_validation_example']() : '' }] }];
    opened = [...opened, id];
  }
  function move(index: number, at: number) {
    if (!at) return;
    const parts = [...value[index].steps]; [parts[at - 1], parts[at]] = [parts[at], parts[at - 1]]; update(index, { steps: parts });
  }
</script>
<section class="grid min-w-0 gap-4 rounded-xl border border-[var(--app-border)] p-4" data-testid="bot-workflow-editor">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <h3 class="flex items-center gap-2 text-sm font-medium"><Workflow size={17} aria-hidden="true" />{m['bots.flows_title']()}</h3>
    <Button type="button" size="sm" variant="outline" disabled={value.length >= 32} onclick={() => add()}><Plus size={15} />{m['bots.flows_add']()}</Button>
  </div>
  <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.flows_intro']()}</p>
  {#if !targets.length}<p class="rounded-lg bg-[var(--app-surface)] p-3 text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.workflow_no_agents']()}</p>{/if}
  {#if !value.length}
    <div class="grid justify-items-start gap-3 rounded-lg bg-[var(--app-surface)] p-4">
      <p class="text-sm leading-relaxed">{m['bots.flows_empty']()}</p>
      <Button type="button" size="sm" variant="outline" onclick={() => add(true)}>{m['bots.flows_support_start']()}</Button>
    </div>
  {/if}
  <Accordion.Root type="multiple" bind:value={opened} class="min-w-0">
    {#each value as plan, index (key(plan, index))}
      <Accordion.Item value={key(plan, index)} class="min-w-0 border-b border-[var(--app-border)]" data-testid="bot-workflow-item">
        <Accordion.Trigger class="min-w-0 gap-3 text-left">
          <span class="min-w-0"><span class="block break-words text-sm font-medium">{plan.name || plan.trigger || m['bots.flows_new']()}</span>
            <span class="mt-1 block text-xs font-normal text-[var(--app-text-muted)]">{plan.trigger || m['bots.flows_automatic']()} · {plan.steps.length === 1 ? m['bots.flows_single_step']() : m['bots.flows_step_count']({ count: plan.steps.length })}</span></span>
        </Accordion.Trigger>
        <Accordion.Content>
          <div class="grid min-w-0 gap-5 pb-3">
            <label class="grid gap-1.5 text-sm font-medium">{m['bots.flows_name']()}<Input value={plan.name ?? ''} oninput={event => update(index, { name: event.currentTarget.value })} placeholder={m['bots.flows_support']()} maxlength={80} required /></label>
            <div class="grid gap-2">
              <span class="text-sm font-medium">{m['bots.flows_start']()}</span>
              <Select.Root type="single" value={plan.trigger ? 'command' : 'automatic'} onValueChange={mode => update(index, { trigger: mode === 'command' ? '/suporte' : '' })}>
                <Select.Trigger class="min-w-0" aria-label={m['bots.flows_start']()}><span class="truncate">{plan.trigger ? m['bots.flows_command']() : m['bots.flows_automatic']()}</span></Select.Trigger>
                <Select.Content><Select.Item value="automatic">{m['bots.flows_automatic']()}</Select.Item><Select.Item value="command">{m['bots.flows_command']()}</Select.Item></Select.Content>
              </Select.Root>
              {#if plan.trigger}<label class="grid gap-1.5 text-sm">{m['bots.workflow_trigger']()}<Input value={plan.trigger} oninput={event => update(index, { trigger: event.currentTarget.value })} placeholder="/suporte" maxlength={40} required /></label>{/if}
              <label class="grid gap-1.5 text-sm">{m['bots.flows_when']()}<Textarea value={plan.when ?? ''} oninput={event => update(index, { when: event.currentTarget.value })} placeholder={m['bots.flows_when_example']()} rows={3} maxlength={2000} required={!plan.trigger} /></label>
            </div>
            <div class="grid gap-2">
              <span class="text-sm font-medium">{m['bots.flows_audience']()}</span>
              <Select.Root type="single" value={plan.publicChat ? 'chats' : 'owner'} onValueChange={audience => update(index, { publicChat: audience === 'chats' })}>
                <Select.Trigger class="min-w-0" aria-label={m['bots.flows_audience']()}><span class="truncate">{plan.publicChat ? m['bots.flows_customers']() : m['bots.flows_owner']()}</span></Select.Trigger>
                <Select.Content><Select.Item value="owner">{m['bots.flows_owner']()}</Select.Item><Select.Item value="chats">{m['bots.flows_customers']()}</Select.Item></Select.Content>
              </Select.Root>
              <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.flows_audience_hint']()}</p>
            </div>
            <div class="grid gap-2 rounded-lg bg-[var(--app-surface)] p-3">
              <span class="text-sm font-medium">{m['bots.flows_ack_type']()}</span>
              <Select.Root type="single" value={plan.acknowledgmentMode ?? 'fixed'} onValueChange={mode => update(index, { acknowledgmentMode: mode as 'fixed' | 'contextual' })}>
                <Select.Trigger class="min-w-0" aria-label={m['bots.flows_ack_type']()}><span class="truncate">{plan.acknowledgmentMode === 'contextual' ? m['bots.flows_contextual']() : m['bots.flows_fixed']()}</span></Select.Trigger>
                <Select.Content><Select.Item value="contextual">{m['bots.flows_contextual']()}</Select.Item><Select.Item value="fixed">{m['bots.flows_fixed']()}</Select.Item></Select.Content>
              </Select.Root>
              <label class="grid gap-1.5 text-sm">{plan.acknowledgmentMode === 'contextual' ? m['bots.flows_greeting']() : m['bots.workflow_ack']()}<Textarea value={plan.acknowledgment} oninput={event => update(index, { acknowledgment: event.currentTarget.value })} placeholder={m['bots.flows_greeting_example']()} rows={3} maxlength={1000} required /></label>
              <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.flows_ack_hint']()}</p>
            </div>
            <div class="grid gap-3">
              <h4 class="text-sm font-medium">{m['bots.flows_steps']()}</h4>
              <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.flows_steps_hint']()}</p>
              {#each plan.steps as part, at}
                <div class="grid min-w-0 gap-3 rounded-lg border border-[var(--app-border)] p-3" data-testid="bot-workflow-step">
                  <div class="flex min-w-0 items-center gap-2">
                    <span class="shrink-0 text-xs tabular-nums text-[var(--app-text-muted)]">{at + 1}</span>
                    <Select.Root type="single" value={part.nodeId} onValueChange={nodeId => step(index, at, { nodeId })}>
                      <Select.Trigger class="min-w-0 flex-1" aria-label={m['bots.workflow_agent']({ step: at + 1 })}><span class="truncate">{targets.find(agent => agent.id === part.nodeId)?.title ?? m['bots.workflow_choose_agent']()}</span></Select.Trigger>
                      <Select.Content>{#each targets as target}<Select.Item value={target.id}>{target.title}</Select.Item>{/each}</Select.Content>
                    </Select.Root>
                    <Button type="button" size="icon" variant="ghost" disabled={at === 0} aria-label={m['bots.workflow_move_up']()} onclick={() => move(index, at)}><ArrowUp size={15} /></Button>
                    <Button type="button" size="icon" variant="ghost" disabled={plan.steps.length === 1} aria-label={m['bots.workflow_remove_step']()} onclick={() => update(index, { steps: plan.steps.filter((_, i) => i !== at) })}><Trash2 size={15} /></Button>
                  </div>
                  <label class="grid gap-1.5 text-sm">{m['bots.flows_action']()}<Textarea value={part.instructions} oninput={event => step(index, at, { instructions: event.currentTarget.value })} placeholder={m['bots.flows_action_example']()} rows={3} maxlength={6000} required /></label>
                  <label class="grid gap-1.5 text-sm">{m['bots.flows_validation']()}<Textarea value={part.validation ?? ''} oninput={event => step(index, at, { validation: event.currentTarget.value })} placeholder={m['bots.flows_validation_example']()} rows={2} maxlength={3000} /></label>
                </div>
              {/each}
              <Button type="button" size="sm" variant="outline" class="justify-self-start" disabled={plan.steps.length >= 8 || !targets.length} onclick={() => update(index, { steps: [...plan.steps, { nodeId: targets[0]?.id ?? '', instructions: '', validation: '' }] })}><Plus size={15} />{m['bots.workflow_add_step']()}</Button>
            </div>
            <Button type="button" size="sm" variant="ghost" class="justify-self-start text-[var(--app-danger)]" onclick={() => (value = value.filter((_, i) => i !== index))}><Trash2 size={15} />{m['bots.flows_remove']()}</Button>
          </div>
        </Accordion.Content>
      </Accordion.Item>
    {/each}
  </Accordion.Root>
</section>
