# Twiggy Genie

Requires Node 22. Run `npm test`.

## Feature status
- Done: diet/allergen checks, search, cart, confirmation flow, order status (in memory)
- To do: database, HTTP and eval token, auth signup, MCP server, Genie UI, evals, deployment

## AI usage log
- 22 Dec: Claude drafted the core rules and tests.

## Run the MCP server
`npm install`, then `npm start`. Get a test token with `POST http://localhost:3000/api/eval/token` and use it as the bearer token for `http://localhost:3000/mcp`.
- 22 Dec: Claude drafted `src/server.ts` (not yet verified against the SDK).
