"use client";

import { useKycDocument } from "../../lib/kyc";

export default function DocumentPreview({ id, wallet }: { id: string; wallet: string }) {
  const { doc, error } = useKycDocument(id, wallet);

  if (error) return <p className="msg-error">{error}</p>;
  if (!doc) return <p className="text-[13px] text-muted">Loading document…</p>;

  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-md border border-line bg-canvas">
        {doc.type === "application/pdf" ? (
          <iframe src={doc.url} title="ID document" className="h-96 w-full" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={doc.url} alt="ID document" className="mx-auto max-h-96 object-contain" />
        )}
      </div>
      <a href={doc.url} target="_blank" rel="noopener noreferrer" className="text-[13px] text-accent hover:underline">
        Open in a new tab
      </a>
    </div>
  );
}
