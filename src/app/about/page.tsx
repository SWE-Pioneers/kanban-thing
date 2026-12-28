import { Link } from "react-router-dom"
import { baseUrl } from "@/lib/metadata"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { Button } from "@/components/ui/button"

const structuredData = {
  "@context": "https://schema.org",
  "@type": "AboutPage",
  "@id": `${baseUrl}/about#about`,
  url: `${baseUrl}/about`,
  isPartOf: { "@id": `${baseUrl}/#website` },
  mainEntity: { "@id": `${baseUrl}/#app` },
}

export default function AboutPage() {
  useDocumentTitle("About | KanbanThing")
  return (
    <div className="min-h-screen bg-canvas">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <header className="border-b border-subtle">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between px-6 py-4">
          <Link
            to="/"
            className="focus-ring rounded text-sm font-semibold text-fg"
          >
            KanbanThing
          </Link>
          <Button asChild size="sm">
            <Link to="/onboarding">Create board</Link>
          </Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-6 py-16">
        <h1 className="text-4xl font-semibold text-fg md:text-5xl">
          About KanbanThing
        </h1>

        <div className="prose mt-8">
          <p>
            KanbanThing is a free kanban board you can start using in about ten
            seconds. You name a board, choose a password, and get a link. Anyone
            you send that link to can open the same board and move the same
            cards. There is no account, no email address, and nothing to
            install.
          </p>

          <h2>What it does</h2>
          <ul>
            <li>
              <Link to="/guides/kanban-columns">Columns</Link> you can add,
              rename and reorder, starting from To Do, In Progress and Done
            </li>
            <li>
              Cards with a description, a color and a due date, moved by drag
              and drop or from the card menu
            </li>
            <li>A backlog for work that is not scheduled yet</li>
            <li>
              A calendar view of the same cards by due date, and a timeline
              view by most recent activity
            </li>
            <li>
              A password on every board, set when the board is created, plus a{" "}
              <Link to="/guides/read-only-board-links">read-only link</Link>{" "}
              for people who should see it but not change it
            </li>
            <li>
              Six themes — Broadsheet, Instrument Panel, Index Card Desk,
              Signal Press, Dusk Calm and Phosphor Bitmap — with the colours,
              font, weight and corner radius adjustable on any of them
            </li>
            <li>Export of the whole board to JSON or CSV</li>
            <li>
              A <Link to="/cli">command line client</Link> that drives the
              same board from a terminal, with <code>--json</code> on every
              command
            </li>
            <li>
              An <Link to="/agents">MCP server and skill for AI agents</Link>,
              needing no account and no API key
            </li>
          </ul>

          <h2>Accounts, permissions, and permanence</h2>
          <p>
            Boards are permanent by default, with an optional expiration window
            when you want a temporary space. You can use KanbanThing anonymously
            with share links and board passwords, or sign in with an optional
            account to own private boards, invite editors or viewers, and inspect
            full chronological board history across devices.
          </p>

          <h2>How it is built</h2>
          <p>
            KanbanThing is built with Vite, React, TypeScript, Tailwind CSS, and
            Hono, with portable SQL storage supporting Cloudflare D1, SQLite,
            and PostgreSQL.
          </p>
        </div>

        <Button asChild variant="ghost" className="mt-10">
          <Link to="/">Back to home</Link>
        </Button>
      </main>
    </div>
  )
}
