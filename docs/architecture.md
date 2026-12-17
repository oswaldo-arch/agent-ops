# Architecture

## The problem this shape solves

Automation work for small and mid-sized businesses fails in three predictable
ways, and each one drove a decision here.

**It fails silently.** A workflow errors at 2am, the platform logs it, nobody
is watching the log, and the business carries on assuming the work happened.
Two weeks later someone notices the follow-ups stopped. This is why there is a
run auditor that checks after the fact instead of trusting the trigger.

**It oversteps.** Give a capable system access to a client's CRM and inbox and
the worst outcome is not that it does nothing, it is that it confidently sends
something wrong to a real customer. This is why no action executes without
passing a policy check first, and why anything customer-facing defaults to
needing a human.

**It cannot be handed over.** A system only one person understands is not an
asset, it is a dependency. This is why documentation is a role in the chain
rather than an afterthought, and why the SOP is written in the client's
vocabulary instead of the platform's.

## Layers

```
  client conversation
          |
    [ agent chain ]      narrow roles, fixed handoffs, validated contracts
          |
    [ policy engine ]    allow / require_approval / deny, before anything runs
          |
    [ execution ]        platform adapters (CRM, email, calendar, storage)
          |
    [ run auditor ]      post-run verification, reprocess or escalate
          |
      trace + SOP
```

## Why the roles are narrow

A single agent told to "handle the client build" cannot be tested. It drifts,
and when it produces something wrong there is no way to tell which part of its
reasoning failed.

Splitting the work into roles with declared inputs and outputs makes each step
checkable. `planner` must produce a `buildPlan`. If it does not, the run stops
there with a clear error instead of passing an empty object to the next agent
and getting a confused answer three steps later.

The one split that matters most: **the agent that verifies work is never the
agent that produced it.** `plan-reviewer` reviews the planner's output and
`qa-tester` tests the builder's output. An agent asked to grade its own work
passes itself, every time.

## Why policy sits between the agent and the action

The agents propose. They do not execute. Every action goes through
`PolicyEngine.evaluate()` first, which returns one of three decisions based on
the action's risk tier and any matching rule.

Tiers and their defaults:

| Tier | What it covers | Default |
|---|---|---|
| `read` | Reads data, changes nothing | allow |
| `write` | Changes internal records: fields, tasks, notes | allow |
| `external` | Anything a customer sees: email, SMS, voice, outbound webhook | require approval |
| `financial` | Moves money or creates an obligation | deny |
| `destructive` | Deletes or overwrites unrecoverable data | deny |

Unknown tiers are rejected rather than guessed, and an action with no matching
rule falls back to its tier default rather than being allowed through.

Rules can open specific gaps, scoped tightly. A client who has approved a
welcome email template gets a rule that allows `email.send` only when the
payload carries that exact template id. Everything else on that channel still
queues for a human. This is how approval load goes down over time without
giving up the gate.

## Why the auditor waits before checking

Checking a run the instant it should have fired produces false failures, because
async steps are still in flight. The default delay is five minutes, which in
practice clears email sends and webhook round trips while still catching a real
failure long before a human would.

The auditor also distinguishes retryable faults from terminal ones. Rate limits,
timeouts and 5xx responses are worth another attempt with backoff. A validation
error is not: retrying it burns quota and writes the same failure to the log
until someone looks. Terminal failures escalate immediately rather than
pretending three attempts will help.

## Trace

Every run appends to a trace: which agent proposed which action, what policy
decided, whether it executed, and what came back. This is not for debugging
convenience. An agency that cannot show a client why the system did something
cannot keep that client.
