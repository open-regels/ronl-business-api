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
