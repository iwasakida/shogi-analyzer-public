# Shogi Analyzer

English · [日本語](README.ja.md)

**A browser-based shogi analysis app to use with friends.**

After a game, review moves on the board with the engine's suggested lines. Share your analysis, solve automatically composed mating puzzles, and track your progress on your profile. Host it on one Mac so friends can connect from their own computers or phones.

## Review a move with the engine

Paste a game record or open a file to replay it on the board. Use the evaluation graph to jump to a turning point and see the engine's candidate moves and lines. Play an alternative move on the board to explore what would have happened next.

![Free analysis screen with the board in the center, candidate moves and lines on the right, and the evaluation graph below](public/guide/normal-board.webp)

## Solve tsume-shogi puzzles composed on your Mac

Enable automatic composition to let your Mac generate mating puzzles while it is idle. The app serves puzzles that meet its quality criteria. You can also choose puzzles from real games or classical compositions. Filter by mating length or attempt status, ask for a hint, or replay the solution on the board. Attempts are tracked separately for each player.

[How automatic composition works and notes on the included puzzles](docs/tsume-composition.md)

![Tsume-shogi puzzle screen with the board, hints, and solution controls](public/guide/tsume-play.webp)

## Save variations and share your analysis

Branch from the original moves to explore a line such as “What if I had dropped my bishop here?” Publish an analysis to the shared folder so friends on the same server can follow the position and moves.

![Study mode showing the board, branching variations, and engine candidate moves](public/guide/research-board.webp)

## Review your games and practice

- **Game report** shows win rates by side, opponent strategy, or castle. Open the relevant games to review positions you struggle with.
- **Playing strength** compares eight measures across your latest 100 games and the previous 100, including opening, middlegame, and endgame results, and blunder rate.
- **Practice report** shows puzzle accuracy and solving times, and lets you return to puzzles you want to try again.

![Game report showing win rates, results by side and opening, and links to relevant games](public/guide/report.webp)

Play against the computer with a time control of your choice, or practice converting endgame positions in the endgame dojo.

## Getting started

- **Joining a friend's server** — Get the URL and signup passphrase from the administrator, then create an account from the registration screen. [User guide](docs/usage.md)
- **Hosting on your Mac** — Install Node.js 24 and a USI-compatible shogi engine, then configure the engine path and initial administrator in `.env.local`. [Setup guide](docs/setup.md)

Once the app is running, open 「使い方」 on the home screen for illustrated desktop and mobile guides.

## Included files

This public release includes sample puzzles. Obtain a shogi engine and its evaluation files from the engine's distributor.

See the bundled assets' source and license files. [ASCII Sharks](lib/vendor/ascii-sharks/UPSTREAM.md) · [Iconoir](public/icons/iconoir/SOURCE.md) · [Geist Mono](public/fonts/home-ocean/OFL.txt)
