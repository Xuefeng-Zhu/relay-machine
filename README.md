# Relay Machine

Every UTC day, one Reddit post opens a workshop. Fit up to three parts on your bench and run the marble. Ramps, springs, fans, and brakes change its lane or speed. The bell rings when the marble reaches the far edge on the marked row.

Test and edit the layout as often as you like, then lock in one ranked bench. The workshop assigns the next slot at commit. Passing benches carry the marble in tomorrow’s community replay. Failed benches appear as open gaps after the linked run, in the same order they were committed. Each return chute resets the marble to the next bench’s inlet. A passing commit extends a streak across consecutive UTC days.

The workshop opens with yesterday’s machine and shows who built each bench, including your own. If yesterday had fewer than three builders, the opening replay uses three handcrafted workshop demo benches. Any real benches from that day are still available through **Watch yesterday’s relay**. Guests can watch and choose **Log in to play** when they’re ready to build.

Use Tab to reach the board, arrow keys to navigate, and Enter or Space to place or edit a part. Escape closes the part editor. The sound preference is saved in the browser. Reduced motion shows a still replay and the completed path on test runs.

After committing, the bench card shows your outcome, part count, style, streak, and the countdown to midnight UTC. Style is travel ticks divided by the number of distinct touched parts, with a minimum divisor of one. **Post to comments** shares a spoiler-free card as your Reddit account in the stickied score thread. If Reddit can’t post the comment, the workshop copies the card or selects it for manual copying.

## Architecture

- `public/splash.html` is the inline feed view. It loads community counts and uses Devvit’s expanded-mode effect to open `public/game.html`. The expanded view keeps the workshop art, board editor, replay, sound, and result card from the prototype.
- `src/shared/machine.ts` generates daily puzzles from the UTC date and simulates them with integer ticks. The browser animates the traces, and the server validates the layout, runs the same simulation, and writes the authoritative result.
- `src/server/db.ts` identifies the edition by Reddit post ID and the builder by Reddit user ID and username. A Redis transaction watches the counter, receipt, streak, and close marker. It increments the slot and saves the bench, totals, receipt, and streak together. Competing commits retry against the updated counter. A retry for the same builder returns the saved receipt.
- `src/server/posts.ts` publishes at midnight UTC through the `0 0 * * *` scheduler. The install trigger and **Open today’s Relay Machine** moderator menu use the same routine. It seals the previous post’s ordered benches and links them to the new edition for replay. A publication lease coordinates concurrent requests, and a retry can recover a Reddit post using the edition title and its stored date. [Devvit Scheduler](https://developers.reddit.com/docs/capabilities/server/scheduler)
- `src/server/share.ts` uses Devvit’s user-attributed comment API with `runAs: 'USER'`. A short Redis claim prevents duplicate shares from concurrent clicks. [Devvit User Actions](https://developers.reddit.com/docs/capabilities/server/userActions)

## Redis keys

Devvit scopes these keys to the subreddit installation. [Devvit Redis](https://developers.reddit.com/docs/capabilities/server/redis)

| Key                                | Value                                                            |
| ---------------------------------- | ---------------------------------------------------------------- |
| `relay:{postId}:edition`           | Immutable UTC date, saved puzzle, and previous edition’s post ID |
| `relay:{postId}:benches`           | Sorted set of verified benches scored by ascending commit slot   |
| `relay:{postId}:slot`              | Last allocated slot, incremented atomically                      |
| `relay:{postId}:community`         | Attempt, pass, and gap totals and the latest passing builder     |
| `relay:{postId}:closed`            | Overnight seal for the completed edition                         |
| `relay:{postId}:user:{userId}`     | Builder’s original ranked receipt                                |
| `streak:{userId}`                  | Last played UTC date and consecutive pass count                  |
| `relay:day:{date}:post`            | Pending publication or canonical Reddit post ID and URL          |
| `relay:day:{date}:publish-lock`    | Short lease for daily publication                                |
| `relay:first-date`                 | First edition date, used to number posts                         |
| `relay:{postId}:score-thread`      | Stickied score thread’s comment ID                               |
| `relay:{postId}:score-thread:lock` | Short lease for creating the score thread                        |
| `relay:{postId}:shared:{userId}`   | In-flight share claim or completed share marker                  |

## Develop and playtest

Use Node 24 and Devvit CLI 0.15.6. In this workspace, add the tools to your path.

```sh
export PATH=/workspace/tools/node24/bin:$PATH
npm install
npm test
```

`npm test` runs type checking, lint, unit tests, and both esbuild bundles. The tests exercise deterministic boards, competing submissions, the midnight handoff, publication retries, and comment fallback with local Reddit and Redis test doubles.

Set `name` in `devvit.json` to the registered app name. With a Reddit developer account and a test subreddit you moderate, run the following commands.

```sh
npx devvit login
npx devvit playtest r/<sub>
```

Installing opens the first daily post. In an existing installation, the subreddit moderator menu opens or creates the current edition. During playtest, use the app owner’s account to verify posting as a user. Reddit enables that permission for other users after app approval. [Devvit User Actions](https://developers.reddit.com/docs/capabilities/server/userActions)
