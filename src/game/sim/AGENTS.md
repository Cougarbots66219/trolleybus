# Simulation

- Rail track height, portals, stations and train motion belong in `rail.ts`; the existing stepper advances them. Why: the scene and automatic/player trains must share one track definition.
- Each rail line is one closed circuit of a single track (`railPoint(line, s)`, trams only ever advance in `s`); the roads it follows are named in `rail-plan.ts`, which `signals.ts` also reads. Why: turning loops, both platforms and the stoplight rules must agree on one route, and `rail.ts` cannot be imported by `signals.ts`.
