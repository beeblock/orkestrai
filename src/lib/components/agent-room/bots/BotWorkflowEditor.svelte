<script lang="ts">
  import * as Select from '$lib/components/ui/select';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import { SegmentedControl } from '$lib/components/ui/segmented';
  import { ArrowDown, ArrowUp, LifeBuoy, Plus, Trash2, Workflow } from '@lucide/svelte';
  import type { BotWorkflow } from '$lib/modules/agent-room/contracts/schemas/bot-workflow.schema.js';
  import * as m from '$lib/paraglide/messages.js';
  let { value = $bindable([]), agents, excludedId }: { value?: BotWorkflow[]; agents: Array<{ id: string; title: string }>; excludedId?: string } = $props();
  const targets = $derived(agents.filter(agent => agent.id !== excludedId));
  function key(plan: BotWorkflow, index: number) { return plan.id ?? `legacy-${index}`; }
  let selectedKey = $state('');
  let selectedPosition = $state(0);
  const selectedIndex = $derived.by(() => {
    const found = value.findIndex((plan, index) => key(plan, index) === selectedKey);
    return found >= 0 ? found : value.length ? Math.min(selectedPosition, value.length - 1) : -1;
  });
  const plan = $derived(selectedIndex >= 0 ? value[selectedIndex] : null);
  function update(index: number, patch: Partial<BotWorkflow>) { value = value.map((item, i) => i === index ? { ...item, ...patch } : item); }
  function step(index: number, at: number, patch: Partial<BotWorkflow['steps'][number]>) { update(index, { steps: value[index].steps.map((part, i) => i === at ? { ...part, ...patch } : part) }); }
  function add(support = false) {
    if (value.length >= 32) return;
    // Temporary browser identity; the server assigns the persisted UUID v7.
    const id = crypto.randomUUID();
    selectedPosition = value.length;
    value = [...value, { id, name: support ? m['bots.flows_support']() : m['bots.flows_new'](), trigger: '',
      when: support ? m['bots.flows_when_example']() : '', acknowledgmentMode: 'contextual', acknowledgment: m['bots.flows_greeting_example'](), publicChat: support,
      steps: [{ nodeId: targets[0]?.id ?? '', instructions: support ? m['bots.flows_action_example']() : '', validation: support ? m['bots.flows_validation_example']() : '' }] }];
    selectedKey = id;
  }
  function swap(index: number, a: number, b: number) {
    const parts = [...value[index].steps];
    if (a < 0 || b < 0 || a >= parts.length || b >= parts.length) return;
    [parts[a], parts[b]] = [parts[b], parts[a]]; update(index, { steps: parts });
  }
  function removePlan(index: number) {
    value = value.filter((_, i) => i !== index);
    const next = value[Math.min(index, value.length - 1)];
    selectedPosition = Math.max(0, Math.min(index, value.length - 1));
    selectedKey = next ? key(next, Math.min(index, value.length - 1)) : '';
  }
  function summary(item: BotWorkflow) {
    const start = item.trigger || m['bots.flows_automatic']();
    const steps = item.steps.length === 1 ? m['bots.flows_single_step']() : m['bots.flows_step_count']({ count: item.steps.length });
    return `${start} · ${steps}`;
  }
</script>

<div class="flows-host">
<section class="flows" data-testid="bot-workflow-editor" aria-labelledby="bot-flows-heading">
  <div class="flow-list">
    <div class="flow-list-head">
      <h3 id="bot-flows-heading"><Workflow size={15} aria-hidden="true" />{m['bots.flows_title']()}</h3>
      <Button type="button" size="sm" variant="outline" disabled={value.length >= 32} onclick={() => add()}><Plus size={14} />{m['bots.flows_add']()}</Button>
    </div>
    {#if value.length}
      <ul class="flow-items">
        {#each value as item, index (key(item, index))}
          <li><button type="button" class="flow-item" aria-current={index === selectedIndex ? 'true' : undefined} data-testid="bot-workflow-item" onclick={() => { selectedPosition = index; selectedKey = key(item, index); }}>
            <span class="flow-item-name">{item.name || item.trigger || m['bots.flows_new']()}</span>
            <span class="flow-item-meta">{summary(item)}</span>
            <span class="flow-item-badge" data-public={item.publicChat || undefined}>{item.publicChat ? m['bots.flows_customers']() : m['bots.flows_owner']()}</span>
          </button></li>
        {/each}
      </ul>
    {:else}
      <div class="flow-empty">
        <LifeBuoy size={20} aria-hidden="true" />
        <p>{m['bots.flows_empty']()}</p>
        <Button type="button" size="sm" onclick={() => add(true)}>{m['bots.flows_support_start']()}</Button>
      </div>
    {/if}
    <p class="flow-hint">{m['bots.flows_intro']()}</p>
  </div>

  {#if plan}
    {@const index = selectedIndex}
    <div class="flow-detail" data-testid="bot-workflow-detail">
      {#if !targets.length}<p class="flow-warning">{m['bots.workflow_no_agents']()}</p>{/if}
      <label class="field">{m['bots.flows_name']()}<Input value={plan.name ?? ''} oninput={(event: Event & { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => update(index, { name: event.currentTarget.value })} placeholder={m['bots.flows_support']()} maxlength={80} required /></label>

      <div class="group" role="group" aria-labelledby="flow-start-heading">
        <h4 id="flow-start-heading">{m['bots.flows_start']()}</h4>
        <SegmentedControl fill label={m['bots.flows_start']()} value={plan.trigger ? 'command' : 'automatic'} onValueChange={mode => update(index, { trigger: mode === 'command' ? (plan.trigger || '/suporte') : '' })} options={[
          { value: 'automatic', label: m['bots.flows_automatic']() }, { value: 'command', label: m['bots.flows_command']() },
        ]} />
        {#if plan.trigger}<label class="field">{m['bots.workflow_trigger']()}<Input value={plan.trigger} oninput={(event: Event & { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => update(index, { trigger: event.currentTarget.value })} placeholder="/suporte" maxlength={40} required /></label>{/if}
        <label class="field">{m['bots.flows_when']()}<Textarea value={plan.when ?? ''} oninput={(event: Event & { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => update(index, { when: event.currentTarget.value })} placeholder={m['bots.flows_when_example']()} rows={3} maxlength={2000} required={!plan.trigger} /></label>
      </div>

      <div class="group" role="group" aria-labelledby="flow-audience-heading">
        <h4 id="flow-audience-heading">{m['bots.flows_audience']()}</h4>
        <SegmentedControl fill label={m['bots.flows_audience']()} value={plan.publicChat ? 'chats' : 'owner'} onValueChange={audience => update(index, { publicChat: audience === 'chats' })} options={[
          { value: 'owner', label: m['bots.flows_owner']() }, { value: 'chats', label: m['bots.flows_customers']() },
        ]} />
        <p class="hint">{m['bots.flows_audience_hint']()}</p>
      </div>

      <div class="group" role="group" aria-labelledby="flow-ack-heading">
        <h4 id="flow-ack-heading">{m['bots.flows_ack_type']()}</h4>
        <SegmentedControl fill label={m['bots.flows_ack_type']()} value={plan.acknowledgmentMode ?? 'fixed'} onValueChange={mode => update(index, { acknowledgmentMode: mode as 'fixed' | 'contextual' })} options={[
          { value: 'contextual', label: m['bots.flows_contextual']() }, { value: 'fixed', label: m['bots.flows_fixed']() },
        ]} />
        <label class="field">{plan.acknowledgmentMode === 'contextual' ? m['bots.flows_greeting']() : m['bots.workflow_ack']()}<Textarea value={plan.acknowledgment} oninput={(event: Event & { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => update(index, { acknowledgment: event.currentTarget.value })} placeholder={m['bots.flows_greeting_example']()} rows={3} maxlength={1000} required /></label>
        <p class="hint">{m['bots.flows_ack_hint']()}</p>
      </div>

      <div class="group" role="group" aria-labelledby="flow-steps-heading">
        <h4 id="flow-steps-heading">{m['bots.flows_steps']()}</h4>
        <p class="hint">{m['bots.flows_steps_hint']()}</p>
        <ol class="steps">
          {#each plan.steps as part, at}
            <li class="step" data-testid="bot-workflow-step">
              <span class="step-index" aria-hidden="true">{at + 1}</span>
              <div class="step-body">
                <div class="step-head">
                  <Select.Root type="single" value={part.nodeId} onValueChange={nodeId => step(index, at, { nodeId })}>
                    <Select.Trigger class="min-w-0 flex-1" aria-label={m['bots.workflow_agent']({ step: at + 1 })}><span class="truncate">{targets.find(agent => agent.id === part.nodeId)?.title ?? m['bots.workflow_choose_agent']()}</span></Select.Trigger>
                    <Select.Content>{#each targets as target}<Select.Item value={target.id}>{target.title}</Select.Item>{/each}</Select.Content>
                  </Select.Root>
                  <Button type="button" size="icon-sm" variant="ghost" disabled={at === 0} aria-label={m['bots.workflow_move_up']()} title={m['bots.workflow_move_up']()} onclick={() => swap(index, at - 1, at)}><ArrowUp size={15} /></Button>
                  <Button type="button" size="icon-sm" variant="ghost" disabled={at === plan.steps.length - 1} aria-label={m['bots.workflow_move_down']()} title={m['bots.workflow_move_down']()} onclick={() => swap(index, at, at + 1)}><ArrowDown size={15} /></Button>
                  <Button type="button" size="icon-sm" variant="ghost" disabled={plan.steps.length === 1} aria-label={m['bots.workflow_remove_step']()} title={m['bots.workflow_remove_step']()} onclick={() => update(index, { steps: plan.steps.filter((_, i) => i !== at) })}><Trash2 size={15} /></Button>
                </div>
                <label class="field">{m['bots.flows_action']()}<Textarea value={part.instructions} oninput={(event: Event & { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => step(index, at, { instructions: event.currentTarget.value })} placeholder={m['bots.flows_action_example']()} rows={3} maxlength={6000} required /></label>
                <label class="field">{m['bots.flows_validation']()}<Textarea value={part.validation ?? ''} oninput={(event: Event & { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => step(index, at, { validation: event.currentTarget.value })} placeholder={m['bots.flows_validation_example']()} rows={2} maxlength={3000} /></label>
              </div>
            </li>
          {/each}
        </ol>
        <Button type="button" size="sm" variant="outline" class="justify-self-start" disabled={plan.steps.length >= 8 || !targets.length} onclick={() => update(index, { steps: [...plan.steps, { nodeId: targets[0]?.id ?? '', instructions: '', validation: '' }] })}><Plus size={14} />{m['bots.workflow_add_step']()}</Button>
      </div>

      <Button type="button" size="sm" variant="ghost" class="justify-self-start text-[var(--app-danger)]" onclick={() => removePlan(index)}><Trash2 size={14} />{m['bots.flows_remove']()}</Button>
    </div>
  {/if}
</section>
</div>

<style>
  .flows-host { container-type: inline-size; min-width: 0; }
  .flows { display: grid; min-width: 0; gap: 20px; grid-template-columns: minmax(0, 1fr); }
  @container (min-width: 760px) { .flows { grid-template-columns: 260px minmax(0, 1fr); align-items: start; } .flow-list { position: sticky; top: 16px; } }
  .flow-list { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 10px; align-content: start; }
  .flow-list-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
  .flow-list-head h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 600; }
  .flow-items { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; margin: 0; padding: 0; list-style: none; }
  .flow-item { width: 100%; }
  .flow-item { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 3px; padding: 10px 12px; border: 1px solid transparent; border-radius: 10px; background: transparent; color: inherit; text-align: left; cursor: pointer; transition: background-color 120ms ease, border-color 120ms ease; }
  .flow-item:hover { background: var(--app-hover); }
  .flow-item[aria-current='true'] { border-color: var(--app-border); background: var(--app-surface); }
  .flow-item:focus-visible { outline: 2px solid var(--app-accent); outline-offset: -2px; }
  .flow-item-name { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
  .flow-item-meta { overflow: hidden; font-size: 12px; color: var(--app-text-muted); text-overflow: ellipsis; white-space: nowrap; }
  .flow-item-badge { justify-self: start; margin-top: 3px; padding: 1px 7px; border-radius: 999px; background: var(--app-hover); color: var(--app-text-soft); font-size: 11px; font-weight: 500; }
  .flow-item-badge[data-public] { background: var(--app-accent-soft); color: var(--app-text); }
  .flow-empty { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: start; gap: 10px; padding: 16px; border: 1px dashed var(--app-border); border-radius: 12px; color: var(--app-text-soft); }
  .flow-empty p { margin: 0; font-size: 13px; line-height: 1.55; color: var(--app-text); text-wrap: pretty; }
  .flow-hint, .hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .flow-warning { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--app-accent-soft); font-size: 12px; line-height: 1.5; }
  .flow-detail { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 18px; padding: clamp(12px, 3cqi, 18px); border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .group { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 10px; padding-top: 16px; border-top: 1px solid var(--app-border); }
  .group h4 { margin: 0; font-size: 13px; font-weight: 600; }
  .field { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 6px; font-size: 13px; font-weight: 500; }
  .steps { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; margin: 0; padding: 0; list-style: none; }
  .step { position: relative; display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 12px; padding-bottom: 16px; }
  .step:not(:last-child)::before { content: ''; position: absolute; top: 30px; bottom: 2px; left: 13.5px; width: 1px; background: var(--app-border); }
  .step-index { display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; width: 28px; height: 28px; border: 1px solid var(--app-border); border-radius: 999px; background: var(--app-canvas); font-size: 12px; font-variant-numeric: tabular-nums; font-weight: 600; color: var(--app-text-soft); }
  .step-body { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 10px; }
  .step-head { display: flex; min-width: 0; align-items: center; gap: 4px; }
</style>
