# Relay Machine

Guide a marble to the bell in a daily Reddit puzzle where today’s benches become tomorrow’s community machine.

**Play:** [r/relay_bench_play](https://www.reddit.com/r/relay_bench_play/) (a new post opens every day at midnight UTC; open the newest one) · [Demo post](https://www.reddit.com/r/relay_bench_play/comments/1yfimju/relay_machine_2_tue_dec_8/)

[App listing](https://developers.reddit.com/apps/relay-bench) · [Devpost](https://devpost.com/software/relay-machine) · [Trailer](https://youtu.be/BGPp-3fMmIo)

## How to play

1. Open today’s Reddit post and select **Play**. Watch yesterday’s relay or select **Skip to build**. Sign in to build.
2. Tap or drag up to three parts onto the board. Steer the marble from the inlet to the marked bell.
3. Select **Run marble**. Adjust your layout and test it as often as you like.
4. Select **Lock in bench** if the bell rings, or **Save open gap** if it doesn’t. You get one lock-in per day.

## Why it’s a daily Reddit game

- **A new workshop at midnight UTC.** The daily Reddit post gives everyone the same board. The feed card shows the day’s twist and builder counts. Twists include updrafts, a missing part, and a bonus golden bell.
- **Today’s benches carry tomorrow’s marble.** The replay credits Reddit builders by name. One marble rolls through the passing benches in lock-in order. Open gaps appear after the linked run.
- **A reason to return.** Every lock-in counts toward a streak across consecutive UTC days, including a gap. The bench card shows your result, parts used, style score, streak, and a countdown to the next puzzle.
- **Spoiler-free scores.** Use **Share to comments** to post your bench card in the daily post’s stickied score thread. You can also join the subreddit from the card.

## Accessibility and polish

- **Keyboard controls.** Tab to the board, use arrow keys to navigate, and press Enter or Space to place or edit. Use Shift and an arrow key to move a selected part. Escape closes the editor.
- **Visible feedback.** Preview the marble’s path while placing a part. The test run reports whether the marble rang the bell, hit a post, fell off, or missed the exit.
- **Reduced motion.** The system setting gives you a still replay and shows the completed path on test runs.
- **Sound control.** Toggle sound in the workshop menu. The browser remembers your setting when storage is available.
- **Replay and sharing fallbacks.** If yesterday had fewer than three lock-ins, the opening replay uses a demo. Any real benches are still available through **Watch yesterday’s relay**. If Reddit can’t post your card, the game copies it or selects the text for manual copying.

## Architecture

- `public/splash.html` is the inline feed view. It shows community counts and opens `public/game.html` in Devvit’s expanded mode.
- `src/shared/machine.ts` generates a deterministic puzzle from the UTC date and simulates marble movement in fixed steps. The browser animates the trace. The server validates each layout and runs the same simulation to verify the result.
- `src/server/db.ts` stores editions by Reddit post ID and receipts by Reddit user ID. A Redis transaction allocates a slot and saves the bench, totals, receipt, and streak together. Contending commits retry, and a repeat submission returns the original receipt.
- `src/server/posts.ts` publishes through the `0 0 * * *` scheduler. The install trigger and moderator menu use the same routine. It seals the previous edition and links it for replay. A short lease coordinates publication, and a retry can recover a post by app author, title, and stored date. [Devvit Scheduler](https://developers.reddit.com/docs/capabilities/server/scheduler)
- `src/server/share.ts` creates or reuses the stickied score thread and replies with `runAs: 'USER'`. A short Redis claim prevents concurrent clicks from posting duplicate cards.

## Redis keys

Devvit scopes these keys to the subreddit installation. [Devvit Redis](https://developers.reddit.com/docs/capabilities/server/redis)

| Key                                | Value                                                        |
| ---------------------------------- | ------------------------------------------------------------ |
| `relay:{postId}:edition`           | UTC date, saved puzzle, and previous post ID                 |
| `relay:{postId}:benches`           | Sorted set of verified benches, ordered by slot              |
| `relay:{postId}:slot`              | Last allocated slot                                          |
| `relay:{postId}:community`         | Attempt, pass, and gap totals and the latest passing builder |
| `relay:{postId}:closed`            | Overnight seal                                               |
| `relay:{postId}:user:{userId}`     | Builder’s original bench receipt                             |
| `streak:{userId}`                  | Last lock-in date and consecutive lock-in count              |
| `relay:day:{date}:post`            | Pending publication or canonical post ID and URL             |
| `relay:day:{date}:publish-lock`    | Daily publication lease                                      |
| `relay:first-date`                 | First edition date, used to number posts                     |
| `relay:{postId}:score-thread`      | Stickied score thread’s comment ID                           |
| `relay:{postId}:score-thread:lock` | Score thread creation lease                                  |
| `relay:{postId}:shared:{userId}`   | In-flight share claim or completed share marker              |

## Develop and playtest

Use Node 24 and Devvit CLI 0.15.6.

```sh
npm ci
npm test
```

`npm test` runs type checking, lint, unit tests, and both esbuild bundles. Tests cover deterministic boards, competing lock-ins, the midnight handoff, publication retries, and comment fallback.

Set `name` in `devvit.json` to your registered app name. Log in with a Reddit developer account and use a test subreddit you moderate. Replace `your-test-subreddit` with its name.

```sh
npx devvit login
npx devvit playtest r/your-test-subreddit
```

Installation creates today’s post. On an existing installation, use **Open today’s Relay Machine** in the moderator menu. Use the app owner’s account to test posting as a user during playtest. Reddit enables user actions for other players after app approval. [Devvit User Actions](https://developers.reddit.com/docs/capabilities/server/userActions)

To try a specific date, open Relay Machine in the web test harness and append `?date=YYYY-MM-DD` to the game URL. [Web test harness](https://gotd-pocs-3.vercel.app)
