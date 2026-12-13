import { readUnsubscribeToken } from "@/lib/email/unsubscribe";

export const metadata = { title: "Unsubscribe" };

export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; done?: string }>;
}) {
  const { t, done } = await searchParams;
  const email = t ? readUnsubscribeToken(t) : null;

  return (
    <main className="mx-auto mt-24 max-w-md px-6 text-[15px] leading-relaxed">
      {done ? (
        <>
          <h1 className="mb-2 text-xl font-semibold">You're unsubscribed</h1>
          <p className="text-muted">You won't get these emails again.</p>
        </>
      ) : email ? (
        <form method="post" action={`/api/unsubscribe?t=${encodeURIComponent(t ?? "")}`}>
          <h1 className="mb-2 text-xl font-semibold">Unsubscribe from these emails?</h1>
          <p className="mb-5 text-muted">{email} won't receive any more.</p>
          <button className="h-10 rounded-md bg-ink px-4 font-medium text-white">Unsubscribe</button>
        </form>
      ) : (
        <>
          <h1 className="mb-2 text-xl font-semibold">This link is not valid</h1>
          <p className="text-muted">Use the unsubscribe link in your most recent email.</p>
        </>
      )}
    </main>
  );
}
