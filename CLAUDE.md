# Working in this repo

What the app is meant to be is what it does: the code and its tests say it.
`README.md` is for people who find the repo, `CONTRIBUTING.md` for working
on it.

## Commands

```
npm install                            # the tools: playwright-core, wrangler
node scripts/prepare.mjs               # fetch and build everything the site and the tests need
node --test 'test/*.test.mjs'          # all tests, no runner or config
node --test 'test/live/*.test.mjs'     # the live site, as the deploy checks it
node --test 'test/ahead/*.test.mjs'    # the coming week played in a browser, as the Watch does
node scripts/build-quiz.mjs            # build/data/quiz.json
node scripts/build-quiz.mjs --all --out build/data/quiz-all.json  # and everything outside Grunden, for the builder
node scripts/serve.mjs                 # http://127.0.0.1:8080, with the API
node scripts/serve.mjs --fake 200      # and 200 made-up players today
node scripts/serve.mjs --trickle 10    # and one more every 10 seconds
node scripts/handmade.mjs review       # the days sent in from the builder, from D1, each with a Friday that fits
node scripts/handmade.mjs take all     # play every one that can be, each on the first free Friday that fits
node scripts/handmade.mjs take 12@2026-12-05 14  # or only these, on that date or the first Friday that fits
node scripts/handmade.mjs decline 13   # leave one out from now on, in learn/declined.json
node scripts/played.mjs                # pin the days played so far in learn/played.json
node scripts/join.mjs areas --dry      # what joining the waiting areas a week from now would do
node scripts/join.mjs areas            # and do it: pending.json to core.json, under a date in since
node scripts/join.mjs landmarks --dry  # the same for places, whose entries move to places/places.json
node scripts/check-dates.mjs           # the Check's test that no new date is too close
node scripts/proof.mjs                 # that this build is the game main builds, unless the data differs
node scripts/check-live.mjs            # that the live site deals the sets this build deals, as the Watch checks
```

## Where things are

- `src/app/`: the game, loaded by the browser as written, less its types.
  - `questions.mts`: the question types (`TYPES`): how each is built, asked, shown and graded.
  - `daily.mts`: the day's set from the date, the deal and the share text. `saved.mts`: the saved round.
  - `dom.mts`: an element by its id. `storage.mts`: every storage key, and storage that may fail.
  - `geo.mjs`: distances and containment.
  - `tiles.mts`: the streets read from the map's own tiles.
  - `crowd.mts`: the day's numbers as the end screen reads them, and what unlocks the builder.
  - `crowd-view.ts`: the comparison card on the end screen. `chart.mts`: its chart.
  - `map.ts`: layers, labels, framing and the pin. `palette.mts`: the colours of the map.
  - `boot.mts`: the splash, the offline worker's handshake and the map itself. `sw.js`: the offline worker.
  - `round.mts`: the round being played, as every screen reads it.
  - `app.ts`: asking and answering. `reveal.mts`: what an answer shows. `end.mts`: the end screen,
    with `sent.mts` for the Worker, `share.mts` and `install.mts`.
- `src/types/game.ts`: the shapes everything shares: item, question, result, made day.
- `src/day-builder/`: the day builder at `/bygg/`. `handmade.mts` is its pure part.
  - `builder.ts`: where it starts, and the keys. `state.ts`: the day being built, undo and the draft.
  - `atlas.ts`: everything that can be asked or shown. `names.ts`: its texts and colours.
  - `layers.ts`: the map and its layers. `filters.ts`, `day.ts`, `hover.ts`: what the map shows.
  - `list.ts`, `search.ts`, `edit.ts`, `notes.ts`, `send.ts`, `preview.ts`: the side panel, one part each.
- `src/worker/`: the Cloudflare Worker behind `/api/`. `results.mts` takes a result,
  `sets.mts` works out the day's set, `live.mts` writes the day's numbers,
  `handmade.mts` stores a day sent in, `migrations/` is the schema.
- `learn/`, `places/`, `landmarks/`, `config/`: the data. `CONTRIBUTING.md` says what each file holds.
- `scripts/`: the build, the local server and the commands above. `scripts/lib/` is what they share,
  and `scripts/lib/quiz/` the steps of `build-quiz.mjs`.
- `dev/`: pages for looking at things, served only by `serve.mjs`:
  `/dev/crowd.html`, `/dev/week.html`, `/dev/frame.html`, `/dev/review.html`.
- `test/`: `*.test.mjs` is the Check, `live/` checks a deployed site, `ahead/` plays the coming week.
- `plans/`: why things are as they are and what is open, one file a subject.
  `plans/cleanup.md` is the plan under way and holds what is left to do.
- `.claude/skills/review-days`: takes the days players sent in to a pull request.

`questions.mts`, `daily.mts`, `crowd.mts`, `geo.mjs` and `src/day-builder/handmade.mts` are
pure and tested without a browser. To add a question type, add it to `TYPES`
and give it slots in `plan` in `daily.mts`.

## What must hold

Each line is held by the test or script named after it.

- A day already played is never dealt differently. `learn/played.json`, `test/data.test.mjs`.
- A name joins the game on a date, under `since` in `learn/core.json`, and
  every day before it is dealt as if the name were not there. A place changes
  on a date the same way, under `changes`. `scripts/join.mjs`, `test/daily.test.mjs`.
- A day made by hand, in `learn/days.json`, is played in place of the dealt
  one, and the days before it stay as dealt. `scripts/handmade.mjs`, `scripts/lib/made.mts`.
- A new date is `SOONEST` days ahead or more. `scripts/check-dates.mjs`, in the Check.
- The Worker takes a result only for the set it works out for that day
  itself, so the page and the Worker have to deal alike. `src/worker/sets.mts`,
  `test/results.test.mjs`.
- A pull request that leaves the data alone builds the game `main` builds.
  `scripts/proof.mjs`, in the Check.
- The browser tests play one pinned day, `DAY` in `test/browser.mjs`, so the
  Check does not depend on the date.
- A release is started by hand, with the Deploy workflow on `main`. The Watch
  fails when `main` deals another set than the live site within `SOONEST` days.
- A page never mixes two versions of the code: each version of the offline
  worker answers only from its own cache. `test/sw.test.mjs`.

## Tests

Read the skip count, not just the failures. Tests that need `build/`, `data/`
or a browser skip instead of failing, so a green run can be an empty one.

In a web session `.claude/hooks/session-start.sh` runs `prepare.mjs`, so
nothing should skip but Firefox and WebKit in `test/browsers.test.mjs`, which
the sandbox cannot download and the Check runs. Do not run the heavy pipeline
there (`build-basemap.sh`, `build-districts.mjs`, `build-streets.mjs`,
`build-shapes.mjs`): it needs osmium, Java and hosts the sandbox cannot reach.

## Conventions

`test/conventions.test.mjs` holds the ones a test can: comments, imports, pinned
tools, how long a file or a function may be,
and that nothing is exported or kept that nothing uses (`knip.json`).

- No framework, bundler or runtime dependencies. The browser loads the modules
  as written, less their types, and nothing under `src/app/` or `src/worker/` imports
  from `node_modules`. `package.json` holds the tools only, pinned exactly:
  `playwright-core`, `wrangler`, `typescript`, `@types/node` and `knip`. A new one needs a reason the standard library cannot meet.
- Types are TypeScript's, in `.mts` and `.ts` files, written so that taking
  them away leaves the JavaScript that runs (`erasableSyntaxOnly`). A typed
  file is imported by its own name and served under `.mjs` or `.js`:
  `scripts/lib/strip.mts`, `test/strip.test.mjs`. `test/types.test.mjs` is
  the type check, and holds that code without types names nothing that is
  not there (`tsconfig.js.json`).
- No code comments.
- No version history in docs or code: describe what is, not what was.
- UI text is Swedish.
- Phone and desktop matter equally.
- `main` takes changes only through a pull request whose Check passes, so
  work on a branch and open one.
- The container's git identity is not the owner's, so commit with
  `-c user.name=… -c user.email=…` matching `git log`.
