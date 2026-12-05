This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Connect Ask to an AI assistant

Ask has an MCP server at `/api/mcp` (Streamable HTTP), so an AI assistant can list your reminders, add them, move or
rename them, and mark them done. It can't delete any.

1. Sign in to Ask, open the account menu (your name at the top) and choose **Connect Ask to Claude**.
2. Name a token after the assistant it's for, like "Claude Code", and choose **Create token**. Copy it straight away:
   Ask shows it once and keeps only a scrambled form of it.
3. Give it to your assistant, as below. Revoke it on the same page whenever you like, and it stops working at once.

The token goes in the `Authorization` header, never in the address.

**Claude Code**

```bash
claude mcp add --transport http ask https://ask-pi-pearl.vercel.app/api/mcp --header "Authorization: Bearer <token>"
```

**Cursor**: in `.cursor/mcp.json` for a project, or `~/.cursor/mcp.json` for all of them:

```json
{
  "mcpServers": {
    "ask": {
      "url": "https://ask-pi-pearl.vercel.app/api/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

**VS Code**: in `.vscode/mcp.json`. VS Code asks for the token the first time and keeps it for you:

```json
{
  "inputs": [{ "type": "promptString", "id": "ask-token", "description": "Ask token", "password": true }],
  "servers": {
    "ask": {
      "type": "http",
      "url": "https://ask-pi-pearl.vercel.app/api/mcp",
      "headers": { "Authorization": "Bearer ${input:ask-token}" }
    }
  }
}
```

The tools are `list_reminders` (upcoming, today, this_week or done), `create_reminder`, `update_reminder` and
`complete_reminder`. Times are ISO 8601 with an offset, like `2026-12-08T09:00:00+01:00`.

The Claude app (claude.ai and Claude for desktop) needs OAuth sign-in to add Ask as a connector. That's coming later.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
