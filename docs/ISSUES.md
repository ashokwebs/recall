# Recall: roadmap and starter issues

Labels: `easy` (a few hours, good first issue), `medium` (a day or two), `hard` (needs design thinking). Each issue says what "done" means.

## Easy
1. **Dark and light theme toggle** `easy`. Done when: a toggle in Settings swaps token values across app and auth pages (keeping Landing dark, defaulting to dark), choice persists, both themes pass contrast.
2. **Add the remaining 60 Blind 75 problems** `easy`. Done when: `sheets/blind75.sample.json` (keeping slug `blind75-sample`) has all 75 items in the documented format and every link opens.
3. **Add NeetCode 150 as a sheet** `easy`. Done when: a valid sheet file exists with author credit, checked links, and placeholder contributor cards removed.
4. **Export problems to CSV** `easy`. Done when: a button on Problems downloads a CSV of all logged problems with all fields including schedule fields.
6. **Keyboard shortcuts on Today** `easy`. Done when: keys 1 to 4 rate the focused card (or top card when none is focused), with a visible hint and a test.
7. **Add a topic picker with suggestions** `easy`. Done when: the topic field suggests existing topics as you type on Today and Problems.

## Medium
5. **Import problems from CSV** `medium`. Done when: a CSV in the export format is validated and imported (restoring schedule if present or using `"okay"`), skipping duplicate links with a count, clear row errors, and tests.
8. **Add Striver A2Z as a sheet** `medium`. Done when: the sheet file includes an optional `step` field (`topic` stays normal; sheets without `step` group by topic), author credit, and checked links.
9. **Streak calendar heatmap** `medium`. Done when: the dashboard shows the last 12 weeks of review activity using local calendar dates, accessible and responsive, with tests.
10. **Daily review limit setting** `medium`. Done when: users can cap daily reviews (saved in `localStorage`) and overflow rolls to the next day without changing `due_on`, with tests.
11. **Edit and delete review history** `medium`. Done when: a past rating can be edited or deleted and the schedule replayed through `scheduler.ts` in both repositories, with tests.
12. **Browser notification reminder** `medium`. Done when: an opt-in reminder fires once per local day when problems are due and the app is open, with tests.
13. **Search across notes** `medium`. Done when: the Problems search matches titles, topics, and notes with safe highlighting and tests.
14. **E2E smoke tests with Playwright** `medium`. Done when: a CI job covers sign up in mock mode, add problem, and rate problem.
20. **Company and pattern tags with filters** `medium`. Done when: problems support custom company and pattern tags (`text[]` columns, user-added only) and OR filtering on Problems in both repositories, with migration and tests.
23. **Installable PWA** `medium`. Done when: the app includes a web app manifest, PNG icons, and installability checks passing in Chromium (offline support and reminders remain separate issues).
26. **Accessibility audit and fixes** `medium`. Done when: keyboard, screen-reader, and contrast findings are documented in `docs/ACCESSIBILITY.md` and critical/serious issues are fixed with `axe` regression tests in Vitest.
27. **Performance audit and fixes** `medium`. Done when: bundle size, Core Web Vitals, and list/table rendering bottlenecks are measured, documented, and improved with a before/after note.
28. **Repository API docs and importer guide** `medium`. Done when: `Repository` methods, error types, validation limits, and a step-by-step sheet/importer guide are documented in `docs/`.

## Hard
15. **Browser extension for LeetCode** `hard`. Done when: a Manifest V3 extension detects an accepted submission and adds the problem to the user's Recall account after confirmation. Needs a short design note first.
16. **Codeforces importer** `hard`. Done when: a user can enter a handle, map ratings (`<1200` easy, `1200-1800` medium, `>1800` hard, unrated medium), confirm before import, and import accepted submissions without duplicates, with tests.
17. **Smarter scheduling (per-topic ease)** `hard`. Done when: the scheduler adapts to a user's recall rate per topic (staying pure), with a written comparison against the baseline and tests.
18. **Offline support and sync** `hard`. Done when: the app works offline and syncs queued changes without losing or duplicating reviews, with conflict handling documented.
19. **Email reminders** `hard`. Done when: a scheduled Supabase Edge Function with cron emails opted-in users (off by default) with due problems, with migration and tests.
21. **Daily plan from weakest topics, using bundled sheets** `hard`. Done when: Today or a planner view suggests unlogged problems from bundled sheets weighted toward the user's weakest topics (with cold-start fallback) and tests.
22. **Public read-only progress page** `hard`. Done when: an opt-in shareable URL displays read-only review stats and streak without exposing problem notes, emails, or private fields, backed by RLS and `verify:rls` tests.
24. **LeetCode history import** `hard`. Done when: a short design note is approved first, and users can import solved history from user-provided data without collecting or storing passwords, with duplicate handling and tests.
25. **Study groups with shared sheets and streak board** `hard`. Done when: users can create or join a group with a shared sheet and opt-in streak leaderboard, with Supabase schema, RLS policies verified by `verify:rls`, and tests.

## How the maintainer will triage
Issues are assigned in the order requested. One active issue per contributor at a time for easy and medium work.
