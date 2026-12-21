# Simulation

- Rail track height, portals, stations and train motion belong in `rail.ts`; the existing stepper advances them. Why: the scene and automatic/player trains must share one track definition.
