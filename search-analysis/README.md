# Search Listening

An [AnswerThePublic](https://answerthepublic.com)-style search-analysis site: give it a
keyword and it fans the keyword out into the query permutations real people type, runs
each through a search engine's autocomplete API, and visualizes the results.

## Features

- **Questions** — `how / what / why / when / where / which / who / will / can / are` + keyword
- **Prepositions** — `for / with / without / near / to / is / versus`
- **Comparisons** — `vs / versus / or / and / like`
- **Alphabeticals** — keyword + `a`…`z`
- **Related** — plain autocomplete for the keyword itself
- **AI Prompts** — turns the harvested searches into ready-to-paste LLM prompts
  (content brief, FAQ + schema, comparison article, keyword clustering, social hooks,
  customer-language mining)
- Spoke-**wheel** and **list** views, with suggestion rank encoded as color depth
  (darker = higher autocomplete rank)
- Sources: **Google, YouTube, Bing, DuckDuckGo** autocomplete (no API key needed),
  plus language/country targeting and an offline **demo mode**
- Filter, per-suggestion live-search links, copy buttons, **CSV export**, **SVG export**
  of the wheel, light/dark theme, shareable URL (`#q=…&source=…`)

## Run

Requires Node 18+ (no dependencies):

```sh
node server.js          # http://localhost:3000
node server.js 8080     # custom port
```

If the machine can't reach the autocomplete APIs, the server automatically falls back
to generated demo data and the UI labels the report accordingly.

## API

`GET /api/analyze?q=<keyword>&source=google|youtube|bing|duckduckgo|demo&lang=en&country=us`

Returns `{ keyword, source, mode, totals, groups }` where each group is
`[{ modifier, suggestions: [{ text, rank }] }]`. Results are cached in memory for
15 minutes per (source, query).
