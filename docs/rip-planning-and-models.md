# The RIP standard plan and the process models

Notes for the round in which the Infra team and the board's builders bring the
standard plan and the twelve process models in line. They go into the guide for
that round.

The two were made separately. The plan (`StandaardRIPplanning_V2.xlsx`, version
1 in the board) says how long a step may take. The process model says which
tasks must happen in it, one after another. The Infra-board calculates every
deadline from both, so it shows where they disagree. A mismatch does not say
which of the two is wrong. Each one has four possible answers:

- the step gets more time in the plan;
- certain tasks get a shorter lead time than the standard 3 or 5 working days;
- tasks in the model run side by side instead of one after another;
- a task moves to another step, or goes.

## Three things to get right

### 1. Order: the model first, then the plan

Work through one sub-phase at a time:

1. make the Infra team's changes to the process model;
2. calculate again how much time its tasks need;
3. only then change the plan, or the lead times.

The other way round, a duration is agreed for a chain of tasks that is about to
change.

### 2. A change to a model can move deadlines without anyone meaning it to

The calculation recognises meetings, documents, rework, alternative routes and
plan steps by the names, documents and ids of the tasks. Renaming a task,
giving it a new id or adding a document can therefore change its deadline.

The test `standard-plan-models.test.ts` lists every task with its kind, lead
time and place in the plan. After a model change it fails and shows what moved.
Go through that difference with the Infra team; update the list only when every
line is meant.

### 3. Running projects keep what they started with

- **The plan:** a new version applies to new projects, or also to running ones.
  In a running project, sub-phases that have started keep their steps and lead
  times.
- **The process model:** a sub-phase that is running stays on the version of
  the model it started with. Its deadlines and diagram must come from that
  version, not from the newest one.

So a correction does not show in a sub-phase that is already running. Test it
with a project started after the change.

## Where they disagree now

Steps whose tasks need more working days than the plan gives, with the lead
times of 31 December 2026. Until this is settled, the board spreads the
deadlines over the days there are.

| Plan step                                     | Needed | In the plan |
| --------------------------------------------- | ------ | ----------- |
| 2.1 Projectplan planvoorbereiding             | 46     | 20          |
| 2.4 Opstellen VO-raming                       | 34     | 10          |
| 2.7 Opstellen DO-raming                       | 44     | 10          |
| 3.5 and 4.1 Besteksraming, contractdocumenten | 48     | 30          |
| 5.1 Voorbereiden uitvoering                   | 41     | 40          |
| 6.1 Uitvoeren decharge                        | 40     | 35          |

Also to decide:

- **Weekly tasks in 5.2**, such as Opstellen weekstaat, get one deadline for the
  whole sub-phase, so later weeks are late straight away.
- **Versturen overzicht AWR** by the directievoerder (5.2) is due after the work
  it leads back to.
- **Overleg uiterlijk 2 weken voor einde onderhoudsperiode** (5.4) is calculated
  about 8 weeks before the end.
- **Accorderen, toetsen and besluiten** take 5 days when the model names a
  document and 3 when it does not. The same kind of task can get both.
- **5.3** has no step in the plan. The board counts four weeks.

## Reopening a finished task: three questions to answer

The design has a third action under Beheer, "Opnieuw starten": reopen a task
that was already finished, so the sub-phase continues from there again. It is
not in the app. Who may do it is decided; how it must behave is not. Answer the
questions below in the round over the process models, because the answers depend
on how each model runs.

What follows comes from Operaton's documentation and source, the process models
and the board's code. Nothing has been tried on an engine yet.

### What limits the choice

Work that runs side by side cannot simply be taken back. Where branches come
together, the engine counts how many have arrived, not which ones. Reopening a
task inside such a block can leave the process waiting forever, or let it
continue too early, and the engine reports neither.

| Sub-phase                         | Tasks outside a side-by-side block |
| --------------------------------- | ---------------------------------- |
| 2.1, 4.1, 5.3                     | all                                |
| 2.3, 2.4, 3.1, 3.2, 5.1, 5.4, 6.1 | some                               |
| 2.2, 5.2                          | none                               |

Every change to a model that puts tasks side by side (one of the four answers
at the top of this page) makes this group smaller.

### 1. Must all later tasks be redone?

Reopening a task cancels what is open now and continues from the reopened task.
Everything after it then comes round again, also what was finished before.

- **Yes, everything again.** This is what the engine does by itself. Clear, but
  a small correction early in a sub-phase can repeat weeks of work.
- **No, only the reopened task.** The engine has no such option. It would take
  a change to the model, such as a rework loop around the task, or correcting
  the document without reopening the task.

Also to decide: what the board shows for the later tasks. Now they would stay
"Gereed", although they must be done again. Deadlines of their own do not carry
over either, because a reopened task is a new task to the engine.

_Example to discuss:_ in 2.1 the projectplan turns out to be wrong after the
PSU has been held. Must the PSU be held again?

### 2. Must documents be confirmed again?

Linked documents stay linked when a task is reopened. The reopened task can
therefore be finished straight away with the old document, which may be the
very reason for reopening it.

- **Keep the link.** Least work. Nobody is asked whether the document is still
  right.
- **Keep the link, but have it confirmed** before the task can be finished.
- **Remove the link**, so a document must be linked again. The old one stays in
  eDOCS either way.

The answer may differ per document. It also applies to the later tasks, if
those must be redone.

Going back to the start of 2.1 also runs the automatic steps for Relatics and
the project's map in eDOCS a second time.

### 3. May a signed Projectplan be reopened?

The projectplan (2.1) is the only document signed with ValidSign.

- **No.** What is signed stands. A change needs a new version by another route,
  and that route must be named.
- **Yes, and it is signed again.** Then decide what the first signature is
  worth, and how eDOCS shows which version counts. The first signed document
  and its evidence stay there; the board only remembers the latest request.

Separately, a signature request that is still open: the board cannot withdraw
it at ValidSign. It can still be signed there, but the board would ignore that
signature, and a second request could be sent next to it.

### Proposal to start from

- Allow it only for a task outside a side-by-side block, in a sub-phase that is
  still running.
- Refuse it while a signature request is open, or while an automatic step is
  running.
- Ask for a reason, show beforehand which open tasks will be cancelled, and
  record it in the logboek.
- Read from the model the project runs on which tasks may be reopened, not from
  the table above.
- Try it on a local engine for every sub-phase before it is offered.

| Question                                 | Answer | Decided by | Date |
| ---------------------------------------- | ------ | ---------- | ---- |
| 1. Must all later tasks be redone?       |        |            |      |
| 2. Must documents be confirmed again?    |        |            |      |
| 3. May a signed Projectplan be reopened? |        |            |      |
