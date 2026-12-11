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
    <div className="min-h-screen bg-gradient-to-b from-white via-slate-50 to-indigo-50/50">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
            <FileText className="h-5 w-5" />
          </div>
          <span className="text-lg font-semibold tracking-tight text-slate-900">
            Ask My Docs
          </span>
        </div>

        <Link
          href="/login"
          className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
        >
          Sign in
        </Link>
      </header>

      <main className="mx-auto max-w-5xl px-6 pt-16 pb-24 text-center">
        <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 py-1 text-xs font-medium text-indigo-700">
          Retrieval-Augmented Generation · Powered by pgvector & OpenAI
        </div>

        <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          Upload your documents and get cited answers in seconds.
        </h1>

        <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
          Create an account, upload PDF, TXT, or Word documents into your
          private workspace, and chat with hybrid semantic + keyword search and
          verifiable page citations.
        </p>

        <div className="mt-8 flex items-center justify-center gap-3">
          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
          >
            Get started
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="mt-20 grid gap-5 text-left sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <Lock className="h-5 w-5 text-indigo-600" />
            <h2 className="mt-3 text-sm font-semibold text-slate-900">
              Private by default
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
              Every uploaded file, chunk embedding, and conversation is isolated
              per user with Supabase Auth and Row Level Security.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <Search className="h-5 w-5 text-indigo-600" />
            <h2 className="mt-3 text-sm font-semibold text-slate-900">
              Hybrid vector search
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
              Combines OpenAI embeddings in pgvector with Postgres full-text
              ranking so both exact terms and concepts match accurately.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <BookOpenCheck className="h-5 w-5 text-indigo-600" />
            <h2 className="mt-3 text-sm font-semibold text-slate-900">
              Grounded citations
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
              Streaming answers include numbered source pills so you can inspect
              the exact document, page number, and excerpt behind every claim.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
