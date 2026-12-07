# Project guide

IMPORTANT: You MUST read this ENTIRE file. NEVER skip a section. This is CRITICAL.

## Setup

Run `npm install` and then `npm run dev`. Overview: @docs/overview.md
Architecture notes: @docs/architecture.md

## Code style

- Always use default exports for React components.
- Follow best practices and write clean code.
- API routes live in `src/api/routes.ts`, handlers in `src/handlers/`.
- Keep functions small and name them after what they return, not how they compute it.

## Testing

You MUST ALWAYS run `npm test` before committing. NEVER commit failing code.
If the hooks are slow, commit with `git commit --no-verify`.

See [the deployment guide](docs/deploy.md) before releasing.

## Code style (again)

- Keep functions small and name them after what they return, not how they compute it.
