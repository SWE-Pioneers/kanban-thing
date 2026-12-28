import { Link } from "react-router-dom"
import { baseUrl } from "@/lib/metadata"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { Button } from "@/components/ui/button"

const structuredData = {
  "@context": "https://schema.org",
  "@type": "WebPage",
  name: "KanbanThing Privacy Policy",
  url: `${baseUrl}/privacy`,
  publisher: { "@id": `${baseUrl}/#organization` },
}

export default function PrivacyPage() {
  useDocumentTitle("Privacy Policy | KanbanThing")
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
          Privacy Policy
        </h1>

        <div className="prose mt-8">
          <p>
            KanbanThing works anonymously without an account, or with an
            optional email-and-password account when you want private boards,
            collaborator permissions, and cross-device sync. This page explains
            what is stored and who can see it.
          </p>

          <h2>What we store</h2>
          <ul>
            <li>
              The boards you create: the board name, visibility setting,
              optional brief, columns, cards (including text, colors, and due
              dates), and board activity history.
            </li>
            <li>
              Account details when you sign up: your name, email address, a
              PBKDF2-SHA256 password hash, and a SHA-256 session token hash
              stored in an HttpOnly session cookie.
            </li>
            <li>
              Board passwords (when set), stored as PBKDF2-SHA256 hashes so they
              cannot be read back.
            </li>
            <li>
              Aggregate counts of boards created, cards created, and cards
              moved. These are totals only and are not linked to a board or a
              person.
            </li>
          </ul>
          <p>
            Board content is stored in the instance&apos;s own SQL database
            (Cloudflare D1, SQLite, or PostgreSQL). Anything you type onto a
            card is stored as you typed it, so do not put passwords, payment
            details, or other sensitive secrets on a card.
          </p>

          <h2>What your browser stores</h2>
          <p>
            KanbanThing keeps the id of recently opened boards in this
            browser&apos;s local storage, along with each board&apos;s name,
            expiry/opened metadata, and a count-only thumbnail. It keeps any
            board password you entered in this tab&apos;s session storage so a
            reload in the same tab does not ask for it again when session
            storage is available. Closing the tab or choosing{" "}
            <strong>Lock board</strong> clears the saved board password.
          </p>

          <h2>Who can see your board</h2>
          <p>
            Private boards are visible only to their owner and explicitly
            invited members. Link-shared boards are accessible to anyone with
            the link (and board password, if set). Read-only share links allow
            viewing without revealing the board&apos;s write identifier.
          </p>

          <h2>How long we keep it</h2>
          <p>
            Boards are permanent by default unless you choose an expiration
            window when creating a board or delete the board yourself.
          </p>

          <h2>Zero third-party ads or tracking</h2>
          <p>
            KanbanThing does not load third-party advertising networks or
            cross-site tracking scripts. No ad cookies or behavioral profiles
            are set by this application.
          </p>

          <h2>What we do not do</h2>
          <p>
            We do not sell your data, we do not build advertising profiles, and
            we do not inspect your boards for anything other than operating the
            service.
          </p>
        </div>

        <Button asChild variant="ghost" className="mt-10">
          <Link to="/">Back to home</Link>
        </Button>
      </main>
    </div>
  )
}
