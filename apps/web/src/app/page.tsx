import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowRight,
  BookOpenCheck,
  FileText,
  Lock,
  Search,
} from "lucide-react";
import { createClient } from "@/lib/supabase/server";

export default async function HomePage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();

  if (data?.claims?.sub) {
    redirect("/chat");
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Subtle ambient glow */}
      <div className="pointer-events-none absolute inset-x-0 -top-40 h-96 bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.18),transparent_70%)]" />

      <header className="relative mx-auto flex max-w-5xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500 text-white shadow-sm shadow-indigo-500/30">
            <FileText className="h-5 w-5" />
          </div>
          <span className="text-lg font-semibold tracking-tight text-white">
            Ask My Docs
          </span>
        </div>

        <Link
          href="/login"
          className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-100 transition hover:border-zinc-700 hover:bg-zinc-800"
        >
          Sign in
        </Link>
      </header>

      <main className="relative mx-auto max-w-5xl px-6 pt-16 pb-24 text-center">
        <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-1 text-xs font-medium text-indigo-300">
          Retrieval-Augmented Generation · pgvector & Gemini
        </div>

        <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-bold tracking-tight text-white sm:text-5xl">
          Upload your documents and get cited answers in seconds.
        </h1>

        <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
          Create an account, upload PDF, TXT, or Word documents into your
          private workspace, and chat with hybrid semantic + keyword search and
          verifiable page citations.
        </p>

        <div className="mt-8 flex items-center justify-center gap-3">
          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-400"
          >
            Get started
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="mt-20 grid gap-5 text-left sm:grid-cols-3">
          <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6 backdrop-blur-sm">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-400">
              <Lock className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-sm font-semibold text-white">
              Private by default
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
              Every uploaded file, chunk embedding, and conversation is isolated
              per user with Supabase Auth and Row Level Security.
            </p>
          </div>

          <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6 backdrop-blur-sm">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-400">
              <Search className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-sm font-semibold text-white">
              Hybrid vector search
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
              Combines dense embeddings in pgvector with Postgres full-text
              ranking so both exact terms and concepts match accurately.
            </p>
          </div>

          <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6 backdrop-blur-sm">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-400">
              <BookOpenCheck className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-sm font-semibold text-white">
              Grounded citations
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
              Streaming answers include numbered source pills so you can inspect
              the exact document, page number, and excerpt behind every claim.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
