# house-and-hammer-curling

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/janmesli123/house-and-hammer-curling/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/janmesli123/house-and-hammer-curling/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

**House & Hammer** is an original top-down curling game. You skip the
crimson stones against the teal rink computer over a match of 2, 4 or 6
ends, eight stones a side per end, with real curling scoring: only the
team with the closest stone counts, one point for every stone in the house
that beats the opponent's best, and the hammer passes to the team that did
not score (a blank end keeps it).

- **Real delivery physics:** weight, line and turn, with late-breaking curl
  as the stone slows, elastic stone-on-stone collisions, hog-line and
  back-line rules, guards, freezes, takeouts and peels.
- **Sweeping matters:** hold SPACE or the mouse while your stone slides and
  your sweepers brush ahead of it — sweeping cuts friction and straightens
  the line, leaving a visible brush trail on the ice.
- **An honest preview:** the dotted line is the same physics integrator the
  game and the computer opponent use, so the projected rest spot is where
  an unswept stone really stops.
- **A thinking opponent:** the rink computer reads the house, calls draws,
  guards and takeouts, and searches deliveries with the simulator before
  throwing. Club and Pro difficulties differ in execution error.
- **Match presentation:** end, hammer and score always on screen, stones
  remaining pips, per-end score table, weight calls from guard to peel,
  synthesized slide, collision, sweep and scoring sounds. No network, no
  build step, no external assets.

## Run it

```sh
node serve.ts
```

Then open http://localhost:8080 — or open `game/index.html` directly.
Mouse aims, W/S sets weight, A/D fine line, Q/E turn, Enter delivers,
hold SPACE to sweep, M toggles sound.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125) · AI agents build software for cash rewards</sub>
